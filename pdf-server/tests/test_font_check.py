"""Font policy: embed, convert with sign-off, or reject.

Run from pdf-server/:  python -m pytest tests/test_font_check.py
"""
import shutil
import subprocess
import zipfile
from pathlib import Path

import pikepdf
import pytest
from reportlab.pdfgen import canvas

from app.services import font_check as fc

ROOT = Path(__file__).resolve().parents[1]


class FakeLibrary(fc.FontLibrary):
    """A library holding exactly the named families."""

    def __init__(self, families, files=None):
        super().__init__()
        self._families = {fc.font_key(f): f for f in families}
        self._fake_files = files or {}

    def file_for(self, family, bold=False, italic=False):
        real = self.installed_name(family)
        return self._fake_files.get(real) if real else None


def _pdf_with_fonts(path: Path, rename: dict[str, str] | None = None) -> Path:
    """Three lines of text in the standard fonts, none embedded. ``rename``
    turns a standard font into a named font that declares its own widths."""
    c = canvas.Canvas(str(path), pagesize=(300, 200))
    c.setFont("Helvetica", 14)
    c.drawString(20, 150, "Standard sans line")
    c.setFont("Times-Bold", 14)
    c.drawString(20, 120, "Serif bold line")
    c.setFont("Courier", 14)
    c.drawString(20, 90, "Third line here")
    c.save()
    if rename:
        with pikepdf.open(str(path), allow_overwriting_input=True) as pdf:
            for obj in pdf.objects:
                if not isinstance(obj, pikepdf.Dictionary) or obj.get("/Type") != "/Font":
                    continue
                new = rename.get(str(obj.get("/BaseFont")).lstrip("/"))
                if not new:
                    continue
                obj["/BaseFont"] = pikepdf.Name("/" + new)
                obj["/Subtype"] = pikepdf.Name("/TrueType")
                obj["/FirstChar"] = 32
                obj["/LastChar"] = 126
                obj["/Widths"] = pikepdf.Array([600] * 95)
                obj["/FontDescriptor"] = pdf.make_indirect(pikepdf.Dictionary(
                    Type=pikepdf.Name("/FontDescriptor"), FontName=pikepdf.Name("/" + new),
                    Flags=32, FontBBox=[0, -200, 1000, 900], ItalicAngle=0,
                    Ascent=900, Descent=-200, CapHeight=700, StemV=80,
                ))
            pdf.save(str(path))
    return path


# ── names ────────────────────────────────────────────────────────────────
@pytest.mark.parametrize("base,expected", [
    ("/ABCDEF+Arial-BoldItalicMT", ("Arial", True, True)),
    ("/TimesNewRomanPS-BoldMT", ("TimesNewRomanPS", True, False)),
    ("/Arial,Bold", ("Arial", True, False)),
    ("/Calibri-Light", ("Calibri", False, False)),
    ("/Courier-Oblique", ("Courier", False, True)),
    ("/Gill-Sans", ("Gill-Sans", False, False)),
])
def test_split_font_name(base, expected):
    assert fc.split_font_name(base) == expected


def test_font_key_matches_postscript_and_display_names():
    assert fc.font_key("TimesNewRomanPSMT") == fc.font_key("Times New Roman")
    assert fc.font_key("ArialMT") == fc.font_key("Arial")
    assert fc.font_key("Gill-Sans") == fc.font_key("Gill Sans MT")


# ── the policy ───────────────────────────────────────────────────────────
def test_embedded_font_is_accepted_whatever_it_is():
    lib = FakeLibrary([])
    assert fc.classify_font("Some Fancy Script", lib, embedded=True)["action"] == "embedded"


def test_real_font_on_the_server_is_used_quietly():
    lib = FakeLibrary(["Calibri", "Carlito"])
    assert fc.classify_font("Calibri", lib) == {"action": "installed", "replacement": "Calibri"}


def test_same_spacing_substitute_is_quiet():
    lib = FakeLibrary(["Carlito"])
    assert fc.classify_font("Calibri", lib) == {"action": "exact_fit", "replacement": "Carlito"}
    report = fc.summarise([{"family": "Calibri", **fc.classify_font("Calibri", lib)}], source="pdf")
    assert report["status"] == "ok"
    assert report["embedded_by_us"] == ["Calibri"]


