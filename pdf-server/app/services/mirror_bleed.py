"""Mirror bleed for artwork supplied without bleed.

Customers upload Word, Canva and AI-generated artwork that stops dead at the
trim edge. When such a page is imposed on an oversized press sheet, any cutter
drift flashes white paper. This module manufactures the missing bleed by
reflecting the page across each trim edge that lacks it.

It is a *vector* operation: the original page becomes one form XObject that is
painted once in place and once more, mirrored and clipped, for every edge and
corner that needs bleed. Nothing is rasterised or resampled, colours and fonts
are untouched, the artwork inside the trim keeps its exact size and position,
and the file barely grows.

Rules:
  * Only called from imposition, and only when the chosen template has bleed
    and auto-mirror switched on (see ``wants_mirror_bleed``). A cut sheet
    printed 1-up on its own size has no room for bleed, so it never runs there
    and never touches the customer's upload or the print-ready file.
  * Per edge: an edge that already carries real bleed keeps it; only edges
    without bleed are mirrored.
  * The TrimBox always records the true cut line, so crop marks stay put.
"""
from __future__ import annotations

from pathlib import Path

import pikepdf

MM = 72.0 / 25.4
# Mirrored strips start this far inside the trim (and are overpainted by the
# original), so viewers cannot show a hairline seam on the cut line.
_SEAM_PT = 0.25


def wants_mirror_bleed(*, auto_mirror: bool, has_bleed: bool, bleed_mm: float) -> bool:
    """True when a template should manufacture bleed for artwork without it.

    A template without bleed is a cut sheet printed at its own size (or a
    layout with no room to bleed), so there is nothing to gain.
    """
    return bool(auto_mirror) and bool(has_bleed) and float(bleed_mm or 0) > 0


def _num(v: float) -> str:
    s = f"{v:.4f}".rstrip("0").rstrip(".")
    return s if s not in ("", "-0") else "0"


def _box(page, name: str) -> list[float] | None:
    b = page.get(name, None)
    if b is None:
        return None
    try:
        vals = [float(b[i]) for i in range(4)]
    except Exception:
        return None
    return [min(vals[0], vals[2]), min(vals[1], vals[3]),
            max(vals[0], vals[2]), max(vals[1], vals[3])]


def plan_page(
    media: list[float],
    trim: list[float] | None,
    *,
    bleed_pt: float,
    min_existing_pt: float,
    assume_untrimmed_has_bleed: bool = False,
    expected_trim_pt: tuple[float, float] | None = None,
    size_tolerance_pt: float = 1.5 * MM,
) -> dict | None:
    """Decide what one page needs. Pure geometry, no PDF access.

    Returns ``None`` when the page should be left alone, otherwise a dict with
    ``trim``, ``keep`` (the area of the original that is painted as-is),
    ``media`` (the new page box) and ``sides`` (the edges being mirrored, from
    ``left``/``right``/``bottom``/``top``).
    """
    if trim is None:
        # No TrimBox: the template may declare that such pages carry bleed.
        if assume_untrimmed_has_bleed:
            return None
        if expected_trim_pt is not None:
            w, h = media[2] - media[0], media[3] - media[1]
            ew, eh = expected_trim_pt
            fits = (abs(w - ew) <= size_tolerance_pt and abs(h - eh) <= size_tolerance_pt) or (
                abs(w - eh) <= size_tolerance_pt and abs(h - ew) <= size_tolerance_pt
            )
            if not fits:
                return None
        trim = list(media)

    if trim[2] - trim[0] <= 0 or trim[3] - trim[1] <= 0:
        return None
    # The mirror takes its pixels from just inside the trim.
    if bleed_pt <= 0 or bleed_pt > min(trim[2] - trim[0], trim[3] - trim[1]) / 2:
        return None

    have = {
        "left": trim[0] - media[0],
        "bottom": trim[1] - media[1],
        "right": media[2] - trim[2],
        "top": media[3] - trim[3],
    }
    sides = [s for s, v in have.items() if v < min_existing_pt]
    if not sides:
        return None

    def real(side: str) -> float:
        return 0.0 if side in sides else min(bleed_pt, have[side])

    keep = [
        trim[0] - real("left"), trim[1] - real("bottom"),
        trim[2] + real("right"), trim[3] + real("top"),
    ]

    def grow(side: str) -> float:
        return bleed_pt if side in sides else real(side)

    new_media = [
        trim[0] - grow("left"), trim[1] - grow("bottom"),
        trim[2] + grow("right"), trim[3] + grow("top"),
    ]
    return {"trim": list(trim), "keep": keep, "media": new_media, "sides": sides}


