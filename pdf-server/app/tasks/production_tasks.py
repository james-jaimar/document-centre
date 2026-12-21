"""Production-pipeline celery tasks.

Three operator-facing artefacts, each fully resolved server-side from a
single `job_id` (no client-side composition):

- ``assemble_print_ready_for_job``  → merged, ordered PDF for the press
- ``assemble_imposed_sheet_for_job`` → press-sheet imposition
- ``render_job_ticket_for_job``     → 1-page A4 operator ticket

All three persist the resulting storage path back onto the matching
`order_jobs` column so the admin UI can open them immediately.
"""
from __future__ import annotations

import re
import io
import traceback
from datetime import datetime
from pathlib import Path

from celery import shared_task

from app.db.session import SessionLocal
from app.services.files import Workspace, unique_name
from app.services.jobs import job_repo
from app.services.pdf_ops import pdf_ops
from app.services.imposition_templates import load_imposition_template
from app.services.mirror_bleed import add_mirror_bleed, wants_mirror_bleed
from app.services.production_orchestrator import (
    JobBundle,
    load_job_bundle,
    write_artefact_path,
    write_job_field,
)
from app.services.storage import StorageService
from app.services.body_filler import make_body_filler

storage = StorageService()


def _db():
    return SessionLocal()


def _safe(value, fallback="—"):
    if value is None:
        return fallback
    s = str(value).strip()
    return s if s else fallback