def test_lookalike_substitute_needs_customer_sign_off():
    lib = FakeLibrary(["EB Garamond"])
    decision = fc.classify_font("Garamond", lib)
    assert decision == {"action": "similar", "replacement": "EB Garamond"}
    report = fc.summarise([{"family": "Garamond", **decision}], source="pdf")
    assert report["status"] == "needs_acceptance"
    assert report["converted"] == [{"font": "Garamond", "to": "EB Garamond"}]


def test_unknown_font_is_rejected():
    lib = FakeLibrary(["Arial", "EB Garamond"])
    decision = fc.classify_font("Wedding Swirl Deluxe", lib)
    assert decision["action"] == "missing"
    report = fc.summarise(
        [{"family": "Wedding Swirl Deluxe", **decision},
         {"family": "Garamond", **fc.classify_font("Garamond", lib)}],
        source="pdf",
    )
    assert report["status"] == "rejected"  # rejection wins over a conversion
    assert report["missing"] == ["Wedding Swirl Deluxe"]


def test_table_entry_without_an_installed_target_is_rejected():
    assert fc.classify_font("Garamond", FakeLibrary([]))["action"] == "missing"


def test_office_symbol_fonts_are_handled_only_for_office_files():
    lib = FakeLibrary([])
    assert fc.classify_font("Wingdings", lib, office=True)["action"] == "exact_fit"
    assert fc.classify_font("Wingdings", lib)["action"] == "missing"


def test_office_conversion_always_needs_sign_off_even_with_all_fonts():
    lib = FakeLibrary(["Arial"])
    report = fc.summarise(
        [{"family": "Arial", **fc.classify_font("Arial", lib)}],
        source="office", converted_document=True,
    )
    assert report["status"] == "needs_acceptance"
    assert report["converted"] == []


# ── PDF audit ────────────────────────────────────────────────────────────
def test_pdf_report_reads_unembedded_fonts(tmp_path):
    pdf = _pdf_with_fonts(tmp_path / "a.pdf", {"Courier": "WeddingSwirl"})
    fonts = fc.audit_pdf_fonts(pdf)
    assert {f["name"] for f in fonts} == {"Helvetica", "Times-Bold", "WeddingSwirl"}
    assert not any(f["embedded"] for f in fonts)

    lib = FakeLibrary(["Liberation Sans", "Liberation Serif"])
    report = fc.pdf_font_report(pdf, lib)
    assert report["status"] == "rejected"
    assert report["missing"] == ["WeddingSwirl"]
    assert report["embedded_by_us"] == ["Helvetica", "Times"]


def test_pdf_report_survives_a_file_it_cannot_read(tmp_path):
    bad = tmp_path / "bad.pdf"
    bad.write_bytes(b"not a pdf")
    assert fc.pdf_font_report(bad, FakeLibrary([])) == {"checked": False, "source": "pdf", "status": "rejected", "missing": []}


# ── PDF repair (needs Ghostscript and two real fonts) ────────────────────
def _real_fonts():
    lib = fc.system_library()
    sans = lib.file_for("Liberation Sans") or lib.file_for("DejaVu Sans")
    serif = lib.file_for("Liberation Serif", True) or lib.file_for("DejaVu Serif", True)
    return sans, serif


needs_gs = pytest.mark.skipif(
    not shutil.which("gs") or not all(_real_fonts()),
    reason="needs Ghostscript and the Liberation or DejaVu fonts",
)


def _text(pdf: Path) -> str:
    return subprocess.run(["pdftotext", str(pdf), "-"], capture_output=True, text=True).stdout


@needs_gs
def test_fix_embeds_every_font_and_keeps_all_text(tmp_path):
    sans, serif = _real_fonts()
    lib = FakeLibrary(
        ["Liberation Sans", "Liberation Serif", "EB Garamond"],
        {"Liberation Sans": sans, "Liberation Serif": serif, "EB Garamond": serif},
    )
    src = _pdf_with_fonts(tmp_path / "a.pdf", {"Courier": "Garamond"})
    with pikepdf.open(str(src), allow_overwriting_input=True) as pdf:
        pdf.pages[0]["/TrimBox"] = pikepdf.Array([10, 10, 290, 190])
        pdf.save(str(src))
    out = tmp_path / "fixed.pdf"

    report = fc.fix_pdf_fonts(src, out, library=lib)

    assert report["mode"] == "embedded"
    assert all(f["embedded"] for f in fc.audit_pdf_fonts(out))
    with pikepdf.open(str(out)) as pdf:
        assert [float(v) for v in pdf.pages[0]["/TrimBox"]] == [10, 10, 290, 190]
        assert len(pdf.pages) == 1
    if shutil.which("pdftotext"):
        text = _text(out)
        # A font left out of the Fontmap would vanish from the page.
        assert "Standard sans line" in text and "Serif bold line" in text


