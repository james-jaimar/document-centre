"""Sheet marks must never leave an unembedded font on a production PDF."""
import tempfile
import unittest
from pathlib import Path

from pypdf import PdfWriter

from app.services.body_press_marks import add_body_press_marks
from app.services.font_check import audit_pdf_fonts
from app.services.pdf_ops import PdfOps

MM = 72 / 25.4


class MarksOverlayFontsTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.src = self.root / "a5.pdf"
        writer = PdfWriter()
        for _ in range(8):
            writer.add_blank_page(148 * MM, 210 * MM)
        with open(self.src, "wb") as f:
            writer.write(f)
        self.ops = PdfOps()

    def tearDown(self):
        self.temp.cleanup()

    def assertNoFonts(self, path):
        self.assertEqual(audit_pdf_fonts(path), [])

    def test_four_up_on_sra3_with_marks_has_no_fonts(self):
        out = self.root / "nup.pdf"
        self.ops.impose_nup_trimbox(self.src, out, columns=2, rows=2, sheet_width_mm=320, sheet_height_mm=450,
                                    bleed_mm=3, show_crop_marks=True, show_registration=True)
        self.assertNoFonts(out)

    def test_sheet_with_bleed_marks_has_no_fonts(self):
        out = self.root / "sheet.pdf"
        self.ops.impose_sheet_with_bleed(self.src, out, 2, 2, 450, 320)
        self.assertNoFonts(out)

    def test_booklet_marks_have_no_fonts(self):
        out = self.root / "booklet.pdf"
        self.ops.booklet_saddle_stitch(self.src, out, sheet_width_mm=320, sheet_height_mm=225)
        self.assertNoFonts(out)

    def test_body_press_marks_have_no_fonts(self):
        out = self.root / "body.pdf"
        add_body_press_marks(self.src, out, 148, 210)
        self.assertNoFonts(out)


if __name__ == "__main__":
    unittest.main()
