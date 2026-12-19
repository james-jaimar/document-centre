from __future__ import annotations
import logging
import shutil
import time
import traceback
from pathlib import Path
from celery import shared_task
from app.db.session import SessionLocal
from app.services.assets import asset_repo
from app.services.jobs import job_repo
from app.services.storage import StorageService
from app.services.files import Workspace, cache_get, cache_put, unique_name
from app.services.pdf_ops import pdf_ops
from app.services.derived_files import derived_file_repo
from app.services import font_check
from app.core.queue import enqueue

storage = StorageService()
logger = logging.getLogger(__name__)

def _db():
    return SessionLocal()

def _tenant_prefix(source_path: str | None) -> str:
    """Extract 'tenants/{id}/' prefix from a storage path, or return ''."""
    if source_path and source_path.startswith("tenants/"):
        parts = source_path.split("/")
        if len(parts) >= 2:
            return f"tenants/{parts[1]}/"
    return ""

def _download_asset_pdf(db, asset_id: str, ws: Workspace) -> Path:
    """Materialise the asset's authoritative PDF into the workspace.

    Prefers the shared on-disk cache (populated by an immediately preceding
    prepare_for_product on the same host); falls back to S3 on miss. The
    cache copy is brought into the workspace dir so callers can mutate it
    freely without affecting the cache entry.
    """
    asset = asset_repo.get_asset(db, asset_id)
    source = asset['normalized_storage_path'] or asset['source_storage_path']
    path = ws.path(f'{asset_id}.pdf')
    cached = cache_get(source)
    if cached is not None:
        try:
            shutil.copyfile(cached, path)
            logger.info('pdf_cache: hit asset=%s key=%s', asset_id, source)
            return path
        except Exception as exc:  # noqa: BLE001
            logger.warning('pdf_cache: copy from cache failed (%s) — falling back to S3', exc)
    storage.download(source, path)
    return path

def _get_asset_prefix(db, asset_id: str) -> str:
    """Get the tenant prefix for an asset's output files."""
    asset = asset_repo.get_asset(db, asset_id)
    return _tenant_prefix(asset.get('source_storage_path'))


def _finalize_pdf_output(db, *, asset_id: str | None, job_id: str, out_pdf: Path, kind: str, prefix: str = '', extra: dict | None = None):
    storage_path = unique_name(f'{prefix}outputs', '.pdf')
    storage.upload(out_pdf, storage_path, 'application/pdf')
    derived_file_repo.create_file(db, asset_id=asset_id, job_id=job_id, kind=kind, storage_path=storage_path, media_type='application/pdf', metadata=extra or {})
    result = {'storage_path': storage_path, **(extra or {})}
    job_repo.mark_done(db, job_id, result)
    return result

@shared_task(bind=True, queue='documents')
def rotate_pdf(self, asset_id: str, job_id: str, angle: int):
    """
    Rotate every page by `angle` degrees, then bake the /Rotate hint into
    page geometry so downstream rasterizers cannot disagree about the visible
    canvas. The result is PROMOTED to asset.normalized_storage_path so all
    subsequent operations (generate-previews, print-ready, etc.) read the
    rotated PDF — not the pre-rotation source.

    Without this promotion the next preview render reads the original
    (unrotated) PDF and the UI keeps showing the old orientation.
    """
    db = _db()
    try:
        job_repo.mark_running(db, job_id)
        prefix = _get_asset_prefix(db, asset_id)
        with Workspace() as ws:
            src = _download_asset_pdf(db, asset_id, ws)

            # Step 1: apply the /Rotate hint.
            rotated = ws.path('rotated.pdf')
            pdf_ops.rotate(src, out_pdf=rotated, angle=angle)

            # Step 2: bake the rotation into geometry so the rendered MediaBox
            # matches the visible content (no residual /Rotate hint).
            out_pdf = ws.path('rotated_baked.pdf')
            # dominant='landscape' means "landscape pages stay portrait pages
            # rotate" — but for a baked rotate we use a no-op dominant and
            # rely on transfer_rotation_to_content via normalize_orientation
            # with skip path. Easiest: re-write through normalize_orientation
            # with a dominant that matches whichever the rotated page already
            # is, so it doesn't double-rotate but DOES bake.
            try:
                # Inspect to decide dominant that won't trigger extra rotation.
                info = pdf_ops.inspect(rotated)
                w = float(info.get('width_pt') or 0)
                h = float(info.get('height_pt') or 0)
                dominant = 'landscape' if w >= h else 'portrait'
                pdf_ops.normalize_orientation(rotated, out_pdf, dominant=dominant)
            except Exception:
                # Bake step is best-effort; fall back to the rotated file.
                out_pdf = rotated

            # Step 3: promote as the new normalised PDF + refresh metadata.
            storage_path = unique_name(f'{prefix}derived/rotated', '.pdf')
            storage.upload(out_pdf, storage_path, 'application/pdf')

            derived_file_repo.create_file(
                db,
                asset_id=asset_id,
                job_id=job_id,
                kind='rotated_pdf',
                storage_path=storage_path,
                media_type='application/pdf',
                metadata={'angle': angle},
            )

            info = pdf_ops.inspect(out_pdf)
            asset_repo.update_asset(db, asset_id, {
                'normalized_storage_path': storage_path,
                'page_count': info['page_count'],
                'width_pt': info['width_pt'],
                'height_pt': info['height_pt'],
                'boxes': info['boxes'],
                # Wipe top-level page-1 pointers so generate-previews has to
                # re-populate them from the rotated PDF. Otherwise the legacy
                # asset.thumbnail_storage_path can still point at a pre-rotation
                # render and the frontend fallback picks it up.
                'thumbnail_storage_path': None,
                'preview_storage_path': None,
            })

            # Drop every preview_page / thumbnail_page row for this asset.
            # The next generate-previews pass writes fresh rows. Without this
            # the picker can resurface a pre-rotation thumbnail of the wrong
            # orientation.
            removed = derived_file_repo.clear_page_renders(db, asset_id)

            result = {
                'storage_path': storage_path,
                'normalized_storage_path': storage_path,
                'page_count': info['page_count'],
                'width_pt': info['width_pt'],
                'height_pt': info['height_pt'],
                'angle': angle,
                'cleared_page_renders': removed,
            }
            job_repo.mark_done(db, job_id, result)
            return result
    except Exception as exc:
        job_repo.mark_failed(db, job_id, traceback.format_exc())
        raise exc
    finally:
        db.close()