@needs_gs
def test_fix_leaves_a_compliant_pdf_untouched(tmp_path):
    sans, serif = _real_fonts()
    lib = FakeLibrary(["Liberation Sans", "Liberation Serif"], {"Liberation Sans": sans, "Liberation Serif": serif})
    src = _pdf_with_fonts(tmp_path / "a.pdf")
    first = tmp_path / "first.pdf"
    assert fc.fix_pdf_fonts(src, first, library=FakeLibrary(
        ["Liberation Sans", "Liberation Serif", "Liberation Mono"],
        {"Liberation Sans": sans, "Liberation Serif": serif, "Liberation Mono": sans},
    ))["mode"] == "embedded"
    again = tmp_path / "again.pdf"
    assert fc.fix_pdf_fonts(first, again, library=lib) == {"mode": "none", "fonts": []}
    assert not again.exists()


@needs_gs
def test_fix_refuses_an_unknown_font_instead_of_outlining_a_generic_substitute(tmp_path):
    src = _pdf_with_fonts(tmp_path / "a.pdf", {"Courier": "WeddingSwirl"})
    out = tmp_path / "fixed.pdf"

    report = fc.fix_pdf_fonts(src, out, library=FakeLibrary([]))

    assert report["mode"] == "failed"
    assert "WeddingSwirl" in report["fonts"]
    assert not out.exists()


# ── Office files ─────────────────────────────────────────────────────────
_W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
_A_NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"'


def _docx(path: Path) -> Path:
    document = f'''<w:document {_W_NS}><w:body>
      <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Title</w:t></w:r></w:p>
      <w:p><w:r><w:rPr><w:rFonts w:ascii="Garamond" w:hAnsi="Garamond" w:eastAsia="MS Mincho"/></w:rPr><w:t>Body</w:t></w:r></w:p>
    </w:body></w:document>'''
    styles = f'''<w:styles {_W_NS}>
      <w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:asciiTheme="minorHAnsi" w:hAnsiTheme="minorHAnsi"/></w:rPr></w:rPrDefault></w:docDefaults>
      <w:style w:type="paragraph" w:default="1" w:styleId="Normal"/>
      <w:style w:type="paragraph" w:styleId="Heading1"><w:basedOn w:val="Normal"/><w:rPr><w:rFonts w:asciiTheme="majorHAnsi"/></w:rPr></w:style>
      <w:style w:type="paragraph" w:styleId="Unused"><w:rPr><w:rFonts w:ascii="Never Used Font"/></w:rPr></w:style>
    </w:styles>'''
    theme = f'''<a:theme {_A_NS}><a:themeElements><a:fontScheme name="Office">
      <a:majorFont><a:latin typeface="Aptos Display"/></a:majorFont>
      <a:minorFont><a:latin typeface="Aptos"/></a:minorFont>
    </a:fontScheme></a:themeElements></a:theme>'''
    with zipfile.ZipFile(path, "w") as zf:
        zf.writestr("word/document.xml", document)
        zf.writestr("word/styles.xml", styles)
        zf.writestr("word/theme/theme1.xml", theme)
    return path


def test_docx_fonts_come_from_text_used_styles_and_theme(tmp_path):
    fonts = fc.office_requested_fonts(_docx(tmp_path / "a.docx"))
    # East-Asian fallbacks and styles nobody uses must not cause a rejection.
    assert fonts == ["Aptos", "Aptos Display", "Garamond"]


def test_office_report_follows_the_same_policy(tmp_path):
    doc = _docx(tmp_path / "a.docx")
    full = fc.office_font_report(doc, FakeLibrary(["Aptos", "Aptos Display", "Garamond"]))
    assert full["status"] == "needs_acceptance" and full["converted"] == [] and full["missing"] == []

    swapped = fc.office_font_report(doc, FakeLibrary(["Aptos", "Aptos Display", "EB Garamond"]))
    assert swapped["status"] == "needs_acceptance"
    assert swapped["converted"] == [{"font": "Garamond", "to": "EB Garamond"}]

    missing = fc.office_font_report(doc, FakeLibrary(["Aptos Display", "EB Garamond"]))
    assert missing["status"] == "rejected" and missing["missing"] == ["Aptos"]