# ---------------------------------------------------------------------------
# 1. Smart print-ready assembly
# ---------------------------------------------------------------------------
# Diff-driven: compare the customer-chosen spec (size, orientation, colour
# mode, print-to-edge) to what's already in their uploaded PDF(s) and only
# do the work that's actually needed. If nothing's needed and there's just
# one document, reuse the source path verbatim (no new bytes uploaded).
#
# Triggered on order payment via the `enqueue-print-ready` edge function;
# operators can also re-run manually from the production panel. Passing
# ``force=True`` bypasses the spec-hash cache.
@shared_task(bind=True, queue="documents")
def assemble_print_ready_for_job(self, job_id: str, pdf_job_id: str, force: bool = False):
    """Build the canonical print-ready PDF for a job, doing only the work needed."""
    db = _db()
    try:
        job_repo.mark_running(db, pdf_job_id)
        bundle = load_job_bundle(job_id)
        from app.services.font_check import require_font_signoffs
        require_font_signoffs((bundle.job.get("production_specs") or {}).get("font_checks") or [])

        # ── Photo-prints branch ─────────────────────────────────────────
        # Photo-prints jobs upload raw images (JPEG/PNG/etc.) instead of
        # PDFs and carry their assembly spec on configuration.photo_prints.
        # Handle them with a dedicated assembler that crops + paginates
        # one page per copy, then short-circuits the document pipeline.
        from app.services.photo_prints_assembly import (
            is_photo_prints_job,
            assemble_photo_prints,
        )
        if is_photo_prints_job(bundle):
            cfg_pp = (bundle.configuration or {}).get("photo_prints") if isinstance(bundle.configuration, dict) else None
            photo_spec_inputs = {
                "engine": "photo_prints",
                "print_size_slug": (cfg_pp or {}).get("print_size_slug"),
                "finish_slug": (cfg_pp or {}).get("finish_slug"),
                "border_slug": (cfg_pp or {}).get("border_slug"),
                "photos": [
                    {
                        "id": p.get("id"),
                        "src": p.get("original_storage_path"),
                        "rotation": p.get("rotation"),
                        "crop": p.get("croppedAreaPixels"),
                        "qty": p.get("quantity"),
                    }
                    for p in ((cfg_pp or {}).get("photos") or [])
                    if isinstance(p, dict)
                ],
                "photo_pipeline_version": 1,
            }
            photo_hash = pdf_ops.spec_hash(photo_spec_inputs)
            existing_hash = bundle.job.get("print_ready_spec_hash")
            existing_path = bundle.job.get("print_ready_pdf_path")
            if (not force) and existing_hash == photo_hash and existing_path:
                result = {
                    "storage_path": existing_path,
                    "reused_cache": True,
                    "spec_hash": photo_hash,
                }
                job_repo.mark_done(db, pdf_job_id, result)
                return result

            from datetime import datetime, timezone
            job_number = _safe(bundle.job.get("job_number"), pdf_job_id[:8])
            with Workspace() as ws:
                storage_path, report = assemble_photo_prints(bundle, ws, job_number)

            write_artefact_path(job_id, "print_ready_pdf_path", storage_path)
            write_job_field(job_id, "assembly_report", report)
            write_job_field(job_id, "print_ready_spec_hash", photo_hash)
            write_job_field(job_id, "print_ready_assembled_at", datetime.now(timezone.utc).isoformat())

            result = {
                "storage_path": storage_path,
                "reused_cache": False,
                "spec_hash": photo_hash,
                **report,
            }
            job_repo.mark_done(db, pdf_job_id, result)
            return result

        # ── Canvas-prints branch ────────────────────────────────────────
        # Canvas jobs upload raw images and configure per-canvas
        # size / wrap / edge finish. We render one CMYK PDF per canvas
        # (one canvas upload = one PDF) and store the ordered list on
        # order_jobs.print_ready_pdf_paths (with the first entry mirrored
        # to print_ready_pdf_path for backwards compatibility).
        from app.services.canvas_prints_assembly import (
            is_canvas_prints_job,
            assemble_canvas_prints,
        )
        if is_canvas_prints_job(bundle):
            cfg_cp = (bundle.configuration or {}).get("canvas_prints") if isinstance(bundle.configuration, dict) else None
            canvas_spec_inputs = {
                "engine": "canvas_prints",
                "canvases": [
                    {
                        "id": e.get("id"),
                        "src": e.get("original_storage_path"),
                        "size_slug": e.get("size_slug"),
                        "frontWidthMm": e.get("frontWidthMm"),
                        "frontHeightMm": e.get("frontHeightMm"),
                        "pageOrientation": e.get("pageOrientation"),
                        "wrapMm": e.get("wrapMm"),
                        "bleedMm": e.get("bleedMm"),
                        "wrapMode": e.get("wrapMode"),
                        "wrapColorHex": e.get("wrapColorHex"),
                        "rotation": e.get("rotation"),
                        "crop": e.get("croppedAreaPixels"),
                    }
                    for e in ((cfg_cp or {}).get("canvases") or [])
                    if isinstance(e, dict)
                ],
                "canvas_pipeline_version": 1,
            }
            canvas_hash = pdf_ops.spec_hash(canvas_spec_inputs)
            existing_hash = bundle.job.get("print_ready_spec_hash")
            existing_paths = bundle.job.get("print_ready_pdf_paths")
            if (not force) and existing_hash == canvas_hash and existing_paths:
                result = {
                    "storage_path": (existing_paths[0] if isinstance(existing_paths, list) and existing_paths else None),
                    "storage_paths": existing_paths,
                    "reused_cache": True,
                    "spec_hash": canvas_hash,
                }
                job_repo.mark_done(db, pdf_job_id, result)
                return result

            from datetime import datetime, timezone
            job_number = _safe(bundle.job.get("job_number"), pdf_job_id[:8])
            with Workspace() as ws:
                storage_paths, report = assemble_canvas_prints(bundle, ws, job_number)

            first_path = storage_paths[0]
            write_artefact_path(job_id, "print_ready_pdf_path", first_path)
            write_job_field(job_id, "print_ready_pdf_paths", storage_paths)
            write_job_field(job_id, "assembly_report", report)
            write_job_field(job_id, "print_ready_spec_hash", canvas_hash)
            write_job_field(job_id, "print_ready_assembled_at", datetime.now(timezone.utc).isoformat())

            result = {
                "storage_path": first_path,
                "storage_paths": storage_paths,
                "reused_cache": False,
                "spec_hash": canvas_hash,
                **report,
            }
            job_repo.mark_done(db, pdf_job_id, result)
            return result

        # ── Templated-artwork branch ────────────────────────────────────
        # The admin's base PDF is stamped with the customer's images and
        # text at full upload resolution — the browser proof is never used
        # for print.
        from app.services.templated_artwork_assembly import (
            is_templated_artwork_job,
            assemble_templated_artwork,
        )
        if is_templated_artwork_job(bundle):
            cfg_ta = (bundle.configuration or {}).get("templated_artwork") if isinstance(bundle.configuration, dict) else None
            ta_spec_inputs = {
                "engine": "templated_artwork",
                "template_id": (cfg_ta or {}).get("template_id"),
                "base_pdf_path": (cfg_ta or {}).get("base_pdf_path"),
                "trim_width_mm": (cfg_ta or {}).get("trim_width_mm"),
                "trim_height_mm": (cfg_ta or {}).get("trim_height_mm"),
                "placeholder_defs": (cfg_ta or {}).get("placeholder_defs"),
                "placeholders": (cfg_ta or {}).get("placeholders"),
                "templated_artwork_pipeline_version": 7,
            }
            ta_hash = pdf_ops.spec_hash(ta_spec_inputs)
            existing_hash = bundle.job.get("print_ready_spec_hash")
            existing_path = bundle.job.get("print_ready_pdf_path")
            if (not force) and existing_hash == ta_hash and existing_path:
                result = {
                    "storage_path": existing_path,
                    "reused_cache": True,
                    "spec_hash": ta_hash,
                }
                job_repo.mark_done(db, pdf_job_id, result)
                return result

            from datetime import datetime, timezone
            job_number = _safe(bundle.job.get("job_number"), pdf_job_id[:8])
            with Workspace() as ws:
                storage_path, report = assemble_templated_artwork(bundle, ws, job_number)

            write_artefact_path(job_id, "print_ready_pdf_path", storage_path)
            write_job_field(job_id, "assembly_report", report)
            write_job_field(job_id, "print_ready_spec_hash", ta_hash)
            write_job_field(job_id, "print_ready_assembled_at", datetime.now(timezone.utc).isoformat())

            result = {
                "storage_path": storage_path,
                "reused_cache": False,
                "spec_hash": ta_hash,
                **report,
            }
            colour_warnings = report.get("colour_warnings") or []
            if colour_warnings:
                result["warnings"] = list(colour_warnings)
                import logging as _logging

                _logging.getLogger(__name__).warning(
                    "templated_artwork colour warnings for job %s: %s",
                    job_id, colour_warnings,
                )
            job_repo.mark_done(db, pdf_job_id, result)
            return result



        if not bundle.asset_paths:
            cfg = bundle.configuration or {}
            src_item = cfg.get("source_order_item_id") if isinstance(cfg, dict) else None
            raise ValueError(
                "No source PDFs resolved for this job. Tried snapshot "
                "(merge_directives / source_assets), cart tables "
                "(order_items → documents → assets) and upload-path heuristic. "
                f"job_id={job_id}, source_order_item_id={src_item}"
            )


        target = bundle.target
        # Spec hash short-circuits repeat work.
        # Per-section colour/duplex flags feed the cache hash so existing
        # cached artefacts re-invalidate when the colour-mode fix is deployed
        # (or when a customer edits a section's is_color/is_duplex).
        snap_sections = (bundle.job.get("product_snapshot") or {}).get("sections") or []
        section_flags = [
            {
                "section_type": s.get("section_type"),
                "is_color": s.get("is_color"),
                "is_duplex": s.get("is_duplex"),
            }
            for s in snap_sections if isinstance(s, dict)
        ]
        spec_inputs = {
            "sources": [p for _, p in bundle.asset_paths],
            "target_w": target.width_mm,
            "target_h": target.height_mm,
            "orientation": target.orientation,
            "colour_mode": target.colour_mode,
            "duplex_mode": target.duplex_mode,
            "print_to_edge": target.print_to_edge,
            "bleed_mm": target.bleed_mm,
            # Include merge directives so simplex-cover blank insertion
            # invalidates the cached artefact when directives change.
            "merge_directives": (bundle.configuration or {}).get("merge_directives") if isinstance(bundle.configuration, dict) else None,
            "perfect_bound_cover": (bundle.configuration or {}).get("perfect_bound_cover") if isinstance(bundle.configuration, dict) else None,
            "section_flags": section_flags,
            # Bump to invalidate caches when the colour pipeline changes.
            # v6: per-section greyscale for mixed colour jobs + duplex_mode
            # wired into TargetSpec + orientation-transpose resize guard.
            "colour_pipeline_version": 6,
            "body_layout_version": 1,
            # v3: unbled guided panels mirror from the cut, not the placement frame.
            "perfect_bound_wrap_version": 3,
            "perfect_bound_body_press_version": 1,
        }

        new_hash = pdf_ops.spec_hash(spec_inputs)
        existing_hash = bundle.job.get("print_ready_spec_hash")
        existing_path = bundle.job.get("print_ready_pdf_path")
        if (not force) and existing_hash == new_hash and existing_path:
            result = {
                "storage_path": existing_path,
                "reused_cache": True,
                "spec_hash": new_hash,
            }
            job_repo.mark_done(db, pdf_job_id, result)
            return result

        warnings: list[str] = []
        steps: list[str] = []

        with Workspace() as ws:
            # ── Resolve source order ─────────────────────────────────────
            # If the order placed merge_directives, honour them so simplex
            # covers receive real blank pages in the merged output. Falls
            # back to plain document order when no directives are present.
            directives = []
            cfg = bundle.configuration or {}
            if isinstance(cfg, dict):
                raw = cfg.get("merge_directives") or []
                if isinstance(raw, list):
                    directives = raw

            files: list[Path] = []
            # Parallel array to `files`: which physical production component
            # each file belongs to. Heavyweight printed covers are printed on
            # a different stock than the body text, so they must leave the
            # press as their OWN print-ready PDF (and get their own
            # imposition). Key is a stable label, e.g. "body" or
            # "cover:300gsm silk".
            file_components: list[str] = []
            last_component = "body"
            section_used_any = False
            per_section_colour: list[dict] = []
            has_coloured_inserts = any(isinstance(d, dict) and d.get("kind") == "insert_page" and d.get("color", "white") != "white" for d in directives)

            def _component_key(d: dict) -> str:
                st = d.get("section_type") or ""
                if st not in ("front_cover", "back_cover"):
                    return "body"
                gsm = d.get("paper_weight_gsm")
                stock = d.get("paper_stock")
                if not gsm and not stock:
                    return "body"
                return f"cover:{stock or ''}{f' {gsm}gsm' if gsm else ''}".strip()

            def _add_file(p: Path, key: str) -> None:
                files.append(p)
                file_components.append(key)


            # Pre-greyscale a single source file (used for mixed-colour jobs
            # so colour sections stay colour and B&W sections get the full
            # verifier-gated grayscale ladder before merge).
            def _greyscale_file(idx: int, src_local: Path, label: str) -> Path:
                grey_local = ws.path(f"{idx:03d}-{label}-grey.pdf")
                pdf_ops.grayscale(src_local, grey_local)
                rep = getattr(pdf_ops, "last_grayscale_report", None)
                per_section_colour.append({"label": label, "report": rep})
                return grey_local

            if directives and bundle.section_paths:
                from pypdf import PdfWriter

                # Helper: build a blank one-page PDF sized to the target spec
                # (or A4 fallback in points: 1 mm = 2.83465 pt).
                def _make_blank(idx: int, color: str = "white") -> Path:
                    tw_mm = target.width_mm or 210.0
                    th_mm = target.height_mm or 297.0
                    w_pt = float(tw_mm) * 2.83464567
                    h_pt = float(th_mm) * 2.83464567
                    if target.orientation == "landscape" and w_pt < h_pt:
                        w_pt, h_pt = h_pt, w_pt
                    elif target.orientation == "portrait" and w_pt > h_pt:
                        w_pt, h_pt = h_pt, w_pt
                    out = ws.path(f"{idx:03d}-blank.pdf")
                    return make_body_filler(out, w_pt / 2.83464567, h_pt / 2.83464567, color)

                downloaded: dict[str, Path] = {}
                sliced_cache: dict[tuple[str, int, int], Path] = {}

                def _slice_pdf(idx: int, src: Path, start0: int, end0: int, label: str) -> Path:
                    """Extract pages [start0..end0] (0-indexed inclusive) into a new PDF."""
                    from pypdf import PdfReader as _R, PdfWriter as _W
                    out = ws.path(f"{idx:03d}-{label}-p{start0}-{end0}.pdf")
                    reader = _R(str(src))
                    writer = _W()
                    for p in range(start0, end0 + 1):
                        writer.add_page(reader.pages[p])
                    with open(out, "wb") as f:
                        writer.write(f)
                    return out

                # For "mixed" colour jobs we want to greyscale only the
                # sections flagged is_color=False; the rest stay colour.
                # For whole-doc "bw" jobs we let the downstream step handle
                # greyscale (single pass over the merged file).
                mixed_colour = target.colour_mode == "mixed" or (target.colour_mode == "bw" and has_coloured_inserts)

                for idx, d in enumerate(directives):
                    if not isinstance(d, dict):
                        continue
                    kind = d.get("kind")
                    if kind == "section":
                        sid = d.get("section_id")
                        resolved = bundle.section_paths.get(sid) if sid else None
                        if not resolved:
                            if d.get("layout_explicit"):
                                raise ValueError(f"Missing source for explicit body section {sid}")
                            continue
                        fname, path = resolved
                        # Download once per source path (covers reused assets).
                        if path in downloaded:
                            local = downloaded[path]
                        else:
                            local = ws.path(f"{idx:03d}-{Path(fname).stem}.pdf")
                            storage.download(path, local)
                            downloaded[path] = local

                        # ── Slice by page_range if the directive scopes a
                        # subset of the source PDF. Many products (business
                        # cards, double-sided flyers, brochure folds, split
                        # covers) assign multiple sections to the SAME source
                        # file with different ranges. Without slicing the
                        # merge would repeat the entire file once per section.
                        try:
                            from pypdf import PdfReader as _R
                            full_pc = len(_R(str(local)).pages)
                        except Exception:
                            full_pc = d.get("page_count") or 0

                        rs = d.get("page_range_start")
                        re_ = d.get("page_range_end")
                        section_file = local
                        if (
                            full_pc
                            and isinstance(rs, int)
                            and isinstance(re_, int)
                        ):
                            s_clamped = max(0, min(rs, full_pc - 1))
                            e_clamped = max(s_clamped, min(re_, full_pc - 1))
                            if (s_clamped, e_clamped) != (0, full_pc - 1):
                                key = (path, s_clamped, e_clamped)
                                if key in sliced_cache:
                                    section_file = sliced_cache[key]
                                else:
                                    label = (d.get("section_type") or "section").replace(" ", "_")
                                    try:
                                        section_file = _slice_pdf(idx, local, s_clamped, e_clamped, label)
                                        sliced_cache[key] = section_file
                                        steps.append(f"slice:{label}:{s_clamped}-{e_clamped}")
                                    except Exception as ex:
                                        if d.get("layout_explicit"):
                                            raise ValueError(f"Cannot slice explicit body pages {s_clamped}-{e_clamped}") from ex
                                        warnings.append(
                                            f"slice failed for {label} ({s_clamped}-{e_clamped}): {ex}"
                                        )
                                        section_file = local

                        section_is_color = d.get("is_color")
                        # Per-section greyscale (mixed jobs only). If the
                        # directive doesn't carry the flag (older snapshot),
                        # leave the file colour and let the whole-doc step
                        # decide based on TargetSpec.
                        if mixed_colour and section_is_color is False:
                            label = (d.get("section_type") or "section").replace(" ", "_")
                            section_file = _greyscale_file(idx, section_file, label)
                            steps.append(f"greyscale_section:{label}")

                        comp_key = _component_key(d)
                        last_component = comp_key
                        _add_file(section_file, comp_key)

                        # Simplex section with odd page count → insert real
                        # blank back page so the press doesn't print on the
                        # back of the next section. Covers already handled
                        # at snapshot time via blank_page directives.
                        if d.get("is_duplex") is False and not d.get("layout_explicit"):
                            section_type = d.get("section_type") or ""
                            if section_type not in ("front_cover", "back_cover"):
                                try:
                                    from pypdf import PdfReader as _R
                                    pc = len(_R(str(section_file)).pages)
                                except Exception:
                                    pc = d.get("page_count") or 0
                                if pc and pc % 2 == 1:
                                    _add_file(_make_blank(idx), comp_key)
                                    steps.append(f"blank:simplex_back:{section_type or 'section'}")

                        section_used_any = True
                    elif kind == "blank_page":
                        _add_file(_make_blank(idx), last_component)
                        steps.append(f"blank:{d.get('reason') or 'unknown'}")
                    elif kind == "insert_page":
                        # Two consecutive directives are the two faces of a real insert sheet.
                        _add_file(_make_blank(idx, d.get("color") or "white"), "body")
                        steps.append(f"insert:{d.get('color') or 'white'}")

            if not section_used_any:
                # ── Fallback: download all sources in document order ─────
                files = []
                file_components = []
                for idx, (fname, path) in enumerate(bundle.asset_paths):
                    local = ws.path(f"{idx:03d}-{Path(fname).stem}.pdf")
                    storage.download(path, local)
                    _add_file(local, "body")


            if not files:
                raise ValueError("No source files resolved from merge directives or asset paths.")

            # Distinct production components, in first-appearance order.
            # Single-component jobs behave exactly as before; multi-component
            # jobs (printed heavyweight cover + body text) emit one
            # print-ready PDF each so the press can run them on their own
            # stock with their own imposition.
            ordered_components: list[str] = []
            for k in file_components:
                if k not in ordered_components:
                    ordered_components.append(k)
            multi = len(ordered_components) > 1

            job_number = _safe(bundle.job.get("job_number"), pdf_job_id[:8])
            storage_paths: list[str] = []
            components_report: list[dict] = []
            actual_size = None
            colour_check: dict | None = None
            reused_source = False

            for ci, comp in enumerate(ordered_components):
                group = [f for f, k in zip(files, file_components) if k == comp]
                if not group:
                    continue
                tag = comp.replace(":", "-").replace(" ", "_").replace("/", "-")
                comp_steps: list[str] = []

                # ── Step 1: merge (only when >1 doc) ────────────────────
                if len(group) > 1:
                    merged = ws.path(f"merged-{ci}.pdf")
                    pdf_ops.merge(group, merged)
                    current = merged
                    comp_steps.append(f"merge:{len(group)}")
                else:
                    current = group[0]

                # ── Step 2: detect what work the spec actually requires ─
                comp_size = pdf_ops.page_trim_size_mm(current)
                if ci == 0:
                    actual_size = comp_size
                needs_resize = False
                if target.width_mm and target.height_mm and comp_size:
                    aw, ah = comp_size
                    tw, th = target.width_mm, target.height_mm
                    # Tolerance: 2mm in either dimension
                    if abs(aw - tw) > 2 or abs(ah - th) > 2:
                        needs_resize = True
                    # Orientation mismatch: target is portrait but page is
                    # landscape (or vice-versa) even when dimensions transpose
                    # to the same paper — force a resize so resize_pages can
                    # rotate to the dominant orientation.
                    elif target.orientation:
                        page_is_landscape = aw > ah
                        target_is_landscape = target.orientation == "landscape"
                        if page_is_landscape != target_is_landscape:
                            needs_resize = True

                needs_bleed = target.print_to_edge and not pdf_ops.detect_bleed(current)
                # Whole-doc greyscale only when *every* printable section is B&W.
                # Mixed jobs are handled per-file above the merge.
                needs_greyscale = target.colour_mode == "bw" and not has_coloured_inserts
                # Perfect-bound body: every page is rebuilt onto one press sheet
                # (trim + kept 3 mm bleed + crop marks) after greyscale below.
                pb_body = comp == "body" and bool((bundle.configuration or {}).get("perfect_bound_cover") if isinstance(bundle.configuration, dict) else False)
                if pb_body and target.width_mm and target.height_mm:
                    needs_resize = False
                    needs_bleed = False

                # ── Step 3: resize / re-orient ──────────────────────────
                if needs_resize and target.width_mm and target.height_mm:
                    resized = ws.path(f"resized-{ci}.pdf")
                    # Honour TrimBox when the merged source has real bleed —
                    # otherwise the customer-uploaded crop marks get scaled
                    # into the finished artwork.
                    source_has_trim = pdf_ops.detect_bleed(current)
                    # Bleed-carrying sources are trimmed to the bleed box
                    # (max 3 mm) and rebuilt at the exact target trim with a
                    # fixed 3 mm bleed (e.g. A4 → 210×297 trim / 216×303
                    # media). Sources without bleed just scale proportionally.
                    out_bleed_mm = (
                        min(float(target.bleed_mm or 3.0), 3.0) if source_has_trim else None
                    )
                    pdf_ops.resize_pages(
                        current, resized,
                        width_mm=target.width_mm,
                        height_mm=target.height_mm,
                        fit_mode="fit",
                        dominant_orientation=target.orientation,
                        respect_trim_box=source_has_trim,
                        target_bleed_mm=out_bleed_mm,
                    )
                    current = resized
                    step = f"resize:{target.width_mm:.0f}x{target.height_mm:.0f}"
                    if out_bleed_mm:
                        step += f"+{out_bleed_mm:.0f}mm bleed"
                    comp_steps.append(step)

                # ── Step 4: expand for bleed (only if missing) ──────────
                if needs_bleed:
                    bled = ws.path(f"bled-{ci}.pdf")
                    pdf_ops.expand_for_bleed(current, bled, bleed_mm=target.bleed_mm)
                    current = bled
                    comp_steps.append(f"bleed:{target.bleed_mm}mm")
                    warnings.append(
                        "Bleed was auto-fabricated by scaling content up — edge content may clip."
                    )

                # ── Step 5: greyscale (whole-doc B&W jobs) ──────────────
                if needs_greyscale:
                    grey = ws.path(f"grey-{ci}.pdf")
                    pdf_ops.grayscale(current, grey)
                    current = grey
                    comp_steps.append("greyscale")
                    # grayscale() runs the verifier-gated ladder and stashes its
                    # report (winning strategy + per-attempt metrics) on the
                    # PdfOps instance. Surface that to the operator.
                    comp_colour = getattr(pdf_ops, "last_grayscale_report", None)
                    if comp_colour is None:
                        try:
                            comp_colour = {
                                "black_text_check": pdf_ops.verify_pure_black_text(grey),
                                "colour_leak_check": pdf_ops.verify_no_colour_leak(grey),
                            }
                        except Exception as exc:
                            comp_colour = {"checked": False, "reason": f"verify_raised: {exc}"}
                    colour_check = comp_colour
                elif per_section_colour:
                    # Mixed-colour job: report per-section greyscale outcomes.
                    colour_check = {"mode": "mixed", "sections": per_section_colour}

                if pb_body and target.width_mm and target.height_mm:
                    from app.services.body_press_marks import add_body_press_marks
                    marked = ws.path(f"press-{ci}.pdf")
                    add_body_press_marks(current, marked, float(target.width_mm), float(target.height_mm), 3.0)
                    current = marked
                    comp_steps.append("press:3mm bleed+crop marks")

                # ── Fonts: nothing leaves for print with a font that is not
                # embedded. Files prepared at upload already comply; this
                # catches older uploads and anything that skipped that step.
                current, fonts_fix = pdf_ops.ensure_fonts_embedded(current, ws.path(f"fonts-{ci}.pdf"))
                if fonts_fix.get("mode") in ("embedded", "outlined"):
                    comp_steps.append(f"fonts:{fonts_fix['mode']}")
                steps.extend(f"{comp}/{s}" if multi else s for s in comp_steps)

                # ── Decide where the result lives ───────────────────────
                if (not multi) and (not comp_steps) and not steps and len(group) == 1:
                    # Nothing changed — reuse the uploaded path verbatim, no upload.
                    comp_path = bundle.asset_paths[0][1]
                    reused_source = True
                else:
                    suffix = f"-{tag}" if multi else ""
                    comp_path = unique_name(
                        f"production/print-ready/{job_number}{suffix}", ".pdf"
                    )
                    storage.upload(current, comp_path, "application/pdf")

                storage_paths.append(comp_path)
                components_report.append({
                    "component": comp,
                    "label": "Body" if comp == "body" else comp.split(":", 1)[-1].strip() + " cover",
                    "storage_path": comp_path,
                    "file_count": len(group),
                    "steps": comp_steps,
                    "fonts": fonts_fix,
                })

            from app.services.perfect_bound_assembly import assemble_perfect_bound_cover
            cover_result = assemble_perfect_bound_cover(bundle, ws, storage)
            if cover_result:
                cover_file, cover_report = cover_result
                cover_file, cover_fonts = pdf_ops.ensure_fonts_embedded(cover_file, ws.path("cover-fonts.pdf"))
                cover_report["fonts"] = cover_fonts
                cover_path = unique_name(f"production/print-ready/{job_number}-perfect-bound-wrap", ".pdf")
                storage.upload(cover_file, cover_path, "application/pdf")
                storage_paths.append(cover_path)
                warnings.extend(cover_report.get("warnings", []))
                components_report.append({"component": "cover:perfect-bound", "label": "Perfect bound cover wrap", "storage_path": cover_path, "file_count": 1, "steps": ["perfect-bound-wrap"], **cover_report})
                steps.append("perfect-bound-wrap")

            storage_path = storage_paths[0]


        # ── Persist artefact + report ───────────────────────────────────
        from datetime import datetime, timezone
        report = {
            "reused_source": reused_source,
            "reused_cache": False,
            "steps": steps,
            "warnings": warnings,
            "source_count": len(bundle.asset_paths),
            "target": {
                "width_mm": target.width_mm,
                "height_mm": target.height_mm,
                "orientation": target.orientation,
                "colour_mode": target.colour_mode,
                "duplex_mode": target.duplex_mode,
                "print_to_edge": target.print_to_edge,
                "bleed_mm": target.bleed_mm,
            },

            "detected_size_mm": list(actual_size) if actual_size else None,
            "colour_check": colour_check,
            "components": components_report,
        }
        write_artefact_path(job_id, "print_ready_pdf_path", storage_path)
        write_job_field(job_id, "print_ready_pdf_paths", storage_paths)
        write_job_field(job_id, "assembly_report", report)
        write_job_field(job_id, "print_ready_spec_hash", new_hash)
        write_job_field(job_id, "print_ready_assembled_at", datetime.now(timezone.utc).isoformat())

        result = {
            "storage_path": storage_path,
            "storage_paths": storage_paths,
            **report,
            "spec_hash": new_hash,
        }

        job_repo.mark_done(db, pdf_job_id, result)
        return result
    except Exception as exc:
        job_repo.mark_failed(db, pdf_job_id, traceback.format_exc())
        raise exc
    finally:
        db.close()