@shared_task(bind=True, queue='documents')
def grayscale_pdf(self, asset_id: str, job_id: str):
    db = _db()
    try:
        job_repo.mark_running(db, job_id)
        prefix = _get_asset_prefix(db, asset_id)
        with Workspace() as ws:
            src = _download_asset_pdf(db, asset_id, ws)
            out_pdf = ws.path('grayscale.pdf')
            pdf_ops.grayscale(src, out_pdf)
            return _finalize_pdf_output(db, asset_id=asset_id, job_id=job_id, out_pdf=out_pdf, kind='grayscale_pdf', prefix=prefix)
    except Exception as exc:
        job_repo.mark_failed(db, job_id, traceback.format_exc())
        raise exc
    finally:
        db.close()

@shared_task(bind=True, queue='documents')
def cmyk_pdf(self, asset_id: str, job_id: str, icc_profile: str | None = None):
    db = _db()
    try:
        job_repo.mark_running(db, job_id)
        prefix = _get_asset_prefix(db, asset_id)
        with Workspace() as ws:
            src = _download_asset_pdf(db, asset_id, ws)
            out_pdf = ws.path('cmyk.pdf')
            pdf_ops.rgb_to_cmyk(src, out_pdf, icc_profile=icc_profile)
            return _finalize_pdf_output(db, asset_id=asset_id, job_id=job_id, out_pdf=out_pdf, kind='cmyk_pdf', prefix=prefix, extra={'icc_profile': icc_profile})
    except Exception as exc:
        job_repo.mark_failed(db, job_id, traceback.format_exc())
        raise exc
    finally:
        db.close()

