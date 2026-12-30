from __future__ import annotations

import logging
import random
import subprocess
import time
from io import BytesIO
from pathlib import Path
from typing import Iterable

from PIL import Image
import pikepdf
from pypdf import PdfReader, PdfWriter, Transformation
from reportlab.lib.colors import Color
from reportlab.lib.units import mm
from reportlab.pdfgen import canvas

from app.services.marks_overlay import without_unused_fonts

from app.core.config import settings

logger = logging.getLogger(__name__)



def _pdfnum(v) -> str:
    """Format a number for a PDF content stream. PDF forbids exponent
    notation (e.g. 1.2e-14), which Acrobat reports as a page error."""
    v = float(v)
    if abs(v) < 1e-9:
        return "0"
    out = f"{v:.6f}".rstrip("0").rstrip(".")
    return out if out not in ("", "-0") else "0"


class RasterizationIncompleteError(RuntimeError):
    """Raised when Ghostscript could not produce every requested page even
    after per-page retries. Carries the list of missing 1-based page numbers
    so the caller can decide whether to salvage them another way."""

    def __init__(
        self,
        missing_pages: list[int],
        *,
        returncode: int | None = None,
        stderr: str = "",
        stdout: str = "",
        elapsed_ms: int | None = None,
        timed_out: bool = False,
        produced: list[str] | None = None,
        cmd: list[str] | None = None,
    ):
        super().__init__(
            f"Ghostscript produced an incomplete page set; missing pages: {missing_pages}"
        )
        self.missing_pages = missing_pages
        self.returncode = returncode
        self.stderr = stderr or ""
        self.stdout = stdout or ""
        self.elapsed_ms = elapsed_ms
        self.timed_out = timed_out
        self.produced = produced or []
        self.cmd = cmd or []


def _gs_thread_flags() -> list[str]:
    threads = max(1, int(getattr(settings, "preview_gs_threads", 1) or 1))
    return [f"-dNumRenderingThreads={threads}"] if threads > 1 else []


def _valid_image_file(path: Path, *, min_bytes: int = 200) -> bool:
    """Return True only when Pillow can parse the rendered image.

    A size check alone is not enough for preview completeness: a truncated JPEG
    can be larger than a few hundred bytes, pass the old gate, then fail later
    during thumbnailing and look like a mysterious "missing page".
    """
    try:
        if path.stat().st_size < min_bytes:
            return False
        with Image.open(path) as im:
            im.verify()
        return True
    except Exception:
        return False


class MutoolRenderError(RuntimeError):
    """Raised when ``mutool draw`` did not produce the full expected page set.

    Carries enough forensic context (command, returncode, stderr tail, files
    produced, missing pages) to diagnose why the fast preview path failed
    without trawling Cloud Run logs.
    """

    def __init__(
        self,
        *,
        cmd: list[str],
        returncode: int,
        stderr: str,
        stdout: str,
        produced: list[str],
        missing_pages: list[int],
    ) -> None:
        self.cmd = cmd
        self.returncode = returncode
        self.stderr = stderr or ""
        self.stdout = stdout or ""
        self.produced = produced
        self.missing_pages = missing_pages
        stderr_tail = (self.stderr.strip().splitlines() or [""])[-3:]
        super().__init__(
            "mutool render incomplete: rc={rc} missing={miss} produced={prod} stderr={se!r}".format(
                rc=returncode,
                miss=missing_pages,
                prod=len(produced),
                se=" | ".join(stderr_tail),
            )
        )


ICC_DIR = Path("/opt/document-centre-api/icc")


# ---------------------------------------------------------------------------
# MuPDF runtime probe
# ---------------------------------------------------------------------------
# `mutool draw` accepts different format tokens depending on the build
# (`jpeg`, `jpg`, `png`, ...). Rather than guess, probe at runtime once and
# cache the working `-F` token + output extension. If MuPDF can't render
# JPEG at all on this container, the probe falls back to PNG so the
# customer pipeline still works (just larger files).
_MUTOOL_PROBE_CACHE: dict[str, tuple[str, str]] = {}


def _mutool_probe(mutool: str) -> tuple[str, str]:
    """Return (format_token, file_extension) that this `mutool` actually
    produces. Tries `jpeg` then `jpg` then `png`. Probes by rendering a
    1-page pikepdf-generated PDF into /tmp and checking the output file
    exists with non-zero size. Result is cached per mutool path."""
    cached = _MUTOOL_PROBE_CACHE.get(mutool)
    if cached:
        return cached
    import tempfile
    # Build a tiny in-memory 1-page PDF (no external deps).
    with tempfile.TemporaryDirectory(prefix="mupdf-probe-") as tmp:
        tmp_dir = Path(tmp)
        src = tmp_dir / "probe.pdf"
        try:
            buf = BytesIO()
            c = canvas.Canvas(str(buf))
            c.drawString(72, 720, "probe")
            c.showPage()
            c.save()
            src.write_bytes(buf.getvalue())
        except Exception as exc:
            logger.warning("mutool probe: could not build probe PDF: %s", exc)
            _MUTOOL_PROBE_CACHE[mutool] = ("png", "png")
            return _MUTOOL_PROBE_CACHE[mutool]

        candidates: list[tuple[str, str]] = [("jpeg", "jpg"), ("jpg", "jpg"), ("png", "png")]
        for fmt, ext in candidates:
            out = tmp_dir / f"out-1.{ext}"
            cmd = [mutool, "draw", "-F", fmt, "-r", "72", "-o", str(tmp_dir / f"out-%d.{ext}"), str(src), "1"]
            try:
                proc = subprocess.run(cmd, capture_output=True, text=True, timeout=10)
            except Exception as exc:
                logger.warning("mutool probe %s failed to spawn: %s", fmt, exc)
                continue
            ok = proc.returncode == 0 and out.exists() and out.stat().st_size > 0
            if ok:
                logger.info("mutool probe: format=%s ext=%s OK (mutool=%s)", fmt, ext, mutool)
                _MUTOOL_PROBE_CACHE[mutool] = (fmt, ext)
                return _MUTOOL_PROBE_CACHE[mutool]
            else:
                logger.warning(
                    "mutool probe: format=%s rc=%s stderr=%s",
                    fmt, proc.returncode, (proc.stderr or "").strip()[:200],
                )
    # Last resort — assume PNG; let the caller fail loudly if even that breaks.
    _MUTOOL_PROBE_CACHE[mutool] = ("png", "png")
    return _MUTOOL_PROBE_CACHE[mutool]


# Cached probe for whether this `mutool` build accepts `-B <h> -T <n>`.
# Some Ubuntu mupdf-tools builds reject the flags; we must detect that
# before relying on them or every render falls into the slow per-page path.
_MUTOOL_THREAD_PROBE_CACHE: dict[str, bool] = {}


def _mutool_thread_probe(mutool: str) -> bool:
    cached = _MUTOOL_THREAD_PROBE_CACHE.get(mutool)
    if cached is not None:
        return cached
    import tempfile
    fmt, ext = _mutool_probe(mutool)
    with tempfile.TemporaryDirectory(prefix="mupdf-thread-probe-") as tmp:
        tmp_dir = Path(tmp)
        src = tmp_dir / "probe.pdf"
        try:
            buf = BytesIO()
            c = canvas.Canvas(str(buf))
            c.drawString(72, 720, "probe")
            c.showPage()
            c.save()
            src.write_bytes(buf.getvalue())
        except Exception as exc:
            logger.warning("mutool thread probe: could not build PDF: %s", exc)
            _MUTOOL_THREAD_PROBE_CACHE[mutool] = False
            return False
        cmd = [
            mutool, "draw", "-q", "-F", fmt, "-r", "72",
            "-B", "256", "-T", "2",
            "-o", str(tmp_dir / f"out-%d.{ext}"), str(src), "1",
        ]
        try:
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=10)
        except Exception as exc:
            logger.warning("mutool thread probe failed to spawn: %s", exc)
            _MUTOOL_THREAD_PROBE_CACHE[mutool] = False
            return False
        ok = proc.returncode == 0 and (tmp_dir / f"out-1.{ext}").exists()
        _MUTOOL_THREAD_PROBE_CACHE[mutool] = ok
        logger.info(
            "mutool thread probe: -B/-T supported=%s rc=%s stderr=%s",
            ok, proc.returncode, (proc.stderr or "").strip()[:200],
        )
        return ok


def mutool_effective_format(preferred: str) -> tuple[str, str]:
    """Public helper for callers that need to know what `mutool draw` will
    actually emit on this container. Returns ``(format_token, file_ext)``.
    """
    import shutil as _shutil
    mutool = _shutil.which(settings.mutool_bin) or settings.mutool_bin
    probed_fmt, probed_ext = _mutool_probe(mutool)
    if preferred == "png":
        return "png", "png"
    return probed_fmt, probed_ext


def mutool_threading_supported() -> bool:
    """Public accessor so callers (job_events metadata, smoke tests) can
    report whether MuPDF on this container honours ``-B/-T``."""
    import shutil as _shutil
    mutool = _shutil.which(settings.mutool_bin) or settings.mutool_bin
    return _mutool_thread_probe(mutool)


# ---------------------------------------------------------------------------
# Single-image-page fast path
# ---------------------------------------------------------------------------
# Many "image-heavy" customer PDFs (scans, exported slide decks, photo
# books) are really just one full-page raster XObject per page wrapped in
# a tiny PDF skeleton. Running MuPDF's full painter on those is wasteful:
# MuPDF has to decode the embedded JPEG, recompose, and re-encode at the
# target DPI — for a 17 MB / 8-page upload that's tens of seconds per
# page on Cloud Run.
#
# This helper detects that case and short-circuits straight to
# pikepdf-extract + Pillow-downscale + Pillow-encode, which is what
# Adobe Acrobat's "save as images" does and runs in well under 1s/page.
# Returns True if the page was handled, False if the caller should fall
# back to the full mutool render path.

def extract_single_image_page(
    src: Path,
    page_number: int,
    out: Path,
    target_long_edge_px: int,
    jpeg_quality: int = 90,
) -> bool:
    """Try to render `page_number` of `src` by extracting its single
    full-page image XObject directly. Returns True on success.

    Heuristic for "single image page":
      * exactly one /XObject of /Subtype /Image on the page (recursively
        including Form XObjects that themselves contain one image),
      * that image's pixel area covers at least 90% of the page area
        when scaled to the page's user-space size,
      * the page has no rendered text operators worth speaking of.

    All other pages return False so the caller uses MuPDF.
    """
    try:
        with pikepdf.open(str(src)) as pdf:
            if page_number < 1 or page_number > len(pdf.pages):
                return False
            page = pdf.pages[page_number - 1]

            # Reject pages with meaningful text content. We don't parse the
            # content stream fully — just count `Tj`/`TJ` operators in the
            # raw bytes. False negatives (treating a page as text-bearing
            # when it isn't) just fall through to MuPDF, which is safe.
            try:
                raw_streams = []
                contents = page.get("/Contents")
                if contents is not None:
                    if isinstance(contents, pikepdf.Array):
                        for s in contents:
                            try:
                                raw_streams.append(bytes(s.read_raw_bytes()))
                            except Exception:
                                pass
                    else:
                        try:
                            raw_streams.append(bytes(contents.read_raw_bytes()))
                        except Exception:
                            pass
                blob = b"".join(raw_streams)
                # Cheap text-operator check — avoids false positives on
                # streams that merely embed the letters "Tj" inside a name.
                text_ops = blob.count(b" Tj") + blob.count(b" TJ") + blob.count(b"'") + blob.count(b'"')
                if text_ops > 4:
                    return False
            except Exception:
                # If we can't inspect the content stream, be conservative.
                return False

            # Collect /Image XObjects (1 deep into Form XObjects).
            images: list[pikepdf.Object] = []
            resources = page.get("/Resources")
            if resources is None:
                return False
            xobjects = resources.get("/XObject")
            if xobjects is None:
                return False
            for _name, xo in xobjects.items():
                try:
                    subtype = xo.get("/Subtype")
                except Exception:
                    continue
                if subtype == "/Image":
                    images.append(xo)
                elif subtype == "/Form":
                    sub_res = xo.get("/Resources") if hasattr(xo, "get") else None
                    if sub_res is None:
                        continue
                    sub_xo = sub_res.get("/XObject")
                    if sub_xo is None:
                        continue
                    for _n2, sxo in sub_xo.items():
                        try:
                            if sxo.get("/Subtype") == "/Image":
                                images.append(sxo)
                        except Exception:
                            continue

            if len(images) != 1:
                return False

            img = images[0]
            try:
                img_w = int(img["/Width"])
                img_h = int(img["/Height"])
            except Exception:
                return False

            # Page user-space size.
            mb = page.get("/MediaBox")
            if mb is None or len(mb) != 4:
                return False
            pw = float(mb[2]) - float(mb[0])
            ph = float(mb[3]) - float(mb[1])
            if pw <= 0 or ph <= 0:
                return False

            # Coverage heuristic: the image pixel aspect should roughly
            # match the page aspect AND the image must be large enough to
            # be the dominant content (not a small inline logo).
            page_aspect = pw / ph
            img_aspect = img_w / max(1, img_h)
            aspect_ok = abs(page_aspect - img_aspect) / max(page_aspect, img_aspect) < 0.15
            # Pixel-density check: image should resolve to at least ~72 DPI
            # over the page area. Tiny logos fail this.
            density_ok = (img_w / pw * 72.0) >= 60.0 and (img_h / ph * 72.0) >= 60.0
            if not (aspect_ok and density_ok):
                return False

            # Use pikepdf's PdfImage extractor (handles JPEG/JPEG2000/Flate).
            try:
                from pikepdf import PdfImage
                pdf_image = PdfImage(img)
                pil_image = pdf_image.as_pil_image()
            except Exception as exc:
                logger.info("extract_single_image_page: PdfImage failed page=%d: %s", page_number, exc)
                return False

            if pil_image.mode not in ("RGB", "L"):
                pil_image = pil_image.convert("RGB")

            # Downscale so the long edge is `target_long_edge_px` (matches
            # the DPI-based mutool render's pixel size). Skip upscaling.
            long_edge = max(pil_image.width, pil_image.height)
            if long_edge > target_long_edge_px:
                scale = target_long_edge_px / long_edge
                new_size = (
                    max(1, int(round(pil_image.width * scale))),
                    max(1, int(round(pil_image.height * scale))),
                )
                pil_image = pil_image.resize(new_size, Image.LANCZOS)

            out.parent.mkdir(parents=True, exist_ok=True)
            pil_image.save(str(out), format="JPEG", quality=jpeg_quality, optimize=True, progressive=True)
            return out.exists() and out.stat().st_size > 200
    except Exception as exc:
        logger.info(
            "extract_single_image_page: unexpected error page=%d: %s — falling back",
            page_number, exc,
        )
        return False







# ---------------------------------------------------------------------------
# Page-box snapshot / restore helpers
# ---------------------------------------------------------------------------
# Ghostscript's pdfwrite device silently drops /TrimBox, /BleedBox and
# /ArtBox during CMYK conversion. Snapshotting these before GS runs and
# re-stamping them on the output preserves the source's print geometry so
# `resize_pages(respect_trim_box=True)` can correctly fit content to trim
# instead of scaling the full bleed/crop-mark canvas.
_BOX_KEYS = ("/MediaBox", "/CropBox", "/TrimBox", "/BleedBox", "/ArtBox")


def _snapshot_page_boxes(src: Path) -> list[dict] | None:
    """Return a list of dicts (one per page) recording every declared box
    as a 4-tuple of floats. Returns None on failure (caller treats as
    "no snapshot available", skip restore)."""
    try:
        snap: list[dict] = []
        with pikepdf.open(str(src)) as pdf:
            for page in pdf.pages:
                page_boxes: dict[str, tuple[float, float, float, float]] = {}
                for key in _BOX_KEYS:
                    if key in page:
                        try:
                            box = page[key]
                            page_boxes[key] = (
                                float(box[0]), float(box[1]),
                                float(box[2]), float(box[3]),
                            )
                        except Exception:
                            continue
                snap.append(page_boxes)
        return snap
    except Exception as exc:
        logger.warning("_snapshot_page_boxes failed: %s", exc)
        return None


def _restore_page_boxes(
    target: Path, snapshot: list[dict] | None
) -> dict | None:
    """Re-stamp /CropBox, /TrimBox, /BleedBox, /ArtBox from `snapshot` onto
    `target` in place. MediaBox is left alone (Ghostscript's MediaBox is
    authoritative for the rewritten PDF). Returns a small stats dict or
    None if the restore was skipped/failed."""
    if not snapshot:
        return None
    restore_keys = ("/CropBox", "/TrimBox", "/BleedBox", "/ArtBox")
    try:
        stamped = 0
        with pikepdf.open(str(target), allow_overwriting_input=True) as pdf:
            if len(pdf.pages) != len(snapshot):
                logger.info(
                    "_restore_page_boxes: page count changed (%d -> %d), skipping",
                    len(snapshot), len(pdf.pages),
                )
                return {"skipped": True, "reason": "page_count_mismatch"}
            for page, page_boxes in zip(pdf.pages, snapshot):
                for key in restore_keys:
                    if key in page_boxes:
                        page[key] = pikepdf.Array(list(page_boxes[key]))
                        stamped += 1
            pdf.save(str(target))
        return {"skipped": False, "boxes_stamped": stamped}
    except Exception as exc:
        logger.warning("_restore_page_boxes failed (non-fatal): %s", exc)
        return {"skipped": True, "reason": f"error: {exc}"}




# ---------------------------------------------------------------------------
# Orientation helpers
# ---------------------------------------------------------------------------
# CRITICAL: PDF page orientation is determined by MediaBox + /Rotate, NOT by
# MediaBox alone. LibreOffice (and many other producers) export landscape
# pages as a PORTRAIT MediaBox (e.g. 595×842) plus a `/Rotate 90` viewer hint.
# Reading raw MediaBox.width vs height misclassifies them as portrait, which
# was the root cause of repeated "landscape pages get cropped to portrait"
# bugs across resize/normalize_orientation/crop_to_box.
#
# Always use `_effective_dims_*` when deciding orientation or building boxes.

def _effective_dims_pikepdf(page) -> tuple[float, float]:
    """Return the page's VISUAL (width, height) honouring /Rotate. pikepdf API."""
    mb = page.MediaBox
    w = float(mb[2]) - float(mb[0])
    h = float(mb[3]) - float(mb[1])
    rot = 0
    try:
        rot = int(page.get("/Rotate", 0) or 0) % 360
    except Exception:
        rot = 0
    if rot in (90, 270):
        return h, w
    return w, h


def _effective_dims_pypdf(page) -> tuple[float, float]:
    """Return the page's VISUAL (width, height) honouring /Rotate. pypdf API."""
    w = float(page.mediabox.width)
    h = float(page.mediabox.height)
    rot = 0
    try:
        # pypdf exposes /Rotate via page.rotation in some versions; use the
        # raw dict get() for portability.
        raw = page.get("/Rotate", 0)
        rot = int(raw or 0) % 360
    except Exception:
        rot = 0
    if rot in (90, 270):
        return h, w
    return w, h


def resolve_icc_profile(icc_profile: str | None) -> str | None:
    if not icc_profile:
        return None

    candidate = Path(icc_profile).expanduser()
    if candidate.is_absolute() and candidate.exists():
        return str(candidate)

    mapped = ICC_DIR / icc_profile
    if mapped.exists():
        return str(mapped)

    return None


