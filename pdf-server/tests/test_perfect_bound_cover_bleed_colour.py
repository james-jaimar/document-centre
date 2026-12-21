"""Cover wrap: mirrored bleed for short artwork and press-profile colours."""
import subprocess
from io import BytesIO
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from PIL import Image, ImageCms
from reportlab.lib.units import mm
from reportlab.pdfgen import canvas

from app.services import icc_profiles, perfect_bound_assembly as pba
from app.services.font_check import audit_pdf_fonts
from app.services.marks_overlay import without_unused_fonts

ICC_DIR = Path(__file__).resolve().parents[1] / "icc" / "eci_offset_2009" / "ECI_Offset_2009"
DPI = 254  # 10 px per mm


def naive(hex_colour):
    r, g, b = [int(hex_colour[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    k = 1 - max(r, g, b)
    return ((1 - r - k) / (1 - k), (1 - g - k) / (1 - k), (1 - b - k) / (1 - k), k)


class CoverBleedAndColourTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        pba._press_transform.cache_clear()
        self.cover = {"version": 1, "mode": "guided", "trim": {"widthMm": 148, "heightMm": 210},
                      "spine": {"spineMm": 4.1}, "bleed_mm": 3, "spine_colour": "#a3212d",
                      "text_colour": "#FFFFFF", "title": "", "back_blank": "colour",
                      "back_colour": "#a3212d", "front": {"page": 0}}

    def tearDown(self):
        pba._press_transform.cache_clear()
        self.temp.cleanup()

    def artwork(self, width_mm, height_mm):
        """Green page whose right-most 2 mm is red and top-most 2 mm is blue."""
        path = self.root / "front.pdf"
        c = canvas.Canvas(str(path), pagesize=(width_mm * mm, height_mm * mm))
        c.setFillColorRGB(0, 1, 0); c.rect(0, 0, width_mm * mm, height_mm * mm, fill=1, stroke=0)
        c.setFillColorRGB(0, 0, 1); c.rect(0, (height_mm - 2) * mm, width_mm * mm, 2 * mm, fill=1, stroke=0)
        c.setFillColorRGB(1, 0, 0); c.rect((width_mm - 2) * mm, 0, 2 * mm, height_mm * mm, fill=1, stroke=0)
        c.showPage(); c.save()
        clean = without_unused_fonts(BytesIO(path.read_bytes()))  # a font-free customer file
        path.write_bytes(clean.read())
        return path

    def render(self, pdf):
        subprocess.run(["pdftoppm", "-r", str(DPI), "-png", "-singlefile", str(pdf), str(self.root / "out")], check=True)
        return Image.open(self.root / "out.png").convert("RGB")

    def colour_at(self, image, x_mm, y_mm_from_top):
        r, g, b = image.getpixel((round(x_mm * 10), round(y_mm_from_top * 10)))
        return "red" if r > 150 and g < 100 and b < 100 else "green" if g > 150 and r < 100 else \
            "blue" if b > 150 and r < 100 else "white" if min(r, g, b) > 240 else "other"

    def test_artwork_at_trim_width_gets_mirrored_right_bleed(self):
        # 148 x 216 mm: reaches top/bottom bleed but stops on the right cut line.
        out = self.root / "wrap.pdf"
        report = pba.compose_perfect_bound_wrap(self.cover, {"front": self.artwork(148, 216)}, out)
        self.assertEqual(report["mirrored_bleed"], {"front": ["right"]})
        image = self.render(out)
        cut = 7 + 3 + 148 + 4.1 + 148  # sheet margin + bleed + back + spine + front
        mid = 115
        self.assertEqual(self.colour_at(image, cut - 1, mid), "red")      # artwork edge
        self.assertEqual(self.colour_at(image, cut - 2.6, mid), "green")
        self.assertEqual(self.colour_at(image, cut + 1, mid), "red")      # reflection, not white
        self.assertEqual(self.colour_at(image, cut + 2.6, mid), "green")  # reflected, not stretched
        self.assertEqual(self.colour_at(image, cut + 3.5, mid), "white")  # nothing past the bleed
        self.assertEqual(audit_pdf_fonts(out), [])

    def test_narrow_artwork_well_inside_the_cut_line_is_left_as_placed(self):
        # 120 mm wide artwork is fitted by height and ends 14 mm inside the
        # cut line: that is a design choice, not missing bleed.
        out = self.root / "wrap.pdf"
        report = pba.compose_perfect_bound_wrap(self.cover, {"front": self.artwork(120, 216)}, out)
        self.assertEqual(report["mirrored_bleed"], {})

    def test_no_bleed_a4_front_mirrors_cut_edge_not_placement_frame(self):
        # A4 at scale 1 is contained inside the 154 x 216 mm frame. White
        # beyond the mapped cut edge is not bleed, even though the frame
        # reaches past the cut. Keep all artwork inside the cut unchanged.
        source = self.artwork(210, 297)
        from pypdf import PdfReader, PdfWriter
        writer = PdfWriter()
        page = writer.add_page(PdfReader(source).pages[0])
        scale = 216 / 297
        left = (148 - 210 * scale) / 2
        source_cut = (148 - left) / scale
        buf = BytesIO()
        c = canvas.Canvas(buf, pagesize=(210 * mm, 297 * mm))
        c.setFillColorRGB(1, 0, 0)
        c.rect((source_cut - 2 / scale) * mm, 0, 2 / scale * mm, 297 * mm, fill=1, stroke=0)
        c.setFillColorRGB(1, 1, 1)
        c.rect(source_cut * mm, 0, (210 - source_cut) * mm, 297 * mm, fill=1, stroke=0)
        c.showPage(); c.save()
        page.merge_page(PdfReader(without_unused_fonts(buf)).pages[0])
        with open(source, "wb") as stream:
            writer.write(stream)
        out = self.root / "a4-wrap.pdf"
        report = pba.compose_perfect_bound_wrap(self.cover, {"front": source}, out)
        self.assertEqual(report["mirrored_bleed"], {"front": ["right", "top", "bottom"]})
        image = self.render(out)
        cut = 310.1
        self.assertEqual(self.colour_at(image, cut - 1, 115), "red")
        self.assertEqual(self.colour_at(image, cut + 1, 115), "red")
        self.assertEqual(self.colour_at(image, cut + 2.6, 115), "green")
        self.assertEqual(self.colour_at(image, cut + 3.5, 115), "white")
        self.assertEqual(audit_pdf_fonts(out), [])

    def test_trim_only_both_panels_mirror_outer_edges_without_touching_spine(self):
        cover = {**self.cover, "back_blank": None, "back": {"page": 0}}
        out = self.root / "two-panels.pdf"
        report = pba.compose_perfect_bound_wrap(cover, {"front": self.artwork(148, 210),
                                                       "back": self.artwork(148, 210)}, out)
        self.assertEqual(report["mirrored_bleed"], {"front": ["right", "top", "bottom"],
                                                    "back": ["left", "top", "bottom"]})
        image = self.render(out)
        self.assertNotEqual(self.colour_at(image, 312, 115), "white")
        self.assertEqual(self.colour_at(image, 8, 115), "green")
        # Centre of the 4.1 mm spine remains the picked solid, not panel art.
        r, g, b = image.getpixel((1600, 1150))
        self.assertTrue(100 < r < 210 and g < 100 and b < 100, (r, g, b))

    def test_source_cropbox_does_not_cut_off_selected_bleed_artwork(self):
        from pypdf import PdfReader, PdfWriter
        from pypdf.generic import RectangleObject
        source = self.artwork(154, 216)
        writer = PdfWriter()
        page = writer.add_page(PdfReader(source).pages[0])
        page.trimbox = RectangleObject(list(page.mediabox))
        # A PDF viewer crop is smaller than the artwork selected by Cover
        # Studio (MediaBox here). Merging must not silently crop it again.
        page.cropbox = RectangleObject([3 * mm, 3 * mm, 151 * mm, 213 * mm])
        with open(source, "wb") as stream:
            writer.write(stream)
        out = self.root / "cropped-source-wrap.pdf"
        report = pba.compose_perfect_bound_wrap(self.cover, {"front": source}, out)
        self.assertEqual(report["mirrored_bleed"], {})
        image = self.render(out)
        self.assertEqual(self.colour_at(image, 312.6, 115), "red")
        self.assertEqual(self.colour_at(image, 210, 7.5), "blue")
        self.assertEqual(self.colour_at(image, 210, 222.5), "green")
        self.assertEqual(self.colour_at(image, 313.6, 115), "white")

    def test_zoomed_out_artwork_inside_the_trim_is_not_mirrored(self):
        cover = {**self.cover, "front": {"page": 0, "placement": {"scale": 0.8, "x": 0, "y": 0}}}
        report = pba.compose_perfect_bound_wrap(cover, {"front": self.artwork(154, 216)}, self.root / "w.pdf")
        self.assertEqual(report["mirrored_bleed"], {})

    def test_shifted_artwork_mirrors_top_and_corner(self):
        # Full-bleed artwork nudged 2 mm down and 2 mm left: 2 mm short at the
        # top and the right, both still beyond the cut line.
        cover = {**self.cover, "front": {"page": 0, "placement": {"scale": 1, "x": -2, "y": 2}}}
        out = self.root / "wrap.pdf"
        report = pba.compose_perfect_bound_wrap(cover, {"front": self.artwork(154, 216)}, out)
        self.assertEqual(report["mirrored_bleed"], {"front": ["right", "top"]})
        image = self.render(out)
        right = 7 + 3 + 148 + 4.1 + 148 + 3   # outer bleed edge
        top = 7                               # outer bleed edge from the top
        self.assertEqual(self.colour_at(image, right - 100, top + 0.5), "blue")   # top strip filled
        self.assertEqual(self.colour_at(image, right - 0.5, top + 100), "red")    # right strip filled
        self.assertNotEqual(self.colour_at(image, right - 0.5, top + 0.5), "white")  # corner filled

    def test_picked_colour_goes_through_the_press_profile(self):
        with mock.patch.object(icc_profiles, "PROFILES_DIR", ICC_DIR):
            c, m, y, k = pba._cmyk("#a3212d")
            self.assertNotEqual(tuple(round(v, 2) for v in (c, m, y, k)), tuple(round(v, 2) for v in naive("#a3212d")))
            # Printed through the same profile, the colour comes back as picked.
            back = ImageCms.buildTransform(ImageCms.getOpenProfile(str(ICC_DIR / "ISOcoated_v2_eci.icc")),
                                           ImageCms.createProfile("sRGB"), "CMYK", "RGB",
                                           renderingIntent=ImageCms.Intent.RELATIVE_COLORIMETRIC,
                                           flags=ImageCms.Flags.BLACKPOINTCOMPENSATION)
            def seen(cmyk):
                px = Image.new("CMYK", (1, 1), tuple(round(v * 255) for v in cmyk))
                return ImageCms.applyTransform(px, back).getpixel((0, 0))
            picked = (0xA3, 0x21, 0x2D)
            err_profile = max(abs(a - b) for a, b in zip(seen((c, m, y, k)), picked))
            err_naive = max(abs(a - b) for a, b in zip(seen(naive("#a3212d")), picked))
            self.assertLessEqual(err_profile, 6)
            self.assertGreater(err_naive, err_profile * 2)
            report = pba.compose_perfect_bound_wrap(self.cover, {"front": self.artwork(154, 216)}, self.root / "c.pdf")
            self.assertEqual(report["colour_profile"], "fogra39")

    def test_neutrals_stay_black_ink_only(self):
        with mock.patch.object(icc_profiles, "PROFILES_DIR", ICC_DIR):
            self.assertEqual(pba._cmyk("#000000"), (0, 0, 0, 1))
            self.assertEqual(pba._cmyk("#FFFFFF"), (0, 0, 0, 0))
            c, m, y, k = pba._cmyk("#808080")
            self.assertEqual((c, m, y), (0, 0, 0))
            self.assertAlmostEqual(k, 1 - 128 / 255, places=3)

    def test_missing_profile_falls_back_to_plain_maths(self):
        with mock.patch.object(icc_profiles, "PROFILES_DIR", self.root / "nope"):
            for a, b in zip(pba._cmyk("#a3212d"), naive("#a3212d")):
                self.assertAlmostEqual(a, b, places=6)


if __name__ == "__main__":
    unittest.main()
