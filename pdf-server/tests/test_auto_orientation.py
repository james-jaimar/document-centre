"""Automatic landscape pages turn CCW in both preview and production preparation."""
import subprocess
from pathlib import Path

import pikepdf
import pytest
from PIL import Image, ImageChops, ImageStat
from pypdf import PdfReader
from reportlab.pdfgen import canvas
from app.services.pdf_ops import PdfOps


def artwork(path: Path, rotation: int = 0):
    c = canvas.Canvas(str(path), pagesize=(300, 200))
    c.setFillColorRGB(1, 0, 0)
    c.rect(0, 180, 300, 20, fill=1, stroke=0)
    c.setFillColorRGB(0, 0, 1)
    c.rect(0, 0, 20, 180, fill=1, stroke=0)
    c.showPage()
    c.setPageSize((200, 300))
    c.setFillColorRGB(0, 1, 0)
    c.rect(0, 280, 200, 20, fill=1, stroke=0)
    c.showPage()
    c.save()
    with pikepdf.open(path, allow_overwriting_input=True) as pdf:
        pdf.pages[0].Rotate = rotation
        pdf.save(path)


def render(path: Path, page: int = 1):
    prefix = path.parent / f'{path.stem}-{page}'
    subprocess.run(['pdftoppm', '-f', str(page), '-l', str(page), '-singlefile',
                    '-scale-to', '300', '-png', str(path), str(prefix)],
                   check=True, capture_output=True)
    return Image.open(prefix.with_suffix('.png')).convert('RGB')


@pytest.mark.parametrize('rotation', [0, 90, 180, 270])
@pytest.mark.parametrize('operation', ['normalize', 'resize'])
def test_visual_landscape_turns_counterclockwise(tmp_path, rotation, operation):
    src, out = tmp_path / 'source.pdf', tmp_path / 'result.pdf'
    artwork(src, rotation)
    before = render(src)
    expected = before.rotate(90, expand=True) if before.width > before.height else before
    if operation == 'normalize':
        PdfOps().normalize_orientation(src, out, dominant='portrait')
    else:
        PdfOps().resize_pages(src, out, 200 * 25.4 / 72, 300 * 25.4 / 72,
                              dominant_orientation='portrait')
    after = render(out)
    assert after.size == expected.size
    assert max(ImageStat.Stat(ImageChops.difference(after, expected)).mean) < 2
    # The already-portrait page stays upright, and page sequence is unchanged.
    assert render(out, 2).getpixel((100, 5)) == (0, 255, 0)
    with pikepdf.open(out) as pdf:
        assert len(pdf.pages) == 2
        assert all(int(p.get('/Rotate', 0)) % 360 == 0 for p in pdf.pages)


@pytest.mark.parametrize('rotation', [0, 90, 180, 270])
def test_page_boxes_follow_content_turn(tmp_path, rotation):
    src, out = tmp_path / 'boxes.pdf', tmp_path / 'result.pdf'
    artwork(src, rotation)
    keys = ['/TrimBox', '/BleedBox', '/ArtBox']
    with pikepdf.open(src, allow_overwriting_input=True) as pdf:
        for key in keys:
            pdf.pages[0][key] = pikepdf.Array([10, 25, 270, 160])
        pdf.save(src)
    # Bake existing /Rotate exactly as the content code does, independently
    # checking declared boxes against the same PDF library's geometry.
    page = PdfReader(str(src)).pages[0]
    page.transfer_rotation_to_content()
    w, h = float(page.mediabox.width), float(page.mediabox.height)
    x0, y0, x1, y1 = map(float, page.trimbox)
    expected = [h - y1, x0, h - y0, x1] if w > h else [x0, y0, x1, y1]
    PdfOps().normalize_orientation(src, out, dominant='portrait')
    with pikepdf.open(out) as pdf:
        for key in keys:
            assert list(map(float, pdf.pages[0][key])) == pytest.approx(expected)


def test_portrait_to_landscape_direction_is_unchanged(tmp_path):
    src, out = tmp_path / 'source.pdf', tmp_path / 'result.pdf'
    artwork(src)
    before = render(src, 2)
    PdfOps().normalize_orientation(src, out, dominant='landscape')
    after = render(out, 2)
    expected = before.rotate(-90, expand=True)
    assert after.size == expected.size
    assert max(ImageStat.Stat(ImageChops.difference(after, expected)).mean) < 2


def test_pypdf_has_the_page_rewrite_fix():
    """pypdf before 6.7.1 could overwrite another page's content while
    rewriting one (20 blank pages in a 35-page customer file)."""
    import pypdf

    assert tuple(int(n) for n in pypdf.__version__.split('.')[:3]) >= (6, 7, 1)


def test_turning_pages_refuses_a_file_left_blank(tmp_path, monkeypatch):
    from pypdf import PageObject

    monkeypatch.setattr(PageObject, 'merge_transformed_page', lambda self, *a, **k: None)
    src = tmp_path / 'src.pdf'
    artwork(src)
    with pytest.raises(ValueError, match=r'page\(s\) 2 came out blank'):
        PdfOps().normalize_orientation(src, tmp_path / 'out.pdf', dominant='landscape')
