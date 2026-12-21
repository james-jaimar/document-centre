"""Marks-only overlays must not carry a font.

ReportLab seeds every page with an unembedded base-14 Helvetica resource even
when nothing but lines is drawn. Merged onto a press sheet, that unused entry
makes the final production font check refuse the file. Overlays that really
set text keep their fonts and go through the normal embedding step.
"""
from io import BytesIO

import pikepdf


_SHOWS_TEXT = {"Tj", "TJ", "'", '"'}


def without_unused_fonts(buf: BytesIO) -> BytesIO:
    """Return the overlay PDF with font resources removed from pages that
    show no text. ReportLab always writes ``BT /F1 12 Tf ET`` as page setup,
    so only a text-showing operator counts as using a font."""
    buf.seek(0)
    out = BytesIO()
    with pikepdf.open(buf) as pdf:
        for page in pdf.pages:
            resources = page.get("/Resources")
            if resources is None or "/Font" not in resources:
                continue
            ops = [(operands, str(op)) for operands, op in pikepdf.parse_content_stream(page)]
            if any(op in _SHOWS_TEXT for _, op in ops):
                continue
            del resources["/Font"]
            # Drop the now-dangling font selection too.
            kept = [(operands, pikepdf.Operator(op)) for operands, op in ops if op != "Tf"]
            page.Contents = pdf.make_stream(pikepdf.unparse_content_stream(kept))
        pdf.save(out)
    out.seek(0)
    return out