class PdfOps:
    def office_to_pdf(self, src: Path, out_dir: Path) -> Path:
        """
        Convert an Office document (doc/docx/ppt/pptx/odt/odp/ods/xls/xlsx/rtf)
        to PDF using headless LibreOffice.

        Uses a per-call -env:UserInstallation profile so concurrent conversions
        do not collide on LibreOffice's user-profile lock file.

        FilterData passed to writer_pdf_Export forces:
          - All fonts embedded (EmbedStandardFonts, no font subsetting issues)
          - Tagged PDF 1.7 output (UseTaggedPDF, SelectPdfVersion=17)
          - Form fields stripped (ExportFormFields=false)
        These are critical so the downstream CMYK pass keeps text vector +
        K-only rather than rasterising.
        """
        import tempfile
        import shutil
        from urllib.parse import quote

        out_dir.mkdir(parents=True, exist_ok=True)
        profile_dir = Path(tempfile.mkdtemp(prefix="lo-profile-"))
        try:
            user_installation = f"-env:UserInstallation=file://{quote(str(profile_dir))}"
            # FilterData JSON must be wrapped in the convert-to filter spec.
            # Format: pdf:writer_pdf_Export:{"Key":{"type":"boolean","value":"true"}, ...}
            filter_data = (
                'pdf:writer_pdf_Export:'
                '{'
                '"EmbedStandardFonts":{"type":"boolean","value":"true"},'
                '"SelectPdfVersion":{"type":"long","value":"17"},'
                '"UseTaggedPDF":{"type":"boolean","value":"true"},'
                '"ExportFormFields":{"type":"boolean","value":"false"}'
                '}'
            )
            subprocess.run(
                [
                    settings.libreoffice_bin,
                    user_installation,
                    "--headless",
                    "--nologo",
                    "--nofirststartwizard",
                    "--norestore",
                    "--convert-to",
                    filter_data,
                    "--outdir",
                    str(out_dir),
                    str(src),
                ],
                check=True,
                capture_output=True,
                text=True,
                timeout=300,
            )
        finally:
            shutil.rmtree(profile_dir, ignore_errors=True)

        produced = out_dir / (src.stem + ".pdf")
        if not produced.exists():
            raise RuntimeError(
                f"LibreOffice did not produce expected output: {produced}"
            )
        return produced

    def image_to_pdf(
        self,
        src: Path,
        out_pdf: Path,
        page_width_mm: float | None = None,
        page_height_mm: float | None = None,
        fit_mode: str = "fit",
    ) -> Path:
        image = Image.open(src)
        if image.mode in ("RGBA", "P"):
            image = image.convert("RGB")

        if not page_width_mm or not page_height_mm:
            image.save(out_pdf, "PDF", resolution=300.0)
            return out_pdf

        w_pt = page_width_mm * mm
        h_pt = page_height_mm * mm
        c = canvas.Canvas(str(out_pdf), pagesize=(w_pt, h_pt))

        iw, ih = image.size
        sx = w_pt / iw
        sy = h_pt / ih
        scale = min(sx, sy) if fit_mode == "fit" else max(sx, sy)

        draw_w = iw * scale
        draw_h = ih * scale
        x = (w_pt - draw_w) / 2
        y = (h_pt - draw_h) / 2

        tmp = src if src.suffix.lower() in {".jpg", ".jpeg", ".png"} else src.with_suffix(".jpg")
        if tmp != src:
            image.save(tmp, "JPEG", quality=95)

        c.drawImage(str(tmp), x, y, draw_w, draw_h)
        c.showPage()
        c.save()
        return out_pdf

    def inspect(self, src: Path) -> dict:
        with pikepdf.open(src) as pdf:
            page = pdf.pages[0]
            info = {
                "encrypted": pdf.is_encrypted,
                "page_count": len(pdf.pages),
                "pdf_version": str(pdf.pdf_version),
                "boxes": {},
            }

            for name in ("MediaBox", "CropBox", "TrimBox", "BleedBox", "ArtBox"):
                box = getattr(page, name, None)
                if box:
                    info["boxes"][name] = list(map(float, box))

            # Top-level width_pt/height_pt reflect VISUAL dimensions of page 1
            # (honouring /Rotate), so the client's "first page is portrait"
            # heuristic matches what users actually see.
            eff_w, eff_h = _effective_dims_pikepdf(page)
            info["width_pt"] = eff_w
            info["height_pt"] = eff_h

            # Per-page geometry so the client can detect mixed orientations
            # (e.g. Word docs with landscape table sections among portrait
            # body pages). width_pt/height_pt are EFFECTIVE (post-/Rotate)
            # so a Word landscape table page emitted as portrait MediaBox +
            # /Rotate 90 is correctly classified as landscape.
            pages_meta = []
            has_portrait = False
            has_landscape = False
            for p in pdf.pages:
                pmb = p.MediaBox
                raw_w = float(pmb[2] - pmb[0])
                raw_h = float(pmb[3] - pmb[1])
                rot = 0
                try:
                    rot = int(p.get("/Rotate", 0) or 0)
                except Exception:
                    rot = 0
                eff_w_p, eff_h_p = _effective_dims_pikepdf(p)
                pages_meta.append({
                    "width_pt": eff_w_p,
                    "height_pt": eff_h_p,
                    "raw_width_pt": raw_w,
                    "raw_height_pt": raw_h,
                    "rotate": rot,
                })
                if eff_w_p > eff_h_p:
                    has_landscape = True
                elif eff_w_p < eff_h_p:
                    has_portrait = True
            info["pages"] = pages_meta
            info["mixed_orientation"] = has_portrait and has_landscape
            return info

    def normalize_pdf(self, src: Path, out_pdf: Path, *, fast: bool = True) -> Path:
        """
        Normalize a PDF for downstream processing.

        Fast path (default): try `qpdf --linearize` only. This is ~10-50x
        faster than the Ghostscript rewrite for clean modern PDFs. We only
        fall back to the heavy Ghostscript pdfwrite pass when qpdf can't
        produce a usable file (encrypted, malformed, or qpdf isn't installed).
        """
        if fast:
            try:
                # qpdf --linearize writes a brand new file (web-optimised, no
                # in-place mutation of the source) — safer than --replace-input
                # for downstream parallel readers.
                proc = subprocess.run(
                    [settings.qpdf_bin, "--linearize", str(src), str(out_pdf)],
                    capture_output=True,
                    text=True,
                    timeout=120,
                )
                # qpdf returns 3 for "warnings only" — still a valid output.
                if proc.returncode in (0, 3) and out_pdf.exists() and out_pdf.stat().st_size > 0:
                    return out_pdf
            except Exception:
                pass  # fall through to GS rewrite

        # Heavy fallback: full Ghostscript rewrite (rebuilds the PDF tree;
        # fixes encrypted / malformed / weird producer issues).
        subprocess.run(
            [
                settings.ghostscript_bin,
                "-dBATCH",
                "-dNOPAUSE",
                "-dAutoRotatePages=/None",
                "-sDEVICE=pdfwrite",
                "-o",
                str(out_pdf),
                str(src),
            ],
            check=True,
        )
        return out_pdf

    def merge(self, files: Iterable[Path], out_pdf: Path) -> Path:
        writer = PdfWriter()
        for file in files:
            reader = PdfReader(str(file))
            for page in reader.pages:
                writer.add_page(page)

        with open(out_pdf, "wb") as f:
            writer.write(f)
        return out_pdf

    def pad_pages(self, src: Path, out_pdf: Path, multiple: int = 4) -> dict:
        """Pad a PDF with blank pages so total page count is divisible by `multiple`.

        Used for saddle-stitched booklets where each folded sheet has 4 faces.
        Returns stats including original and final page counts.
        """
        reader = PdfReader(str(src))
        writer = PdfWriter()
        for page in reader.pages:
            writer.add_page(page)

        original_count = len(reader.pages)
        remainder = original_count % multiple
        added = 0
        if remainder != 0:
            blanks_needed = multiple - remainder
            # Use page 1 dimensions for blank pages
            first_page = reader.pages[0]
            w = float(first_page.mediabox.width)
            h = float(first_page.mediabox.height)
            from pypdf.generic import DecodedStreamObject, NameObject
            for _ in range(blanks_needed):
                # Opaque white: an empty page is transparent and can render black.
                blank = writer.add_blank_page(width=w, height=h)
                fill = DecodedStreamObject()
                fill.set_data(f"q 1 1 1 rg 0 0 {w:.6f} {h:.6f} re f Q".encode())
                blank[NameObject("/Contents")] = writer._add_object(fill)
                added += 1

        with open(out_pdf, "wb") as f:
            writer.write(f)

        return {
            "original_page_count": original_count,
            "final_page_count": original_count + added,
            "pages_added": added,
            "multiple": multiple,
        }

    def rotate(self, src: Path, out_pdf: Path, angle: int) -> Path:
        reader = PdfReader(str(src))
        writer = PdfWriter()

        for page in reader.pages:
            page.rotate(angle)
            writer.add_page(page)

        with open(out_pdf, "wb") as f:
            writer.write(f)
        return out_pdf

    def normalize_orientation(
        self,
        src: Path,
        out_pdf: Path,
        dominant: str = "portrait",
    ) -> dict:
        """
        Rotate pages whose orientation doesn't match the dominant orientation
        so they all stack the same way up. Landscape pages turn 90° CCW.

        - dominant='portrait' (default): rotate landscape pages (w > h) 90° CCW.
        - dominant='landscape': rotate portrait pages (w < h) +90 CW.

        Implementation:
          1. Bake any /Rotate hint into the content stream so visual geometry
             matches the page's MediaBox. (LibreOffice exports landscape
             Office pages as portrait MediaBox + /Rotate 90 — without baking,
             every downstream check is wrong.)
          2. For each page that needs rotating, COMPOSITE the content onto a
             freshly allocated blank page whose dimensions are swapped, using
             a content transform (rotate + translate) so the bytes on disk
             have a stable MediaBox and NO residual /Rotate hint.
          3. Carry the original page's TrimBox / BleedBox / CropBox / ArtBox
             through the rotation so downstream `derive_default_render_box`
             can still trim previews to the finished page edge.

        Returns: { 'pages_rotated': int, 'total_pages': int, 'skipped': bool }.
        """
        # We use pypdf for the rotate-and-composite (it has a clean
        # transform API), then re-open with pikepdf afterwards to STAMP
        # every declared box (TrimBox/BleedBox/CropBox/ArtBox) onto the
        # output pages. Setting boxes via pypdf attribute assignment was
        # unreliable in practice — the rotated file ended up with only a
        # MediaBox, which broke `derive_default_render_box` and forced
        # previews to render the bleed/crop-mark canvas.

        BOX_KEYS = ("/TrimBox", "/BleedBox", "/CropBox", "/ArtBox")

        # ── Snapshot original per-page geometry from pikepdf BEFORE we
        # mutate anything — this is the authoritative box data we'll
        # transform and write back onto the output. ──
        per_page_pre: list[dict] = []
        with pikepdf.open(src) as src_pdf:
            for page in src_pdf.pages:
                mb = page.MediaBox
                raw_w = float(mb[2]) - float(mb[0])
                raw_h = float(mb[3]) - float(mb[1])
                try:
                    rot = int(page.get("/Rotate", 0) or 0) % 360
                except Exception:
                    rot = 0
                # Effective (visual) dimensions accounting for /Rotate.
                if rot in (90, 270):
                    eff_w, eff_h = raw_h, raw_w
                else:
                    eff_w, eff_h = raw_w, raw_h
                boxes: dict[str, list[float]] = {}
                for key in BOX_KEYS:
                    raw = page.get(key)
                    if not raw:
                        continue
                    try:
                        boxes[key] = [
                            float(raw[0]), float(raw[1]),
                            float(raw[2]), float(raw[3]),
                        ]
                    except Exception:
                        continue
                per_page_pre.append({
                    "raw_w": raw_w,
                    "raw_h": raw_h,
                    "rot": rot,
                    "eff_w": eff_w,
                    "eff_h": eff_h,
                    "boxes": boxes,
                })

        reader = PdfReader(str(src))
        writer = PdfWriter()
        rotated = 0
        total = 0

        # Track per-output-page which transformation was applied so we can
        # stamp the correct boxes after writing. Each entry:
        #   { "rotated": bool, "src_w_visual": float, "src_h_visual": float,
        #     "boxes_visual": { "/TrimBox": [...], ... } }
        per_page_post: list[dict] = []

        def _bake_rotate_boxes(boxes: dict[str, list[float]],
                               raw_w: float, raw_h: float, rot: int
                               ) -> tuple[dict[str, list[float]], float, float]:
            """Map boxes declared in pre-/Rotate space into VISUAL space
            (i.e. as if /Rotate had been baked into content). Returns
            (visual_boxes, visual_w, visual_h)."""
            if rot == 0:
                return boxes, raw_w, raw_h
            out: dict[str, list[float]] = {}
            for k, b in boxes.items():
                x0, y0, x1, y1 = b
                if rot == 90:
                    # PDF /Rotate is clockwise, matching pypdf's bake.
                    nx0, ny0 = y0, raw_w - x1
                    nx1, ny1 = y1, raw_w - x0
                elif rot == 180:
                    nx0, ny0 = raw_w - x1, raw_h - y1
                    nx1, ny1 = raw_w - x0, raw_h - y0
                elif rot == 270:
                    nx0, ny0 = raw_h - y1, x0
                    nx1, ny1 = raw_h - y0, x1
                else:
                    nx0, ny0, nx1, ny1 = x0, y0, x1, y1
                out[k] = [min(nx0, nx1), min(ny0, ny1),
                          max(nx0, nx1), max(ny0, ny1)]
            if rot in (90, 270):
                return out, raw_h, raw_w
            return out, raw_w, raw_h

        def _rotate_box(box: list[float], src_w: float, src_h: float) -> list[float]:
            """Match the automatic content turn, preserving all page boxes."""
            x0, y0, x1, y1 = box
            if dominant == "portrait":
                nx0, ny0 = src_h - y1, x0
                nx1, ny1 = src_h - y0, x1
            else:
                nx0, ny0 = y0, src_w - x1
                nx1, ny1 = y1, src_w - x0
            return [min(nx0, nx1), min(ny0, ny1),
                    max(nx0, nx1), max(ny0, ny1)]

        for page_idx, page in enumerate(reader.pages):
            total += 1
            pre = per_page_pre[page_idx]

            # Step 1: bake /Rotate so mediabox matches visible content,
            # AND map declared boxes through the same bake so they live in
            # the visual coordinate frame. A page with no /Rotate is left
            # untouched: rewriting its content for nothing only adds risk.
            if pre["rot"]:
                page.transfer_rotation_to_content()
            visual_boxes, vw, vh = _bake_rotate_boxes(
                pre["boxes"], pre["raw_w"], pre["raw_h"], pre["rot"],
            )

            is_landscape = vw > vh
            needs_rotate = (
                (dominant == "portrait" and is_landscape)
                or (dominant == "landscape" and not is_landscape)
            )

            if not needs_rotate:
                writer.add_page(page)
                per_page_post.append({
                    "rotated": False,
                    "boxes_out": visual_boxes,
                })
                continue

            # Step 2: composite onto a swapped-dimensions blank page with a
            # 90° CCW for landscape-to-portrait; retain CW for presentations.
            new_page = writer.add_blank_page(width=vh, height=vw)
            transform = (
                Transformation()
                .rotate(90 if dominant == "portrait" else -90)
                .translate(vh if dominant == "portrait" else 0,
                           0 if dominant == "portrait" else vw)
            )
            new_page.merge_transformed_page(page, transform)

            # Step 3: rotate the visual boxes by the same content transform.
            rotated_boxes: dict[str, list[float]] = {}
            for k, b in visual_boxes.items():
                rotated_boxes[k] = _rotate_box(b, vw, vh)
            per_page_post.append({
                "rotated": True,
                "boxes_out": rotated_boxes,
            })
            rotated += 1

        with open(out_pdf, "wb") as f:
            writer.write(f)

        # ── Post-pass: stamp boxes onto the output pages with pikepdf so
        # the saved file genuinely carries /TrimBox /BleedBox /CropBox
        # /ArtBox where they existed on the input. ──
        try:
            with pikepdf.open(out_pdf, allow_overwriting_input=True) as out_pdf_obj:
                for page_idx, post in enumerate(per_page_post):
                    if page_idx >= len(out_pdf_obj.pages):
                        break
                    page = out_pdf_obj.pages[page_idx]
                    for key, box in (post.get("boxes_out") or {}).items():
                        try:
                            page[key] = pikepdf.Array(
                                [float(box[0]), float(box[1]),
                                 float(box[2]), float(box[3])]
                            )
                        except Exception as exc:
                            logger.warning(
                                "normalize_orientation: failed to stamp %s on page %d: %s",
                                key, page_idx + 1, exc,
                            )
                out_pdf_obj.save(out_pdf)
        except Exception as exc:
            logger.warning(
                "normalize_orientation: pikepdf box stamp pass failed: %s", exc,
            )

        # Turning pages rewrites the file, and a rewrite can empty a page
        # without reporting an error: never hand such a file on.
        if rotated:
            from app.services import font_check

            lost = font_check.lost_pages(
                src, out_pdf, gs_bin=settings.ghostscript_bin, min_ink=0.002, kept=0.02,
            )
            if lost:
                logger.error("normalize_orientation: left page(s) %s blank", lost)
                raise ValueError(
                    "This file could not be prepared safely: page(s) "
                    + ", ".join(map(str, lost[:20]))
                    + " came out blank while its pages were being turned. "
                    "Please export the PDF again and re-upload it. [stage: orientation]"
                )

        return {
            "pages_rotated": rotated,
            "total_pages": total,
            "skipped": rotated == 0,
        }

    def grayscale(self, src: Path, out_pdf: Path) -> Path:
        """
        Strategy ladder for pure-K text greyscale conversion.

        Acrobat's Output Preview (SWOP simulation) is the ground truth the
        operator sees. DeviceGray content is rendered through a tone curve
        in Acrobat — that's the "98% Black" we kept seeing. To force a
        true 100% K reading we have to write the text as DeviceCMYK with
        operands ``0 0 0 1`` (k operator) in the page content stream.

        Order:
          1. ``gray_to_kchannel``  → first flatten everything to DeviceGray
             via mutool (or GS as backup), THEN walk each page content
             stream with pikepdf and rewrite every near-black ``g``/``G``
             /``rg``/``RG`` operator to its DeviceCMYK ``0 0 0 1 k``/``K``
             equivalent. Acrobat now samples Process Black 100%.
          2. ``gs_cmyk_no_icc``    → Ghostscript pdfwrite CMYK with NO
             ICC profile (Ghostscript maps DeviceGray to K directly when
             ICC tagging is absent).
          3. ``gs_two_pass``       → previous two-pass CMYK→Gray (legacy
             fallback — produces DeviceGray output).
          4. ``gs_single_pass``    → single-pass Gray (last resort).

        Each candidate is verified with ``verify_pure_black_text``. Gate
        is tightened to ``min_k_pct >= 99`` and ``max_cmy_pct <= 2`` so a
        98% K result no longer slips through.
        """
        candidates: list[tuple[str, Path]] = []
        attempts: list[dict] = []

        # Order matters: prefer strategies that re-encode raster images so a
        # full-colour figure on (say) page 24 actually loses its colour. The
        # mutool-first path is demoted because `mutool convert -O colorspace=gray`
        # is not a reliable image converter for PDF output.
        for strategy_name, runner in (
            ("gs_two_pass", self._grayscale_via_gs_two_pass),
            ("gs_cmyk_no_icc", self._grayscale_via_gs_cmyk_no_icc),
            ("gs_single_pass_then_k", self._grayscale_via_gs_then_k),
            ("gray_to_kchannel", self._grayscale_via_gray_then_k),
            ("gs_single_pass", self._grayscale_via_gs_single_pass),
        ):
            candidate = out_pdf.with_suffix(f".candidate.{strategy_name}.pdf")
            try:
                ok = runner(src, candidate)
            except Exception as exc:
                logger.warning("grayscale[%s] raised: %s", strategy_name, exc)
                attempts.append({"strategy": strategy_name, "ok": False, "error": str(exc)})
                continue
            if not ok or not candidate.exists() or candidate.stat().st_size == 0:
                attempts.append({"strategy": strategy_name, "ok": False, "error": "no_output"})
                continue

            black_text = self.verify_pure_black_text(candidate)
            colour_leak = self.verify_no_colour_leak(candidate)
            attempts.append({
                "strategy": strategy_name,
                "black_text_check": black_text,
                "colour_leak_check": colour_leak,
            })
            candidates.append((strategy_name, candidate))

            text_ok = black_text.get("pure_k_ok") or black_text.get("near_black_pixels") == 0
            leak_ok = colour_leak.get("no_leak") is True
            if text_ok and leak_ok:
                logger.info(
                    "grayscale[%s]: both gates passed (text=%s leak=%s)",
                    strategy_name, black_text, colour_leak,
                )
                candidate.replace(out_pdf)
                self._cleanup_candidates(candidates, keep=out_pdf)
                self.last_grayscale_report = {
                    "strategy": strategy_name,
                    "black_text_check": black_text,
                    "colour_leak_check": colour_leak,
                    "attempts": attempts,
                }
                return out_pdf

            logger.warning(
                "grayscale[%s]: gate failed — text_ok=%s leak_ok=%s colour_pages=%s",
                strategy_name, text_ok, leak_ok, colour_leak.get("colour_pages"),
            )

        # No strategy passed both gates — pick the candidate with the fewest
        # colour-leaking pages (primary) and best K (secondary).
        if candidates:
            def _score(name_path):
                for a in attempts:
                    if a.get("strategy") == name_path[0] and "colour_leak_check" in a:
                        leak = a["colour_leak_check"] or {}
                        text = a["black_text_check"] or {}
                        n_leak = len(leak.get("colour_pages") or [])
                        min_k = float(text.get("min_k_pct") or 0)
                        max_cmy = float(text.get("max_cmy_pct") or 100)
                        # Lower n_leak is better → negate for descending sort.
                        return (-n_leak, min_k, -max_cmy)
                return (-9999, 0.0, -100.0)
            candidates.sort(key=_score, reverse=True)
            best_name, best_path = candidates[0]
            best_path.replace(out_pdf)
            self._cleanup_candidates(candidates, keep=out_pdf)
            best_attempt = next(
                (a for a in attempts if a.get("strategy") == best_name and "colour_leak_check" in a),
                {},
            )
            self.last_grayscale_report = {
                "strategy": f"{best_name} (gate_failed)",
                "black_text_check": best_attempt.get("black_text_check"),
                "colour_leak_check": best_attempt.get("colour_leak_check"),
                "attempts": attempts,
            }
            logger.error(
                "grayscale: no strategy passed both gates; kept %s (colour_pages=%s)",
                best_name,
                (best_attempt.get("colour_leak_check") or {}).get("colour_pages"),
            )
            return out_pdf

        raise RuntimeError(f"grayscale: all strategies failed: {attempts}")

    def _cleanup_candidates(self, candidates: list[tuple[str, Path]], keep: Path) -> None:
        for _, p in candidates:
            try:
                if p.exists() and p.resolve() != keep.resolve():
                    p.unlink()
            except Exception:
                pass

    # ------------------------------------------------------------------
    # Strategy 1: gray flatten + pikepdf content-stream K-channel rewrite
    # ------------------------------------------------------------------
    def _grayscale_via_gray_then_k(self, src: Path, out_pdf: Path) -> bool:
        """Flatten to DeviceGray, then rewrite near-black operators to
        DeviceCMYK ``0 0 0 1 k``. Acrobat reads this as Process Black 100%.
        """
        # Step A: flatten to DeviceGray. Prefer mutool (no ICC tone curve);
        # fall back to single-pass GS if mutool is missing.
        gray_intermediate = out_pdf.with_suffix(".gray-stage.pdf")
        flattened = self._mutool_to_gray(src, gray_intermediate)
        if not flattened:
            if not self._grayscale_via_gs_single_pass(src, gray_intermediate):
                return False

        # Step B: walk content streams, replace near-black g/G/rg/RG with
        # explicit DeviceCMYK k/K (0 0 0 1).
        try:
            n_pages, n_rewrites = self._rewrite_black_to_k(gray_intermediate, out_pdf)
            logger.info(
                "grayscale[gray_to_kchannel]: rewrote %d operators across %d pages",
                n_rewrites, n_pages,
            )
        except Exception as exc:
            logger.warning("grayscale[gray_to_kchannel] pikepdf rewrite failed: %s", exc)
            # Even without rewrite, the gray intermediate is a valid output
            # — let it through so the verifier can score it honestly.
            try:
                gray_intermediate.replace(out_pdf)
            except Exception:
                return False
        finally:
            try:
                gray_intermediate.unlink(missing_ok=True)
            except Exception:
                pass
        return out_pdf.exists() and out_pdf.stat().st_size > 0

    def _grayscale_via_gs_then_k(self, src: Path, out_pdf: Path) -> bool:
        """Same as gray_to_kchannel but uses Ghostscript (single-pass Gray)
        as the flatten step instead of mutool. GS re-encodes raster images
        through the DeviceGray ProcessColorModel, so a colour figure on
        page 24 actually becomes B&W (whereas mutool's PDF-output gray
        option leaves embedded images unchanged).
        """
        gray_intermediate = out_pdf.with_suffix(".gs-gray-stage.pdf")
        if not self._grayscale_via_gs_single_pass(src, gray_intermediate):
            return False
        try:
            n_pages, n_rewrites = self._rewrite_black_to_k(gray_intermediate, out_pdf)
            logger.info(
                "grayscale[gs_single_pass_then_k]: rewrote %d operators across %d pages",
                n_rewrites, n_pages,
            )
        except Exception as exc:
            logger.warning("grayscale[gs_single_pass_then_k] rewrite failed: %s", exc)
            try:
                gray_intermediate.replace(out_pdf)
            except Exception:
                return False
        finally:
            try:
                gray_intermediate.unlink(missing_ok=True)
            except Exception:
                pass
        return out_pdf.exists() and out_pdf.stat().st_size > 0

    def _mutool_to_gray(self, src: Path, out_pdf: Path) -> bool:
        import shutil as _shutil
        mutool = _shutil.which(settings.mutool_bin)
        if not mutool:
            return False
        cmd = [
            mutool, "convert",
            "-F", "pdf",
            "-O", "colorspace=gray,compression=flate,garbage=compact",
            "-o", str(out_pdf), str(src),
        ]
        proc = subprocess.run(cmd, capture_output=True, text=True)
        if proc.returncode != 0:
            logger.warning("mutool gray rc=%s stderr=%r", proc.returncode, (proc.stderr or "")[-300:])
            return False
        try:
            cleaned = out_pdf.with_suffix(".cleaned.pdf")
            r = subprocess.run([mutool, "clean", "-ggg", str(out_pdf), str(cleaned)],
                               capture_output=True, text=True)
            if r.returncode == 0 and cleaned.exists() and cleaned.stat().st_size > 0:
                cleaned.replace(out_pdf)
            else:
                cleaned.unlink(missing_ok=True)
        except Exception:
            pass
        return out_pdf.exists() and out_pdf.stat().st_size > 0

    def _rewrite_black_to_k(self, src: Path, out_pdf: Path) -> tuple[int, int]:
        """Rewrite content-stream colour operators so near-black fills/strokes
        become explicit DeviceCMYK ``0 0 0 1 k`` / ``K``.

        Handles:
          - ``g``  (non-stroke gray)   → ``k`` when operand <= threshold
          - ``G``  (stroke gray)        → ``K`` when operand <= threshold
          - ``rg`` (non-stroke RGB)     → ``k`` when r,g,b all <= threshold
          - ``RG`` (stroke RGB)         → ``K`` when r,g,b all <= threshold
        """
        from pikepdf import (
            Pdf,
            Operator,
            ContentStreamInstruction,
            parse_content_stream,
            unparse_content_stream,
        )

        BLACK_THRESHOLD = 0.06  # ≈ 15/255; covers "near black" tone curve drift.
        op_g = Operator("g")
        op_G = Operator("G")
        op_rg = Operator("rg")
        op_RG = Operator("RG")
        op_k = Operator("k")
        op_K = Operator("K")

        def _as_float(x) -> float | None:
            try:
                return float(x)
            except Exception:
                return None

        def _is_near_black(values: list[float]) -> bool:
            return all(v is not None and v <= BLACK_THRESHOLD for v in values)

        n_pages = 0
        n_rewrites = 0
        with pikepdf.open(src) as pdf:
            for page in pdf.pages:
                n_pages += 1
                try:
                    instructions = list(parse_content_stream(page))
                except Exception as exc:
                    logger.debug("rewrite: parse failed on page, skipping: %s", exc)
                    continue
                changed = False
                new_instructions: list[ContentStreamInstruction] = []
                for inst in instructions:
                    op = inst.operator
                    operands = list(inst.operands)
                    replaced = None
                    if op == op_g and len(operands) == 1:
                        v = _as_float(operands[0])
                        if v is not None and v <= BLACK_THRESHOLD:
                            replaced = ContentStreamInstruction([0, 0, 0, 1], op_k)
                    elif op == op_G and len(operands) == 1:
                        v = _as_float(operands[0])
                        if v is not None and v <= BLACK_THRESHOLD:
                            replaced = ContentStreamInstruction([0, 0, 0, 1], op_K)
                    elif op == op_rg and len(operands) == 3:
                        vs = [_as_float(o) for o in operands]
                        if _is_near_black(vs):
                            replaced = ContentStreamInstruction([0, 0, 0, 1], op_k)
                    elif op == op_RG and len(operands) == 3:
                        vs = [_as_float(o) for o in operands]
                        if _is_near_black(vs):
                            replaced = ContentStreamInstruction([0, 0, 0, 1], op_K)
                    if replaced is not None:
                        new_instructions.append(replaced)
                        n_rewrites += 1
                        changed = True
                    else:
                        new_instructions.append(inst)
                if changed:
                    try:
                        page.Contents = pdf.make_stream(unparse_content_stream(new_instructions))
                    except Exception as exc:
                        logger.debug("rewrite: write-back failed on page: %s", exc)
            pdf.save(out_pdf)
        return n_pages, n_rewrites

    # ------------------------------------------------------------------
    # Strategy 2: Ghostscript CMYK without ICC profile
    # ------------------------------------------------------------------
    def _grayscale_via_gs_cmyk_no_icc(self, src: Path, out_pdf: Path) -> bool:
        """Ghostscript pdfwrite to CMYK with no Default*Profile overrides.
        Without an ICC tagging round-trip, pdfwrite maps DeviceGray to the
        K channel directly (its documented optimisation), and RGB(0,0,0)
        through the device-CMYK conversion lands at K=1, C=M=Y=0.
        """
        # Pre-flatten to gray first so colour content also lands K-only.
        gray = out_pdf.with_suffix(".gray-pre.pdf")
        if not self._mutool_to_gray(src, gray):
            if not self._grayscale_via_gs_single_pass(src, gray):
                return False
        try:
            cmd = [
                settings.ghostscript_bin,
                "-dSAFER", "-dBATCH", "-dNOPAUSE",
                "-dAutoRotatePages=/None",
                "-sDEVICE=pdfwrite",
                "-dCompatibilityLevel=1.7",
                "-sColorConversionStrategy=CMYK",
                "-dProcessColorModel=/DeviceCMYK",
                "-dKPreserve=2",
                "-dBlackText=true",
                "-dBlackVector=true",
                "-dPreserveOverprintSettings=true",
                "-o", str(out_pdf), str(gray),
            ]
            proc = subprocess.run(cmd, capture_output=True, text=True)
            if proc.returncode != 0:
                logger.warning("grayscale[gs_cmyk_no_icc] rc=%s stderr=%r",
                               proc.returncode, (proc.stderr or "")[-300:])
                return False
        finally:
            try:
                gray.unlink(missing_ok=True)
            except Exception:
                pass
        return out_pdf.exists() and out_pdf.stat().st_size > 0

    def _grayscale_via_gs_two_pass(self, src: Path, out_pdf: Path) -> bool:
        """Ghostscript: RGB→CMYK (K-only forced) → DeviceGray."""
        from app.services.icc_profiles import resolve_profile

        icc_dir = str(ICC_DIR)
        src_dir = str(src.parent)
        out_dir = str(out_pdf.parent)

        profile_flags: list[str] = []
        try:
            profile_flags.append(f"-sDefaultRGBProfile={resolve_profile('srgb')}")
        except (FileNotFoundError, ValueError):
            pass
        try:
            profile_flags.append(f"-sDefaultCMYKProfile={resolve_profile('fogra39')}")
        except (FileNotFoundError, ValueError):
            pass
        if profile_flags:
            profile_flags.append("-dOverrideICC=true")

        common = [
            settings.ghostscript_bin,
            "-dSAFER",
            f"--permit-file-read={icc_dir}",
            f"--permit-file-read={src_dir}",
            f"--permit-file-write={out_dir}",
            "-dBATCH", "-dNOPAUSE",
            "-dAutoRotatePages=/None",
            "-dNumRenderingThreads=4",
            "-sDEVICE=pdfwrite",
            "-dCompatibilityLevel=1.7",
        ]

        stage_a = out_pdf.with_suffix(".stageA.pdf")
        stage_a_cmd = [
            *common,
            "-sColorConversionStrategy=CMYK",
            "-dProcessColorModel=/DeviceCMYK",
            *profile_flags,
            "-dRenderIntent=1",
            "-dBlackPtComp=true",
            "-dKPreserve=2",
            "-dBlackText=true",
            "-dBlackVector=true",
            "-dPreserveOverprintSettings=true",
            "-dHaveTransparency=true",
            "-o", str(stage_a), str(src),
        ]
        proc_a = subprocess.run(stage_a_cmd, capture_output=True, text=True)
        if proc_a.returncode != 0 or not stage_a.exists() or stage_a.stat().st_size == 0:
            logger.warning("grayscale[gs_two_pass] stage A rc=%s stderr=%r",
                           proc_a.returncode, (proc_a.stderr or "")[-300:])
            return False

        stage_b_cmd = [
            *common,
            "-sColorConversionStrategy=Gray",
            "-dProcessColorModel=/DeviceGray",
            *profile_flags,
            "-dRenderIntent=1",
            "-dBlackPtComp=true",
            "-dAutoFilterGrayImages=false",
            "-dGrayImageFilter=/FlateEncode",
            "-dDownsampleGrayImages=false",
            "-o", str(out_pdf), str(stage_a),
        ]
        proc_b = subprocess.run(stage_b_cmd, capture_output=True, text=True)
        try:
            stage_a.unlink()
        except Exception:
            pass
        if proc_b.returncode != 0 or not out_pdf.exists() or out_pdf.stat().st_size == 0:
            logger.warning("grayscale[gs_two_pass] stage B rc=%s stderr=%r",
                           proc_b.returncode, (proc_b.stderr or "")[-300:])
            return False
        return True

    def _grayscale_via_gs_single_pass(self, src: Path, out_pdf: Path) -> bool:
        """Legacy single-pass Ghostscript Gray (last-resort fallback)."""
        cmd = [
            settings.ghostscript_bin,
            "-dSAFER", "-dBATCH", "-dNOPAUSE",
            "-sDEVICE=pdfwrite",
            "-dCompatibilityLevel=1.7",
            "-sColorConversionStrategy=Gray",
            "-dProcessColorModel=/DeviceGray",
            "-o", str(out_pdf), str(src),
        ]
        proc = subprocess.run(cmd, capture_output=True, text=True)
        if proc.returncode != 0:
            logger.warning("grayscale[gs_single_pass] rc=%s stderr=%r",
                           proc.returncode, (proc.stderr or "")[-300:])
            return False
        return out_pdf.exists() and out_pdf.stat().st_size > 0



    def verify_pure_black_text(self, src: Path) -> dict:
        """
        Rasterise page 1 to a CMYK TIFF and report the K/CMY distribution of
        near-black pixels. Result lands in ``assembly_report.colour_check``
        so the operator has proof that text is true K-only.

        Returns a dict like:
            {
              "checked": True,
              "near_black_pixels": 12345,
              "min_k_pct": 100.0,        # smallest K among near-black px
              "max_cmy_pct": 0.0,        # largest C+M+Y sum among same
              "pure_k_ok": True,         # min_k >= 95 and max_cmy <= 5
            }

        Failures (missing PIL, GS error, no page) are non-fatal — we just
        return ``{"checked": False, "reason": "..."}``.
        """
        try:
            import tempfile
            from PIL import Image  # type: ignore
        except Exception as exc:
            return {"checked": False, "reason": f"pillow_unavailable: {exc}"}

        if not src.exists() or src.stat().st_size == 0:
            return {"checked": False, "reason": "missing_input"}

        with tempfile.TemporaryDirectory() as td:
            out_tiff = Path(td) / "page1.tif"
            cmd = [
                settings.ghostscript_bin,
                "-dSAFER",
                f"--permit-file-read={src.parent}",
                f"--permit-file-write={td}",
                "-dBATCH", "-dNOPAUSE",
                "-sDEVICE=tiff32nc",     # 32-bit CMYK
                "-r150",
                "-dFirstPage=1", "-dLastPage=1",
                "-o", str(out_tiff), str(src),
            ]
            try:
                proc = subprocess.run(cmd, capture_output=True, text=True)
            except Exception as exc:
                return {"checked": False, "reason": f"gs_raised: {exc}"}
            if proc.returncode != 0 or not out_tiff.exists():
                return {
                    "checked": False,
                    "reason": f"gs_rc={proc.returncode}",
                    "stderr": (proc.stderr or "")[-200:],
                }

            try:
                im = Image.open(out_tiff)
                if im.mode != "CMYK":
                    im = im.convert("CMYK")
                # Downsample to keep this fast on multi-MP rasters.
                w, h = im.size
                scale = max(1, max(w, h) // 800)
                if scale > 1:
                    im = im.resize((w // scale, h // scale), Image.NEAREST)
                px = im.load()
                W, H = im.size
                near_black = 0
                min_k = 256
                max_cmy = 0
                for y in range(H):
                    for x in range(W):
                        c, m, yv, k = px[x, y]
                        cmy = c + m + yv
                        # Near-black classification: high K and low CMY,
                        # OR very dark composite (k+cmy/3 > 200).
                        if k >= 200 or (k + cmy // 3) >= 220:
                            near_black += 1
                            if k < min_k:
                                min_k = k
                            if cmy > max_cmy:
                                max_cmy = cmy
                if near_black == 0:
                    return {"checked": True, "near_black_pixels": 0, "reason": "no_near_black_text"}
                min_k_pct = round((min_k / 255.0) * 100.0, 2)
                max_cmy_pct = round((max_cmy / (3 * 255.0)) * 100.0, 2)
                return {
                    "checked": True,
                    "near_black_pixels": near_black,
                    "min_k_pct": min_k_pct,
                    "max_cmy_pct": max_cmy_pct,
                    "pure_k_ok": (min_k_pct >= 99.0 and max_cmy_pct <= 2.0),
                }
            except Exception as exc:
                return {"checked": False, "reason": f"pillow_raised: {exc}"}


    def verify_no_colour_leak(self, src: Path, dpi: int = 72) -> dict:
        """Rasterise EVERY page to CMYK and report any page that still has
        meaningful C/M/Y content (i.e. colour images/vectors that survived
        greyscale conversion).

        A pixel is considered "coloured" when any of C, M, Y exceeds a
        small threshold AND it isn't essentially white. Pages are flagged
        when their coloured-pixel ratio exceeds ``page_threshold`` of the
        sampled area.

        Returns:
            {
              "checked": True,
              "pages_checked": N,
              "colour_pages": [24, ...],   # 1-based page numbers
              "worst_page": 24,
              "worst_pct": 38.2,           # % of pixels with colour
              "no_leak": False,
            }
        """
        try:
            import tempfile
            from PIL import Image  # type: ignore
        except Exception as exc:
            return {"checked": False, "reason": f"pillow_unavailable: {exc}"}

        if not src.exists() or src.stat().st_size == 0:
            return {"checked": False, "reason": "missing_input"}

        # Per-pixel: any CMY channel > this (out of 255) counts as colour.
        PIXEL_CMY_THRESHOLD = 12      # ≈ 5%
        # Per-page: more than this fraction of coloured pixels = leak.
        PAGE_LEAK_RATIO = 0.005       # 0.5% of the page

        with tempfile.TemporaryDirectory() as td:
            out_pattern = Path(td) / "page-%04d.tif"
            cmd = [
                settings.ghostscript_bin,
                "-dSAFER",
                f"--permit-file-read={src.parent}",
                f"--permit-file-write={td}",
                "-dBATCH", "-dNOPAUSE",
                "-sDEVICE=tiff32nc",
                f"-r{dpi}",
                "-o", str(out_pattern), str(src),
            ]
            try:
                proc = subprocess.run(cmd, capture_output=True, text=True, timeout=300)
            except Exception as exc:
                return {"checked": False, "reason": f"gs_raised: {exc}"}
            if proc.returncode != 0:
                return {
                    "checked": False,
                    "reason": f"gs_rc={proc.returncode}",
                    "stderr": (proc.stderr or "")[-200:],
                }

            tiffs = sorted(Path(td).glob("page-*.tif"))
            if not tiffs:
                return {"checked": False, "reason": "no_pages_rasterised"}

            colour_pages: list[int] = []
            worst_page = 0
            worst_pct = 0.0

            for tif in tiffs:
                try:
                    page_num = int(tif.stem.split("-")[-1])
                except Exception:
                    continue
                try:
                    im = Image.open(tif)
                    if im.mode != "CMYK":
                        im = im.convert("CMYK")
                    # Downsample for speed; preserves any meaningful colour patch.
                    w, h = im.size
                    scale = max(1, max(w, h) // 400)
                    if scale > 1:
                        im = im.resize((w // scale, h // scale), Image.NEAREST)
                    W, H = im.size
                    total = W * H
                    if total == 0:
                        continue
                    # Use channel extrema so we can short-circuit fully-K pages
                    # without iterating every pixel.
                    c_band, m_band, y_band, _k_band = im.split()
                    c_max = c_band.getextrema()[1]
                    m_max = m_band.getextrema()[1]
                    y_max = y_band.getextrema()[1]
                    if max(c_max, m_max, y_max) <= PIXEL_CMY_THRESHOLD:
                        continue  # zero CMY content on this page
                    # Count pixels with any CMY > threshold.
                    px = im.load()
                    coloured = 0
                    for yy in range(H):
                        for xx in range(W):
                            c, m, yv, _k = px[xx, yy]
                            if c > PIXEL_CMY_THRESHOLD or m > PIXEL_CMY_THRESHOLD or yv > PIXEL_CMY_THRESHOLD:
                                coloured += 1
                    pct = (coloured / total) * 100.0
                    if (coloured / total) >= PAGE_LEAK_RATIO:
                        colour_pages.append(page_num)
                        if pct > worst_pct:
                            worst_pct = pct
                            worst_page = page_num
                except Exception as exc:
                    logger.debug("colour-leak verify: page %s raised: %s", page_num, exc)
                    continue

            return {
                "checked": True,
                "pages_checked": len(tiffs),
                "colour_pages": colour_pages,
                "worst_page": worst_page,
                "worst_pct": round(worst_pct, 2),
                "no_leak": len(colour_pages) == 0,
            }





    def rgb_to_cmyk(self, src: Path, out_pdf: Path, icc_profile: str | None = None) -> Path:
        resolved_icc = resolve_icc_profile(icc_profile)

        cmd = [
            settings.ghostscript_bin,
            "-dBATCH",
            "-dNOPAUSE",
            "-dAutoRotatePages=/None",
            "-sDEVICE=pdfwrite",
            "-sColorConversionStrategy=CMYK",
            "-o",
            str(out_pdf),
        ]

        if resolved_icc:
            cmd.append(f"-sDefaultCMYKProfile={resolved_icc}")
            cmd.append("-dOverrideICC=true")

        cmd.append(str(src))
        subprocess.run(cmd, check=True)
        return out_pdf

    def _gs_rasterize_pages(
        self,
        src: Path,
        out_prefix: Path,
        dpi: int,
        fmt: str,
        first_page: int | None,
        last_page: int | None,
    ) -> None:
        """Run a single Ghostscript invocation. No completeness check; the
        caller (`rasterize_preview`) verifies and retries any missing pages.

        IMPORTANT: Ghostscript's ``%03d`` in ``-sOutputFile`` is the
        *sequential output index* (always starts at 1), NOT the source
        page number. So a call with ``-dFirstPage=5 -dLastPage=5`` would
        write ``page-001.png``, not ``page-005.png`` — which silently
        confused both the per-page renderer and the completeness verifier
        and was the root cause of the "17 of 18 pages missing" failures
        seen with multi-page PDFs.

        Two cases:
          * Single-page render (first==last): write directly to a stable
            ``<prefix>-<NNN>.<fmt>`` file, no GS placeholder at all. This
            also makes parallel calls collision-free.
          * Multi-page batch: keep ``%03d`` for GS, then RENAME the
            sequentially-numbered outputs to use the source page number
            so downstream globbing sees the right files.
        """
        out_prefix.parent.mkdir(parents=True, exist_ok=True)
        device = "png16m" if fmt == "png" else "jpeg"

        # Single-page fast path — write directly with the source page
        # number embedded, no GS placeholder collision possible.
        if (
            first_page is not None
            and last_page is not None
            and first_page == last_page
        ):
            target = Path(f"{out_prefix}-{first_page:03d}.{fmt}")
            cmd = [
                settings.ghostscript_bin,
                "-dNOPAUSE",
                "-dBATCH",
                "-dSAFER",
                *_gs_thread_flags(),
                f"-r{dpi}",
                f"-sDEVICE={device}",
                f"-sOutputFile={target}",
                f"-dFirstPage={first_page}",
                f"-dLastPage={last_page}",
                str(src),
            ]
            # Timeout: GS can wedge on corrupt XObjects/streams.
            subprocess.run(cmd, check=True, timeout=min(180.0, 12.0))
            return

        # Multi-page batch — let GS use its sequential numbering, then
        # rename to source page numbers.
        pattern = str(out_prefix) + "-%03d." + fmt
        cmd = [
            settings.ghostscript_bin,
            "-dNOPAUSE",
            "-dBATCH",
            "-dSAFER",
            *_gs_thread_flags(),
            f"-r{dpi}",
            f"-sDEVICE={device}",
            f"-sOutputFile={pattern}",
        ]
        if first_page is not None:
            cmd.append(f"-dFirstPage={first_page}")
        if last_page is not None:
            cmd.append(f"-dLastPage={last_page}")
        cmd.append(str(src))
        # Timeout: 10s base + 2s/page, cap 180s. Matches mutool path.
        _gs_pc = max(1, ((last_page or first_page or 1) - (first_page or 1) + 1))
        subprocess.run(cmd, check=True, timeout=min(180.0, 10.0 + 2.0 * _gs_pc))

        # Re-map sequential indices → source page numbers.
        # GS produced files like <prefix>-001.png, -002.png, ... in order,
        # corresponding to source pages first_page, first_page+1, ...
        if first_page is not None and first_page != 1:
            base_dir = out_prefix.parent
            base_name = out_prefix.name
            existing = sorted(base_dir.glob(f"{base_name}-*.{fmt}"))
            # Identify the freshly written sequential files (those whose
            # trailing index falls in the GS sequential range 1..N where
            # N = (last_page or first_page) - first_page + 1).
            count = (last_page or first_page) - first_page + 1
            seq_to_src: list[tuple[Path, Path]] = []
            for i in range(1, count + 1):
                seq_path = base_dir / f"{base_name}-{i:03d}.{fmt}"
                src_page = first_page + i - 1
                target_path = base_dir / f"{base_name}-{src_page:03d}.{fmt}"
                if seq_path.exists() and seq_path != target_path:
                    seq_to_src.append((seq_path, target_path))
            # Rename in REVERSE so we don't clobber a still-needed seq
            # file (e.g. renaming -001 → -002 before -002 has been moved).
            for seq_path, target_path in reversed(seq_to_src):
                # If target already exists from a prior partial run,
                # remove it first — the fresh GS output supersedes it.
                if target_path.exists():
                    target_path.unlink()
                seq_path.rename(target_path)


    def rasterize_pages_mutool(
        self,
        src: Path,
        out_prefix: Path,
        dpi: int,
        first_page: int,
        last_page: int,
        fmt: str = "jpeg",
        quality: int | None = None,
        timeout_seconds: float | None = None,
    ) -> list[Path]:
        """Rasterize a contiguous page range with a SINGLE ``mutool draw``
        invocation, then VERIFY every requested page produced a file.

        Why MuPDF instead of Ghostscript: ``mutool draw`` is purpose-built
        for "PDF page → pixels" and is several times faster than GS on
        multi-page rasterisation with much lower RAM.

        Contract: returns the sorted list of output files. Raises
        :class:`MutoolRenderError` (with the exact command, stderr tail,
        files produced and missing page numbers) if MuPDF returned a
        non-zero exit OR did not produce one file per requested page.
        Callers MUST treat any partial result as a hard failure — silently
        falling back used to mask the real problem and let Ghostscript run
        per-page for minutes.

        IMPORTANT: ``quality`` is accepted for backwards compatibility but
        is no longer forwarded as ``-O quality=N``. Per the MuPDF docs the
        ``-O`` flag controls overprint simulation (values 0/1/2), and a
        token like ``quality=90`` is silently ignored or rejected depending
        on the build. We rely on the default JPEG quality from the writer.

        ``timeout_seconds`` (default: 10s + 2s per page, capped at 180s)
        prevents a malformed PDF from wedging a worker forever.
        """
        import shutil as _shutil
        mutool = _shutil.which(settings.mutool_bin) or settings.mutool_bin

        # Honour the caller's preferred format, but transparently downgrade
        # to whatever this MuPDF build actually supports.
        probed_fmt, probed_ext = _mutool_probe(mutool)
        if fmt == "jpeg" and probed_fmt in ("jpeg", "jpg"):
            effective_fmt, ext = probed_fmt, probed_ext
        elif fmt == "png":
            effective_fmt, ext = "png", "png"
        else:
            # Caller asked for something this build can't produce — use the
            # probed working format.
            effective_fmt, ext = probed_fmt, probed_ext

        out_prefix.parent.mkdir(parents=True, exist_ok=True)
        # Compute page_count and reusable base path bits BEFORE we touch any
        # variable that depends on them. The previous ordering referenced
        # `page_count`, `base_dir` and `base_name` before they were defined,
        # so any MuPDF fallback raised UnboundLocalError before doing useful
        # work and surfaced as a mysterious "missing page".
        page_count = max(1, last_page - first_page + 1)
        base_dir = out_prefix.parent
        base_name = out_prefix.name
        single_page_direct = page_count == 1
        if single_page_direct:
            # Ghostscript's %03d output counter restarts at 001 for every
            # invocation. Parallel single-page retries would otherwise fight
            # over page-001.jpg, so write the source page file directly.
            pattern = str(base_dir / f"{base_name}-{first_page:03d}.{ext}")
        else:
            pattern = str(out_prefix) + "-%03d." + ext

        # Clear any stale matching files from a prior partial run in this
        # output dir BEFORE invoking mutool. Otherwise the completeness
        # glob below can see a stale `page-003.<ext>` and falsely report
        # "all pages present" when this attempt actually skipped page 3.
        base_dir_pre = out_prefix.parent
        base_name_pre = out_prefix.name
        for stale in base_dir_pre.glob(base_name_pre + "-*." + ext):
            try:
                stale.unlink()
            except OSError:
                pass

        cmd = [
            mutool, "draw",
            "-q",                 # quiet — keep stderr for real errors
            "-F", effective_fmt,
            "-r", str(dpi),
        ]
        # Parallel banded rendering. `-B <h>` slices each page into h-px
        # tall bands; `-T <n>` renders bands concurrently. This is the
        # difference between using 1 core and using all 4 vCPUs of a
        # pdf-worker-light Cloud Run instance for a multi-page render.
        # Only safe when (a) the mupdf-tools build actually accepts the
        # flags (probed), and (b) we're rendering more than one page —
        # single-page renders don't benefit and threaded mode on a 1-page
        # job has been observed to behave oddly on some 1.x builds.
        threads = max(0, int(getattr(settings, 'mutool_render_threads', 0) or 0))
        band_h = max(0, int(getattr(settings, 'mutool_band_height', 0) or 0))
        banded_enabled = bool(getattr(settings, 'mutool_use_banded_threading', True))
        threading_supported = (
            _mutool_thread_probe(mutool) if (banded_enabled and threads > 0 and band_h > 0) else False
        )
        use_threading = (
            banded_enabled and threads > 0 and band_h > 0
            and page_count > 1 and threading_supported
        )
        if use_threading:
            cmd += ["-B", str(band_h), "-T", str(threads)]
        cmd += [
            "-o", pattern,
            str(src),
            f"{first_page}-{last_page}",
        ]

        if timeout_seconds is None:
            # Image-heavy A4 pages can take 10–15s each through MuPDF on
            # Cloud Run vCPUs. The old budget (10 + 2*N capped 180) killed
            # batches before they could finish on raster-heavy PDFs and
            # forced the per-page retry path with "missing pages" errors.
            timeout_seconds = min(600.0, 60.0 + 15.0 * page_count)

        def _run_mutool(cmd_to_run, timeout):
            t = time.monotonic()
            try:
                _proc = subprocess.run(
                    cmd_to_run, capture_output=True, text=True, timeout=timeout,
                )
                return (
                    False, _proc.returncode,
                    _proc.stderr or "", _proc.stdout or "",
                    int((time.monotonic() - t) * 1000),
                )
            except subprocess.TimeoutExpired as _exc:
                _stderr = (
                    (_exc.stderr.decode("utf-8", errors="replace") if isinstance(_exc.stderr, bytes) else (_exc.stderr or ""))
                    + f"\n[mutool draw timed out after {timeout:.0f}s]"
                )
                _stdout = _exc.stdout.decode("utf-8", errors="replace") if isinstance(_exc.stdout, bytes) else (_exc.stdout or "")
                return True, -1, _stderr, _stdout, int((time.monotonic() - t) * 1000)

        timed_out, returncode, stderr, stdout, elapsed_ms = _run_mutool(cmd, timeout_seconds)

        # If the threaded invocation failed with what looks like an option /
        # usage error, retry ONCE without `-B/-T`. Don't fall straight into
        # the per-page Ghostscript path because of an mupdf-tools build that
        # rejects the flags — that's the whole "24-page crawl" symptom.
        retried_unthreaded = False
        if use_threading and (returncode != 0 or timed_out):
            lowered = (stderr or "").lower()
            looks_like_option_error = (
                "usage" in lowered
                or "unrecognised" in lowered
                or "unknown option" in lowered
                or "invalid option" in lowered
                or "-b" in lowered  # mupdf often echoes the offending flag
                or "-t" in lowered
            )
            if looks_like_option_error:
                # Disable threading for the rest of this process so we don't
                # keep paying the failed-attempt cost on every subsequent page.
                _MUTOOL_THREAD_PROBE_CACHE[mutool] = False
                cmd_unthreaded = [
                    c for c in cmd
                    if c not in ("-B", str(band_h), "-T", str(threads))
                ]
                logger.warning(
                    "mutool batch threading failed (rc=%s) — retrying without -B/-T",
                    returncode,
                )
                timed_out, returncode, stderr, stdout, elapsed_ms_retry = _run_mutool(cmd_unthreaded, timeout_seconds)
                elapsed_ms += elapsed_ms_retry
                retried_unthreaded = True
                use_threading = False
                cmd = cmd_unthreaded



        # (timeout was already initialised above; the second copy here was
        # left over from an earlier refactor and never re-applied because
        # `_run_mutool` had already consumed the value.)

        # (subprocess.run already happened above via _run_mutool, possibly
        # twice if the threaded attempt was retried unthreaded.)


        # Normalise filenames to zero-padded `<prefix>-<NNN>.<ext>` so
        # downstream lookups (`page-001.jpg`, `page-012.jpg`, ...) work
        # regardless of whether the mutool build honoured the `%03d`
        # padding spec or wrote `<prefix>-<N>.<ext>`.
        base_dir = out_prefix.parent
        base_name = out_prefix.name
        for path in list(base_dir.glob(base_name + "-*." + ext)):
            stem_tail = path.stem.rsplit("-", 1)[-1]
            if stem_tail.isdigit():
                padded = base_dir / f"{base_name}-{int(stem_tail):03d}.{ext}"
                if padded != path:
                    if padded.exists():
                        padded.unlink()
                    path.rename(padded)

        # MuPDF versions disagree on `%d` for sub-ranges: some emit source
        # page numbers (page-006 for `6-8`), others emit sequential
        # (page-001..003). Map sequential output back onto the requested
        # page numbers so downstream lookup by source page number works.
        count = last_page - first_page + 1
        seq_to_src: list[tuple[Path, Path]] = []
        for i in range(1, count + 1):
            seq_path = base_dir / f"{base_name}-{i:03d}.{ext}"
            src_page = first_page + i - 1
            target_path = base_dir / f"{base_name}-{src_page:03d}.{ext}"
            if seq_path.exists() and seq_path != target_path and not target_path.exists():
                seq_to_src.append((seq_path, target_path))
        for seq_path, target_path in reversed(seq_to_src):
            if target_path.exists():
                target_path.unlink()
            seq_path.rename(target_path)

        produced = sorted(base_dir.glob(base_name + "-*." + ext))
        # Cross-check: every requested source page must exist AND be a
        # plausible image (>= 200 bytes). A zero-byte or near-empty file
        # is what we get when mutool aborts mid-page; treating it as
        # "present" would upload garbage and mark the asset ready with
        # broken thumbnails.
        MIN_IMG_BYTES = 200
        present_pages: set[int] = set()
        for p in produced:
            tail = p.stem.rsplit("-", 1)[-1]
            if tail.isdigit():
                try:
                    if p.stat().st_size >= MIN_IMG_BYTES:
                        present_pages.add(int(tail))
                except OSError:
                    pass
        expected = set(range(first_page, last_page + 1))
        missing = sorted(expected - present_pages)

        logger.info(
            "mutool_render: pages=%d-%d fmt=%s ext=%s dpi=%s threads=%d band=%d "
            "thread_supported=%s retried_unthreaded=%s rc=%d "
            "elapsed_ms=%d timed_out=%s produced=%d missing=%s",
            first_page, last_page, effective_fmt, ext, dpi,
            threads if use_threading else 1,
            band_h if use_threading else 0,
            threading_supported, retried_unthreaded,
            returncode, elapsed_ms, timed_out, len(produced), missing,
        )

        if returncode != 0 or missing or timed_out:
            raise MutoolRenderError(
                cmd=cmd,
                returncode=returncode,
                stderr=stderr,
                stdout=stdout,
                produced=[str(p) for p in produced],
                missing_pages=missing,
            )

        return produced

    def rasterize_one_page_mutool(
        self,
        src: Path,
        out_prefix: Path,
        dpi: int,
        page: int,
        fmt: str = "jpeg",
        timeout_seconds: float = 90.0,
    ) -> Path:
        """Render a SINGLE page with ``mutool draw`` and return its path.

        Used by the surgical per-page retry loop in ``generate_previews``
        when the batch render comes back with specific missing pages —
        single-page invocations are basically immune to the rare batch-mode
        edge cases that drop pages, and rendering them one-at-a-time avoids
        re-doing the pages that already succeeded.
        """
        produced = self.rasterize_pages_mutool(
            src, out_prefix, dpi=dpi,
            first_page=page, last_page=page,
            fmt=fmt,
            timeout_seconds=timeout_seconds,
        )
        for p in produced:
            tail = p.stem.rsplit("-", 1)[-1]
            if tail.isdigit() and int(tail) == page:
                return p
        # rasterize_pages_mutool already raised on missing, so this is
        # defensive only.
        raise MutoolRenderError(
            cmd=["mutool", "draw", "(single-page)"],
            returncode=0,
            stderr=f"single-page render for {page} returned no matching output",
            stdout="",
            produced=[str(p) for p in produced],
            missing_pages=[page],
        )

    # ------------------------------------------------------------------
    # Ghostscript direct-to-JPEG preview renderer (primary path).
    # ------------------------------------------------------------------
    # On real-world customer PDFs (Illustrator-exported brochures with
    # CMYK images, transparency groups, masks, gradients), `gs` rendering
    # straight to JPEG is consistently 3–5× faster end-to-end than
    # `mutool draw` → PNG → Pillow → JPEG. A locally benchmarked 8-page
    # A4 17 MB file at 150 DPI: gs ≈ 3.5s, poppler ≈ 4.3s, mutool path
    # (with PNG re-encode) > 60s. Ghostscript also handles transparency
    # via its in-process compositor, so it doesn't fall off a cliff on
    # the pages that made mutool wedge.
    def rasterize_pages_ghostscript_jpeg(
        self,
        src: Path,
        out_prefix: Path,
        dpi: int,
        first_page: int,
        last_page: int,
        quality: int = 85,
        timeout_seconds: float | None = None,
    ) -> list[Path]:
        """Rasterize a contiguous page range with ONE Ghostscript call,
        writing JPEGs directly. Files are renamed so the trailing index
        is the SOURCE page number (not GS's sequential output index).

        Raises :class:`RasterizationIncompleteError` if any requested page
        is missing or below the minimum image-size threshold after the run.
        """
        out_prefix.parent.mkdir(parents=True, exist_ok=True)
        page_count = max(1, last_page - first_page + 1)
        ext = "jpg"
        base_dir = out_prefix.parent
        base_name = out_prefix.name
        # Single-page renders skip the sequential->source rename pass by
        # writing directly to the final filename. This also keeps parallel
        # per-page retries from colliding on `page-001.jpg`.
        single_page_direct = (first_page == last_page)

        # Clear stale outputs in the target range so a partial prior run
        # can't masquerade as "complete".
        for p in range(first_page, last_page + 1):
            stale = base_dir / f"{base_name}-{p:03d}.{ext}"
            try:
                stale.unlink()
            except FileNotFoundError:
                pass
            except OSError:
                pass

        if single_page_direct:
            pattern = str(base_dir / f"{base_name}-{first_page:03d}.{ext}")
        else:
            pattern = str(out_prefix) + "-%03d." + ext
        cmd = [
            settings.ghostscript_bin,
            "-q",
            "-dSAFER",
            "-dBATCH",
            "-dNOPAUSE",
            *_gs_thread_flags(),
            "-sDEVICE=jpeg",
            f"-dJPEGQ={int(quality)}",
            f"-r{dpi}",
            f"-dFirstPage={first_page}",
            f"-dLastPage={last_page}",
            f"-sOutputFile={pattern}",
            str(src),
        ]

        if timeout_seconds is None:
            configured = float(getattr(settings, "preview_gs_batch_timeout_seconds", 90) or 90)
            timeout_seconds = max(10.0, configured)

        t0 = time.monotonic()
        timed_out = False
        try:
            proc = subprocess.run(
                cmd, capture_output=True, text=True, timeout=timeout_seconds,
            )
            returncode = proc.returncode
            stderr = proc.stderr or ""
            stdout = proc.stdout or ""
        except subprocess.TimeoutExpired as exc:
            timed_out = True
            returncode = -1
            stderr = (
                (exc.stderr.decode("utf-8", errors="replace")
                 if isinstance(exc.stderr, bytes) else (exc.stderr or ""))
                + f"\n[gs timed out after {timeout_seconds:.0f}s]"
            )
            stdout = (
                exc.stdout.decode("utf-8", errors="replace")
                if isinstance(exc.stdout, bytes) else (exc.stdout or "")
            )
        elapsed_ms = int((time.monotonic() - t0) * 1000)

        # GS's `%03d` is the sequential output index, NOT the source page
        # number — rename so downstream lookups (`page-005.jpg`) work
        # regardless of where the range started.
        if not single_page_direct:
            seq_to_src: list[tuple[Path, Path]] = []
            for i in range(1, page_count + 1):
                seq_path = base_dir / f"{base_name}-{i:03d}.{ext}"
                src_page = first_page + i - 1
                target_path = base_dir / f"{base_name}-{src_page:03d}.{ext}"
                if seq_path.exists() and seq_path != target_path:
                    seq_to_src.append((seq_path, target_path))
            for seq_path, target_path in reversed(seq_to_src):
                if target_path.exists():
                    try:
                        target_path.unlink()
                    except OSError:
                        pass
                try:
                    seq_path.rename(target_path)
                except OSError:
                    pass

        # Verify presence + actual image integrity. Ghostscript can leave a
        # truncated JPEG on abnormal exit; counting that as complete only moves
        # the failure downstream into thumbnail/upload and appears as a late
        # "missing page" in the UI.
        present_pages: set[int] = set()
        produced: list[Path] = []
        for p in range(first_page, last_page + 1):
            cand = base_dir / f"{base_name}-{p:03d}.{ext}"
            if cand.exists() and _valid_image_file(cand):
                present_pages.add(p)
                produced.append(cand)
        expected = set(range(first_page, last_page + 1))
        missing = sorted(expected - present_pages)

        logger.info(
            "gs_jpeg_render: pages=%d-%d dpi=%s q=%s rc=%d elapsed_ms=%d "
            "timed_out=%s produced=%d missing=%s",
            first_page, last_page, dpi, quality, returncode,
            elapsed_ms, timed_out, len(produced), missing,
        )

        if returncode != 0 or missing or timed_out:
            raise RasterizationIncompleteError(
                missing_pages=missing or list(expected),
                returncode=returncode,
                stderr=stderr,
                stdout=stdout,
                elapsed_ms=elapsed_ms,
                timed_out=timed_out,
                produced=[str(p) for p in produced],
                cmd=cmd,
            )

        return sorted(produced)

    def rasterize_one_page_ghostscript_jpeg(
        self,
        src: Path,
        out_prefix: Path,
        dpi: int,
        page: int,
        quality: int = 85,
        timeout_seconds: float | None = None,
    ) -> Path:
        """Render a SINGLE page with `gs` directly to JPEG. Used by the
        salvage retry pass when the batch missed something."""
        if timeout_seconds is None:
            timeout_seconds = float(getattr(settings, "preview_gs_page_timeout_seconds", 20) or 20)
        produced = self.rasterize_pages_ghostscript_jpeg(
            src, out_prefix,
            dpi=dpi, first_page=page, last_page=page,
            quality=quality, timeout_seconds=timeout_seconds,
        )
        for p in produced:
            tail = p.stem.rsplit("-", 1)[-1]
            if tail.isdigit() and int(tail) == page:
                return p
        raise RasterizationIncompleteError(missing_pages=[page])

    def rasterize_preview(
        self,
        src: Path,
        out_prefix: Path,
        dpi: int = 120,
        fmt: str = "png",
        first_page: int | None = None,
        last_page: int | None = None,
    ) -> list[Path]:
        """
        Rasterize PDF pages with Ghostscript. Optional first_page/last_page
        let callers do a "page-1 fast path" or chunked parallel renders
        without re-running on the whole document.

        Hardened behaviour:
          * After the bulk Ghostscript run we glob the output dir and verify
            every requested page produced a file.
          * Any missing pages are re-rendered ONE AT A TIME (single-page GS
            invocations are extremely reliable) up to
            ``settings.preview_page_max_retries`` times with backoff.
          * If pages are still missing after all retries, raise
            ``RasterizationIncompleteError`` so the caller can decide
            whether to give up or try a different recovery path.
        """
        # Bulk run first — fast path for the common (no-failure) case.
        self._gs_rasterize_pages(src, out_prefix, dpi, fmt, first_page, last_page)

        if first_page is None and last_page is None:
            # No range hint — we can't verify completeness deterministically
            # without re-parsing the source. Return what we have; downstream
            # callers always supply explicit ranges.
            return sorted(out_prefix.parent.glob(out_prefix.name + "-*." + fmt))

        fp = first_page if first_page is not None else 1
        lp = last_page if last_page is not None else fp
        expected = set(range(fp, lp + 1))

        def _present_pages() -> set[int]:
            present: set[int] = set()
            for p in out_prefix.parent.glob(out_prefix.name + "-*." + fmt):
                if not _valid_image_file(p):
                    continue
                stem = p.stem.rsplit("-", 1)[-1]
                if stem.isdigit():
                    present.add(int(stem))
            return present

        present = _present_pages()
        missing = sorted(expected - present)

        if not missing:
            return sorted(out_prefix.parent.glob(out_prefix.name + "-*." + fmt))

        # Per-page retry loop. Single-page GS invocations are basically
        # immune to the rare batch-mode glitches that cause skipped pages.
        max_retries = max(1, settings.preview_page_max_retries)
        base_ms = max(50, settings.preview_page_retry_base_ms)

        for attempt in range(1, max_retries + 1):
            logger.warning(
                "rasterize_preview: missing pages on attempt %d/%d → %s",
                attempt, max_retries, missing,
            )
            for page in missing:
                try:
                    self._gs_rasterize_pages(
                        src, out_prefix, dpi, fmt,
                        first_page=page, last_page=page,
                    )
                except subprocess.CalledProcessError as exc:
                    logger.warning(
                        "rasterize_preview: GS failed on page %d attempt %d: %s",
                        page, attempt, exc,
                    )
            present = _present_pages()
            missing = sorted(expected - present)
            if not missing:
                break
            # Backoff before the next sweep — exponential with jitter.
            delay = (base_ms * (2 ** (attempt - 1))) / 1000.0
            time.sleep(delay + random.uniform(0, delay * 0.25))

        if missing:
            raise RasterizationIncompleteError(missing_pages=missing)

        return sorted(out_prefix.parent.glob(out_prefix.name + "-*." + fmt))

    def downscale_to_thumbnail(
        self,
        src_image: Path,
        out_image: Path,
        target_max_dim: int = 360,
    ) -> tuple[int, int]:
        """
        Downscale a preview-resolution PNG to a thumbnail using PIL.
        Replaces a second Ghostscript pass — ~20-100x faster.
        Returns (width, height) of the resulting thumbnail.
        """
        with Image.open(src_image) as im:
            im = im.convert("RGB") if im.mode not in ("RGB", "L") else im
            im.thumbnail((target_max_dim, target_max_dim), Image.LANCZOS)
            im.save(out_image, "PNG", optimize=True)
            return im.size

    def resize_pages(
        self,
        src: Path,
        out_pdf: Path,
        width_mm: float,
        height_mm: float,
        fit_mode: str = "fit",
        dominant_orientation: str | None = None,
        respect_trim_box: bool = False,
        target_bleed_mm: float | None = None,
    ) -> Path:
        """Resize each page onto a target canvas of (width_mm × height_mm).

        Page-aware AND rotation-aware: orientation is computed from EFFECTIVE
        dimensions (MediaBox honouring /Rotate). LibreOffice exports landscape
        Office pages as portrait MediaBox + /Rotate 90 — without honouring
        /Rotate, the orientation check misclassifies them and the landscape
        content gets squeezed into a portrait canvas (clipped at the bottom).

        When ``dominant_orientation`` is set (e.g. "portrait"), this function
        performs an ATOMIC rotate-then-resize in a single PDF write pass:
          1. Bake any /Rotate hint into the content stream.
          2. If the page's visual orientation doesn't match the dominant,
             turn landscape content 90° CCW (portrait content 90° CW)
             onto a swapped-dimension canvas FIRST.
          3. THEN scale + centre the (now correctly oriented) content onto the
             final target canvas.

        When ``respect_trim_box`` is True and a source page declares a
        TrimBox smaller than its MediaBox (i.e. it carries bleed + crop
        marks), the trim area is scaled to the target size and the bleed
        margin is proportionally preserved around it. The output MediaBox
        hugs the new BleedBox tightly, so the original crop marks
        (which lived outside the source BleedBox) fall outside the new
        MediaBox and are clipped from the visible canvas. Downstream
        imposition is expected to draw fresh crop marks at print time.

        This replaces the fragile multi-job handoff (normalize-orientation →
        resize → print-ready) where Ghostscript's pdfwrite device could
        "repair" pypdf's merge_transformed_page output and revert pages to
        their original landscape geometry.
        """
        from pypdf.generic import RectangleObject

        reader = PdfReader(str(src))
        writer = PdfWriter()
        target_w_base = width_mm * mm
        target_h_base = height_mm * mm
        target_landscape = target_w_base > target_h_base

        force_portrait = dominant_orientation == "portrait"
        force_landscape_mode = dominant_orientation == "landscape"

        # Epsilon for "trim equals media" check, in points (~0.35 mm).
        TRIM_EPS_PT = 1.0

        for page in reader.pages:
            # Step 1 — bake /Rotate into content. After this, page.mediabox
            # reflects VISUAL geometry and orientation checks are reliable.
            page.transfer_rotation_to_content()

            src_w = float(page.mediabox.width)
            src_h = float(page.mediabox.height)
            page_is_landscape = src_w > src_h

            # Step 2 — atomic rotation when dominant_orientation demands it.
            # Instead of relying on a separate normalize_orientation job
            # (whose output Ghostscript pdfwrite can corrupt), we rotate
            # the content HERE before scaling.
            needs_rotate = (
                (force_portrait and page_is_landscape)
                or (force_landscape_mode and not page_is_landscape)
            )

            if needs_rotate:
                # Turn landscape 90° CCW: create a page with swapped dimensions,
                # composite the old content with a rotate+translate transform.
                rotated_page = writer.add_blank_page(width=src_h, height=src_w)
                transform = (
                    Transformation()
                    .rotate(90 if force_portrait else -90)
                    .translate(src_h if force_portrait else 0,
                               0 if force_portrait else src_w)
                )
                rotated_page.merge_transformed_page(page, transform)

                # Now treat the rotated page as our source for scaling.
                # Read its dimensions (swapped from original).
                src_w, src_h = src_h, src_w
                page_is_landscape = src_w > src_h

                # Remove the blank page we just added to writer — we'll
                # re-add it properly below after scaling.
                # Actually, we need to work with rotated_page for scaling.
                # Remove it from writer, scale it, then add the final page.
                del writer.pages[-1]
                page = rotated_page

            # Step 3 — pick same-orientation target canvas for this page.
            if force_portrait:
                # Always use portrait canvas
                tw = min(target_w_base, target_h_base)
                th = max(target_w_base, target_h_base)
            elif force_landscape_mode:
                # Always use landscape canvas
                tw = max(target_w_base, target_h_base)
                th = min(target_w_base, target_h_base)
            else:
                # Original behaviour: match page orientation
                if page_is_landscape == target_landscape:
                    tw, th = target_w_base, target_h_base
                else:
                    tw, th = target_h_base, target_w_base

            # ── Step 4 — trim-box-aware branch ─────────────────────────
            # Only when the page actually has bleed (TrimBox materially
            # smaller than MediaBox). Otherwise fall through to the
            # original MediaBox-scaling path.
            trim_box = page.trimbox  # pypdf returns mediabox when absent
            media_box = page.mediabox
            bleed_box = page.bleedbox  # also defaults to mediabox

            trim_w = float(trim_box.width)
            trim_h = float(trim_box.height)
            has_real_trim = (
                respect_trim_box
                and (
                    abs(float(media_box.width) - trim_w) > TRIM_EPS_PT
                    or abs(float(media_box.height) - trim_h) > TRIM_EPS_PT
                )
            )

            if has_real_trim:
                # Per-edge bleed margins in source coords (pt). May be
                # asymmetric if the original PDF used an off-centre bleed.
                trim_llx = float(trim_box.left)
                trim_lly = float(trim_box.bottom)
                trim_urx = float(trim_box.right)
                trim_ury = float(trim_box.top)
                bleed_llx = float(bleed_box.left)
                bleed_lly = float(bleed_box.bottom)
                bleed_urx = float(bleed_box.right)
                bleed_ury = float(bleed_box.top)

                # If BleedBox wasn't declared explicitly it equals
                # MediaBox — clamp it to TrimBox + a standard 3 mm bleed
                # margin (industry default) so crop marks outside that
                # margin are clipped rather than scaled with the artwork.
                # Previously we fell back to plain MediaBox scaling here,
                # which squashed the page+crop-mark canvas into the
                # target — the exact A5→A4 bug being fixed.
                bleed_equals_media = (
                    abs(bleed_llx - float(media_box.left)) < TRIM_EPS_PT
                    and abs(bleed_lly - float(media_box.bottom)) < TRIM_EPS_PT
                    and abs(bleed_urx - float(media_box.right)) < TRIM_EPS_PT
                    and abs(bleed_ury - float(media_box.top)) < TRIM_EPS_PT
                )
                if bleed_equals_media and (
                    abs(bleed_llx - trim_llx) > TRIM_EPS_PT
                    or abs(bleed_lly - trim_lly) > TRIM_EPS_PT
                ):
                    SYNTH_BLEED_PT = 3.0 * mm  # 3 mm standard print bleed
                    bleed_llx = max(float(media_box.left), trim_llx - SYNTH_BLEED_PT)
                    bleed_lly = max(float(media_box.bottom), trim_lly - SYNTH_BLEED_PT)
                    bleed_urx = min(float(media_box.right), trim_urx + SYNTH_BLEED_PT)
                    bleed_ury = min(float(media_box.top), trim_ury + SYNTH_BLEED_PT)

            if has_real_trim and target_bleed_mm is not None:
                # ── Fixed-bleed branch (press-accurate) ─────────────────
                # The press expects an EXACT finished size with an EXACT
                # bleed margin (e.g. A4 trim 210×297 with 3 mm bleed →
                # 216×303 media). Scale the trim area anisotropically so
                # the new TrimBox is exactly the target — for A5→A4 the two
                # axis factors differ by ~0.3 %, which is invisible in
                # print — then emit a uniform `target_bleed_mm` margin.
                # Any source bleed / crop marks beyond that margin fall
                # outside the new MediaBox and are clipped.
                out_bleed_pt = max(0.0, float(target_bleed_mm)) * mm
                sx = tw / trim_w
                sy = th / trim_h

                new_trim_w = tw
                new_trim_h = th
                new_media_w = new_trim_w + 2 * out_bleed_pt
                new_media_h = new_trim_h + 2 * out_bleed_pt

                new_page = writer.add_blank_page(width=new_media_w, height=new_media_h)

                # Map source trim lower-left → (out_bleed_pt, out_bleed_pt).
                tx = out_bleed_pt - trim_llx * sx
                ty = out_bleed_pt - trim_lly * sy
                new_page.merge_transformed_page(
                    page,
                    Transformation().scale(sx, sy).translate(tx, ty),
                )

                new_page.mediabox = RectangleObject([0, 0, new_media_w, new_media_h])
                new_page.bleedbox = RectangleObject([0, 0, new_media_w, new_media_h])
                new_page.cropbox = RectangleObject([0, 0, new_media_w, new_media_h])
                new_page.trimbox = RectangleObject([
                    out_bleed_pt,
                    out_bleed_pt,
                    out_bleed_pt + new_trim_w,
                    out_bleed_pt + new_trim_h,
                ])
                new_page.artbox = new_page.trimbox

                continue

            if has_real_trim:
                # Uniform scale that makes the source trim fit the target
                # trim (target is the full canvas).
                sx = tw / trim_w
                sy = th / trim_h
                scale = min(sx, sy) if fit_mode == "fit" else max(sx, sy)

                # Scaled per-edge bleed margins.
                margin_left = (trim_llx - bleed_llx) * scale
                margin_bottom = (trim_lly - bleed_lly) * scale
                margin_right = (bleed_urx - trim_urx) * scale
                margin_top = (bleed_ury - trim_ury) * scale

                # New trim is the target canvas; new media/bleed hug it
                # plus the scaled bleed margin on each edge.
                new_trim_w = trim_w * scale
                new_trim_h = trim_h * scale
                new_media_w = new_trim_w + margin_left + margin_right
                new_media_h = new_trim_h + margin_bottom + margin_top

                new_page = writer.add_blank_page(width=new_media_w, height=new_media_h)

                # Place the source so its BleedBox lower-left corner lands
                # at (0, 0) of the new mediabox. After scaling by `scale`
                # the source point (bleed_llx, bleed_lly) is at
                # (bleed_llx*scale, bleed_lly*scale), so translate by the
                # negative of that.
                tx = -bleed_llx * scale
                ty = -bleed_lly * scale
                new_page.merge_transformed_page(
                    page,
                    Transformation().scale(scale).translate(tx, ty),
                )

                # Set explicit page boxes. Any source content outside the
                # new BleedBox lands outside the MediaBox and is clipped
                # from the visible canvas (this drops the original crop
                # marks). TrimBox tells downstream tools where to cut.
                new_page.mediabox = RectangleObject(
                    [0, 0, new_media_w, new_media_h]
                )
                new_page.bleedbox = RectangleObject(
                    [0, 0, new_media_w, new_media_h]
                )
                new_page.cropbox = RectangleObject(
                    [0, 0, new_media_w, new_media_h]
                )
                new_page.trimbox = RectangleObject([
                    margin_left,
                    margin_bottom,
                    margin_left + new_trim_w,
                    margin_bottom + new_trim_h,
                ])
                # ArtBox tracks the trim by convention when not specified.
                new_page.artbox = new_page.trimbox

                continue

            # ── Default: scale MediaBox to target canvas ──────────────
            sx = tw / src_w
            sy = th / src_h
            scale = min(sx, sy) if fit_mode == "fit" else max(sx, sy)

            page.scale_by(scale)

            new_page = writer.add_blank_page(width=tw, height=th)
            tx = (tw - float(page.mediabox.width)) / 2
            ty = (th - float(page.mediabox.height)) / 2
            new_page.merge_transformed_page(page, Transformation().translate(tx, ty))

        with open(out_pdf, "wb") as f:
            writer.write(f)
        return out_pdf

    def nup(
        self,
        src: Path,
        out_pdf: Path,
        columns: int,
        rows: int,
        page_width_mm: float,
        page_height_mm: float,
        margin_mm: float = 5,
    ) -> Path:
        reader = PdfReader(str(src))
        writer = PdfWriter()

        sheet_w = page_width_mm * mm
        sheet_h = page_height_mm * mm
        margin = margin_mm * mm
        slot_w = (sheet_w - margin * 2) / columns
        slot_h = (sheet_h - margin * 2) / rows

        pages = list(reader.pages)
        per_sheet = columns * rows

        for i in range(0, len(pages), per_sheet):
            sheet = writer.add_blank_page(width=sheet_w, height=sheet_h)
            chunk = pages[i : i + per_sheet]

            for idx, page in enumerate(chunk):
                col = idx % columns
                row = idx // columns
                pw = float(page.mediabox.width)
                ph = float(page.mediabox.height)
                scale = min(slot_w / pw, slot_h / ph)

                x = margin + col * slot_w + (slot_w - pw * scale) / 2
                y = sheet_h - margin - (row + 1) * slot_h + (slot_h - ph * scale) / 2

                sheet.merge_transformed_page(page, Transformation().scale(scale).translate(x, y))

        with open(out_pdf, "wb") as f:
            writer.write(f)
        return out_pdf

    def impose_sheet_with_bleed(
        self,
        src: Path,
        out_pdf: Path,
        columns: int,
        rows: int,
        sheet_width_mm: float,
        sheet_height_mm: float,
        bleed_mm: float = 3,
        gap_mm: float = 2,
        outer_margin_mm: float = 8,
        show_crop_marks: bool = True,
        show_bleed_outline: bool = False,
    ) -> Path:
        reader = PdfReader(str(src))
        pages = list(reader.pages)
        if not pages:
            raise ValueError("PDF has no pages")

        writer = PdfWriter()
        sheet_w = sheet_width_mm * mm
        sheet_h = sheet_height_mm * mm
        bleed = bleed_mm * mm
        gap = gap_mm * mm
        outer = outer_margin_mm * mm

        slot_w = (sheet_w - (outer * 2) - (gap * (columns - 1))) / columns
        slot_h = (sheet_h - (outer * 2) - (gap * (rows - 1))) / rows
        trim_w = max(slot_w - (2 * bleed), 1)
        trim_h = max(slot_h - (2 * bleed), 1)
        per_sheet = columns * rows

        for start in range(0, len(pages), per_sheet):
            sheet = writer.add_blank_page(width=sheet_w, height=sheet_h)

            overlay_buf = BytesIO()
            c = canvas.Canvas(overlay_buf, pagesize=(sheet_w, sheet_h))
            c.setLineWidth(0.4)
            c.setStrokeColor(Color(0, 0, 0, alpha=1))

            chunk = pages[start : start + per_sheet] if len(pages) > 1 else [pages[0]] * per_sheet

            for idx, page in enumerate(chunk):
                col = idx % columns
                row = idx // columns

                x0 = outer + col * (slot_w + gap)
                y0 = sheet_h - outer - ((row + 1) * slot_h) - (row * gap)

                trim_x = x0 + bleed
                trim_y = y0 + bleed

                pw = float(page.mediabox.width)
                ph = float(page.mediabox.height)
                scale = min(trim_w / pw, trim_h / ph)

                tx = trim_x + (trim_w - pw * scale) / 2
                ty = trim_y + (trim_h - ph * scale) / 2
                sheet.merge_transformed_page(page, Transformation().scale(scale).translate(tx, ty))

                if show_bleed_outline:
                    c.rect(x0, y0, slot_w, slot_h, stroke=1, fill=0)

                if show_crop_marks:
                    mark = 5 * mm

                    # bottom-left
                    c.line(trim_x - mark, trim_y, trim_x, trim_y)
                    c.line(trim_x, trim_y - mark, trim_x, trim_y)

                    # bottom-right
                    c.line(trim_x + trim_w, trim_y, trim_x + trim_w + mark, trim_y)
                    c.line(trim_x + trim_w, trim_y - mark, trim_x + trim_w, trim_y)

                    # top-left
                    c.line(trim_x - mark, trim_y + trim_h, trim_x, trim_y + trim_h)
                    c.line(trim_x, trim_y + trim_h, trim_x, trim_y + trim_h + mark)

                    # top-right
                    c.line(trim_x + trim_w, trim_y + trim_h, trim_x + trim_w + mark, trim_y + trim_h)
                    c.line(trim_x + trim_w, trim_y + trim_h, trim_x + trim_w, trim_y + trim_h + mark)

            c.showPage()
            c.save()

            overlay_pdf = PdfReader(without_unused_fonts(overlay_buf))
            sheet.merge_page(overlay_pdf.pages[0])

        with open(out_pdf, "wb") as f:
            writer.write(f)

        return out_pdf

    # ------------------------------------------------------------------ #
    # Template-driven imposition (platform-managed press-sheet templates)
    # ------------------------------------------------------------------ #
    def impose_with_template(
        self,
        source_pdf: Path,
        template_pdf: Path,
        slots,
        n_up: int,
        out_pdf: Path,
        *,
        bleed_mm: float = 3.0,
    ) -> int:
        """Stamp customer pages onto a press-sheet template.

        For every chunk of `n_up` customer pages we clone the first page of
        `template_pdf` and overlay each customer page into its slot rectangle
        (from the bottom-left of the press sheet, mm). The template PDF is the
        source of truth for crop marks, colour bars and registration marks —
        no procedural marks are added here.

        Each slot rectangle is the slot's TRIM size. We grow both the source
        rectangle (around its TrimBox) and the target rectangle (around the
        slot) by `bleed_mm` so the customer's bleed flows into the template's
        inter-slot gutter. Set `bleed_mm=0` to fall back to a trim-only
        placement (useful for templates whose slots butt against artwork that
        must not be overdrawn).

        Returns the number of composite sheets produced.
        """
        from math import cos, radians, sin
        MM_TO_PT = 2.83464567
        tpl_bleed_pt = max(0.0, bleed_mm) * MM_TO_PT

        if n_up < 1:
            raise ValueError("n_up must be >= 1")
        if not slots or len(slots) != n_up:
            raise ValueError(f"slots must contain exactly n_up ({n_up}) entries")

        out_pdf.parent.mkdir(parents=True, exist_ok=True)

        with pikepdf.open(str(source_pdf)) as src_pdf, \
             pikepdf.open(str(template_pdf)) as tpl_pdf:

            if len(tpl_pdf.pages) < 1:
                raise ValueError("Template PDF has no pages")
            template_page = tpl_pdf.pages[0]

            customer_pages = list(src_pdf.pages)
            if not customer_pages:
                raise ValueError("Source PDF has no pages")

            output = pikepdf.Pdf.new()
            sheets = 0

            for chunk_start in range(0, len(customer_pages), n_up):
                # Clone template page into the output
                output.pages.append(template_page)
                sheet = output.pages[-1]

                for slot_idx in range(n_up):
                    src_idx = chunk_start + slot_idx
                    if src_idx >= len(customer_pages):
                        break  # partial chunk — leave remaining slots blank
                    slot = slots[slot_idx]
                    cust_page = customer_pages[src_idx]

                    # Slot rectangle in PDF points (origin bottom-left of sheet).
                    # This is the slot's TRIM rectangle.
                    x0 = slot.x_mm * MM_TO_PT
                    y0 = slot.y_mm * MM_TO_PT
                    x1 = (slot.x_mm + slot.width_mm) * MM_TO_PT
                    y1 = (slot.y_mm + slot.height_mm) * MM_TO_PT

                    # Resolve the source page's trim and grow it by bleed,
                    # clamped to the source MediaBox so we never reference
                    # content the producer didn't draw.
                    trim_src = self._resolve_trim_box(cust_page, fallback_inset_pt=0.0)
                    mb = cust_page.MediaBox
                    mb_box = [float(mb[0]), float(mb[1]), float(mb[2]), float(mb[3])]
                    cust_bleed_src = [
                        max(mb_box[0], trim_src[0] - tpl_bleed_pt),
                        max(mb_box[1], trim_src[1] - tpl_bleed_pt),
                        min(mb_box[2], trim_src[2] + tpl_bleed_pt),
                        min(mb_box[3], trim_src[3] + tpl_bleed_pt),
                    ]
                    tgt_rect = pikepdf.Rectangle(
                        x0 - tpl_bleed_pt, y0 - tpl_bleed_pt,
                        x1 + tpl_bleed_pt, y1 + tpl_bleed_pt,
                    )

                    rotation = float(slot.rotation_deg or 0) % 360
                    extra: "pikepdf.Matrix | None" = None
                    if rotation != 0:
                        # Rotate around the (expanded) slot centre after the
                        # placement scale/translate has positioned the source.
                        cx = (tgt_rect.llx + tgt_rect.urx) / 2
                        cy = (tgt_rect.lly + tgt_rect.ury) / 2
                        theta = radians(rotation)
                        c, s = cos(theta), sin(theta)
                        tx = cx - (cx * c - cy * s)
                        ty = cy - (cx * s + cy * c)
                        extra = pikepdf.Matrix(c, s, -s, c, tx, ty)

                    self._place_with_bleed(
                        sheet, cust_page,
                        source_rect=cust_bleed_src,
                        target_rect=tgt_rect,
                        extra_matrix=extra,
                    )

                sheets += 1

            output.save(str(out_pdf))
            return sheets


    # ------------------------------------------------------------------ #
    # TrimBox-aware n-up imposition (industry-standard, replaces the old
    # MediaBox-only impose_sheet_with_bleed for new callers)
    # ------------------------------------------------------------------ #
    @staticmethod
    def _resolve_trim_box(page, fallback_inset_pt: float = 0.0) -> list[float]:
        """Return [x0,y0,x1,y1] of the page's TrimBox, with the standard
        printing-industry fallback ladder: TrimBox → BleedBox shrunk by
        fallback_inset → MediaBox shrunk by fallback_inset.

        `fallback_inset_pt` is the assumed bleed (in PDF points) when the
        producer didn't declare a TrimBox. 0 means "treat the whole box as
        trim" (no inset).
        """
        for attr in ("TrimBox", "BleedBox", "MediaBox"):
            b = page.get(f"/{attr}", None)
            if b is None and attr == "MediaBox":
                b = page.MediaBox
            if b is None:
                continue
            try:
                box = [float(b[0]), float(b[1]), float(b[2]), float(b[3])]
            except Exception:
                continue
            if attr == "TrimBox":
                return box
            if fallback_inset_pt > 0:
                return [
                    box[0] + fallback_inset_pt,
                    box[1] + fallback_inset_pt,
                    box[2] - fallback_inset_pt,
                    box[3] - fallback_inset_pt,
                ]
            return box
        raise ValueError("Page has no TrimBox/BleedBox/MediaBox")

    @staticmethod
    def _place_with_bleed(
        target_page,
        source_page,
        *,
        source_rect: list[float],
        target_rect: "pikepdf.Rectangle",
        extra_matrix: "pikepdf.Matrix | None" = None,
    ) -> None:
        """Overlay ``source_page`` onto ``target_page`` so that
        ``source_rect`` (in source-page user space) maps to ``target_rect``
        on the target page.

        This bypasses qpdf's TrimBox-first BBox selection in
        ``as_form_xobject()`` by stamping ``/BBox`` on the form XObject
        explicitly. The caller decides which source rectangle to draw
        (trim, bleed, or media) — typically the bleed rectangle so the
        source's bleed margin is preserved through imposition rather than
        being clipped to the TrimBox.

        ``source_rect`` and ``target_rect`` must share the same aspect
        ratio. Pass ``extra_matrix`` to apply an additional affine
        transform (e.g. rotation around the slot centre) on top of the
        scale + translate placement.
        """
        formx = source_page.as_form_xobject()
        formx.BBox = pikepdf.Array(source_rect)
        # Reset any inherited /Matrix so our cm is the only transform that
        # matters when the XObject is invoked.
        formx.Matrix = pikepdf.Array([1, 0, 0, 1, 0, 0])
        name = target_page.add_resource(formx, pikepdf.Name.XObject)

        src_w = source_rect[2] - source_rect[0]
        src_h = source_rect[3] - source_rect[1]
        if src_w <= 0 or src_h <= 0:
            raise ValueError("source_rect has non-positive dimensions")

        sx = target_rect.width / src_w
        sy = target_rect.height / src_h
        ox = target_rect.llx - source_rect[0] * sx
        oy = target_rect.lly - source_rect[1] * sy

        if extra_matrix is None:
            cm = f"{_pdfnum(sx)} 0 0 {_pdfnum(sy)} {_pdfnum(ox)} {_pdfnum(oy)} cm".encode()
        else:
            # Compose: first the placement (scale + translate), then the
            # extra transform (applied in target-page coordinates).
            # PDF cm is right-to-left, so emit extra_matrix first.
            m = extra_matrix
            cm = (
                f"{_pdfnum(m.a)} {_pdfnum(m.b)} {_pdfnum(m.c)} {_pdfnum(m.d)} {_pdfnum(m.e)} {_pdfnum(m.f)} cm "
                f"{_pdfnum(sx)} 0 0 {_pdfnum(sy)} {_pdfnum(ox)} {_pdfnum(oy)} cm"
            ).encode()

        target_page.contents_add(b"q\n" + cm + f" /{name} Do\nQ\n".encode())



    def impose_nup_trimbox(
        self,
        src: Path,
        out_pdf: Path,
        *,
        columns: int,
        rows: int,
        sheet_width_mm: float,
        sheet_height_mm: float,
        bleed_mm: float = 3.0,
        gutter_mm: float = 0.0,
        crop_mark_offset_mm: float = 3.0,
        crop_mark_length_mm: float = 5.0,
        show_crop_marks: bool = True,
        show_registration: bool = True,
        fallback_trim_inset_mm: float = 0.0,
    ) -> dict:
        """Industry-standard n-up imposition that honours each source
        page's TrimBox.

        Layout:
          - Trim sizes are read from the source pages' TrimBox (with the
            standard fallback ladder). The first page's trim defines the
            slot pitch — mixed-trim documents get clipped to slot 1.
          - `gutter_mm = 0` → "gang up" mode: trim edges of adjacent slots
            butt against each other. Bleed from one slot extends visually
            into its neighbour but the cut line is shared.
          - `gutter_mm > 0` → real gap between trim edges (typical when the
            press needs cutter relief or each slot needs its own bleed).
          - Crop marks are drawn at every slot's TrimBox corners, with a
            configurable offset gap and length.
          - Registration crosshairs are placed in the four sheet-margin
            corners when `show_registration` is true.

        Output:
          - MediaBox = full press sheet.
          - TrimBox  = bounding rect of the live block (slot grid).
          - BleedBox = TrimBox grown by `bleed_mm`, clamped to MediaBox.

        Returns a stats dict (sheet_count, n_up, slot_size, etc).
        """
        from io import BytesIO

        if columns < 1 or rows < 1:
            raise ValueError("columns and rows must be >= 1")

        MM = 2.83464567  # PDF points per millimetre
        sheet_w = sheet_width_mm * MM
        sheet_h = sheet_height_mm * MM
        bleed = bleed_mm * MM
        gutter = gutter_mm * MM
        cm_off = crop_mark_offset_mm * MM
        cm_len = crop_mark_length_mm * MM
        fallback_inset = fallback_trim_inset_mm * MM

        out_pdf.parent.mkdir(parents=True, exist_ok=True)

        with pikepdf.open(str(src)) as src_pdf:
            customer_pages = list(src_pdf.pages)
            if not customer_pages:
                raise ValueError("Source PDF has no pages")

            trim0 = self._resolve_trim_box(customer_pages[0], fallback_inset)
            trim_w = trim0[2] - trim0[0]
            trim_h = trim0[3] - trim0[1]
            if trim_w <= 0 or trim_h <= 0:
                raise ValueError("First page has invalid TrimBox dimensions")

            slot_pitch_w = trim_w + gutter
            slot_pitch_h = trim_h + gutter
            block_w = columns * trim_w + max(0, columns - 1) * gutter
            block_h = rows * trim_h + max(0, rows - 1) * gutter

            # 0.5 mm tolerance for sub-mm rounding in PDF box ladders
            # (e.g. A4 expressed as 595.275591pt round-trips to 210.00156mm).
            fit_tol = 0.5 * MM
            overflow_w = (block_w + 2 * bleed) - sheet_w
            overflow_h = (block_h + 2 * bleed) - sheet_h
            if overflow_w > fit_tol or overflow_h > fit_tol:
                raise ValueError(
                    f"Imposed block ({block_w/MM:.3f}×{block_h/MM:.3f}mm + {bleed_mm}mm bleed) "
                    f"does not fit on press sheet ({sheet_width_mm}×{sheet_height_mm}mm). "
                    f"Overflow: width={overflow_w/MM:.3f}mm, height={overflow_h/MM:.3f}mm "
                    f"(tolerance={fit_tol/MM:.2f}mm)."
                )
            # Within tolerance: clamp block to the sheet so downstream
            # geometry (origin, slot rects, crop marks) cannot drift past
            # the sheet edge by a few microns.
            if 0 < overflow_w <= fit_tol:
                trim_w -= overflow_w / max(columns, 1)
                slot_pitch_w = trim_w + gutter
                block_w = columns * trim_w + max(0, columns - 1) * gutter
            if 0 < overflow_h <= fit_tol:
                trim_h -= overflow_h / max(rows, 1)
                slot_pitch_h = trim_h + gutter
                block_h = rows * trim_h + max(0, rows - 1) * gutter

            origin_x = (sheet_w - block_w) / 2
            origin_y = (sheet_h - block_h) / 2

            per_sheet = columns * rows
            output = pikepdf.Pdf.new()
            sheet_count = 0

            # Copies-per-sheet mode: each source page becomes its own press
            # sheet, repeated `per_sheet` times across the slot grid. This is
            # the standard print-shop meaning of n-up imposition for
            # run-length copies (e.g. 2-up A3 of a 1-page A4 = 1 sheet
            # holding 2 copies of that page).
            for src_idx, cust in enumerate(customer_pages):
                output.add_blank_page(page_size=(sheet_w, sheet_h))
                sheet = output.pages[-1]

                slot_rects: list[tuple[float, float, float, float]] = []
                for i in range(per_sheet):
                    col = i % columns
                    row = i // columns
                    tx0 = origin_x + col * slot_pitch_w
                    # Row 0 at top
                    ty0 = origin_y + (rows - 1 - row) * slot_pitch_h
                    slot_rects.append((tx0, ty0, tx0 + trim_w, ty0 + trim_h))

                trim = self._resolve_trim_box(cust, fallback_inset)

                # The "bleed rectangle" we want to land into the slot-
                # plus-bleed area on the press sheet. Clamp to the
                # source MediaBox so we don't reference content the
                # producer never drew.
                mb = cust.MediaBox
                mb_box = [float(mb[0]), float(mb[1]), float(mb[2]), float(mb[3])]
                cust_bleed = [
                    max(mb_box[0], trim[0] - bleed),
                    max(mb_box[1], trim[1] - bleed),
                    min(mb_box[2], trim[2] + bleed),
                    min(mb_box[3], trim[3] + bleed),
                ]

                # Place each copy via _place_with_bleed, which overrides
                # the form XObject's /BBox so the source's bleed margin
                # survives instead of being clipped to the TrimBox.
                for slot_idx in range(per_sheet):
                    tx0, ty0, tx1, ty1 = slot_rects[slot_idx]
                    tgt_rect = pikepdf.Rectangle(
                        tx0 - bleed, ty0 - bleed,
                        tx1 + bleed, ty1 + bleed,
                    )
                    self._place_with_bleed(
                        sheet, cust,
                        source_rect=cust_bleed,
                        target_rect=tgt_rect,
                    )



                # Crop marks + registration overlay (reportlab → pikepdf)
                ov_buf = BytesIO()
                c = canvas.Canvas(ov_buf, pagesize=(sheet_w, sheet_h))
                c.setLineWidth(0.25)
                c.setStrokeColor(Color(0, 0, 0, alpha=1))
                if show_crop_marks:
                    # Gutter-aware crop marks, matching the Acrobat imposition
                    # plugin convention:
                    #   * Ticks live in the OUTER waste area (above/below/left/
                    #     right of the imposition block) — never inside the
                    #     gutter or on top of artwork.
                    #   * Each cut line gets its own perpendicular tick at both
                    #     ends of the waste strip.
                    #   * gutter == 0: interior cuts share a single tick at the
                    #     guillotine line.
                    #   * gutter > 0: each interior boundary produces TWO ticks,
                    #     one on each side of the gutter, so the operator can
                    #     trim each slot independently.
                    block_left = origin_x
                    block_right = origin_x + block_w
                    block_bottom = origin_y
                    block_top = origin_y + block_h

                    # Vertical cut line x-positions (left to right)
                    v_cuts: list[float] = [block_left]
                    for col in range(columns):
                        x_right = block_left + col * slot_pitch_w + trim_w
                        v_cuts.append(x_right)
                        if col < columns - 1 and gutter > 0:
                            v_cuts.append(x_right + gutter)

                    # Horizontal cut line y-positions (bottom to top)
                    h_cuts: list[float] = [block_bottom]
                    for r in range(rows):
                        y_top = block_bottom + r * slot_pitch_h + trim_h
                        h_cuts.append(y_top)
                        if r < rows - 1 and gutter > 0:
                            h_cuts.append(y_top + gutter)

                    # Vertical ticks for each vertical cut, in top + bottom waste
                    for x_cut in v_cuts:
                        c.line(x_cut, block_bottom - cm_off - cm_len,
                               x_cut, block_bottom - cm_off)
                        c.line(x_cut, block_top + cm_off,
                               x_cut, block_top + cm_off + cm_len)

                    # Horizontal ticks for each horizontal cut, in left + right waste
                    for y_cut in h_cuts:
                        c.line(block_left - cm_off - cm_len, y_cut,
                               block_left - cm_off, y_cut)
                        c.line(block_right + cm_off, y_cut,
                               block_right + cm_off + cm_len, y_cut)

                if show_registration:
                    r = 3 * MM
                    margin_x = max(8 * MM, (sheet_w - block_w) / 4)
                    margin_y = max(8 * MM, (sheet_h - block_h) / 4)
                    for cx, cy in [
                        (margin_x, margin_y),
                        (sheet_w - margin_x, margin_y),
                        (margin_x, sheet_h - margin_y),
                        (sheet_w - margin_x, sheet_h - margin_y),
                    ]:
                        c.circle(cx, cy, r, stroke=1, fill=0)
                        c.line(cx - r - 1 * MM, cy, cx + r + 1 * MM, cy)
                        c.line(cx, cy - r - 1 * MM, cx, cy + r + 1 * MM)

                c.showPage()
                c.save()
                with pikepdf.open(without_unused_fonts(ov_buf)) as ov_pdf:
                    sheet.add_overlay(
                        ov_pdf.pages[0],
                        pikepdf.Rectangle(0, 0, sheet_w, sheet_h),
                    )

                # Stamp output boxes so downstream tools know live area.
                sheet.TrimBox = pikepdf.Array([
                    origin_x, origin_y,
                    origin_x + block_w, origin_y + block_h,
                ])
                sheet.BleedBox = pikepdf.Array([
                    max(0, origin_x - bleed),
                    max(0, origin_y - bleed),
                    min(sheet_w, origin_x + block_w + bleed),
                    min(sheet_h, origin_y + block_h + bleed),
                ])

                sheet_count += 1

            output.save(str(out_pdf))

        return {
            "sheet_count": sheet_count,
            "n_up": per_sheet,
            "columns": columns,
            "rows": rows,
            "slot_size_mm": [trim_w / MM, trim_h / MM],
            "bleed_mm": bleed_mm,
            "gutter_mm": gutter_mm,
            "press_sheet_mm": [sheet_width_mm, sheet_height_mm],
        }

    # ------------------------------------------------------------------ #
    # Saddle-stitch booklet imposition (with creep compensation)
    # ------------------------------------------------------------------ #
    def booklet_saddle_stitch(
        self,
        src: Path,
        out_pdf: Path,
        *,
        sheet_width_mm: float,
        sheet_height_mm: float,
        bleed_mm: float = 3.0,
        creep_per_sheet_mm: float = 0.0,
        crop_marks: bool = True,
        fold_mark: bool = True,
        fallback_trim_inset_mm: float = 0.0,
    ) -> dict:
        """Saddle-stitch booklet imposition.

        Pads source to a multiple of 4 with blank pages, then lays out
        2-up reader spreads on each side of every printed sheet using the
        standard signature ordering:

            sheet 1 front:  [N,    1]
            sheet 1 back:   [2,    N-1]
            sheet 2 front:  [N-2,  3]
            sheet 2 back:   [4,    N-3]
            …

        Creep compensation: each printed sheet shifts content TOWARD the
        spine by `creep_per_sheet_mm × sheet_index`. The outermost sheet
        (s=0) gets zero shift; the innermost gets the largest.

        Source page TrimBox (with fallback) is the unit that gets fitted
        into each half-sheet — anything outside trim is treated as bleed
        and clipped at the half-sheet boundary.
        """
        from io import BytesIO

        MM = 2.83464567
        sheet_w = sheet_width_mm * MM
        sheet_h = sheet_height_mm * MM
        half_w = sheet_w / 2
        creep = creep_per_sheet_mm * MM
        fallback_inset = fallback_trim_inset_mm * MM

        out_pdf.parent.mkdir(parents=True, exist_ok=True)

        with pikepdf.open(str(src)) as src_pdf:
            real_pages = list(src_pdf.pages)
            original_n = len(real_pages)
            if original_n == 0:
                raise ValueError("Source PDF has no pages")

            # Pad by repeating None markers (handled as blanks below).
            padded: list = list(real_pages)
            while len(padded) % 4 != 0:
                padded.append(None)
            n = len(padded)
            sheet_count = n // 4

            output = pikepdf.Pdf.new()

            bleed_pt = max(0.0, bleed_mm) * MM

            def _place(sheet_page, page, side: str, sheet_index: int) -> None:
                if page is None:
                    return
                trim = self._resolve_trim_box(page, fallback_inset)
                tw = trim[2] - trim[0]
                th = trim[3] - trim[1]
                if tw <= 0 or th <= 0:
                    return
                scale = min(half_w / tw, sheet_h / th)
                draw_w = tw * scale
                draw_h = th * scale
                y = (sheet_h - draw_h) / 2
                creep_shift = creep * sheet_index

                if side == "left":
                    x = (half_w - draw_w) / 2 + creep_shift
                else:
                    x = half_w + (half_w - draw_w) / 2 - creep_shift

                # Compute the source bleed rectangle around the trim,
                # clamped to the source MediaBox so we don't draw
                # outside what the producer rendered.
                mb = list(map(float, page.MediaBox))
                src_bleed = [
                    max(mb[0], trim[0] - bleed_pt),
                    max(mb[1], trim[1] - bleed_pt),
                    min(mb[2], trim[2] + bleed_pt),
                    min(mb[3], trim[3] + bleed_pt),
                ]
                # Per-edge bleed widths actually available on the source
                # (asymmetric when trim sits near a MediaBox edge).
                bl_left = trim[0] - src_bleed[0]
                bl_right = src_bleed[2] - trim[2]
                bl_bottom = trim[1] - src_bleed[1]
                bl_top = src_bleed[3] - trim[3]

                # Grow the target rectangle by the same per-edge bleed
                # widths (× scale). The spine edge is suppressed so the
                # bleed never crosses onto the facing page.
                outer_left = bl_left * scale if side == "right" else 0.0
                outer_right = bl_right * scale if side == "left" else 0.0
                # Suppress spine-side bleed:
                spine_left = 0.0 if side == "right" else bl_left * scale
                spine_right = 0.0 if side == "left" else bl_right * scale
                # side=="left" → spine is on the right; side=="right" →
                # spine is on the left. Recompute cleanly:
                if side == "left":
                    grow_left = bl_left * scale
                    grow_right = 0.0  # spine
                else:
                    grow_left = 0.0  # spine
                    grow_right = bl_right * scale
                grow_bottom = bl_bottom * scale
                grow_top = bl_top * scale

                # Mirror the source rectangle to match the target growth
                # so aspect ratio is preserved by _place_with_bleed.
                src_rect = [
                    trim[0] - (grow_left / scale),
                    trim[1] - (grow_bottom / scale),
                    trim[2] + (grow_right / scale),
                    trim[3] + (grow_top / scale),
                ]
                tgt = pikepdf.Rectangle(
                    x - grow_left,
                    y - grow_bottom,
                    x + draw_w + grow_right,
                    y + draw_h + grow_top,
                )
                self._place_with_bleed(
                    sheet_page, page,
                    source_rect=src_rect,
                    target_rect=tgt,
                )


            for s in range(sheet_count):
                output.add_blank_page(page_size=(sheet_w, sheet_h))
                front = output.pages[-1]
                output.add_blank_page(page_size=(sheet_w, sheet_h))
                back = output.pages[-1]

                # Standard saddle-stitch signature for sheet s (0-indexed):
                _place(front, padded[n - 1 - 2 * s], "left",  s)
                _place(front, padded[2 * s],         "right", s)
                _place(back,  padded[2 * s + 1],     "left",  s)
                _place(back,  padded[n - 2 - 2 * s], "right", s)

                if crop_marks or fold_mark:
                    ov = BytesIO()
                    c = canvas.Canvas(ov, pagesize=(sheet_w, sheet_h))
                    c.setLineWidth(0.25)
                    c.setStrokeColor(Color(0, 0, 0, alpha=1))
                    cm_len = 5 * MM
                    cm_off = 3 * MM
                    if crop_marks:
                        for (cx, cy) in [
                            (0, 0), (sheet_w, 0),
                            (0, sheet_h), (sheet_w, sheet_h),
                        ]:
                            sx = -1 if cx == 0 else 1
                            sy = -1 if cy == 0 else 1
                            c.line(cx + sx * cm_off, cy,
                                   cx + sx * (cm_off + cm_len), cy)
                            c.line(cx, cy + sy * cm_off,
                                   cx, cy + sy * (cm_off + cm_len))
                    if fold_mark:
                        c.setDash(2, 2)
                        c.line(half_w, cm_off, half_w, cm_off + cm_len)
                        c.line(half_w, sheet_h - cm_off - cm_len,
                               half_w, sheet_h - cm_off)
                        c.setDash()
                    c.showPage()
                    c.save()
                    with pikepdf.open(without_unused_fonts(ov)) as ov_pdf:
                        front.add_overlay(
                            ov_pdf.pages[0],
                            pikepdf.Rectangle(0, 0, sheet_w, sheet_h),
                        )
                        back.add_overlay(
                            ov_pdf.pages[0],
                            pikepdf.Rectangle(0, 0, sheet_w, sheet_h),
                        )

            output.save(str(out_pdf))

        return {
            "sheet_count": sheet_count,
            "original_page_count": original_n,
            "padded_page_count": n,
            "creep_per_sheet_mm": creep_per_sheet_mm,
            "press_sheet_mm": [sheet_width_mm, sheet_height_mm],
        }

    def booklet(self, src: Path, out_pdf: Path, sheet_width_mm: float, sheet_height_mm: float) -> Path:

        reader = PdfReader(str(src))
        pages = list(reader.pages)
        writer = PdfWriter()

        while len(pages) % 4 != 0:
            pages.append(None)

        sheet_w = sheet_width_mm * mm
        sheet_h = sheet_height_mm * mm
        half_w = sheet_w / 2

        left_index = 0
        right_index = len(pages) - 1

        while left_index < right_index:
            # front side: last, first
            front = writer.add_blank_page(width=sheet_w, height=sheet_h)
            left_page = pages[right_index]
            right_page = pages[left_index]

            if left_page is not None:
                lpw = float(left_page.mediabox.width)
                lph = float(left_page.mediabox.height)
                scale = min(half_w / lpw, sheet_h / lph)
                x = (half_w - lpw * scale) / 2
                y = (sheet_h - lph * scale) / 2
                front.merge_transformed_page(left_page, Transformation().scale(scale).translate(x, y))

            if right_page is not None:
                rpw = float(right_page.mediabox.width)
                rph = float(right_page.mediabox.height)
                scale = min(half_w / rpw, sheet_h / rph)
                x = half_w + (half_w - rpw * scale) / 2
                y = (sheet_h - rph * scale) / 2
                front.merge_transformed_page(right_page, Transformation().scale(scale).translate(x, y))

            left_index += 1
            right_index -= 1

            # back side: second, second-last
            back = writer.add_blank_page(width=sheet_w, height=sheet_h)
            left_page = pages[left_index]
            right_page = pages[right_index]

            if left_page is not None:
                lpw = float(left_page.mediabox.width)
                lph = float(left_page.mediabox.height)
                scale = min(half_w / lpw, sheet_h / lph)
                x = (half_w - lpw * scale) / 2
                y = (sheet_h - lph * scale) / 2
                back.merge_transformed_page(left_page, Transformation().scale(scale).translate(x, y))

            if right_page is not None:
                rpw = float(right_page.mediabox.width)
                rph = float(right_page.mediabox.height)
                scale = min(half_w / rpw, sheet_h / rph)
                x = half_w + (half_w - rpw * scale) / 2
                y = (sheet_h - rph * scale) / 2
                back.merge_transformed_page(right_page, Transformation().scale(scale).translate(x, y))

            left_index += 1
            right_index -= 1

        with open(out_pdf, "wb") as f:
            writer.write(f)

        return out_pdf


    def derive_default_render_box(self, src: Path) -> list[float] | None:
        """Return a sensible default render box from the PDF's own metadata.

        Many design tools (InDesign, Illustrator, Affinity, etc.) export PDFs
        with a MediaBox that includes bleed and crop marks, and a TrimBox that
        marks the actual finished page edge. For previews we want to show the
        FINISHED page edge — i.e. crop to TrimBox (or BleedBox as a fallback)
        so users see edge-to-edge artwork instead of bleed/marks.

        Rules:
          - Look at page 1 only (the box is applied uniformly by crop_to_box,
            which is rotation/orientation-aware).
          - Prefer TrimBox if it is strictly inside MediaBox (≥1pt difference
            on any edge — guards against floating-point noise from PDFs where
            TrimBox == MediaBox).
          - Otherwise fall back to BleedBox under the same "strictly inside"
            rule.
          - Return None if neither box is present or both equal MediaBox, so
            we don't crop a clean PDF that has no bleed area.
        """
        try:
            with pikepdf.open(src) as pdf:
                if not len(pdf.pages):
                    return None
                page = pdf.pages[0]
                try:
                    mb = [float(v) for v in page.MediaBox]
                except Exception:
                    return None

                def _strictly_inside(box: list[float]) -> bool:
                    # ≥1pt smaller on at least one edge AND not larger than
                    # MediaBox on any edge.
                    if (
                        box[0] < mb[0] - 0.5 or box[1] < mb[1] - 0.5
                        or box[2] > mb[2] + 0.5 or box[3] > mb[3] + 0.5
                    ):
                        return False
                    smaller = (
                        (box[0] - mb[0]) > 1.0
                        or (box[1] - mb[1]) > 1.0
                        or (mb[2] - box[2]) > 1.0
                        or (mb[3] - box[3]) > 1.0
                    )
                    return smaller

                for name in ("TrimBox", "BleedBox"):
                    raw = getattr(page, name, None)
                    if not raw:
                        continue
                    try:
                        box = [float(v) for v in raw]
                    except Exception:
                        continue
                    if _strictly_inside(box):
                        return box
        except Exception:
            return None
        return None

    def crop_to_box(self, src: Path, out_pdf: Path, box: list[float]) -> Path:
        """Crop pages to the given box [x0, y0, x1, y1].

        Page-aware AND rotation-aware: orientation is computed from EFFECTIVE
        dimensions (MediaBox honouring /Rotate). LibreOffice exports landscape
        Office pages as portrait MediaBox + /Rotate 90; without honouring
        /Rotate, the orientation comparison misclassifies them and the
        landscape page gets its content guillotined off by a portrait crop.

        When a page's effective orientation differs from the box's, the box's
        width/height are swapped for that page so landscape pages keep their
        landscape canvas (and vice versa).

        IMPORTANT: pikepdf's MediaBox assignment with a swapped box on a
        page that has /Rotate set will still be interpreted by viewers as
        rotated content within that swapped box. We DO NOT mutate /Rotate
        here — downstream rasterizers handle it. The orientation match is
        about the box dimensions matching the visual page geometry so no
        content is clipped.

        Writes a NEW file; source is untouched.
        """
        bw = float(box[2]) - float(box[0])
        bh = float(box[3]) - float(box[1])
        box_landscape = bw > bh
        with pikepdf.open(src) as pdf:
            for page in pdf.pages:
                # Effective (visual) dimensions — accounts for /Rotate.
                eff_w, eff_h = _effective_dims_pikepdf(page)
                page_landscape = eff_w > eff_h
                if page_landscape == box_landscape:
                    eff = list(box)
                else:
                    # Swap dimensions so width/height align with this page.
                    eff = [float(box[0]), float(box[1]),
                           float(box[0]) + bh, float(box[1]) + bw]
                page.MediaBox = eff
                page.CropBox = eff
                for attr in ('TrimBox', 'BleedBox'):
                    if hasattr(page, attr):
                        del page[f'/{attr}']
            pdf.save(out_pdf)
        return out_pdf

    def _is_already_cmyk(self, src: Path) -> bool:
        """Best-effort check: True when every page's content uses only
        DeviceCMYK / DeviceGray / DeviceN ink space and there are no RGB
        ICC-based colour spaces or RGB-tagged images.

        Recurses into Form XObjects and Pattern resources — placed artwork
        (a customer's uploaded PDF dropped into a template picture box) lives
        in a nested form, and RGB hiding in there must still disqualify the
        file. Conservative: any uncertainty returns False so we run the full
        Ghostscript CMYK pass.
        """

        def _rgb_marker(value) -> bool:
            s = repr(value)
            if "DeviceRGB" in s or "/CalRGB" in s:
                return True
            if "ICCBased" in s and "/N 3" in s:
                return True
            return False

        seen: set[int] = set()

        def _resources_ok(res, depth: int) -> bool:
            """False when this resource dict (or anything it nests) uses RGB."""
            if res is None or depth > 8:
                return depth <= 8
            if not hasattr(res, "get"):
                return False
            try:
                cs = res.get("/ColorSpace")
                if cs is not None:
                    for _name, value in cs.items():
                        if _rgb_marker(value):
                            return False

                for key in ("/XObject", "/Pattern"):
                    container = res.get(key)
                    if container is None:
                        continue
                    for _n, obj in container.items():
                        try:
                            objgen = getattr(obj, "objgen", None)
                            if objgen:
                                marker = hash(objgen)
                                if marker in seen:
                                    continue
                                seen.add(marker)
                        except Exception:
                            return False
                        subtype = str(obj.get("/Subtype") or "")
                        if subtype == "/Image":
                            cs2 = obj.get("/ColorSpace")
                            if cs2 is not None and _rgb_marker(cs2):
                                return False
                            continue
                        # Form XObjects and patterns carry their own resources.
                        nested = obj.get("/Resources")
                        if nested is not None and not _resources_ok(nested, depth + 1):
                            return False
            except Exception:
                return False
            return True

        try:
            with pikepdf.open(src) as pdf:
                for page in pdf.pages:
                    res = page.get("/Resources")
                    if res is None:
                        continue
                    if not _resources_ok(res, 0):
                        return False
            return True
        except Exception:
            return False


    def to_print_ready_cmyk(
        self,
        src: Path,
        out_pdf: Path,
        *,
        dest_profile: str = "fogra39",
        intent: str = "relative_colorimetric",
        preserve_black: bool = True,
        allow_already_cmyk_fast_path: bool = True,
        gs_args: list[str] | None = None,
        gs_before_input: list[str] | None = None,
    ) -> dict:
        """
        Convert a PDF to print-ready CMYK using a staged Ghostscript fallback
        ladder. If a richer attempt fails (exit 255 with empty stderr is
        common on packaged GS builds), we drop the most fragile flags and try
        again. The last fallback is a plain `pdfwrite` normalize so uploads
        are never blocked outright — the result is flagged so the caller can
        warn the operator that no real CMYK conversion happened.

        Fast path: if the input is already CMYK/Gray throughout (very common
        for files exported from print-design tools like InDesign), we just
        copy the source to the output and skip Ghostscript entirely. This
        preserves CMYK fidelity for the customer preview without paying for
        the full pdfwrite rewrite.

        ``gs_args`` are added to every attempt and ``gs_before_input`` goes
        just before the input file; ``prepare_for_product`` uses them to embed
        missing fonts in this same pass (``font_check.single_pass_fonts``).
        """
        from app.services.icc_profiles import resolve_profile, resolve_intent

        timings: dict[str, int] = {}
        t0 = time.monotonic()

        # Snapshot source page boxes BEFORE Ghostscript runs. pdfwrite drops
        # /TrimBox, /BleedBox and /ArtBox by default; we re-stamp them on the
        # output so downstream resize/imposition see the source's print
        # geometry (the fix that makes A5-with-bleed scale correctly to A4
        # regardless of which caller invoked us).
        pre_cmyk_boxes = _snapshot_page_boxes(src)

        # ── Already-CMYK fast path ───────────────────────────────────
        if allow_already_cmyk_fast_path and self._is_already_cmyk(src):

            try:
                out_pdf.write_bytes(src.read_bytes())
                timings["already_cmyk_copy"] = int((time.monotonic() - t0) * 1000)
                return {
                    "dest_profile": dest_profile,
                    "intent": intent,
                    "preserve_black": preserve_black,
                    "before_size": src.stat().st_size,
                    "after_size": out_pdf.stat().st_size,
                    "attempt": "already_cmyk",
                    "icc_converted": True,
                    "fallback_used": False,
                    "diagnostics": [],
                    "timings_ms": timings,
                }
            except Exception as exc:
                logger.warning(
                    "to_print_ready_cmyk: already-CMYK fast path copy failed (%s) — falling through to GS",
                    exc,
                )

        intent_value = resolve_intent(intent)

        icc_dir = str(ICC_DIR)
        src_dir = str(src.parent)
        out_dir = str(out_pdf.parent)

        common_safer = [
            "-dSAFER",
            f"--permit-file-read={icc_dir}",
            f"--permit-file-read={src_dir}",
            f"--permit-file-write={out_dir}",
        ]

        attempts: list[tuple[str, list[str]]] = []

        # Resolve ICC profiles for attempts 1 & 2.  If the sRGB source
        # profile or the destination CMYK profile is missing on disk we
        # log a warning and skip straight to the built-in fallback
        # (attempt 3) which needs no external ICC files at all.
        try:
            dest_path = resolve_profile(dest_profile)
            rgb_path = resolve_profile("srgb")
            icc_available = True
        except (FileNotFoundError, ValueError) as icc_err:
            logger.warning(
                "to_print_ready_cmyk: ICC profiles unavailable (%s) — "
                "skipping ICC attempts, falling through to built-in CMYK",
                icc_err,
            )
            icc_available = False

        if icc_available:
            # Attempt 1: full ICC conversion with K-preserve / overprint flags.
            rich_cmd = [
                settings.ghostscript_bin,
                *common_safer,
                "-dBATCH",
                "-dNOPAUSE",
                "-dAutoRotatePages=/None",
                "-dNumRenderingThreads=4",
                "-sDEVICE=pdfwrite",
                "-dCompatibilityLevel=1.7",
                "-sColorConversionStrategy=CMYK",
                "-dProcessColorModel=/DeviceCMYK",
                "-dOverrideICC=true",
                f"-sDefaultRGBProfile={rgb_path}",
                f"-sDefaultCMYKProfile={dest_path}",
                f"-dRenderIntent={intent_value}",
                # A number, not true/false: Ghostscript rejects a boolean here
                # ("typecheck in .putdeviceprops"), which used to fail this
                # whole attempt on every file.
                "-dBlackPtComp=1",
                # Keep neutral blacks on the black plate. Never add
                # -dBlackText / -dBlackVector here: they paint EVERY piece of
                # text and line art black, coloured headings and panels
                # included (they only never took effect because the bad
                # BlackPtComp value above failed this attempt first).
                "-dKPreserve=2",
                "-dPreserveOverprintSettings=true",
                "-dOverprint=/simulate",
                "-dHaveTransparency=true",
            ]
            # Legacy switch kept for callers that explicitly opt out — but
            # the default is now "always preserve" because no print shop
            # wants rich-black body text.
            if not preserve_black:
                # Drop the K-preserve trio so the call site can request a
                # colorimetric-only conversion if they really need it.
                rich_cmd = [f for f in rich_cmd if f != "-dKPreserve=2"]
            rich_cmd.extend(["-o", str(out_pdf), str(src)])
            attempts.append(("rich_icc", rich_cmd))

            # Attempt 2: core ICC conversion only (drop the flags most often
            # rejected by older GS builds with exit 255 / empty stderr).
            core_cmd = [
                settings.ghostscript_bin,
                *common_safer,
                "-dBATCH",
                "-dNOPAUSE",
                "-dAutoRotatePages=/None",
                "-dNumRenderingThreads=4",
                "-sDEVICE=pdfwrite",
                "-sColorConversionStrategy=CMYK",
                "-dProcessColorModel=/DeviceCMYK",
                "-dOverrideICC=true",
                f"-sDefaultRGBProfile={rgb_path}",
                f"-sDefaultCMYKProfile={dest_path}",
                "-o", str(out_pdf), str(src),
            ]
            attempts.append(("core_icc", core_cmd))

        # Attempt 3: CMYK conversion using GS built-in defaults (no
        # external profiles). Some GS packages can't load arbitrary ICCs.
        builtin_cmd = [
            settings.ghostscript_bin,
            "-dSAFER", "-dBATCH", "-dNOPAUSE",
            "-dAutoRotatePages=/None",
            "-dNumRenderingThreads=4",
            "-sDEVICE=pdfwrite",
            "-sColorConversionStrategy=CMYK",
            "-dProcessColorModel=/DeviceCMYK",
            "-o", str(out_pdf), str(src),
        ]
        attempts.append(("builtin_cmyk", builtin_cmd))

        # Attempt 4: plain pdfwrite passthrough (last-resort, NOT real CMYK).
        passthrough_cmd = [
            settings.ghostscript_bin,
            "-dSAFER", "-dBATCH", "-dNOPAUSE",
            "-dAutoRotatePages=/None",
            "-sDEVICE=pdfwrite",
            "-o", str(out_pdf), str(src),
        ]
        attempts.append(("passthrough", passthrough_cmd))

        if gs_args or gs_before_input:
            # Every command ends with the input file.
            attempts = [
                (name, [cmd[0], *(gs_args or []), *cmd[1:-1], *(gs_before_input or []), cmd[-1]])
                for name, cmd in attempts
            ]

        diagnostics: list[dict] = []
        chosen: tuple[str, subprocess.CompletedProcess] | None = None
        for name, cmd in attempts:
            # Fresh output file each attempt.
            try:
                if out_pdf.exists():
                    out_pdf.unlink()
            except Exception:
                pass
            try:
                proc = subprocess.run(cmd, capture_output=True, text=True, timeout=300)
            except subprocess.TimeoutExpired as exc:
                diagnostics.append({
                    "attempt": name, "rc": "timeout",
                    "stderr_tail": (exc.stderr or b"").decode(errors="replace")[-2000:] if exc.stderr else "",
                    "stdout_tail": (exc.stdout or b"").decode(errors="replace")[-2000:] if exc.stdout else "",
                })
                continue
            ok = proc.returncode == 0 and out_pdf.exists() and out_pdf.stat().st_size > 0
            diagnostics.append({
                "attempt": name,
                "rc": proc.returncode,
                "out_exists": out_pdf.exists(),
                "out_size": out_pdf.stat().st_size if out_pdf.exists() else 0,
                "stderr_tail": (proc.stderr or "")[-2000:],
                "stdout_tail": (proc.stdout or "")[-2000:],
            })
            if ok:
                chosen = (name, proc)
                break
            logger.warning(
                "to_print_ready_cmyk: attempt %s failed rc=%s stderr=%r stdout=%r",
                name, proc.returncode,
                (proc.stderr or "")[-500:], (proc.stdout or "")[-500:],
            )

        if chosen is None:
            raise RuntimeError(
                "Ghostscript print-ready conversion failed after all fallbacks. "
                f"Diagnostics: {diagnostics}"
            )

        name, proc = chosen
        is_real_cmyk = name in ("rich_icc", "core_icc", "builtin_cmyk")
        timings["ghostscript_total"] = int((time.monotonic() - t0) * 1000)

        # Re-stamp the source's TrimBox/BleedBox/CropBox/ArtBox so the
        # downstream pipeline (resize/imposition/preview) sees the original
        # print geometry instead of Ghostscript's MediaBox-only output.
        box_restore_stats = _restore_page_boxes(out_pdf, pre_cmyk_boxes)

        return {
            "dest_profile": dest_profile,
            "intent": intent,
            "preserve_black": preserve_black,
            "before_size": src.stat().st_size,
            "after_size": out_pdf.stat().st_size,
            "attempt": name,
            "icc_converted": is_real_cmyk,
            "fallback_used": name != "rich_icc",
            "diagnostics": diagnostics,
            "timings_ms": timings,
            "boxes_restored": box_restore_stats,
        }


    def ensure_fonts_embedded(self, src: Path, out_pdf: Path) -> tuple[Path, dict]:
        """Return a PDF in which every font is embedded (or outlined).

        ``(path, report)``: ``path`` is ``src`` when nothing needed doing or
        the repair failed, otherwise ``out_pdf``. See ``font_check``.
        """
        from app.services import font_check

        report = font_check.fix_pdf_fonts(src, out_pdf, gs_bin=settings.ghostscript_bin)
        if report.get("mode") == "failed":
            raise ValueError("This file cannot be printed safely: " + str(report.get("error", "Fonts could not be embedded")))
        if report.get("mode") in ("embedded", "outlined") and out_pdf.exists():
            return out_pdf, report
        return src, report

    def prepare_for_product(
        self,
        src: Path,
        out_pdf: Path,
        *,
        dominant_orientation: str | None = None,
        target_width_mm: float | None = None,
        target_height_mm: float | None = None,
        fit_mode: str = "fit",
        dest_profile: str | None = None,
        intent: str = "relative_colorimetric",
        preserve_black: bool = True,
        respect_trim_box: bool = False,
    ) -> dict:
        """One-shot PDF preparation: CMYK → orient → resize.

        This is the ONLY function the frontend needs to call. It performs
        every mutation in a deterministic order inside one workspace:

          1. Print-ready CMYK conversion (Ghostscript) — optional, only when
             ``dest_profile`` is supplied. After this step Ghostscript has
             finished rewriting the PDF and will never touch it again.
          2. Orientation normalisation — bake /Rotate hints, physically
             rotate pages whose visual orientation doesn't match
             ``dominant_orientation``. Works on the post-CMYK PDF so GS
             can't undo it.
          3. Resize to target canvas — scale (and atomically re-rotate any
             remaining outliers) onto the target paper size. Works on the
             already-oriented PDF so the content is correct before scaling.

        Each step feeds its output into the next step's input. Only the
        final result is written to ``out_pdf``.

        Returns a stats dict with keys from each step that was executed.
        """
        import shutil

        from app.services import font_check

        stats: dict = {"steps": [], "page_checks": []}
        current = src
        ink_before: list[list[float]] = []

        def blank_after(step: str, path: Path, kept: float) -> list[int]:
            """Pages that carried artwork in the upload and are empty after
            ``step``. Every step rewrites the file, and a rewrite can drop a
            page's content without reporting an error, so each one is checked
            as it finishes and the result says which step did it."""
            t_check = time.monotonic()
            if not ink_before:
                ink_before.append(font_check.page_ink(src, gs_bin=settings.ghostscript_bin))
            lost = font_check.lost_pages(
                ink_before[0], path, gs_bin=settings.ghostscript_bin, min_ink=0.002, kept=kept,
            )
            stats["page_checks"].append({
                "step": step,
                "pages": len(ink_before[0]),
                "blank_pages": lost,
                "ms": int((time.monotonic() - t_check) * 1000),
            })
            if lost:
                logger.error("prepare_for_product: step=%s left page(s) %s blank", step, lost)
            return lost

        def refuse_blank(step: str, lost: list[int]) -> None:
            if lost:
                raise ValueError(
                    "This file could not be prepared safely: page(s) "
                    + ", ".join(map(str, lost[:20]))
                    + " came out blank. Please export the PDF again with its fonts embedded and re-upload it."
                    + f" [stage: {step}]"
                )

        cmyk_kwargs = dict(dest_profile=dest_profile, intent=intent, preserve_black=preserve_black)
        fonts_done = cmyk_done = False

        # ── Steps 0+1 in one pass: fonts and CMYK together ───────────
        # The colour conversion rewrites the whole file anyway, so missing
        # fonts are embedded during that pass instead of in a rewrite of
        # their own: fonts already in the file are re-encoded once, not twice.
        if dest_profile:
            cmyk_out = out_pdf.parent / "prepare_cmyk.pdf"
            try:
                plan = font_check.single_pass_fonts(src, out_pdf.parent / "prepare_fontmap")
                if plan:
                    cmyk_stats = self.to_print_ready_cmyk(
                        plan["src"], cmyk_out,
                        allow_already_cmyk_fast_path=False,
                        gs_args=plan["args"], gs_before_input=plan["before_input"],
                        **cmyk_kwargs,
                    )
                    last = (cmyk_stats.get("diagnostics") or [{}])[-1]
                    font_check.check_single_pass(
                        src, cmyk_out,
                        gs_output=f"{last.get('stderr_tail', '')}{last.get('stdout_tail', '')}",
                    )
                    lost = blank_after("fonts+cmyk", cmyk_out, 0.25)
                    if lost:
                        raise RuntimeError(f"page(s) {lost} came out blank")
                    stats["fonts"] = {"mode": "embedded", "fonts": plan["fonts"], "single_pass": True}
                    stats["cmyk"] = cmyk_stats
                    stats["steps"] += ["fonts:embedded", "cmyk"]
                    current = cmyk_out
                    fonts_done = cmyk_done = True
            except Exception as exc:  # noqa: BLE001
                # Not fatal: take the two separate steps below instead.
                stats["single_pass_error"] = str(exc)[:300]
                logger.warning("prepare_for_product: single fonts+CMYK pass failed, using separate steps: %s", exc)
                cmyk_out.unlink(missing_ok=True)

        # ── Step 0: Fonts ────────────────────────────────────────────
        # Runs first so the customer's preview and the print file are made
        # from the same embedded fonts. A font we cannot safely repair stops
        # preparation; the upload notice tells the customer to replace it.
        if not fonts_done:
            current, fonts_fix = self.ensure_fonts_embedded(
                current, out_pdf.parent / "prepare_fonts.pdf"
            )
            stats["fonts"] = fonts_fix
            if fonts_fix.get("mode") in ("embedded", "outlined"):
                stats["steps"].append(f"fonts:{fonts_fix['mode']}")
                refuse_blank("fonts", blank_after("fonts", current, 0.25))

        # ── Step 1: CMYK ─────────────────────────────────────────────
        # to_print_ready_cmyk now snapshots and re-stamps TrimBox/BleedBox/
        # CropBox/ArtBox internally, so every caller (including this one
        # and the standalone print-ready job) gets correct geometry.
        if dest_profile and not cmyk_done:
            cmyk_out = out_pdf.parent / "prepare_cmyk.pdf"
            try:
                cmyk_stats = self.to_print_ready_cmyk(current, cmyk_out, **cmyk_kwargs)
                lost = blank_after("cmyk", cmyk_out, 0.25)
                if lost:
                    raise RuntimeError(f"colour conversion left page(s) {lost} blank")
                stats["cmyk"] = cmyk_stats
                stats["steps"].append("cmyk")
                current = cmyk_out
            except Exception as exc:
                # CMYK is non-fatal — continue with the un-converted PDF.
                stats["cmyk_error"] = str(exc)
                logger.warning("prepare_for_product: CMYK failed (non-fatal): %s", exc)

        # ── Step 2: Orientation ──────────────────────────────────────
        if dominant_orientation in ("portrait", "landscape"):
            orient_out = out_pdf.parent / "prepare_oriented.pdf"
            orient_stats = self.normalize_orientation(
                current, orient_out, dominant=dominant_orientation,
            )
            stats["orientation"] = orient_stats
            stats["steps"].append("orientation")
            if not orient_stats.get("skipped"):
                current = orient_out
                # Turning or resizing may crop an edge, so from here on only
                # a page left empty counts.
                refuse_blank("orientation", blank_after("orientation", current, 0.02))

        # ── Step 3: Resize ───────────────────────────────────────────
        if target_width_mm and target_height_mm:
            resize_out = out_pdf.parent / "prepare_resized.pdf"
            self.resize_pages(
                current, resize_out,
                width_mm=target_width_mm,
                height_mm=target_height_mm,
                fit_mode=fit_mode,
                dominant_orientation=dominant_orientation,
                # Always trim-aware with a fixed 3 mm press bleed; no-op for
                # files whose TrimBox equals the MediaBox.
                respect_trim_box=True,
                target_bleed_mm=3.0,
            )
            stats["steps"].append("resize")
            current = resize_out
            refuse_blank("resize", blank_after("resize", current, 0.02))

        # ── Final: copy to out_pdf ───────────────────────────────────
        if current != out_pdf:
            shutil.copy2(str(current), str(out_pdf))

        return stats


    # ------------------------------------------------------------------
    # Smart-assembly helpers (size detect, bleed detect / expand, spec hash)
    # ------------------------------------------------------------------
    def page_trim_size_mm(self, src: Path) -> tuple[float, float] | None:
        """Return the (width_mm, height_mm) of the first page's TrimBox
        (falling back to MediaBox honouring /Rotate). None on failure."""
        try:
            with pikepdf.open(str(src)) as pdf:
                if not pdf.pages:
                    return None
                page = pdf.pages[0]
                box = None
                for k in ("/TrimBox", "/CropBox", "/MediaBox"):
                    if k in page:
                        box = page[k]
                        break
                if box is None:
                    return None
                llx, lly, urx, ury = (float(box[i]) for i in range(4))
                w_pt, h_pt = urx - llx, ury - lly
                rotate = int(page.get("/Rotate", 0)) % 360
                if rotate in (90, 270):
                    w_pt, h_pt = h_pt, w_pt
                return (w_pt / mm, h_pt / mm)
        except Exception as exc:
            logger.warning("page_trim_size_mm failed: %s", exc)
            return None

    def detect_bleed(self, src: Path, min_bleed_mm: float = 1.0) -> bool:
        """Heuristic: True if the first page's MediaBox extends at least
        ``min_bleed_mm`` beyond its TrimBox on every side."""
        try:
            with pikepdf.open(str(src)) as pdf:
                if not pdf.pages:
                    return False
                page = pdf.pages[0]
                if "/TrimBox" not in page or "/MediaBox" not in page:
                    return False
                t = [float(x) for x in page["/TrimBox"]]
                m = [float(x) for x in page["/MediaBox"]]
                # [llx, lly, urx, ury]
                inset_pt = min_bleed_mm * mm
                return (
                    (t[0] - m[0]) >= inset_pt
                    and (t[1] - m[1]) >= inset_pt
                    and (m[2] - t[2]) >= inset_pt
                    and (m[3] - t[3]) >= inset_pt
                )
        except Exception:
            return False

    def expand_for_bleed(
        self,
        src: Path,
        out_pdf: Path,
        bleed_mm: float = 3.0,
    ) -> Path:
        """Manufacture bleed by uniformly scaling each page's content up so
        the visible area extends `bleed_mm` beyond the original trim on every
        side. The MediaBox grows by 2*bleed in each dimension; the original
        trim is recorded as the new TrimBox so downstream imposition still
        knows where the cut line is.

        Edge content is stretched slightly — operator should know this was
        fabricated bleed (caller records a warning)."""
        bleed_pt = bleed_mm * mm
        with pikepdf.open(str(src)) as pdf:
            for page in pdf.pages:
                # Use current MediaBox as the "trim" reference (we assume no
                # real bleed — detect_bleed gated this call).
                m = [float(x) for x in page.MediaBox]
                w = m[2] - m[0]
                h = m[3] - m[1]
                if w <= 0 or h <= 0:
                    continue
                sx = (w + 2 * bleed_pt) / w
                sy = (h + 2 * bleed_pt) / h
                # Scale uniformly by the smaller axis to avoid distortion,
                # then re-centre.
                s = min(sx, sy)
                tx = (w - w * s) / 2 - bleed_pt
                ty = (h - h * s) / 2 - bleed_pt
                # Wrap existing content in a save/scale/restore matrix
                cm = f"q\n{_pdfnum(s)} 0 0 {_pdfnum(s)} {_pdfnum(tx)} {_pdfnum(ty)} cm\n".encode()
                end = b"\nQ\n"
                page.contents_add(cm, prepend=True)
                page.contents_add(end, prepend=False)
                # Update boxes
                new_media = [
                    m[0] - bleed_pt, m[1] - bleed_pt,
                    m[2] + bleed_pt, m[3] + bleed_pt,
                ]
                page.MediaBox = new_media
                page.TrimBox = m  # original size is the trim
                if "/BleedBox" in page:
                    del page["/BleedBox"]
                page.BleedBox = new_media
            pdf.save(str(out_pdf))
        return out_pdf

    @staticmethod
    def spec_hash(inputs: dict) -> str:
        """Stable hash of the inputs that produced a print-ready PDF.
        Used as a cache key so re-clicking 'Assemble' is instant when
        nothing material has changed."""
        import hashlib, json
        canonical = json.dumps(inputs, sort_keys=True, default=str, separators=(",", ":"))
        return hashlib.sha256(canonical.encode()).hexdigest()[:32]


pdf_ops = PdfOps()

