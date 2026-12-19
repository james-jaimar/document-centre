import subprocess, tempfile, unittest
from pathlib import Path

import pikepdf
from PIL import Image
from reportlab.lib.units import mm
from reportlab.pdfgen import canvas

from app.services.mirror_bleed import add_mirror_bleed, plan_page, wants_mirror_bleed

K = 72 / 25.4


def _mm(box):
    return [round(float(v) / K, 2) for v in box]


def _plain_a5(path: Path):
    """A5 with no bleed: red band down the left edge, blue band along the top."""
    c = canvas.Canvas(str(path), pagesize=(148 * mm, 210 * mm))
    c.setFillColorRGB(1, 0, 0); c.rect(0, 0, 20 * mm, 210 * mm, stroke=0, fill=1)
    c.setFillColorRGB(0, 0, 1); c.rect(20 * mm, 190 * mm, 128 * mm, 20 * mm, stroke=0, fill=1)
    c.showPage(); c.save()


class TemplateGateTest(unittest.TestCase):
    def test_only_templates_with_bleed_and_the_switch_on(self):
        self.assertTrue(wants_mirror_bleed(auto_mirror=True, has_bleed=True, bleed_mm=3))
        # Cut sheet at its own size: no bleed on the template, nothing to do.
        self.assertFalse(wants_mirror_bleed(auto_mirror=True, has_bleed=False, bleed_mm=3))
        self.assertFalse(wants_mirror_bleed(auto_mirror=True, has_bleed=True, bleed_mm=0))
        self.assertFalse(wants_mirror_bleed(auto_mirror=False, has_bleed=True, bleed_mm=3))


class PlanPageTest(unittest.TestCase):
    B = 3 * K

    def test_page_with_full_bleed_is_left_alone(self):
        media = [0, 0, 154 * K, 216 * K]
        trim = [3 * K, 3 * K, 151 * K, 213 * K]
        self.assertIsNone(plan_page(media, trim, bleed_pt=self.B, min_existing_pt=K))

    def test_only_the_edges_without_bleed_are_mirrored(self):
        # Real bleed left and right, none top and bottom.
        media = [0, 0, 154 * K, 210 * K]
        trim = [3 * K, 0, 151 * K, 210 * K]
        plan = plan_page(media, trim, bleed_pt=self.B, min_existing_pt=K)
        self.assertEqual(sorted(plan["sides"]), ["bottom", "top"])
        self.assertEqual(_mm(plan["trim"]), [3, 0, 151, 210])
        self.assertEqual(_mm(plan["keep"]), [0, 0, 154, 210])
        self.assertEqual(_mm(plan["media"]), [0, -3, 154, 213])

    def test_untrimmed_page_respects_template_and_expected_size(self):
        media = [0, 0, 216 * K, 303 * K]  # A4 + 3 mm, no TrimBox
        self.assertIsNone(plan_page(media, None, bleed_pt=self.B, min_existing_pt=K,
                                    assume_untrimmed_has_bleed=True))
        self.assertIsNone(plan_page(media, None, bleed_pt=self.B, min_existing_pt=K,
                                    expected_trim_pt=(210 * K, 297 * K)))
        a4 = [0, 0, 210 * K, 297 * K]
        self.assertEqual(len(plan_page(a4, None, bleed_pt=self.B, min_existing_pt=K,
                                       expected_trim_pt=(297 * K, 210 * K))["sides"]), 4)