# ---------------------------------------------------------------------------
# 2. Imposition
# ---------------------------------------------------------------------------
def _imposition_strategy(bundle: JobBundle) -> str:
    """Pick imposition strategy from the product snapshot.

    Returns one of: "nup", "booklet", "none".
    Honours `production_specs.imposition_strategy` override when admins set it.
    """
    job = bundle.job
    override = (job.get("production_specs") or {}).get("imposition_strategy")
    if override in {"nup", "booklet", "none"}:
        return override

    snap = job.get("product_snapshot") or {}
    family = (snap.get("family") or job.get("product_category") or "").lower()
    binding = (snap.get("binding") or "").lower()

    if "saddle" in binding or "stitch" in binding:
        return "booklet"
    if any(k in family for k in ("flyer", "postcard", "card", "leaflet", "loose")):
        return "nup"
    return "none"


def _press_sheet_size_mm(bundle: JobBundle) -> tuple[float, float]:
    """Default press sheet — SRA3. Tenant override via production_specs.press_sheet."""
    spec = (bundle.job.get("production_specs") or {}).get("press_sheet")
    if isinstance(spec, dict) and spec.get("width_mm") and spec.get("height_mm"):
        return float(spec["width_mm"]), float(spec["height_mm"])
    return 320.0, 450.0  # SRA3