@shared_task(bind=True, queue='documents')
def resize_pdf(self, asset_id: str, job_id: str, width_mm: float, height_mm: float, fit_mode: str = 'fit', dominant_orientation: str | None = None, respect_trim_box: bool = False):
    """
    Resize all pages onto the requested target canvas, then PROMOTE the
    output to asset.normalized_storage_path so downstream operations
    (normalize-orientation, print-ready, generate-previews) operate on the
    resized PDF — not the pre-resize source. Without this promotion the
    preview pipeline keeps reading the LibreOffice output and any
    mixed-orientation pages get rendered with a stale page-1 box.
    """
    db = _db()
    try:
        job_repo.mark_running(db, job_id)
        prefix = _get_asset_prefix(db, asset_id)
        with Workspace() as ws:
            src = _download_asset_pdf(db, asset_id, ws)
            out_pdf = ws.path('resized.pdf')
            # Always honour a real TrimBox: scale the trim to the target, rebuild a
            # 3 mm bleed and clip the customer's old crop marks. Without this a
            # bleed file (e.g. A5 with crops) was scaled whole to A4.
            pdf_ops.resize_pages(src, out_pdf, width_mm, height_mm, fit_mode, dominant_orientation=dominant_orientation, respect_trim_box=True, target_bleed_mm=3.0)

            storage_path = unique_name(f'{prefix}derived/resized', '.pdf')
            storage.upload(out_pdf, storage_path, 'application/pdf')

            derived_file_repo.create_file(
                db,
                asset_id=asset_id,
                job_id=job_id,
                kind='resized_pdf',
                storage_path=storage_path,
                media_type='application/pdf',
                metadata={'width_mm': width_mm, 'height_mm': height_mm, 'fit_mode': fit_mode, 'dominant_orientation': dominant_orientation},
            )

            info = pdf_ops.inspect(out_pdf)
            asset_repo.update_asset(db, asset_id, {
                'normalized_storage_path': storage_path,
                'page_count': info['page_count'],
                'width_pt': info['width_pt'],
                'height_pt': info['height_pt'],
                'boxes': info['boxes'],
                'thumbnail_storage_path': None,
                'preview_storage_path': None,
            })
            removed = derived_file_repo.clear_page_renders(db, asset_id)

            result = {
                'storage_path': storage_path,
                'normalized_storage_path': storage_path,
                'page_count': info['page_count'],
                'width_pt': info['width_pt'],
                'height_pt': info['height_pt'],
                'width_mm': width_mm,
                'height_mm': height_mm,
                'fit_mode': fit_mode,
                'dominant_orientation': dominant_orientation,
                'cleared_page_renders': removed,
            }
            job_repo.mark_done(db, job_id, result)
            return result
    except Exception as exc:
        job_repo.mark_failed(db, job_id, traceback.format_exc())
        raise exc
    finally:
        db.close()

@shared_task(bind=True, queue='imposition')
def nup_pdf(self, asset_id: str, job_id: str, columns: int, rows: int, page_width_mm: float, page_height_mm: float):
    db = _db()
    try:
        job_repo.mark_running(db, job_id)
        prefix = _get_asset_prefix(db, asset_id)
        with Workspace() as ws:
            src = _download_asset_pdf(db, asset_id, ws)
            out_pdf = ws.path('nup.pdf')
            pdf_ops.nup(src, out_pdf, columns, rows, page_width_mm, page_height_mm)
            return _finalize_pdf_output(db, asset_id=asset_id, job_id=job_id, out_pdf=out_pdf, kind='nup_pdf', prefix=prefix, extra={'columns': columns, 'rows': rows})
    except Exception as exc:
        job_repo.mark_failed(db, job_id, traceback.format_exc())
        raise exc
    finally:
        db.close()

@shared_task(bind=True, queue='imposition')
def impose_sheet_pdf(self, asset_id: str, job_id: str, columns: int, rows: int, sheet_width_mm: float, sheet_height_mm: float, bleed_mm: float, gap_mm: float, outer_margin_mm: float, show_crop_marks: bool, show_bleed_outline: bool, result_upload_url: str | None = None):
    db = _db()
    try:
        job_repo.mark_running(db, job_id)
        prefix = _get_asset_prefix(db, asset_id)
        with Workspace() as ws:
            src = _download_asset_pdf(db, asset_id, ws)
            out_pdf = ws.path('sheet-imposed.pdf')
            pdf_ops.impose_sheet_with_bleed(src, out_pdf, columns, rows, sheet_width_mm, sheet_height_mm, bleed_mm, gap_mm, outer_margin_mm, show_crop_marks, show_bleed_outline)

            if result_upload_url:
                import requests as http_requests
                with open(out_pdf, "rb") as f:
                    resp = http_requests.put(result_upload_url, data=f, headers={"Content-Type": "application/pdf"})
                    resp.raise_for_status()

            return _finalize_pdf_output(db, asset_id=asset_id, job_id=job_id, out_pdf=out_pdf, kind='sheet_imposed_pdf', prefix=prefix, extra={'columns': columns, 'rows': rows, 'bleed_mm': bleed_mm})
    except Exception as exc:
        job_repo.mark_failed(db, job_id, traceback.format_exc())
        raise exc
    finally:
        db.close()

@shared_task(bind=True, queue='imposition')
def booklet_pdf(self, asset_id: str, job_id: str, sheet_width_mm: float, sheet_height_mm: float):
    db = _db()
    try:
        job_repo.mark_running(db, job_id)
        prefix = _get_asset_prefix(db, asset_id)
        with Workspace() as ws:
            src = _download_asset_pdf(db, asset_id, ws)
            out_pdf = ws.path('booklet.pdf')
            pdf_ops.booklet(src, out_pdf, sheet_width_mm, sheet_height_mm)
            return _finalize_pdf_output(db, asset_id=asset_id, job_id=job_id, out_pdf=out_pdf, kind='booklet_pdf', prefix=prefix, extra={'sheet_width_mm': sheet_width_mm, 'sheet_height_mm': sheet_height_mm})
    except Exception as exc:
        job_repo.mark_failed(db, job_id, traceback.format_exc())
        raise exc
    finally:
        db.close()

