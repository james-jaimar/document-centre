"""Vector perfect-bound wrap compositor. Sources come only from frozen job assets."""
from copy import deepcopy
from functools import lru_cache
from io import BytesIO
import logging
from pathlib import Path
import math
import re

from pypdf import PdfReader, PdfWriter, Transformation
from pypdf.generic import DecodedStreamObject, RectangleObject
from reportlab.pdfgen import canvas
from reportlab.lib.units import mm

from app.services.marks_overlay import without_unused_fonts

log = logging.getLogger(__name__)
COVER_COLOUR_PROFILE = "fogra39"


def _number(value, low, high, label):
    number = float(value)
    if not math.isfinite(number) or not low <= number <= high:
        raise ValueError(f"Invalid {label}")
    return number


@lru_cache(maxsize=4)
def _press_transform(profile):
    """sRGB -> press CMYK through the bundled ICC profile, or None when the
    profile is not installed (local runs); callers then use plain maths."""
    try:
        from PIL import Image, ImageCms
        from app.services.icc_profiles import resolve_profile
        return ImageCms.buildTransform(
            ImageCms.createProfile("sRGB"), ImageCms.getOpenProfile(str(resolve_profile(profile))),
            "RGB", "CMYK", renderingIntent=ImageCms.Intent.RELATIVE_COLORIMETRIC,
            flags=ImageCms.Flags.BLACKPOINTCOMPENSATION)
    except Exception as exc:  # noqa: BLE001
        log.warning("perfect-bound cover: press profile %s unavailable (%s); using plain CMYK maths", profile, exc)
        return None