def _component_tag(component: str) -> str:
    """Filename-safe token for a production component key."""
    tag = re.sub(r"[^A-Za-z0-9._-]+", "-", str(component)).strip("-")
    return tag or "component"


def _is_primary_component(bundle: JobBundle, component: str | None) -> bool:
    """True when `component` is the first component of the job (the one whose
    print-ready PDF is mirrored into `print_ready_pdf_path`)."""
    comps = (bundle.job.get("assembly_report") or {}).get("components") or []
    if not comps:
        return True
    return comps[0].get("component") == component


def _resolve_component(bundle: JobBundle, component: str | None) -> tuple[str | None, dict | None]:
    """Return (source print-ready path, component report) for `component`.

    Falls back to the job-level print-ready PDF when no component is given
    (single-component jobs) or when the component cannot be matched.
    """
    report = bundle.job.get("assembly_report") or {}
    comps = report.get("components") or []
    if component:
        for c in comps:
            if c.get("component") == component or c.get("label") == component:
                return c.get("storage_path"), c
    return bundle.job.get("print_ready_pdf_path"), None


def _record_imposed_component(job_id: str, bundle: JobBundle, component: str | None,
                              comp_report: dict | None, storage_path: str,
                              template_id, n_up, auto_bleed: dict | None = None) -> None:
    """Upsert the imposed sheet for one component into `imposed_components`."""
    from datetime import datetime, timezone

    key = component or "body"
    existing = bundle.job.get("imposed_components")
    rows = [r for r in (existing or []) if isinstance(r, dict) and r.get("component") != key]
    rows.append({
        "component": key,
        "label": (comp_report or {}).get("label") or key,
        "template_id": str(template_id) if template_id else None,
        "storage_path": storage_path,
        "n_up": n_up,
        "auto_bleed": auto_bleed,
        "imposed_at": datetime.now(timezone.utc).isoformat(),
    })
    write_job_field(job_id, "imposed_components", rows)