def test_unreadable_office_format_still_needs_sign_off(tmp_path):
    legacy = tmp_path / "old.doc"
    legacy.write_bytes(b"\xd0\xcf\x11\xe0")
    report = fc.office_font_report(legacy, FakeLibrary([]))
    assert report["checked"] is False and report["status"] == "rejected"


# ── the checked-in fontconfig file ───────────────────────────────────────
def test_fontconfig_file_matches_the_tables():
    conf = ROOT / "docker" / "31-dc-font-substitutes.conf"
    assert conf.read_text(encoding="utf-8") == fc.fontconfig_aliases(), (
        "run: python scripts/gen_font_substitutes.py"
    )


def test_every_substitute_named_in_the_tables_is_a_real_target():
    # A replacement that is itself only a table key would never be installed.
    for table in (fc.EXACT_FIT, fc.SIMILAR):
        for family, targets in table.items():
            assert targets and family not in targets

@needs_gs
def test_outlines_use_the_same_explicit_font_map(tmp_path):
    sans, serif = _real_fonts()
    lib = FakeLibrary(["Liberation Sans", "Liberation Serif", "EB Garamond"],
        {"Liberation Sans": sans, "Liberation Serif": serif, "EB Garamond": serif})
    src = _pdf_with_fonts(tmp_path / "a.pdf", {"Courier": "Garamond"})
    out = tmp_path / "outlined.pdf"
    assert fc.fix_pdf_fonts(src, out, library=lib, outline_always=True)["mode"] == "outlined"
    assert fc.audit_pdf_fonts(out) == []


def test_frozen_customer_signoff_is_required_in_production():
    fc.require_font_signoffs([]) # legacy files still get the final font audit
    fc.require_font_signoffs([{"fonts": {"status": "ok"}}])
    with pytest.raises(ValueError, match="Missing fonts"):
        fc.require_font_signoffs([{"fonts": {"status": "rejected"}, "acceptance": {"version": 1, "accepted_at": "2026-12-20"}}])
    with pytest.raises(ValueError, match="approve"):
        fc.require_font_signoffs([{"fonts": {"status": "needs_acceptance"}}])
    fc.require_font_signoffs([{"fonts": {"status": "needs_acceptance"}, "acceptance": {"version": 1, "accepted_at": "2026-12-20"}}])


# ── blank-page guard ─────────────────────────────────────────────────────
def _blank_copy(src: Path, out: Path, page: int = 0) -> Path:
    """``src`` with one page's content removed, as a clean-exit rewrite can."""
    with pikepdf.open(str(src)) as pdf:
        pdf.pages[page].Contents = pdf.make_stream(b"q Q")
        pdf.save(str(out))
    return out


@needs_gs
def test_lost_pages_names_a_page_that_came_out_blank(tmp_path):
    src = _pdf_with_fonts(tmp_path / "a.pdf")
    assert fc.lost_pages(src, src) == []
    assert fc.lost_pages(src, _blank_copy(src, tmp_path / "blank.pdf")) == [1]


@needs_gs
def test_fix_refuses_a_rewrite_that_blanks_a_page(tmp_path, monkeypatch):
    sans, serif = _real_fonts()
    lib = FakeLibrary(
        ["Liberation Sans", "Liberation Serif", "Liberation Mono"],
        {"Liberation Sans": sans, "Liberation Serif": serif, "Liberation Mono": sans},
    )
    src = _pdf_with_fonts(tmp_path / "a.pdf")
    out = tmp_path / "fixed.pdf"
    real = fc._run_gs

    def dropping(args, source, target, timeout):
        real(args, source, target, timeout)
        if "-dNoOutputFonts" in args:
            _blank_copy(target, tmp_path / "dropped.pdf").replace(target)

    monkeypatch.setattr(fc, "_run_gs", dropping)

    report = fc.fix_pdf_fonts(src, out, library=lib, outline_always=True)

    assert report["mode"] == "failed"
    assert "page(s) 1" in report["error"]
    assert not out.exists()


# ── fonts embedded during the colour conversion ──────────────────────────
def _liberation_library():
    sans, serif = _real_fonts()
    return FakeLibrary(
        ["Liberation Sans", "Liberation Serif", "Liberation Mono"],
        {"Liberation Sans": sans, "Liberation Serif": serif, "Liberation Mono": sans},
    )