def _content(plan: dict, bleed_pt: float) -> bytes:
    """Paint the mirrored strips first, then the original on top."""
    t, k, sides = plan["trim"], plan["keep"], plan["sides"]
    s = _SEAM_PT
    ops: list[str] = []

    def paint(clip: tuple[float, float, float, float], m: tuple[float, ...]) -> None:
        x0, y0, x1, y1 = clip
        ops.append(
            f"q {_num(x0)} {_num(y0)} {_num(x1 - x0)} {_num(y1 - y0)} re W n "
            f"{' '.join(_num(v) for v in m)} cm /MbSrc Do Q"
        )

    # Reflections: x' = 2a - x across a vertical edge at a; same for y.
    flip_x = {"left": t[0], "right": t[2]}
    flip_y = {"bottom": t[1], "top": t[3]}
    x_clip = {"left": (t[0] - bleed_pt, t[0] + s), "right": (t[2] - s, t[2] + bleed_pt)}
    y_clip = {"bottom": (t[1] - bleed_pt, t[1] + s), "top": (t[3] - s, t[3] + bleed_pt)}

    for side in ("left", "right"):
        if side in sides:
            cx = x_clip[side]
            paint((cx[0], k[1], cx[1], k[3]), (-1, 0, 0, 1, 2 * flip_x[side], 0))
    for side in ("bottom", "top"):
        if side in sides:
            cy = y_clip[side]
            paint((k[0], cy[0], k[2], cy[1]), (1, 0, 0, -1, 0, 2 * flip_y[side]))
    for sx in ("left", "right"):
        for sy in ("bottom", "top"):
            if sx in sides and sy in sides:
                cx, cy = x_clip[sx], y_clip[sy]
                paint((cx[0], cy[0], cx[1], cy[1]),
                      (-1, 0, 0, -1, 2 * flip_x[sx], 2 * flip_y[sy]))

    ops.append("q /MbSrc Do Q")
    return ("\n".join(ops) + "\n").encode()


def add_mirror_bleed(
    src: Path,
    out_pdf: Path,
    *,
    bleed_mm: float = 3.0,
    min_existing_mm: float = 1.0,
    assume_untrimmed_has_bleed: bool = False,
    expected_trim_mm: tuple[float, float] | None = None,
) -> dict:
    """Write ``out_pdf`` with mirrored bleed on every page edge lacking bleed.

    Returns a report: ``applied`` (bool), ``mode`` ("mirror"), ``bleed_mm``,
    ``pages`` (total), ``pages_mirrored``, ``pages_with_bleed`` and
    ``pages_skipped`` (rotated or unusable pages left untouched). When nothing
    needed bleed, ``out_pdf`` is not written and ``applied`` is False.
    """
    bleed_pt = float(bleed_mm) * MM
    min_pt = float(min_existing_mm) * MM
    expected_pt = (
        (expected_trim_mm[0] * MM, expected_trim_mm[1] * MM) if expected_trim_mm else None
    )
    mirrored = skipped = 0

    with pikepdf.open(str(src)) as pdf:
        total = len(pdf.pages)
        for i in range(total):
            page = pdf.pages[i]
            media = _box(page, "/MediaBox")
            if media is None:
                skipped += 1
                continue
            plan = plan_page(
                media, _box(page, "/TrimBox"),
                bleed_pt=bleed_pt, min_existing_pt=min_pt,
                assume_untrimmed_has_bleed=assume_untrimmed_has_bleed,
                expected_trim_pt=expected_pt,
            )
            if plan is None:
                continue
            # Imposition places pages unrotated; a page still carrying /Rotate
            # would be mirrored on the wrong axes, so it is left as supplied.
            if int(page.get("/Rotate", 0) or 0) % 360 != 0 or "/UserUnit" in page:
                skipped += 1
                continue

            form = page.as_form_xobject()
            form.BBox = pikepdf.Array(plan["keep"])
            form.Matrix = pikepdf.Array([1, 0, 0, 1, 0, 0])
            form = pdf.make_indirect(form)

            new_page = pikepdf.Dictionary(
                Type=pikepdf.Name.Page,
                MediaBox=pikepdf.Array(plan["media"]),
                BleedBox=pikepdf.Array(plan["media"]),
                TrimBox=pikepdf.Array(plan["trim"]),
                Resources=pikepdf.Dictionary(
                    XObject=pikepdf.Dictionary(MbSrc=form),
                ),
                Contents=pdf.make_stream(_content(plan, bleed_pt)),
            )
            pdf.pages[i] = pikepdf.Page(pdf.make_indirect(new_page))
            mirrored += 1

        report = {
            "applied": mirrored > 0,
            "mode": "mirror",
            "bleed_mm": float(bleed_mm),
            "pages": total,
            "pages_mirrored": mirrored,
            "pages_with_bleed": total - mirrored - skipped,
            "pages_skipped": skipped,
        }
        if mirrored:
            out_pdf.parent.mkdir(parents=True, exist_ok=True)
            pdf.save(str(out_pdf))
    return report