def _mirror_bleed_for_imposition(
    ws, src: Path, *, auto_mirror: bool, has_bleed: bool, bleed_mm: float,
    assume_untrimmed_has_bleed: bool = False,
    expected_trim_mm: tuple[float, float] | None = None,
) -> tuple[Path, dict | None]:
    """Give artwork without bleed a mirrored bleed, for this press sheet only.

    Runs only when the layout has room for bleed (an oversized sheet); a cut
    sheet printed at its own size is returned untouched. The print-ready PDF
    and the customer's upload are never modified. A failure here never blocks
    imposition — the sheet is built from the artwork as supplied and the
    reason is reported to the operator.
    """
    if not wants_mirror_bleed(auto_mirror=auto_mirror, has_bleed=has_bleed, bleed_mm=bleed_mm):
        return src, None
    try:
        out = ws.path("source-mirror-bleed.pdf")
        report = add_mirror_bleed(
            src, out, bleed_mm=bleed_mm,
            assume_untrimmed_has_bleed=assume_untrimmed_has_bleed,
            expected_trim_mm=expected_trim_mm,
        )
        return (out if report.get("applied") else src), report
    except Exception as exc:  # noqa: BLE001 — never block the press sheet
        return src, {"applied": False, "mode": "mirror", "bleed_mm": float(bleed_mm),
                     "error": str(exc)[:300]}