def _cmyk(hex_colour):
    """A colour picked on screen (sRGB) as press CMYK. Converted through the
    press profile so the printed colour matches the picker; neutral greys,
    black and white stay black-ink-only so spine text never needs four-colour
    registration."""
    if not isinstance(hex_colour, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", hex_colour):
        raise ValueError("Invalid spine colour")
    rgb8 = tuple(int(hex_colour[i:i + 2], 16) for i in (1, 3, 5))
    r, g, b = [v / 255 for v in rgb8]
    transform = None if rgb8[0] == rgb8[1] == rgb8[2] else _press_transform(COVER_COLOUR_PROFILE)
    if transform is not None:
        from PIL import Image, ImageCms
        px = ImageCms.applyTransform(Image.new("RGB", (1, 1), rgb8), transform).getpixel((0, 0))
        return tuple(round(v / 255, 4) for v in px)
    k = 1 - max(r, g, b)
    if k == 1:
        return 0, 0, 0, 1
    return (1 - r - k) / (1 - k), (1 - g - k) / (1 - k), (1 - b - k) / (1 - k), k


SPINE_FONTS = {"sans": "Helvetica", "sans_bold": "Helvetica-Bold", "serif": "Times-Roman"}
SPINE_SAFE_MM = 1.5
WRAP_MARK_MARGIN_MM = 7
WRAP_MARK_GAP_MM = 1
WRAP_MARK_LENGTH_MM = 5
# Mirror bleed only bridges a short gap: the artwork edge may sit at most this
# far inside the cut line, and gaps under the minimum are left alone.
MIRROR_REACH_MM = 1
MIRROR_MIN_GAP_MM = 0.05


def placement_frame(w, h, bleed, placement):
    """Artwork frame (left, top, width, height) in mm from the trim's top-left.
    Scale 1 fills trim + bleed; x/y shift the artwork (y positive = down)."""
    p = placement if isinstance(placement, dict) else {}
    k = _number(p.get("scale", 1), 0.3, 3, "cover zoom")
    dx = _number(p.get("x", 0), -2 * (w + 2 * bleed), 2 * (w + 2 * bleed), "cover position")
    dy = _number(p.get("y", 0), -2 * (h + 2 * bleed), 2 * (h + 2 * bleed), "cover position")
    fw, fh = (w + 2 * bleed) * k, (h + 2 * bleed) * k
    return -bleed + (w + 2 * bleed - fw) / 2 + dx, -bleed + (h + 2 * bleed - fh) / 2 + dy, fw, fh


def spine_font_size_pt(spine_mm, height_mm, text, font):
    from reportlab.pdfbase.pdfmetrics import stringWidth
    size = min(14, max(0, spine_mm - 2 * SPINE_SAFE_MM) * mm * .75)
    width = stringWidth(text, font, size) if size else 0
    if width > (height_mm - 20) * mm:
        size = size * (height_mm - 20) * mm / width
    return size


def _solid_page(tw, th, colour, rect=None):
    buf = BytesIO()
    c = canvas.Canvas(buf, pagesize=(tw, th))
    if colour is None:
        c.setFillColorCMYK(0, 0, 0, 0)
    else:
        c.setFillColorCMYK(*_cmyk(colour))
    x, y, rw, rh = rect or (0, 0, tw, th)
    c.rect(x, y, rw, rh, fill=1, stroke=0)
    c.showPage(); c.save()
    return PdfReader(without_unused_fonts(buf)).pages[0]


def artwork_box(page, w, h):
    """The rectangle of a cover page that is the artwork: an explicit TrimBox
    (or its BleedBox when that carries ~3 mm bleed) wins over the MediaBox, so
    a front cover saved as one half of a larger sheet is placed correctly."""
    media = page.mediabox
    trim = page.trimbox
    if float(trim.width) >= float(media.width) - 1 and float(trim.height) >= float(media.height) - 1:
        return media
    bleed = page.bleedbox
    gap = [(float(trim.left) - float(bleed.left)) / mm, (float(bleed.right) - float(trim.right)) / mm,
           (float(trim.bottom) - float(bleed.bottom)) / mm, (float(bleed.top) - float(trim.top)) / mm]
    return bleed if all(2 <= g <= 4 for g in gap) else trim


def _clip_page(page, box):
    """Clip a page's own content to box so off-box artwork never shows."""
    data = page.get_contents().get_data() if page.get_contents() is not None else b""
    stream = DecodedStreamObject()
    stream.set_data(b"q %f %f %f %f re W n\n" % (float(box.left), float(box.bottom), float(box.width), float(box.height)) + data + b"\nQ\n")
    page.replace_contents(stream)


def _spine_page(cover, tw, th, w, h, spine, bleed):
    buf = BytesIO()
    c = canvas.Canvas(buf, pagesize=(tw, th))
    c.setFillColorCMYK(*_cmyk(cover.get("spine_colour")))
    c.rect((bleed + w) * mm, 0, spine * mm, th, fill=1, stroke=0)
    if spine >= 4:
        title = str(cover.get("title") or "")[:120]
        author = str(cover.get("author") or "")[:100]
        text = " - ".join(part for part in (title, author) if part)
        font = SPINE_FONTS.get(cover.get("spine_font") or "sans")
        if not font:
            raise ValueError("Invalid spine font")
        if text:
            font_size = spine_font_size_pt(spine, h, text, font)
            c.saveState()
            c.translate((bleed + w + spine / 2) * mm, (bleed + h / 2) * mm)
            c.rotate(-90)
            c.setFillColorCMYK(*_cmyk(cover.get("text_colour")))
            c.setFont(font, font_size)
            c.drawCentredString(0, -font_size / 3, text)
            c.restoreState()
    c.showPage(); c.save()
    return PdfReader(without_unused_fonts(buf)).pages[0]


def compose_perfect_bound_wrap(cover: dict, sources: dict[str, Path], output: Path):
    """Produce back + spine + front, with fixed bleed and PDF box boundaries."""
    trim = cover.get("trim") or {}
    w = _number(trim.get("widthMm"), 40, 500, "trim width")
    h = _number(trim.get("heightMm"), 40, 700, "trim height")
    spine = _number((cover.get("spine") or {}).get("spineMm"), 2, 100, "spine width")
    bleed = _number(cover.get("bleed_mm", 3), 3, 3, "bleed")
    tw, th = (2 * w + spine + 2 * bleed) * mm, (h + 2 * bleed) * mm
    warnings = []
    mirrored = {}

    def page_for(side):
        source = cover.get(side) or {}
        if side not in sources:
            raise ValueError(f"Missing {side} cover PDF")
        page_index = source.get("page")
        if not isinstance(page_index, int) or isinstance(page_index, bool) or page_index < 0:
            raise ValueError("Invalid cover page")
        reader = PdfReader(str(sources[side]))
        if page_index >= len(reader.pages):
            raise ValueError("Cover page is out of range")
        page = deepcopy(reader.pages[page_index])
        page.transfer_rotation_to_content()
        return page

    writer = PdfWriter()
    if cover.get("mode") == "wrap":
        page = page_for("wrap")
        box = page.mediabox
        if abs(float(box.width) - tw) > mm or abs(float(box.height) - th) > mm:
            raise ValueError("Designer wrap dimensions no longer match the text block")
        page.add_transformation(Transformation().translate(-float(box.left), -float(box.bottom)))
        page.mediabox = RectangleObject([0, 0, tw, th])
        writer.add_page(page)
    elif cover.get("mode") == "guided":
        blank_back = cover.get("back_blank")
        if blank_back not in (None, "white", "spine", "colour"):
            raise ValueError("Invalid blank back cover choice")
        writer.add_page(_solid_page(tw, th, None))
        result = writer.pages[0]
        if blank_back in ("spine", "colour"):
            fill = cover.get("spine_colour") if blank_back == "spine" else cover.get("back_colour")
            result.merge_page(_solid_page(tw, th, fill, (0, 0, (bleed + w) * mm, th)))
        sides = [("front", (bleed + w + spine) * mm, tw)] + ([] if blank_back else [("back", 0, (bleed + w) * mm)])
        for side, panel_left, panel_right in sides:
            page = page_for(side)
            box = artwork_box(page, w, h)
            _clip_page(page, box)
            # pypdf adds its own CropBox clip during merging. Use the same
            # artwork rectangle selected above (and in Cover Studio), not a
            # smaller viewer crop that would silently remove placed bleed.
            page.cropbox = RectangleObject(list(box))
            pw, ph = float(box.width), float(box.height)
            with_bleed = abs(pw / mm - (w + 6)) <= 1 and abs(ph / mm - (h + 6)) <= 1
            trim_only = abs(pw / mm - w) <= 1 and abs(ph / mm - h) <= 1
            left, top, fw, fh = placement_frame(w, h, bleed, (cover.get(side) or {}).get("placement"))
            if not (with_bleed or trim_only) and pw > 0 and ph > 0:
                # Any artwork size is accepted: fit it uniformly inside the
                # frame, centred, mirroring containInFrame in the preview.
                fa, aa = fw / fh, pw / ph
                if abs(fa - aa) >= 0.01 * fa:
                    nw, nh = (fw, fw / aa) if aa > fa else (fh * aa, fh)
                    left, top, fw, fh = left + (fw - nw) / 2, top + (fh - nh) / 2, nw, nh
            trim_left = bleed + w + spine if side == "front" else bleed
            frame_left = (trim_left + left) * mm
            frame_bottom = (bleed + h - top - fh) * mm
            transform = Transformation().translate(-float(box.left), -float(box.bottom)).scale(fw * mm / pw, fh * mm / ph).translate(frame_left, frame_bottom)

            def stage(matrix, clip):
                # Stage on a wrap-sized page so pypdf clips moved/zoomed
                # artwork to its own panel; it can never spill across the spine.
                panel = PdfWriter().add_blank_page(tw, th)
                panel.merge_transformed_page(page, matrix)
                clip = RectangleObject(clip)
                panel.mediabox = RectangleObject([0, 0, tw, th])
                panel.cropbox = clip
                panel.trimbox = clip
                result.merge_page(panel)

            stage(transform, [panel_left, 0, panel_right, th])

            # Mirror bleed: where the placed artwork stops short of its
            # panel edge but still reaches the cut line, reflect it across
            # its own edge to fill the gap (vector, nothing is stretched).
            # Artwork deliberately placed well inside the trim is left alone.
            fl, fb = frame_left, frame_bottom
            fr, ft = fl + fw * mm, fb + fh * mm
            cut_l, cut_b = trim_left * mm, bleed * mm
            cut_r, cut_t = cut_l + w * mm, cut_b + h * mm

            # A placement frame reaching the bleed boundary is not evidence
            # of source bleed. For unbled artwork reflect from the cut edge,
            # not the frame's outer edge (which can contain white margins).
            # Preserve placement inside trim and never mirror across the spine.
            source_trim = page.trimbox
            gaps = {"left": float(source_trim.left) - float(box.left),
                    "right": float(box.right) - float(source_trim.right),
                    "bottom": float(source_trim.bottom) - float(box.bottom),
                    "top": float(box.top) - float(source_trim.top)}
            def has_bleed(edge):
                # Also accept legacy trim+6 mm PDFs without explicit boxes.
                size_matches = abs((pw if edge in ("left", "right") else ph) / mm
                                   - ((w if edge in ("left", "right") else h) + 2 * bleed)) <= 1
                return 2 * mm <= gaps[edge] <= 4 * mm or size_matches

            original_edges = {"left": fl, "right": fr, "bottom": fb, "top": ft}
            fl = fl if has_bleed("left") else max(fl, cut_l)
            fr = fr if has_bleed("right") else min(fr, cut_r)
            fb = fb if has_bleed("bottom") else max(fb, cut_b)
            ft = ft if has_bleed("top") else min(ft, cut_t)

            def short(edge, limit, cut, sign):
                return (limit - edge) * sign > MIRROR_MIN_GAP_MM * mm and (cut - edge) * sign <= MIRROR_REACH_MM * mm

            seam = 0.25  # pt overlap so no hairline shows at the join
            xs = [(None, None, panel_left, panel_right)]
            ys = [(None, None, 0, th)]
            if side == "front" and short(fr, panel_right, cut_r, 1):
                xs.append(("right", fr, fr - (seam if has_bleed("right") else 0), panel_right))
            if side == "back" and short(fl, panel_left, cut_l, -1):
                xs.append(("left", fl, panel_left, fl + (seam if has_bleed("left") else 0)))
            if short(ft, th, cut_t, 1):
                ys.append(("top", ft, ft - (seam if has_bleed("top") else 0), th))
            if short(fb, 0, cut_b, -1):
                ys.append(("bottom", fb, 0, fb + (seam if has_bleed("bottom") else 0)))
            for name_x, axis_x, x0, x1 in xs:
                for name_y, axis_y, y0, y1 in ys:
                    if axis_x is None and axis_y is None:
                        continue
                    matrix = transform
                    if axis_x is not None:
                        matrix = matrix.transform(Transformation((-1, 0, 0, 1, 2 * axis_x, 0)))
                    if axis_y is not None:
                        matrix = matrix.transform(Transformation((1, 0, 0, -1, 0, 2 * axis_y)))
                    stage(matrix, [x0, y0, x1, y1])
            edges = [n for n, *_ in xs[1:] + ys[1:]]
            if edges:
                mirrored[side] = edges
                warnings.append(f"{side.title()} cover: mirrored bleed on {', '.join(edges)}; check edge content")
            missing = [edge for edge, cut, sign in (("right", cut_r, 1), ("left", cut_l, -1),
                                                   ("top", cut_t, 1), ("bottom", cut_b, -1))
                       if not (edge == "left" and side == "front" or edge == "right" and side == "back")
                       and (cut - original_edges[edge]) * sign > MIRROR_REACH_MM * mm]
            if missing:
                warnings.append(f"{side.title()} cover: artwork is inside the cut on {', '.join(missing)}; bleed not mirrored there")
        result.merge_page(_spine_page(cover, tw, th, w, h, spine, bleed))
    else:
        raise ValueError("Choose guided or designer wrap cover")

    # Keep placement in the original bleed canvas; add press waste only after
    # composition so customer zoom/offsets and designer dimensions stay intact.
    artwork = writer.pages[0]
    artwork.mediabox = RectangleObject([0, 0, tw, th])
    artwork.cropbox = RectangleObject([0, 0, tw, th])
    artwork.trimbox = RectangleObject([0, 0, tw, th])
    _clip_page(artwork, RectangleObject([0, 0, tw, th]))
    margin = WRAP_MARK_MARGIN_MM * mm
    media_w, media_h = tw + 2 * margin, th + 2 * margin
    press_writer = PdfWriter()
    page = press_writer.add_page(_solid_page(media_w, media_h, None))
    page.merge_transformed_page(artwork, Transformation().translate(margin, margin))

    left, bottom = margin + bleed * mm, margin + bleed * mm
    right, top = margin + tw - bleed * mm, margin + th - bleed * mm
    offset = (bleed + WRAP_MARK_GAP_MM) * mm
    length = WRAP_MARK_LENGTH_MM * mm
    buf = BytesIO()
    c = canvas.Canvas(buf, pagesize=(media_w, media_h))
    c.setLineWidth(0.25)
    c.setStrokeColorCMYK(0, 0, 0, 1)
    for x in (left, right):
        c.line(x, bottom - offset - length, x, bottom - offset)
        c.line(x, top + offset, x, top + offset + length)
    for y in (bottom, top):
        c.line(left - offset - length, y, left - offset, y)
        c.line(right + offset, y, right + offset + length, y)
    c.showPage(); c.save()
    page.merge_page(PdfReader(without_unused_fonts(buf)).pages[0])
    page.mediabox = RectangleObject([0, 0, media_w, media_h])
    page.cropbox = RectangleObject([0, 0, media_w, media_h])
    page.trimbox = RectangleObject([left, bottom, right, top])
    page.bleedbox = RectangleObject([margin, margin, margin + tw, margin + th])
    with open(output, "wb") as stream:
        press_writer.write(stream)
    return {"spine_mm": spine, "width_mm": media_w / mm, "height_mm": media_h / mm,
            "bleed_width_mm": tw / mm, "bleed_height_mm": th / mm,
            "bleed_mm": bleed, "crop_marks": True, "warnings": warnings,
            "mirrored_bleed": mirrored,
            "colour_profile": COVER_COLOUR_PROFILE if _press_transform(COVER_COLOUR_PROFILE) else None}


def assemble_perfect_bound_cover(bundle, workspace, storage):
    cover = (bundle.configuration or {}).get("perfect_bound_cover")
    if not cover:
        return None
    # Never download an arbitrary URL/key from the cover block. Its sources
    # must also exist in the job's independent, tenant-scoped asset snapshot.
    allowed = {path for _, path in bundle.asset_paths}
    sources = {}
    for side in (["wrap"] if cover.get("mode") == "wrap" else (["front"] if cover.get("back_blank") else ["back", "front"])):
        source = cover.get(side) or {}
        path = source.get("storage_path")
        if not path or path not in allowed:
            raise ValueError("Cover PDF is not a frozen source asset for this job")
        local = workspace.path(f"perfect-bound-{side}.pdf")
        storage.download(path, local)
        sources[side] = local
    output = workspace.path("perfect-bound-cover-wrap.pdf")
    report = compose_perfect_bound_wrap(cover, sources, output)
    return output, report