class AddMirrorBleedTest(unittest.TestCase):
    def test_boxes_keep_the_true_trim_and_grow_by_the_bleed(self):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d); src = d / "src.pdf"; out = d / "out.pdf"
            _plain_a5(src)
            report = add_mirror_bleed(src, out, bleed_mm=3)
            self.assertEqual((report["applied"], report["pages_mirrored"]), (True, 1))
            with pikepdf.open(out) as pdf:
                p = pdf.pages[0]
                self.assertEqual(_mm(p.TrimBox), [0, 0, 148, 210])
                self.assertEqual(_mm(p.MediaBox), [-3, -3, 151, 213])
                self.assertEqual(_mm(p.BleedBox), [-3, -3, 151, 213])

    def test_artwork_with_bleed_is_not_rewritten(self):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d); src = d / "src.pdf"; out = d / "out.pdf"
            c = canvas.Canvas(str(src), pagesize=(154 * mm, 216 * mm)); c.showPage(); c.save()
            with pikepdf.open(src, allow_overwriting_input=True) as pdf:
                pdf.pages[0].TrimBox = [3 * K, 3 * K, 151 * K, 213 * K]
                pdf.save()
            report = add_mirror_bleed(src, out, bleed_mm=3)
            self.assertFalse(report["applied"])
            self.assertEqual(report["pages_with_bleed"], 1)
            self.assertFalse(out.exists())

    def test_mixed_document_mirrors_only_the_pages_that_need_it(self):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d); src = d / "src.pdf"; out = d / "out.pdf"
            c = canvas.Canvas(str(src), pagesize=(148 * mm, 210 * mm)); c.showPage()
            c.setPageSize((154 * mm, 216 * mm)); c.showPage(); c.save()
            with pikepdf.open(src, allow_overwriting_input=True) as pdf:
                pdf.pages[1].TrimBox = [3 * K, 3 * K, 151 * K, 213 * K]
                pdf.save()
            report = add_mirror_bleed(src, out, bleed_mm=3)
            self.assertEqual((report["pages_mirrored"], report["pages_with_bleed"]), (1, 1))
            with pikepdf.open(out) as pdf:
                self.assertEqual(_mm(pdf.pages[1].MediaBox), [0, 0, 154, 216])

    def test_rendered_bleed_is_a_reflection_and_the_trim_area_is_unchanged(self):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d); src = d / "src.pdf"; out = d / "out.pdf"
            _plain_a5(src)
            add_mirror_bleed(src, out, bleed_mm=3)
            for name, f in (("a", src), ("b", out)):
                subprocess.run(["gs", "-q", "-dNOPAUSE", "-dBATCH", "-sDEVICE=png16m", "-r254",
                                f"-sOutputFile={d / name}.png", str(f)], check=True)
            a = Image.open(d / "a.png").convert("RGB")
            b = Image.open(d / "b.png").convert("RGB")
            # 254 dpi = 10 px per mm, so the bleed is 30 px on every side.
            self.assertEqual(b.size, (a.size[0] + 60, a.size[1] + 60))
            red, blue, white = (255, 0, 0), (0, 0, 255), (255, 255, 255)
            h = b.size[1]
            self.assertEqual(b.getpixel((15, h // 2)), red)        # left bleed mirrors the red band
            self.assertEqual(b.getpixel((b.size[0] - 15, h // 2)), white)  # right edge was white
            self.assertEqual(b.getpixel((800, 15)), blue)          # top bleed mirrors the blue band
            self.assertEqual(b.getpixel((15, 15)), red)            # corner
            self.assertEqual(b.getpixel((800, h - 15)), white)     # bottom edge was white
            # Inside the trim nothing moved or scaled.
            for x, y in ((100, 1000), (205, 1000), (700, 100), (700, 205), (1400, 2000)):
                self.assertEqual(b.getpixel((x + 30, y + 30)), a.getpixel((x, y)))


class ImposedSheetTest(unittest.TestCase):
    def test_mirrored_bleed_survives_two_up_imposition_at_the_true_trim(self):
        try:
            from app.services.pdf_ops import pdf_ops
        except Exception as exc:  # pragma: no cover - worker deps not installed
            self.skipTest(f"pdf_ops unavailable: {exc}")
        with tempfile.TemporaryDirectory() as d:
            d = Path(d); src = d / "src.pdf"; bled = d / "bled.pdf"
            _plain_a5(src)
            add_mirror_bleed(src, bled, bleed_mm=3)
            sheets = {}
            for name, f in (("plain", src), ("bled", bled)):
                out = d / f"{name}-sheet.pdf"
                stats = pdf_ops.impose_nup_trimbox(
                    f, out, columns=2, rows=1, sheet_width_mm=320, sheet_height_mm=450,
                    bleed_mm=3, gutter_mm=10, show_registration=False,
                )
                self.assertEqual([round(v, 1) for v in stats["slot_size_mm"]], [148.0, 210.0])
                subprocess.run(["gs", "-q", "-dNOPAUSE", "-dBATCH", "-sDEVICE=png16m", "-r254",
                                f"-sOutputFile={d / name}.png", str(out)], check=True)
                sheets[name] = Image.open(d / f"{name}.png").convert("RGB")
            # Block is 306 mm wide, centred on 320 mm: first trim edge at x = 7 mm
            # (70 px). The red band is 20 mm wide, so it must end at 27 mm.
            y = 2250
            bled, plain = sheets["bled"], sheets["plain"]
            self.assertEqual(bled.getpixel((55, y)), (255, 0, 0))      # bleed outside the trim
            self.assertEqual(bled.getpixel((265, y)), (255, 0, 0))     # band still 20 mm wide
            self.assertEqual(bled.getpixel((275, y)), (255, 255, 255))
            # Without mirror bleed the same page is stretched to fill the bleed,
            # so the band ends early (about 24.8 mm) and edge artwork is cut off.
            self.assertEqual(plain.getpixel((265, y)), (255, 255, 255))

if __name__ == "__main__":
    unittest.main()