@shared_task(bind=True, queue="imposition")
def assemble_imposed_sheet_for_job(self, job_id: str, pdf_job_id: str, component: str | None = None):
    db = _db()
    try:
        job_repo.mark_running(db, pdf_job_id)
        bundle = load_job_bundle(job_id)

        source_path, comp_report = _resolve_component(bundle, component)
        if not source_path:
            raise ValueError("Print-ready PDF must be assembled before imposition.")

        template_id = bundle.job.get("imposition_template_id")
        if component:
            by_comp = bundle.job.get("imposition_templates_by_component") or {}
            template_id = by_comp.get(component) or template_id

        with Workspace() as ws:
            src = ws.path("source.pdf")
            storage.download(source_path, src)
            out_pdf = ws.path("imposed.pdf")

            # ---------- Template-driven imposition (preferred) ----------
            if template_id:
                template = load_imposition_template(str(template_id), ws.path("template"))
                tpl_bleed_mm = float(getattr(template, "bleed_mm", 3.0) or 0.0)
                src, auto_bleed = _mirror_bleed_for_imposition(
                    ws, src,
                    auto_mirror=template.auto_mirror_bleed,
                    has_bleed=template.has_bleed,
                    bleed_mm=tpl_bleed_mm,
                    # A template with a fallback trim inset declares that pages
                    # without a TrimBox already include that much bleed.
                    assume_untrimmed_has_bleed=template.fallback_trim_inset_mm > 0,
                )

                if template.kind == "template_pdf":
                    sheets = pdf_ops.impose_with_template(
                        source_pdf=src,
                        template_pdf=template.local_pdf,
                        slots=template.slots,
                        n_up=template.n_up,
                        out_pdf=out_pdf,
                        bleed_mm=getattr(template, "bleed_mm", 3.0) or 0.0,
                    )

                    extra = {"sheets": sheets}
                elif template.kind == "parametric_nup":
                    sheets = pdf_ops.impose_nup_trimbox(
                        src, out_pdf,
                        columns=template.columns,
                        rows=template.rows,
                        sheet_width_mm=template.output_width_mm,
                        sheet_height_mm=template.output_height_mm,
                        bleed_mm=template.bleed_mm,
                        gutter_mm=template.gutter_mm,
                        crop_mark_offset_mm=template.crop_mark_offset_mm,
                        crop_mark_length_mm=template.crop_mark_length_mm,
                        show_crop_marks=template.has_crop_marks,
                        show_registration=template.show_registration,
                        fallback_trim_inset_mm=template.fallback_trim_inset_mm,
                    )
                    extra = {"stats": sheets}
                elif template.kind == "parametric_booklet":
                    sheets = pdf_ops.booklet_saddle_stitch(
                        src, out_pdf,
                        sheet_width_mm=template.output_width_mm,
                        sheet_height_mm=template.output_height_mm,
                        bleed_mm=template.bleed_mm,
                        creep_per_sheet_mm=template.creep_per_sheet_mm,
                    )
                    extra = {"stats": sheets}
                else:
                    raise ValueError(f"Unknown template kind: {template.kind}")

                job_number = _safe(bundle.job.get("job_number"), pdf_job_id[:8])
                suffix = f"-{_component_tag(component)}" if component else ""
                storage_path = unique_name(f"production/imposed/{job_number}{suffix}", ".pdf")
                storage.upload(out_pdf, storage_path, "application/pdf")

                _record_imposed_component(
                    job_id, bundle, component, comp_report, storage_path,
                    template_id, template.n_up, auto_bleed,
                )
                if not component or _is_primary_component(bundle, component):
                    write_artefact_path(job_id, "imposed_pdf_path", storage_path)
                write_job_field(job_id, "imposition_n_up", template.n_up)

                result = {
                    "storage_path": storage_path,
                    "strategy": template.kind,
                    "component": component,
                    "template_id": str(template_id),
                    "template_name": template.name,
                    "n_up": template.n_up,
                    "auto_bleed": auto_bleed,
                    **extra,
                }
                job_repo.mark_done(db, pdf_job_id, result)
                return result

            # ---------- Legacy product-aware fallback ----------
            strategy = _imposition_strategy(bundle)
            if strategy == "none":
                # No-op imposition: copy the print-ready PDF into the imposed slot
                # so the workflow stays consistent for operators.
                _record_imposed_component(
                    job_id, bundle, component, comp_report, source_path, None, 1
                )
                if not component or _is_primary_component(bundle, component):
                    write_artefact_path(job_id, "imposed_pdf_path", source_path)
                result = {
                    "storage_path": source_path,
                    "strategy": "none",
                    "component": component,
                    "note": "1-up",
                }
                job_repo.mark_done(db, pdf_job_id, result)
                return result

            sheet_w, sheet_h = _press_sheet_size_mm(bundle)
            spec = bundle.job.get("production_specs") or {}
            bleed_mm = float(spec.get("bleed_mm") or 3.0)
            gutter_mm = float(spec.get("gutter_mm") or 0.0)
            creep_mm = float(spec.get("creep_per_sheet_mm") or 0.0)

            # The built-in n-up layout treats a page without a TrimBox as
            # already holding bleed, unless it is exactly the finished size.
            snap = bundle.job.get("product_snapshot") or {}
            finished = None
            if strategy == "nup" and snap.get("width_mm") and snap.get("height_mm"):
                finished = (float(snap["width_mm"]), float(snap["height_mm"]))
            src, auto_bleed = _mirror_bleed_for_imposition(
                ws, src, auto_mirror=True, has_bleed=True, bleed_mm=bleed_mm,
                assume_untrimmed_has_bleed=(strategy == "nup" and finished is None),
                expected_trim_mm=finished,
            )

            if strategy == "booklet":
                stats = pdf_ops.booklet_saddle_stitch(
                    src, out_pdf,
                    sheet_width_mm=sheet_w,
                    sheet_height_mm=sheet_h,
                    bleed_mm=bleed_mm,
                    creep_per_sheet_mm=creep_mm,
                )
            else:
                # n-up: figure out columns/rows from finished size vs sheet size
                snap = bundle.job.get("product_snapshot") or {}
                fw = float(snap.get("width_mm") or 100)
                fh = float(snap.get("height_mm") or 150)
                pitch_w = fw + gutter_mm
                pitch_h = fh + gutter_mm
                cols = max(1, int((sheet_w - 2 * bleed_mm + gutter_mm) // pitch_w))
                rows = max(1, int((sheet_h - 2 * bleed_mm + gutter_mm) // pitch_h))
                stats = pdf_ops.impose_nup_trimbox(
                    src, out_pdf,
                    columns=cols, rows=rows,
                    sheet_width_mm=sheet_w, sheet_height_mm=sheet_h,
                    bleed_mm=bleed_mm,
                    gutter_mm=gutter_mm,
                    fallback_trim_inset_mm=bleed_mm,
                )

            job_number = _safe(bundle.job.get("job_number"), pdf_job_id[:8])
            suffix = f"-{_component_tag(component)}" if component else ""
            storage_path = unique_name(f"production/imposed/{job_number}{suffix}", ".pdf")
            storage.upload(out_pdf, storage_path, "application/pdf")

        _record_imposed_component(
            job_id, bundle, component, comp_report, storage_path, None, None, auto_bleed
        )
        if not component or _is_primary_component(bundle, component):
            write_artefact_path(job_id, "imposed_pdf_path", storage_path)
        result = {
            "storage_path": storage_path,
            "strategy": strategy,
            "component": component,
            "sheet_mm": [sheet_w, sheet_h],
            "auto_bleed": auto_bleed,
            "stats": stats,
        }
        job_repo.mark_done(db, pdf_job_id, result)
        return result
    except Exception as exc:
        job_repo.mark_failed(db, pdf_job_id, traceback.format_exc())
        raise exc
    finally:
        db.close()


# ---------------------------------------------------------------------------
# 3. Job ticket
# ---------------------------------------------------------------------------
def _hex_to_rl_color(hex_str: str | None, fallback="#1e293b"):
    """Convert '#RRGGBB' (or shorthand) to a reportlab HexColor; fall back on error."""
    from reportlab.lib import colors
    try:
        s = (hex_str or "").strip()
        if not s:
            return colors.HexColor(fallback)
        if not s.startswith("#"):
            s = "#" + s
        if len(s) == 4:  # #abc → #aabbcc
            s = "#" + "".join(c * 2 for c in s[1:])
        return colors.HexColor(s)
    except Exception:
        return colors.HexColor(fallback)


def _format_money(amount, currency="ZAR"):
    try:
        a = float(amount)
    except Exception:
        return "—"
    sym = "R" if (currency or "").upper() == "ZAR" else (currency or "")
    return f"{sym} {a:,.2f}"


def _format_filesize(n):
    try:
        n = float(n)
    except Exception:
        return "—"
    for unit in ["B", "KB", "MB", "GB"]:
        if n < 1024:
            return f"{n:.1f} {unit}" if unit != "B" else f"{int(n)} B"
        n /= 1024
    return f"{n:.1f} TB"


def _fetch_logo_image(url: str | None, max_height_mm: float = 16.0):
    """Download a tenant logo and return a reportlab Image, or None."""
    if not url:
        return None
    try:
        import httpx
        from reportlab.platypus import Image as RLImage
        from reportlab.lib.units import mm
        r = httpx.get(url, timeout=5.0, follow_redirects=True)
        r.raise_for_status()
        buf = io.BytesIO(r.content)
        img = RLImage(buf)
        # Scale to fixed height, preserve aspect.
        iw, ih = img.imageWidth, img.imageHeight
        if ih > 0:
            scale = (max_height_mm * mm) / ih
            img.drawHeight = max_height_mm * mm
            img.drawWidth = iw * scale
        return img
    except Exception:
        return None


def _render_ticket_pdf(bundle: JobBundle, dest: Path) -> None:
    """Render a 1-page A4 operator job ticket.

    Layout goals:
      - Clean white header with the tenant logo in a white box so red/dark logos
        stay legible regardless of brand colour.
      - Brand colour used only as a thin accent rule and for small section labels.
      - No pricing — this is a work ticket, not an invoice.
      - Mirror the admin Job Details panel: status badges, quantity, the full
        `configuration.summary` + `configuration.sections[]` block, and the
        source-files list (with `bundle.asset_paths` fallback).
      - Writable production fields: Due, Operator, Started, Completed, QC, Notes.
    """
    from app.services.ticket_details import ticket_sections, ticket_order_details
    from xml.sax.saxutils import escape
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.platypus import (
        SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, Image as RLImage,
    )

    job = bundle.job
    snap = job.get("product_snapshot") or {}
    cfg = job.get("configuration") or {}
    order = bundle.order or {}
    branch = bundle.branch or {}
    branding = bundle.branding or {}
    customer = bundle.customer or {}
    delivery = bundle.delivery_address or {}
    order_details = ticket_order_details(order, customer, delivery)

    brand_hex = branding.get("primary_color") or "#1e293b"
    brand = _hex_to_rl_color(brand_hex, "#1e293b")
    ink = colors.HexColor("#0f172a")
    muted = colors.HexColor("#64748b")
    rule = colors.HexColor("#e2e8f0")
    panel_bg = colors.HexColor("#f8fafc")

    styles = getSampleStyleSheet()
    h_title = ParagraphStyle("tk_title", parent=styles["Heading1"], fontSize=20, leading=22, textColor=ink, spaceAfter=0)
    h_sub = ParagraphStyle("tk_sub", parent=styles["BodyText"], fontSize=9, leading=11, textColor=muted)
    h_section = ParagraphStyle("tk_section", parent=styles["BodyText"], fontSize=8, leading=10,
                               textColor=brand, fontName="Helvetica-Bold", spaceAfter=3)
    body = ParagraphStyle("tk_body", parent=styles["BodyText"], fontSize=9, leading=11.5, textColor=ink)
    body_b = ParagraphStyle("tk_body_b", parent=body, fontName="Helvetica-Bold")
    body_mute = ParagraphStyle("tk_body_mute", parent=body, textColor=muted)
    small = ParagraphStyle("tk_small", parent=styles["BodyText"], fontSize=7.5, leading=9, textColor=muted)
    branch_name_s = ParagraphStyle("tk_branch", parent=body_b, fontSize=11, leading=13, textColor=ink)

    flow = []

    # ------------------------------------------------------------------
    # 1. Header — white background, logo in a white box, brand accent rule
    # ------------------------------------------------------------------
    branch_name = _safe(
        branch.get("trading_name") or branch.get("name") or (bundle.tenant or {}).get("name"),
        "Branch",
    )
    branch_addr = ", ".join([p for p in [
        branch.get("address"), branch.get("city"), branch.get("province"), branch.get("postal_code"),
    ] if p])
    branch_contact_bits = [p for p in [branch.get("phone"), branch.get("email")] if p]
    branch_contact = "  ·  ".join(branch_contact_bits)

    logo = _fetch_logo_image(branding.get("logo_url"), max_height_mm=14.0)
    logo_cell = logo or Paragraph("", body)

    branch_block = [
        [Paragraph(branch_name, branch_name_s)],
    ]
    if branch_addr:
        branch_block.append([Paragraph(branch_addr, h_sub)])
    if branch_contact:
        branch_block.append([Paragraph(branch_contact, h_sub)])
    branch_tbl = Table(branch_block, colWidths=[110 * mm])
    branch_tbl.setStyle(TableStyle([
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 0),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 1),
    ]))

    job_ticket_lbl = Paragraph(
        f"<font color='#64748b' size='8'>JOB TICKET</font><br/>"
        f"<font color='#0f172a' size='10'><b>{datetime.utcnow().strftime('%Y-%m-%d')}</b></font>",
        body,
    )

    header = Table([[logo_cell, branch_tbl, job_ticket_lbl]],
                   colWidths=[32 * mm, 110 * mm, 40 * mm])
    header.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), colors.white),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("ALIGN", (2, 0), (2, 0), "RIGHT"),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 2),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
        ("LINEBELOW", (0, 0), (-1, -1), 1.8, brand),
    ]))
    flow.append(header)
    flow.append(Spacer(1, 8))

    # ------------------------------------------------------------------
    # 2. Job identity row — job number + status chips + QR (no overlap)
    # ------------------------------------------------------------------
    job_no = _safe(job.get("job_number"), (job.get("id") or "")[:8])
    order_no = _safe(order.get("order_number"))
    qty = int(job.get("quantity") or 0)
    qty_sent = int(job.get("qty_sent") or 0)
    qty_remaining = int(job.get("qty_remaining") or max(qty - qty_sent, 0))
    product_name = _safe(job.get("job_name") or job.get("product_name") or snap.get("name"))

    status_chip = (job.get("job_status") or "new").replace("_", " ").title()
    proof_chip = (job.get("proof_status") or "not_required").replace("_", " ").title()
    urgency_chip = (job.get("urgency") or "standard").replace("_", " ").title()

    qr_image = None
    try:
        import qrcode
        order_id = job.get("order_id")
        url = f"https://document-centre.com/admin/orders/{order_id}" if order_id else "https://document-centre.com"
        qr = qrcode.QRCode(box_size=4, border=1)
        qr.add_data(url)
        qr.make(fit=True)
        img = qr.make_image(fill_color="black", back_color="white")
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        buf.seek(0)
        qr_image = RLImage(buf, width=24 * mm, height=24 * mm)
    except Exception:
        qr_image = Paragraph("", body)

    identity_left = [
        [Paragraph(f"<b>{job_no}</b>  &nbsp; <font color='#64748b' size='9'>· Order {order_no}</font>", h_title)],
        [Paragraph(_safe(product_name), body_b)],
        [Paragraph(
            f"<font color='#64748b'>Status</font> <b>{status_chip}</b> &nbsp;·&nbsp; "
            f"<font color='#64748b'>Proof</font> <b>{proof_chip}</b> &nbsp;·&nbsp; "
            f"<font color='#64748b'>Urgency</font> <b>{urgency_chip}</b>",
            body,
        )],
        [Paragraph(
            f"<font color='#64748b'>Quantity</font> <b>{qty:,}</b> "
            f"<font color='#64748b'>({qty_sent:,} sent · {qty_remaining:,} remaining)</font>",
            body,
        )],
    ]
    if order_details["po_number"]:
        identity_left.append([Paragraph(f"PO Number: <b>{escape(str(order_details['po_number']))}</b>", body)])
    id_tbl = Table(identity_left, colWidths=[155 * mm])
    id_tbl.setStyle(TableStyle([
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 1),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 1),
    ]))

    identity = Table([[id_tbl, qr_image]], colWidths=[155 * mm, 27 * mm])
    identity.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("ALIGN", (1, 0), (1, 0), "RIGHT"),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
    ]))
    flow.append(identity)
    flow.append(Spacer(1, 8))

    # ------------------------------------------------------------------
    # 3. Customer + Fulfilment + Due / Required by  (NO pricing)
    # ------------------------------------------------------------------
    cust_name = _safe(customer.get("full_name") or customer.get("email") or order.get("customer_name"))
    cust_company = escape(str(order_details["company"]))
    cust_email = customer.get("email") or order.get("customer_email") or ""
    cust_phone = customer.get("phone") or (delivery.get("phone") if delivery else "") or ""

    fulfilment_mode = order_details["fulfilment"].lower()
    is_delivery = fulfilment_mode in ("delivery", "shipping", "courier")

    if is_delivery and delivery:
        addr_lines = [
            delivery.get("contact_name") or "",
            delivery.get("line1") or "",
            delivery.get("line2") or "",
            ", ".join([p for p in [delivery.get("suburb"), delivery.get("city")] if p]),
            ", ".join([p for p in [delivery.get("province"), delivery.get("postal_code")] if p]),
            delivery.get("country") or "",
            delivery.get("phone") or "",
        ]
        fulfil_lines = ["<b>Delivery</b>"] + [l for l in addr_lines if l and l.strip(", ")]
    else:
        fulfil_lines = ["<b>Collection</b>",
                        branch.get("name") or branch.get("trading_name") or "",
                        branch.get("address") or "",
                        ", ".join([p for p in [branch.get("city"), branch.get("postal_code")] if p]),
                        branch.get("phone") or ""]
        fulfil_lines = [l for l in fulfil_lines if l]

    due_value = order_details["due"] or job.get("ready_at")
    turnaround = order_details["turnaround"] or snap.get("turnaround") or "—"

    schedule_lines = [
        f"<font color='#64748b'>Date required</font><br/><b>{_safe(due_value)}</b>",
        f"<font color='#64748b'>Turnaround</font><br/><b>{_safe(turnaround)}</b>",
        "<font color='#64748b'>Due in shop by</font><br/><b>____ / ____ / ______</b>",
    ]

    def _panel(title: str, lines: list[str], width_mm: float):
        rows = [[Paragraph(title, h_section)]]
        for ln in lines:
            rows.append([Paragraph(ln, body)])
        t = Table(rows, colWidths=[width_mm * mm])
        t.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, -1), panel_bg),
            ("BOX", (0, 0), (-1, -1), 0.5, rule),
            ("LEFTPADDING", (0, 0), (-1, -1), 7),
            ("RIGHTPADDING", (0, 0), (-1, -1), 7),
            ("TOPPADDING", (0, 0), (0, 0), 6),
            ("TOPPADDING", (0, 1), (-1, -1), 1),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
            ("BOTTOMPADDING", (0, -1), (-1, -1), 6),
        ]))
        return t

    cust_lines = [l for l in [f"<b>{cust_name}</b>", cust_company, cust_email, cust_phone] if l]

    three_col = Table(
        [[_panel("CUSTOMER", cust_lines, 60),
          _panel("FULFILMENT", fulfil_lines, 60),
          _panel("SCHEDULE", schedule_lines, 60)]],
        colWidths=[60 * mm, 60 * mm, 60 * mm],
    )
    three_col.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
    ]))
    flow.append(three_col)
    flow.append(Spacer(1, 10))

    # ------------------------------------------------------------------
    # 4. Production specs — mirror the admin Job Details panel
    #    Pulls from configuration.summary.primary_spec_*  and
    #    configuration.sections[] (label/value pairs).
    # ------------------------------------------------------------------
    flow.append(Paragraph("PRODUCTION SPECIFICATIONS", h_section))

    summary = (cfg.get("summary") or {}) if isinstance(cfg, dict) else {}
    cfg_sections = ticket_sections(cfg, (bundle.order_item or {}).get("spec"))
    raw_pages = (cfg.get("raw_spec") or {}).get("page_count")

    # Flatten all spec pairs (summary first, then every section's items) into
    # a single compact 3-column grid. Skip section titles — the labels carry
    # enough context (Paper Stock, Print Colour, etc.) and we need to stay
    # on a single A4 page.
    spec_pairs: list[tuple[str, str]] = []
    seen: set[tuple[str, str]] = set()

    def _push(label: str, value):
        if not label or value in (None, ""):
            return
        key = (label.strip().lower(), str(value).strip().lower())
        if key in seen:
            return
        seen.add(key)
        spec_pairs.append((label.strip(), str(value).strip()))

    for i in (1, 2, 3):
        label = summary.get(f"primary_spec_{i}_label")
        value = raw_pages if label == "Pages" and raw_pages else summary.get(f"primary_spec_{i}_value")
        _push(label, value)

    if isinstance(cfg_sections, list):
        for section in cfg_sections:
            if not isinstance(section, dict):
                continue
            for it in (section.get("items") or []):
                if isinstance(it, dict):
                    _push(it.get("label"), it.get("value"))

    # Legacy fallback when configuration is empty.
    if not spec_pairs:
        report = job.get("assembly_report") or {}
        resolved = report.get("target") if isinstance(report, dict) else {}
        if not isinstance(resolved, dict):
            resolved = {}
        size_str = None
        if resolved.get("width_mm") and resolved.get("height_mm"):
            size_str = f"{resolved['width_mm']:.0f}×{resolved['height_mm']:.0f}mm"
        for k, v in [
            ("Size", size_str or snap.get("size")),
            ("Orientation", resolved.get("orientation") or snap.get("orientation")),
            ("Paper", (cfg.get("paper") if isinstance(cfg, dict) else None) or snap.get("paper")),
            ("Colour", (resolved.get("colour_mode") or "").upper() or snap.get("colour")),
            ("Sides", (resolved.get("duplex_mode") or "").title() or snap.get("sides")),
            ("Binding", (cfg.get("binding") if isinstance(cfg, dict) else None) or snap.get("binding")),
        ]:
            _push(k, v)

    if spec_pairs:
        rows = []
        for i in range(0, len(spec_pairs), 3):
            chunk = spec_pairs[i:i + 3]
            cells = []
            for k, v in chunk:
                cells.append(Paragraph(
                    f"<font color='#64748b' size='7.5'>{escape(k.upper())}</font><br/><b>{escape(v)}</b>",
                    body,
                ))
            while len(cells) < 3:
                cells.append(Paragraph("", body))
            rows.append(cells)
        specs_tbl = Table(rows, colWidths=[60 * mm, 60 * mm, 60 * mm])
        specs_tbl.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, -1), colors.white),
            ("BOX", (0, 0), (-1, -1), 0.5, rule),
            ("INNERGRID", (0, 0), (-1, -1), 0.4, rule),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("LEFTPADDING", (0, 0), (-1, -1), 7),
            ("RIGHTPADDING", (0, 0), (-1, -1), 7),
            ("TOPPADDING", (0, 0), (-1, -1), 5),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
        ]))
        flow.append(specs_tbl)

    flow.append(Spacer(1, 10))

    # ------------------------------------------------------------------
    # 5. Files — prefer bundle.documents, fall back to asset_paths
    # ------------------------------------------------------------------
    flow.append(Paragraph("SOURCE FILES", h_section))

    file_rows: list[list] = [[
        Paragraph("<b>#</b>", body),
        Paragraph("<b>File name</b>", body),
        Paragraph("<b>Pages</b>", body),
        Paragraph("<b>Page size</b>", body),
        Paragraph("<b>File size</b>", body),
    ]]

    if bundle.documents:
        for i, d in enumerate(bundle.documents, 1):
            meta = d.get("metadata") if isinstance(d.get("metadata"), dict) else {}
            preflight = d.get("preflight_data") if isinstance(d.get("preflight_data"), dict) else {}
            page_count = (d.get("page_count")
                          or meta.get("page_count")
                          or preflight.get("page_count"))
            pw = d.get("page_width_mm") or preflight.get("page_width_mm")
            ph = d.get("page_height_mm") or preflight.get("page_height_mm")
            try:
                size_label = f"{float(pw):.0f}×{float(ph):.0f}mm" if pw and ph else (meta.get("size_label") or "—")
            except Exception:
                size_label = "—"
            file_rows.append([
                Paragraph(str(i), body),
                Paragraph(_safe(d.get("file_name")), body),
                Paragraph(_safe(page_count), body),
                Paragraph(size_label, body),
                Paragraph(_format_filesize(d.get("file_size") or meta.get("file_size")), body),
            ])
    elif bundle.asset_paths:
        # Snapshot-based jobs: only the filename + storage path are available.
        for i, (fname, _path) in enumerate(bundle.asset_paths, 1):
            file_rows.append([
                Paragraph(str(i), body),
                Paragraph(_safe(fname), body),
                Paragraph("—", body),
                Paragraph("—", body),
                Paragraph("—", body),
            ])
    else:
        file_rows.append([
            Paragraph("", body),
            Paragraph("<i>No source files attached.</i>", body_mute),
            Paragraph("", body), Paragraph("", body), Paragraph("", body),
        ])

    files_table = Table(file_rows, colWidths=[8 * mm, 92 * mm, 18 * mm, 30 * mm, 32 * mm])
    files_table.setStyle(TableStyle([
        ("BOX", (0, 0), (-1, -1), 0.5, rule),
        ("INNERGRID", (0, 0), (-1, -1), 0.25, rule),
        ("BACKGROUND", (0, 0), (-1, 0), panel_bg),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
    ]))
    flow.append(files_table)
    flow.append(Spacer(1, 12))

    # ------------------------------------------------------------------
    # 6. Operator sign-off — writable fields
    # ------------------------------------------------------------------
    flow.append(Paragraph("PRODUCTION SIGN-OFF", h_section))

    def _field(label: str, width_mm: float, height_mm: float = 9):
        cell = Table(
            [[Paragraph(f"<font color='#64748b' size='7.5'>{label.upper()}</font>", body)],
             [Paragraph("", body)]],
            colWidths=[width_mm * mm],
            rowHeights=[5 * mm, height_mm * mm],
        )
        cell.setStyle(TableStyle([
            ("BOX", (0, 0), (-1, -1), 0.5, rule),
            ("LINEABOVE", (0, 1), (-1, 1), 0.4, rule),
            ("LEFTPADDING", (0, 0), (-1, -1), 5),
            ("RIGHTPADDING", (0, 0), (-1, -1), 5),
            ("TOPPADDING", (0, 0), (-1, -1), 2),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ]))
        return cell

    sign_row = Table(
        [[_field("Operator", 44),
          _field("QC", 44),
          _field("Started", 47),
          _field("Completed", 47)]],
        colWidths=[44 * mm, 44 * mm, 47 * mm, 47 * mm],
    )
    sign_row.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
    ]))
    flow.append(sign_row)
    flow.append(Spacer(1, 6))

    notes_cell = Table(
        [[Paragraph("<font color='#64748b' size='7.5'>NOTES</font>", body)],
         [Paragraph("", body)]],
        colWidths=[182 * mm],
        rowHeights=[5 * mm, 22 * mm],
    )
    notes_cell.setStyle(TableStyle([
        ("BOX", (0, 0), (-1, -1), 0.5, rule),
        ("LINEABOVE", (0, 1), (-1, 1), 0.4, rule),
        ("LEFTPADDING", (0, 0), (-1, -1), 5),
        ("RIGHTPADDING", (0, 0), (-1, -1), 5),
        ("TOPPADDING", (0, 0), (-1, -1), 2),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
    ]))
    flow.append(notes_cell)

    flow.append(Spacer(1, 6))
    flow.append(Paragraph(
        f"Generated {datetime.utcnow().strftime('%Y-%m-%d %H:%M UTC')}  ·  Powered by Document Centre",
        small,
    ))

    doc = SimpleDocTemplate(
        str(dest),
        pagesize=A4,
        leftMargin=14 * mm, rightMargin=14 * mm,
        topMargin=12 * mm, bottomMargin=10 * mm,
        title=f"Job Ticket {job.get('job_number') or ''}",
    )
    doc.build(flow)




# Job tickets are tiny 1-page renders. They live on their own queue so an
# operator asking for a ticket never sits behind (or in front of) a heavy
# print-ready assembly on the `documents` queue.
@shared_task(bind=True, queue="tickets")
def render_job_ticket_for_job(self, job_id: str, pdf_job_id: str):
    db = _db()
    try:
        job_repo.mark_running(db, pdf_job_id)
        bundle = load_job_bundle(job_id)

        with Workspace() as ws:
            out_pdf = ws.path("ticket.pdf")
            _render_ticket_pdf(bundle, out_pdf)

            job_number = _safe(bundle.job.get("job_number"), pdf_job_id[:8])
            storage_path = unique_name(f"production/tickets/{job_number}", ".pdf")
            storage.upload(out_pdf, storage_path, "application/pdf")

        write_artefact_path(job_id, "job_ticket_pdf_path", storage_path)
        result = {"storage_path": storage_path}
        job_repo.mark_done(db, pdf_job_id, result)
        return result
    except Exception as exc:
        job_repo.mark_failed(db, pdf_job_id, traceback.format_exc())
        raise exc
    finally:
        db.close()