@needs_gs
def test_prepare_embeds_missing_fonts_in_the_colour_pass(tmp_path, monkeypatch):
    from app.services.pdf_ops import PdfOps

    lib = _liberation_library()
    monkeypatch.setattr(fc, "system_library", lambda: lib)
    src = _pdf_with_fonts(tmp_path / "a.pdf")
    out = tmp_path / "prepared.pdf"

    stats = PdfOps().prepare_for_product(src, out, dest_profile="fogra39")

    assert stats["fonts"]["mode"] == "embedded" and stats["fonts"]["single_pass"] is True
    assert stats["steps"] == ["fonts:embedded", "cmyk"]
    # One rewrite, not two: the separate fonts step never ran.
    assert not (tmp_path / "prepare_fonts.pdf").exists()
    assert all(f["embedded"] for f in fc.audit_pdf_fonts(out))
    assert "Serif bold line" in _text(out)
    assert stats["page_checks"] == [
        {"step": "fonts+cmyk", "pages": 1, "blank_pages": [], "ms": stats["page_checks"][0]["ms"]}
    ]


@needs_gs
def test_prepare_reports_the_step_that_left_a_page_blank(tmp_path, monkeypatch):
    from app.services.pdf_ops import PdfOps

    lib = _liberation_library()
    monkeypatch.setattr(fc, "system_library", lambda: lib)
    src = _pdf_with_fonts(tmp_path / "a.pdf")
    out = tmp_path / "prepared.pdf"
    real = PdfOps.to_print_ready_cmyk

    def blanking(self, source, target, **kwargs):
        result = real(self, source, target, **kwargs)
        _blank_copy(target, tmp_path / "dropped.pdf").replace(target)
        return result

    monkeypatch.setattr(PdfOps, "to_print_ready_cmyk", blanking)

    stats = PdfOps().prepare_for_product(src, out, dest_profile="fogra39")

    # The combined pass is refused, the fonts go in on their own, and the
    # colour conversion that blanks the page is named and left out.
    assert "single_pass_error" in stats
    assert stats["fonts"]["mode"] == "embedded" and "single_pass" not in stats["fonts"]
    assert {"cmyk": [1]}.items() <= {c["step"]: c["blank_pages"] for c in stats["page_checks"]}.items()
    assert "blank" in stats["cmyk_error"] and "cmyk" not in stats["steps"]
    assert fc.lost_pages(src, out) == []


def test_colour_conversion_never_forces_artwork_to_black(tmp_path, monkeypatch):
    """-dBlackText / -dBlackVector paint coloured text and panels black, and
    a true/false BlackPtComp makes Ghostscript reject the whole attempt."""
    from app.services import icc_profiles, pdf_ops

    src = _pdf_with_fonts(tmp_path / "a.pdf")
    monkeypatch.setattr(icc_profiles, "resolve_profile", lambda name: tmp_path / f"{name}.icc")
    commands: list[list[str]] = []

    def record(cmd, **_):
        commands.append(list(cmd))
        return subprocess.CompletedProcess(cmd, 1, "", "")

    monkeypatch.setattr(pdf_ops.subprocess, "run", record)
    with pytest.raises(RuntimeError):
        pdf_ops.PdfOps().to_print_ready_cmyk(
            src, tmp_path / "out.pdf", allow_already_cmyk_fast_path=False,
            gs_args=["-sFONTMAP=/x/Fontmap"], gs_before_input=["-f"],
        )

    assert len(commands) == 4
    flat = [flag for cmd in commands for flag in cmd]
    assert "-dBlackText=true" not in flat and "-dBlackVector=true" not in flat
    assert "-dBlackPtComp=1" in commands[0] and "-dBlackPtComp=true" not in flat
    # The font arguments reach every attempt, and the input file stays last.
    assert all("-sFONTMAP=/x/Fontmap" in cmd and cmd[-2:] == ["-f", str(src)] for cmd in commands)


@needs_gs
def test_blank_preview_image_is_redrawn_from_the_pdf(tmp_path):
    from PIL import Image

    src = _pdf_with_fonts(tmp_path / "a.pdf")
    previews = tmp_path / "previews"
    previews.mkdir()
    Image.new("RGB", (625, 417), "white").save(previews / "page-001.jpg")

    assert fc.redraw_blank_previews(src, previews, 1) == [1]
    assert fc.image_ink(previews / "page-001.jpg") > 0.002
    assert [f.name for f in previews.iterdir()] == ["page-001.jpg"]
    # A page that was drawn properly is left alone.
    assert fc.redraw_blank_previews(src, previews, 1) == []