@shared_task(bind=True, queue='documents')
def merge_pdfs(self, asset_ids: list[str], job_id: str, output_filename: str = 'merged.pdf'):
    db = _db()
    try:
        job_repo.mark_running(db, job_id)
        # Use the first asset's prefix for the merged output
        prefix = _get_asset_prefix(db, asset_ids[0]) if asset_ids else ''
        with Workspace() as ws:
            files = []
            for idx, aid in enumerate(asset_ids):
                src = _download_asset_pdf(db, aid, ws)
                renamed = ws.path(f'{idx:03d}-{aid}.pdf')
                renamed.write_bytes(src.read_bytes())
                files.append(renamed)
            out_pdf = ws.path(output_filename)
            pdf_ops.merge(files, out_pdf)
            return _finalize_pdf_output(db, asset_id=None, job_id=job_id, out_pdf=out_pdf, kind='merged_pdf', prefix=prefix, extra={'asset_ids': asset_ids})
    except Exception as exc:
        job_repo.mark_failed(db, job_id, traceback.format_exc())
        raise exc
    finally:
        db.close()


@shared_task(bind=True, queue='thumbnails')
def crop_rasterize(self, asset_id: str, job_id: str, box: list[float], dpi: int = 120):
    from app.core.config import settings
    from PIL import Image
    db = _db()
    try:
        job_repo.mark_running(db, job_id)
        prefix = _get_asset_prefix(db, asset_id)
        with Workspace() as ws:
            src = _download_asset_pdf(db, asset_id, ws)
            cropped = ws.path('cropped.pdf')
            pdf_ops.crop_to_box(src, cropped, box)

            preview_images = pdf_ops.rasterize_preview(cropped, ws.path('preview/page'), dpi=dpi)
            thumb_images = pdf_ops.rasterize_preview(cropped, ws.path('thumb/page'), dpi=max(36, dpi // 3))

            thumb_path = preview_path = None
            for index, image_path in enumerate(preview_images, start=1):
                sp = unique_name(f'{prefix}previews/cropped-page-{index:03d}', '.png')
                storage.upload(image_path, sp, 'image/png')
                w, h = Image.open(image_path).size
                derived_file_repo.create_file(db, asset_id=asset_id, job_id=job_id, kind='cropped_preview_page', storage_path=sp, media_type='image/png', page=index, width=w, height=h, metadata={})
                if index == 1:
                    preview_path = sp

            for index, image_path in enumerate(thumb_images, start=1):
                sp = unique_name(f'{prefix}thumbnails/cropped-page-{index:03d}', '.png')
                storage.upload(image_path, sp, 'image/png')
                w, h = Image.open(image_path).size
                derived_file_repo.create_file(db, asset_id=asset_id, job_id=job_id, kind='cropped_thumbnail_page', storage_path=sp, media_type='image/png', page=index, width=w, height=h, metadata={})
                if index == 1:
                    thumb_path = sp

            from app.services.assets import asset_repo as ar
            ar.update_asset(db, asset_id, {'thumbnail_storage_path': thumb_path, 'preview_storage_path': preview_path, 'status': 'ready'})
            result = {'thumbnail_storage_path': thumb_path, 'preview_storage_path': preview_path, 'pages_rendered': len(preview_images)}
            job_repo.mark_done(db, job_id, result)
            return result
    except Exception as exc:
        job_repo.mark_failed(db, job_id, traceback.format_exc())
        raise exc
    finally:
        db.close()

# ---------------------------------------------------------------------------
# Office → PDF conversion
# ---------------------------------------------------------------------------
# Contract: POST /v1/operations/convert-office { asset_id } -> { job_id }
# Worker:
#   1. Download source Office file (asset.source_storage_path) to workspace.
#   2. soffice --headless --convert-to pdf  (with isolated UserInstallation).
#   3. Upload converted PDF to S3 under <tenant_prefix>derived/converted/.
#   4. Register a derived_file with kind='converted_pdf'.
#   5. Promote: set asset.normalized_storage_path + recomputed page_count /
#      width_pt / height_pt / boxes / status='normalized'.
#   6. Mark job done. Client then calls /assets/{id}/inspect (idempotent) and
#      the rest of the standard PDF pipeline runs against the converted PDF.

OFFICE_MIME_TYPES = {
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.ms-powerpoint",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "application/vnd.oasis.opendocument.text",
    "application/vnd.oasis.opendocument.presentation",
    "application/vnd.oasis.opendocument.spreadsheet",
    # Excel kept tolerant in case it ever shows up:
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
}

OFFICE_EXTENSIONS = {
    ".doc", ".docx",
    ".ppt", ".pptx",
    ".odt", ".odp", ".ods",
    ".xls", ".xlsx",
    ".rtf",
}


@shared_task(bind=True, queue="documents")
def convert_office(self, asset_id: str, job_id: str):
    db = _db()
    try:
        job_repo.mark_running(db, job_id)
        asset = asset_repo.get_asset(db, asset_id)
        if not asset:
            raise ValueError(f"Asset not found: {asset_id}")

        media_type = (asset.get("media_type") or "").lower()
        original_filename = asset.get("original_filename") or "document"
        ext = Path(original_filename).suffix.lower()

        if media_type not in OFFICE_MIME_TYPES and ext not in OFFICE_EXTENSIONS:
            raise ValueError(
                f"Asset {asset_id} is not a supported office file "
                f"(media_type={media_type!r}, ext={ext!r})"
            )

        prefix = _tenant_prefix(asset.get("source_storage_path"))

        with Workspace() as ws:
            # 1) Download original office file
            src_name = original_filename if ext else f"{asset_id}{ext or '.bin'}"
            src = ws.path(src_name)
            storage.download(asset["source_storage_path"], src)

            # 2) Check the fonts the document asks for against this server's
            #    library, then convert with LibreOffice. LibreOffice embeds
            #    whatever it substituted, so the PDF alone cannot tell.
            fonts = font_check.office_font_report(src)
            asset_repo.merge_metadata(db, asset_id, {"fonts": fonts})
            converted = pdf_ops.office_to_pdf(src, ws.path("converted"))

            # 3) Upload converted PDF
            storage_path = unique_name(f"{prefix}derived/converted", ".pdf")
            storage.upload(converted, storage_path, "application/pdf")

            # 4) Register derived file
            derived_file_repo.create_file(
                db,
                asset_id=asset_id,
                job_id=job_id,
                kind="converted_pdf",
                storage_path=storage_path,
                media_type="application/pdf",
                metadata={"source_media_type": media_type, "source_ext": ext},
            )

            # 5) Inspect + promote to normalized
            info = pdf_ops.inspect(converted)
            asset_repo.update_asset(db, asset_id, {
                "normalized_storage_path": storage_path,
                "page_count": info["page_count"],
                "width_pt": info["width_pt"],
                "height_pt": info["height_pt"],
                "boxes": info["boxes"],
                "status": "normalized",
            })

            # 6) Done
            result = {
                "storage_path": storage_path,
                "normalized_storage_path": storage_path,
                "page_count": info["page_count"],
                "width_pt": info["width_pt"],
                "height_pt": info["height_pt"],
                "fonts": fonts,
            }
            job_repo.mark_done(db, job_id, result)
            return result

    except Exception as exc:
        job_repo.mark_failed(db, job_id, traceback.format_exc())
        raise exc
    finally:
        db.close()


# ---------------------------------------------------------------------------
# Mixed-orientation normalisation
# ---------------------------------------------------------------------------
# Contract: POST /v1/operations/normalize-orientation
#   { asset_id, dominant: "portrait"|"landscape" } -> { job_id }
#
# Worker:
#   1. Download the asset's PDF (normalized → falls back to source).
#   2. Rotate any pages whose orientation doesn't match `dominant`
#      by 90° CLOCKWISE (client convention: CW).
#   3. If at least one page rotated, upload the new PDF and promote it to
#      asset.normalized_storage_path, recomputing inspect metadata.
#      If nothing rotated, skip the upload — job result reports skipped=true.
@shared_task(bind=True, queue="default")
def normalize_orientation(self, asset_id: str, job_id: str, dominant: str = "portrait"):
    db = _db()
    try:
        job_repo.mark_running(db, job_id)
        prefix = _get_asset_prefix(db, asset_id)
        with Workspace() as ws:
            src = _download_asset_pdf(db, asset_id, ws)
            out_pdf = ws.path("oriented.pdf")
            stats = pdf_ops.normalize_orientation(src, out_pdf, dominant=dominant)

            if stats["skipped"]:
                # Nothing changed — no upload, no promotion.
                job_repo.mark_done(db, job_id, stats)
                return stats

            storage_path = unique_name(f"{prefix}derived/oriented", ".pdf")
            storage.upload(out_pdf, storage_path, "application/pdf")

            derived_file_repo.create_file(
                db,
                asset_id=asset_id,
                job_id=job_id,
                kind="oriented_pdf",
                storage_path=storage_path,
                media_type="application/pdf",
                metadata={"dominant": dominant, **stats},
            )

            info = pdf_ops.inspect(out_pdf)
            asset_repo.update_asset(db, asset_id, {
                "normalized_storage_path": storage_path,
                "page_count": info["page_count"],
                "width_pt": info["width_pt"],
                "height_pt": info["height_pt"],
                "boxes": info["boxes"],
                "thumbnail_storage_path": None,
                "preview_storage_path": None,
            })
            removed = derived_file_repo.clear_page_renders(db, asset_id)

            result = {
                **stats,
                "storage_path": storage_path,
                "normalized_storage_path": storage_path,
                "page_count": info["page_count"],
                "width_pt": info["width_pt"],
                "height_pt": info["height_pt"],
                "cleared_page_renders": removed,
            }
            job_repo.mark_done(db, job_id, result)
            return result

    except Exception as exc:
        job_repo.mark_failed(db, job_id, traceback.format_exc())
        raise exc
    finally:
        db.close()


# ---------------------------------------------------------------------------
# Print-ready CMYK conversion
# ---------------------------------------------------------------------------
# Contract: POST /v1/operations/print-ready
#   { asset_id, intent, dest_profile } -> { job_id }
#
# Worker:
#   1. Download the asset's PDF (normalized → falls back to source).
#   2. Idempotency: if asset.metadata.print_ready_profile == dest_profile,
#      skip the conversion (job result reports skipped=true).
#   3. Run pdf_ops.to_print_ready_cmyk with the chosen profile + intent.
#   4. Upload the result and promote it to asset.normalized_storage_path,
#      recording { print_ready_profile, print_ready_intent } in metadata.
#   5. Re-inspect to refresh page count / dimensions.
def _maybe_chain_generate_previews(
    db,
    asset_id: str,
    chain: bool,
    render_box: list[float] | None,
    pre_allocated_job_id: str | None,
):
    """Server-side handoff from print_ready → generate_previews.

    The pre-allocated job_id is supplied by the API route so the client
    already knows which job to poll. We just enqueue the celery task
    against it. If anything fails here, mark that job as failed so the
    client doesn't poll forever.
    """
    if not chain or not pre_allocated_job_id:
        return
    # No direct import needed — enqueue() dispatches by name via the registry.
    try:
        task_id = enqueue("generate_previews", asset_id, pre_allocated_job_id, render_box, queue="thumbnails")
        job_repo.set_celery_task_id(db, pre_allocated_job_id, task_id)
    except Exception as exc:
        try:
            job_repo.mark_failed(db, pre_allocated_job_id, f"chain enqueue failed: {exc}")
        except Exception:
            pass


@shared_task(bind=True, queue="documents")
def print_ready(
    self,
    asset_id: str,
    job_id: str,
    intent: str = "relative_colorimetric",
    dest_profile: str = "fogra39",
    chain_generate_previews: bool = False,
    chain_render_box: list[float] | None = None,
    chain_job_id: str | None = None,
    dominant_orientation: str | None = None,
):
    db = _db()
    try:
        job_repo.mark_running(db, job_id)
        asset = asset_repo.get_asset(db, asset_id)
        if not asset:
            raise ValueError(f"Asset not found: {asset_id}")

        existing_meta = asset.get("metadata") or {}
        if existing_meta.get("print_ready_profile") == dest_profile and \
           existing_meta.get("print_ready_intent") == intent:
            result = {"skipped": True, "reason": "already_print_ready",
                      "dest_profile": dest_profile, "intent": intent}
            job_repo.mark_done(db, job_id, result)
            _maybe_chain_generate_previews(
                db, asset_id, chain_generate_previews, chain_render_box, chain_job_id,
            )
            return result

        prefix = _tenant_prefix(asset.get("source_storage_path"))
        with Workspace() as ws:
            src = _download_asset_pdf(db, asset_id, ws)
            src, fonts_fix = pdf_ops.ensure_fonts_embedded(src, ws.path("fonts-fixed.pdf"))
            out_pdf = ws.path("print-ready.pdf")
            # Note: we deliberately do NOT catch FileNotFoundError /
            # ValueError from to_print_ready_cmyk here. A missing ICC
            # profile is a server misconfiguration — silently skipping
            # used to mask the issue for weeks. Let it bubble so the job
            # is marked failed and the platform Workers UI surfaces it.
            # Fix: install profiles via scripts/install-icc-profiles.sh.
            stats = pdf_ops.to_print_ready_cmyk(
                src, out_pdf,
                dest_profile=dest_profile,
                intent=intent,
                preserve_black=True,
            )

            if dominant_orientation in ("portrait", "landscape"):
                oriented_pdf = ws.path("print-ready-oriented.pdf")
                orient_stats = pdf_ops.normalize_orientation(
                    out_pdf,
                    oriented_pdf,
                    dominant=dominant_orientation,
                )
                if not orient_stats.get("skipped"):
                    out_pdf = oriented_pdf
                stats = {
                    **stats,
                    "final_orientation": dominant_orientation,
                    "final_orientation_stats": orient_stats,
                }


            storage_path = unique_name(f"{prefix}derived/print-ready", ".pdf")
            storage.upload(out_pdf, storage_path, "application/pdf")

            derived_file_repo.create_file(
                db,
                asset_id=asset_id,
                job_id=job_id,
                kind="print_ready_pdf",
                storage_path=storage_path,
                media_type="application/pdf",
                metadata=stats,
            )

            info = pdf_ops.inspect(out_pdf)
            new_meta = {
                **existing_meta,
                "print_ready_profile": dest_profile,
                "print_ready_intent": intent,
            }
            if fonts_fix.get("mode") != "none":
                new_meta["fonts_fix"] = fonts_fix
            asset_repo.update_asset(db, asset_id, {
                "normalized_storage_path": storage_path,
                "page_count": info["page_count"],
                "width_pt": info["width_pt"],
                "height_pt": info["height_pt"],
                "boxes": info["boxes"],
                "metadata": new_meta,
            })

            result = {
                **stats,
                "storage_path": storage_path,
                "normalized_storage_path": storage_path,
                "page_count": info["page_count"],
            }
            job_repo.mark_done(db, job_id, result)
            _maybe_chain_generate_previews(
                db, asset_id, chain_generate_previews, chain_render_box, chain_job_id,
            )
            return result

    except Exception as exc:
        job_repo.mark_failed(db, job_id, traceback.format_exc())
        raise exc
    finally:
        db.close()


# ---------------------------------------------------------------------------
# One-shot product preparation (CMYK → orient → resize)
# ---------------------------------------------------------------------------
@shared_task(bind=True, queue="documents")
def prepare_for_product(
    self,
    asset_id: str,
    job_id: str,
    dominant_orientation: str | None = None,
    target_width_mm: float | None = None,
    target_height_mm: float | None = None,
    fit_mode: str = "fit",
    dest_profile: str | None = None,
    intent: str = "relative_colorimetric",
    respect_trim_box: bool = False,
    chain_generate_previews: bool = False,
    chain_render_box: list[float] | None = None,
    chain_job_id: str | None = None,
):
    """Perform CMYK conversion, orientation normalisation, and optional
    resize in one deterministic pipeline. The result is promoted to the
    asset's ``normalized_storage_path`` and all stale page renders are
    cleared so the next generate_previews job renders the final PDF.

    This replaces the fragile multi-job client-side sequencing that
    previously let Ghostscript revert pypdf page rotations.

    Idempotency: a signature of the prepare inputs is stamped onto the
    asset metadata. Re-running with the same inputs is a no-op (returns
    immediately without downloading or re-running Ghostscript).

    When ``chain_generate_previews`` is True and ``chain_job_id`` is set,
    the worker also writes the prepared PDF into the shared on-disk
    cache and enqueues generate_previews against ``chain_job_id`` so the
    light worker can read the PDF from local disk instead of S3.
    """
    db = _db()
    try:
        job_repo.mark_running(db, job_id)
        asset = asset_repo.get_asset(db, asset_id)
        if not asset:
            raise ValueError(f"Asset not found: {asset_id}")

        # ── Idempotency guard ─────────────────────────────────────
        # Build a stable signature of every input that would change the
        # output. If the asset's metadata records the exact same
        # signature from a previous successful run, skip the entire
        # pipeline (no download, no Ghostscript, no upload).
        prepare_sig = {
            "dominant_orientation": dominant_orientation,
            "target_width_mm": target_width_mm,
            "target_height_mm": target_height_mm,
            "fit_mode": fit_mode,
            "dest_profile": dest_profile,
            "intent": intent,
            "respect_trim_box": respect_trim_box,
            "trim_pipeline": 2,
            "fonts_pipeline": 1,
        }
        existing_meta = asset.get("metadata") or {}
        if existing_meta.get("prepare_for_product_sig") == prepare_sig:
            result = {
                "skipped": True,
                "reason": "already_prepared",
                "storage_path": asset.get("normalized_storage_path"),
                "normalized_storage_path": asset.get("normalized_storage_path"),
                "page_count": asset.get("page_count"),
                "width_pt": asset.get("width_pt"),
                "height_pt": asset.get("height_pt"),
            }
            job_repo.mark_done(db, job_id, result)
            # Still chain so the client gets its previews — generate_previews
            # will fall back to S3 since we didn't populate the cache on a
            # skip path.
            _maybe_chain_generate_previews(
                db, asset_id, chain_generate_previews, chain_render_box, chain_job_id,
            )
            return result

        prefix = _tenant_prefix(asset.get("source_storage_path"))
        with Workspace() as ws:
            timings: dict[str, int] = {}
            t0 = time.monotonic()
            src = _download_asset_pdf(db, asset_id, ws)
            timings['download_pdf'] = int((time.monotonic() - t0) * 1000)
            out_pdf = ws.path("prepared.pdf")

            t_prepare = time.monotonic()
            stats = pdf_ops.prepare_for_product(
                src, out_pdf,
                dominant_orientation=dominant_orientation,
                target_width_mm=target_width_mm,
                target_height_mm=target_height_mm,
                fit_mode=fit_mode,
                dest_profile=dest_profile,
                intent=intent,
                respect_trim_box=respect_trim_box,
            )
            timings['prepare_pdf'] = int((time.monotonic() - t_prepare) * 1000)

            storage_path = unique_name(f"{prefix}derived/prepared", ".pdf")
            t_upload = time.monotonic()
            storage.upload(out_pdf, storage_path, "application/pdf")
            timings['upload_pdf'] = int((time.monotonic() - t_upload) * 1000)

            derived_file_repo.create_file(
                db,
                asset_id=asset_id,
                job_id=job_id,
                kind="prepared_pdf",
                storage_path=storage_path,
                media_type="application/pdf",
                metadata=stats,
            )

            info = pdf_ops.inspect(out_pdf)

            # Update metadata to record what was done
            existing_meta = asset.get("metadata") or {}
            new_meta = {**existing_meta, "prepare_for_product_sig": prepare_sig}
            if (stats.get("fonts") or {}).get("mode", "none") != "none":
                new_meta["fonts_fix"] = stats["fonts"]
            if dest_profile:
                new_meta["print_ready_profile"] = dest_profile
                new_meta["print_ready_intent"] = intent

            asset_repo.update_asset(db, asset_id, {
                "normalized_storage_path": storage_path,
                "page_count": info["page_count"],
                "width_pt": info["width_pt"],
                "height_pt": info["height_pt"],
                "boxes": info["boxes"],
                "metadata": new_meta,
                "thumbnail_storage_path": None,
                "preview_storage_path": None,
            })
            removed = derived_file_repo.clear_page_renders(db, asset_id)

            # Populate the shared on-disk cache so the chained
            # generate_previews task (running on a different worker on
            # the same host) can skip the S3 download. Best-effort —
            # cache misses fall back to S3 transparently.
            t_cache = time.monotonic()
            cache_ok = cache_put(storage_path, out_pdf)
            timings['cache_put'] = int((time.monotonic() - t_cache) * 1000)

            result = {
                **stats,
                "storage_path": storage_path,
                "normalized_storage_path": storage_path,
                "page_count": info["page_count"],
                "width_pt": info["width_pt"],
                "height_pt": info["height_pt"],
                "cleared_page_renders": removed,
                "cache_put": cache_ok,
                "timings_ms": timings,
            }
            logger.info("prepare_for_product: asset=%s timings_ms=%s steps=%s cache_put=%s", asset_id, timings, stats.get('steps'), cache_ok)
            job_repo.mark_done(db, job_id, result)
            _maybe_chain_generate_previews(
                db, asset_id, chain_generate_previews, chain_render_box, chain_job_id,
            )
            return result

    except Exception as exc:
        job_repo.mark_failed(db, job_id, traceback.format_exc())
        # If the chain job was pre-allocated, mark it failed so the
        # client doesn't poll forever.
        if chain_generate_previews and chain_job_id:
            try:
                job_repo.mark_failed(db, chain_job_id, f"upstream prepare_for_product failed: {exc}")
            except Exception:
                pass
        raise exc
    finally:
        db.close()




@shared_task(bind=True, queue='documents')
def pad_pages_pdf(self, asset_id: str, job_id: str, multiple: int = 4):
    """Pad a PDF with blank pages so total count is divisible by `multiple`.

    Used for saddle-stitched booklets. Promotes the padded PDF to
    normalized_storage_path and updates the asset's page_count.
    """
    db = _db()
    try:
        with Workspace() as ws:
            src = _download_asset_pdf(db, asset_id, ws)
            prefix = _get_asset_prefix(db, asset_id)
            out = ws.path("padded.pdf")
            stats = pdf_ops.pad_pages(src, out, multiple)

            if stats["pages_added"] == 0:
                job_repo.mark_done(db, job_id, {**stats, "skipped": True})
                return {**stats, "skipped": True}

            storage_path = unique_name(f'{prefix}outputs', '.pdf')
            storage.upload(out, storage_path, 'application/pdf')

            asset_repo.update_asset(db, asset_id, {
                "normalized_storage_path": storage_path,
                "page_count": stats["final_page_count"],
            })

            derived_file_repo.create_file(
                db, asset_id=asset_id, job_id=job_id,
                kind="padded_pdf", storage_path=storage_path,
                media_type="application/pdf", metadata=stats,
            )

            result = {**stats, "storage_path": storage_path}
            job_repo.mark_done(db, job_id, result)
            return result

    except Exception as exc:
        job_repo.mark_failed(db, job_id, traceback.format_exc())
        raise exc
    finally:
        db.close()
