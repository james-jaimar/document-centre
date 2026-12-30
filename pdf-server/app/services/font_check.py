"""Font checking for uploads and print files.

The owner's rule: a print shop must never receive a file with a font that is
not embedded or converted.

For every font a file needs, :func:`classify_font` returns one action:

* ``embedded``  — the font travels inside the PDF. Nothing to do.
* ``installed`` — missing from the file, but the real font is on this server.
* ``exact_fit`` — missing, and a font with the *same spacing* is on this
  server (Calibri → Carlito). Text cannot move, so it is embedded quietly.
* ``similar``   — missing, and only a look-alike is on this server. The
  customer must sign off the preview before ordering.
* ``missing``   — nothing fits. The file is rejected.

This server never downloads fonts. The library is whatever the Docker image
installs (see ``pdf-server/fonts/README.md``); the tables below only say
which installed font may stand in for which name.

PDFs are repaired by :func:`fix_pdf_fonts`, which embeds the chosen font
with Ghostscript and falls back to converting all text to outlines, so the
result never carries a font that is not embedded. Office files are checked
by :func:`office_font_report` from the fonts the document asks for, because
LibreOffice embeds whatever it substituted and the PDF alone cannot tell.

Everything here is free of app settings so it can be unit tested alone.
"""
from __future__ import annotations

import logging
import re
import shutil
import subprocess
import tempfile
import zipfile
from functools import lru_cache
from pathlib import Path
from typing import Any, Callable, Iterable
from xml.etree import ElementTree as ET

import pikepdf

log = logging.getLogger(__name__)

STATUS_OK = "ok"
STATUS_NEEDS_ACCEPTANCE = "needs_acceptance"
STATUS_REJECTED = "rejected"

# ---------------------------------------------------------------------------
# Substitution tables. Keys are family names; lookups go through ``font_key``.
# Each value lists replacements in order of preference; the first one that is
# installed wins.
# ---------------------------------------------------------------------------

#: Same glyph widths as the original, so lines and pages cannot move.
EXACT_FIT: dict[str, list[str]] = {
    "Arial": ["Liberation Sans", "Arimo", "Nimbus Sans"],
    "Helvetica": ["Arial", "Liberation Sans", "Nimbus Sans", "Arimo"],
    "Nimbus Sans L": ["Nimbus Sans", "Liberation Sans"],
    "Arial Narrow": ["Liberation Sans Narrow", "Nimbus Sans Narrow"],
    "Helvetica Narrow": ["Nimbus Sans Narrow", "Liberation Sans Narrow"],
    "Times New Roman": ["Liberation Serif", "Tinos", "Nimbus Roman"],
    "Times": ["Times New Roman", "Liberation Serif", "Nimbus Roman", "Tinos"],
    "Times Roman": ["Times New Roman", "Liberation Serif", "Nimbus Roman", "Tinos"],
    "Courier New": ["Liberation Mono", "Cousine", "Nimbus Mono PS"],
    "Courier": ["Courier New", "Liberation Mono", "Nimbus Mono PS", "Cousine"],
    "Calibri": ["Carlito"],
    "Cambria": ["Caladea"],
    "Palatino": ["P052", "TeX Gyre Pagella"],
    "Bookman": ["URW Bookman", "TeX Gyre Bonum"],
    "ITC Bookman": ["URW Bookman", "TeX Gyre Bonum"],
    "New Century Schoolbook": ["C059", "TeX Gyre Schola"],
    "Avant Garde": ["URW Gothic", "TeX Gyre Adventor"],
    "ITC Avant Garde Gothic": ["URW Gothic", "TeX Gyre Adventor"],
    "Zapf Chancery": ["Z003", "TeX Gyre Chorus"],
    "ITC Zapf Chancery": ["Z003", "TeX Gyre Chorus"],
    "Symbol": ["Standard Symbols PS"],
    "Zapf Dingbats": ["D050000L"],
    "ITC Zapf Dingbats": ["D050000L"],
}

#: Looks alike but is spaced differently, so the customer must sign it off.
SIMILAR: dict[str, list[str]] = {
    "Book Antiqua": ["P052", "TeX Gyre Pagella"],
    "Palatino Linotype": ["P052", "TeX Gyre Pagella"],
    "Bookman Old Style": ["URW Bookman", "TeX Gyre Bonum"],
    "Century Schoolbook": ["C059", "TeX Gyre Schola"],
    # Tahoma itself is installed (the metric-compatible Wine build); these
    # only apply on a machine without it.
    "Tahoma": ["Verdana", "DejaVu Sans"],
    "Helvetica Neue": ["Arial", "Liberation Sans"],
    "Arial Unicode MS": ["Arial", "Liberation Sans"],
    "Arial Black": ["Arial", "Liberation Sans"],
    "Arial Rounded MT Bold": ["Comfortaa", "Arial", "Liberation Sans"],
    "MS Sans Serif": ["Arial", "Liberation Sans"],
    "Microsoft Sans Serif": ["Arial", "Liberation Sans"],
    "Franklin Gothic": ["Arial", "Liberation Sans"],
    "Franklin Gothic Book": ["Arial", "Liberation Sans"],
    "Franklin Gothic Medium": ["Arial", "Liberation Sans"],
    "Franklin Gothic Demi": ["Arial", "Liberation Sans"],
    "Franklin Gothic Heavy": ["Arial", "Liberation Sans"],
    "Univers": ["Arial", "Liberation Sans"],
    "Segoe UI": ["Open Sans", "Noto Sans", "DejaVu Sans"],
    "Segoe UI Light": ["Open Sans", "Noto Sans", "DejaVu Sans"],
    "Segoe UI Semibold": ["Open Sans", "Noto Sans", "DejaVu Sans"],
    "Segoe UI Semilight": ["Open Sans", "Noto Sans", "DejaVu Sans"],
    "Myriad Pro": ["Open Sans", "Noto Sans"],
    "Myriad": ["Open Sans", "Noto Sans"],
    "Frutiger": ["Open Sans", "Noto Sans"],
    "Lucida Sans": ["DejaVu Sans", "Verdana"],
    "Lucida Sans Unicode": ["DejaVu Sans", "Verdana"],
    "Lucida Grande": ["DejaVu Sans", "Verdana"],
    "Geneva": ["Verdana", "DejaVu Sans"],
    "Bitstream Vera Sans": ["DejaVu Sans"],
    "Lucida Console": ["DejaVu Sans Mono", "Liberation Mono"],
    "Monaco": ["DejaVu Sans Mono", "Liberation Mono"],
    "Menlo": ["DejaVu Sans Mono", "Liberation Mono"],
    "Bitstream Vera Sans Mono": ["DejaVu Sans Mono"],
    "Courier Std": ["Courier New", "Liberation Mono"],
    "SF Pro": ["Inter", "Liberation Sans"],
    "SF Pro Text": ["Inter", "Liberation Sans"],
    "SF Pro Display": ["Inter", "Liberation Sans"],
    "San Francisco": ["Inter", "Liberation Sans"],
    "Helvetica Now": ["Inter", "Liberation Sans"],
    "Futura": ["Century Gothic", "League Spartan", "URW Gothic"],
    "Futura PT": ["Century Gothic", "League Spartan", "URW Gothic"],
    "Twentieth Century": ["Century Gothic", "League Spartan", "URW Gothic"],
    "Tw Cen MT": ["Century Gothic", "League Spartan", "URW Gothic"],
    "Avenir": ["Montserrat", "Century Gothic", "URW Gothic"],
    "Avenir Next": ["Montserrat", "Century Gothic", "URW Gothic"],
    "Proxima Nova": ["Montserrat", "Open Sans"],
    "Gotham": ["Montserrat", "Century Gothic"],
    "Gill Sans": ["Gillius ADF", "Lato", "Liberation Sans"],
    "Gill Sans MT": ["Gillius ADF", "Lato", "Liberation Sans"],
    "Gill Sans Nova": ["Gillius ADF", "Lato", "Liberation Sans"],
    "Garamond": ["EB Garamond", "Linux Libertine O", "Liberation Serif"],
    "Adobe Garamond Pro": ["EB Garamond", "Linux Libertine O", "Liberation Serif"],
    "Garamond Premier Pro": ["EB Garamond", "Linux Libertine O", "Liberation Serif"],
    "ITC Garamond": ["EB Garamond", "Linux Libertine O", "Liberation Serif"],
    "Minion Pro": ["Linux Libertine O", "EB Garamond", "Liberation Serif"],
    "Minion": ["Linux Libertine O", "EB Garamond", "Liberation Serif"],
    "Baskerville": ["Baskervald ADF Std", "Liberation Serif"],
    "Baskerville Old Face": ["Baskervald ADF Std", "Liberation Serif"],
    "Libre Baskerville": ["Baskervald ADF Std", "Liberation Serif"],
    "Century": ["C059", "TeX Gyre Schola", "Liberation Serif"],
    "Times Ten": ["Times New Roman", "Liberation Serif"],
    "Rockwell": ["Roboto Slab", "Liberation Serif"],
    "Sitka": ["Georgia", "Liberation Serif"],
    "Charter": ["Georgia", "Liberation Serif"],
    "Bitstream Charter": ["Georgia", "Liberation Serif"],
}

#: Symbol fonts LibreOffice re-maps itself (to OpenSymbol) when it converts an
#: Office file. A PDF that needs one of these and does not embed it is rejected.
OFFICE_SYMBOL_FONTS = ("Wingdings", "Wingdings 2", "Wingdings 3", "Symbol", "Webdings", "MT Extra")

_STYLE_WORDS = (
    "regular", "roman", "normal", "book", "medium", "light", "thin", "extralight",
    "ultralight", "semilight", "demi", "demibold", "semibold", "bold", "extrabold",
    "ultrabold", "black", "heavy", "italic", "oblique", "it", "bd", "ital", "obl",
    "condensed", "cond", "narrow",
)
_BOLD_WORDS = ("bold", "black", "heavy", "demi", "bd")
_ITALIC_WORDS = ("italic", "oblique", "ital", "obl")
_SUBSET_PREFIX = re.compile(r"^[A-Z]{6}\+")
_SAFE_PS_NAME = re.compile(r"^[A-Za-z0-9._-]+$")


def font_key(name: str) -> str:
    """Normalise a family name so ``Times New Roman``, ``TimesNewRomanPSMT``
    and ``Times-New-Roman`` compare equal."""
    key = re.sub(r"[^a-z0-9]", "", name.lower())
    for suffix in ("psmt", "mt", "ps"):
        if key.endswith(suffix) and len(key) > len(suffix) + 3:
            key = key[: -len(suffix)]
            break
    return key


_EXACT_BY_KEY = {font_key(k): (k, v) for k, v in EXACT_FIT.items()}
_SIMILAR_BY_KEY = {font_key(k): (k, v) for k, v in SIMILAR.items()}
_OFFICE_SYMBOL_KEYS = {font_key(n) for n in OFFICE_SYMBOL_FONTS}


def split_font_name(base_font: str) -> tuple[str, bool, bool]:
    """Split a PDF ``/BaseFont`` such as ``ABCDEF+Arial-BoldItalicMT`` into
    ``("Arial", True, True)``."""
    name = _SUBSET_PREFIX.sub("", base_font.lstrip("/")).strip()
    head, sep, tail = name.partition(",")
    if not sep:
        head, sep, tail = name.partition("-")
    tail_l = re.sub(r"(ps)?mt$", "", tail.lower())
    bold = any(w in tail_l for w in _BOLD_WORDS)
    italic = any(w in tail_l for w in _ITALIC_WORDS) or tail_l in ("it", "i")
    if tail and not any(w in tail_l for w in _STYLE_WORDS) and tail_l not in ("i", "b", "bi", ""):
        # "Gill-Sans" style names: the part after the dash is family, not style.
        head = f"{head}-{tail}"
    return head.strip(), bold, italic


# ---------------------------------------------------------------------------
# The installed library
# ---------------------------------------------------------------------------
class FontLibrary:
    """The fonts installed on this machine, read through fontconfig."""

    def __init__(self) -> None:
        self._families: dict[str, str] | None = None
        self._files: dict[tuple[str, bool, bool], str | None] = {}

    def families(self) -> dict[str, str]:
        if self._families is None:
            found: dict[str, str] = {}
            tool = shutil.which("fc-list")
            if tool:
                try:
                    out = subprocess.run(
                        [tool, "-f", "%{family}\n"], capture_output=True, text=True, timeout=60
                    ).stdout
                    for line in out.splitlines():
                        for fam in line.split(","):
                            fam = fam.strip()
                            if fam:
                                found.setdefault(font_key(fam), fam)
                except (OSError, subprocess.SubprocessError) as exc:
                    log.warning("font_check: fc-list failed: %s", exc)
            self._families = found
        return self._families

    def installed_name(self, family: str) -> str | None:
        """The installed family matching ``family``, or None."""
        return self.families().get(font_key(family))

    def file_for(self, family: str, bold: bool = False, italic: bool = False) -> str | None:
        """Path of the installed face, or None when the family is absent."""
        real = self.installed_name(family)
        if not real:
            return None
        cache_key = (real, bold, italic)
        if cache_key not in self._files:
            self._files[cache_key] = self._match_file(real, bold, italic)
        return self._files[cache_key]

    @staticmethod
    def _match_file(family: str, bold: bool, italic: bool) -> str | None:
        tool = shutil.which("fc-match")
        if not tool:
            return None
        pattern = family.replace("-", r"\-").replace(":", r"\:").replace(",", r"\,")
        pattern += f":weight={'bold' if bold else 'regular'}:slant={'italic' if italic else 'roman'}"
        try:
            out = subprocess.run(
                [tool, "-f", "%{family}\t%{file}", pattern],
                capture_output=True, text=True, timeout=30,
            ).stdout.strip()
        except (OSError, subprocess.SubprocessError):
            return None
        fams, _, path = out.partition("\t")
        if not path or font_key(family) not in {font_key(f) for f in fams.split(",")}:
            return None
        return path


@lru_cache(maxsize=1)
def system_library() -> FontLibrary:
    return FontLibrary()


def display_name(family: str, library: FontLibrary) -> str:
    """A readable family name for messages: ``TimesNewRomanPS`` → ``Times New Roman``."""
    key = font_key(family)
    for table in (_EXACT_BY_KEY, _SIMILAR_BY_KEY):
        if key in table:
            return table[key][0]
    return library.installed_name(family) or family


def classify_font(
    family: str, library: FontLibrary, *, embedded: bool = False, office: bool = False
) -> dict[str, Any]:
    """Decide what happens to one font. See the module docstring."""
    if embedded:
        return {"action": "embedded", "replacement": None}
    real = library.installed_name(family)
    if real:
        return {"action": "installed", "replacement": real}
    key = font_key(family)
    if office and key in _OFFICE_SYMBOL_KEYS:
        return {"action": "exact_fit", "replacement": "OpenSymbol"}
    for action, table in (("exact_fit", _EXACT_BY_KEY), ("similar", _SIMILAR_BY_KEY)):
        entry = table.get(key)
        if entry:
            for candidate in entry[1]:
                found = library.installed_name(candidate)
                if found:
                    return {"action": action, "replacement": found}
    return {"action": "missing", "replacement": None}


def fontconfig_aliases() -> str:
    """The substitution tables as a fontconfig file, so LibreOffice picks the
    same replacement this module reports. Checked in as
    ``docker/31-dc-font-substitutes.conf``; regenerate with
    ``python scripts/gen_font_substitutes.py``."""
    from xml.sax.saxutils import escape

    lines = [
        '<?xml version="1.0"?>',
        '<!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">',
        "<!-- Generated from app/services/font_check.py. Do not edit by hand. -->",
        "<fontconfig>",
    ]
    for table in (EXACT_FIT, SIMILAR):
        for family in sorted(table):
            lines.append('  <alias binding="same">')
            lines.append(f"    <family>{escape(family)}</family>")
            lines.append("    <accept>")
            lines.extend(f"      <family>{escape(t)}</family>" for t in table[family])
            lines.append("    </accept>")
            lines.append("  </alias>")
    lines.append("</fontconfig>")
    return "\n".join(lines) + "\n"


def library_gaps(library: FontLibrary | None = None) -> dict[str, Any]:
    """What the installed library cannot cover: table entries with no
    installed replacement. Shown in diagnostics after a deploy."""
    library = library or system_library()
    gaps = []
    for table in (EXACT_FIT, SIMILAR):
        for family, targets in table.items():
            if not library.installed_name(family) and not any(library.installed_name(t) for t in targets):
                gaps.append(family)
    return {"installed_families": len(library.families()), "uncovered": sorted(gaps)}


def summarise(fonts: list[dict[str, Any]], *, source: str, converted_document: bool = False) -> dict[str, Any]:
    """Fold per-font decisions into the report the storefront reads.

    ``converted_document`` marks an Office file: another program laid it out,
    so the customer signs the preview off even when every font matched.
    """
    missing = sorted({f["family"] for f in fonts if f["action"] == "missing"})
    converted = []
    seen: set[str] = set()
    for f in fonts:
        if f["action"] == "similar" and f["family"] not in seen:
            seen.add(f["family"])
            converted.append({"font": f["family"], "to": f["replacement"]})
    quiet = sorted({f["family"] for f in fonts if f["action"] in ("installed", "exact_fit")})
    if missing:
        status = STATUS_REJECTED
    elif converted or converted_document:
        status = STATUS_NEEDS_ACCEPTANCE
    else:
        status = STATUS_OK
    return {
        "checked": True,
        "source": source,
        "status": status,
        "total": len({f["family"] for f in fonts}),
        "missing": missing,
        "converted": converted,
        "embedded_by_us": quiet,
        "converted_document": bool(converted_document),
    }


# ---------------------------------------------------------------------------
# PDF audit
# ---------------------------------------------------------------------------
def _is_embedded(font: pikepdf.Dictionary) -> bool:
    subtype = str(font.get("/Subtype", ""))
    if subtype == "/Type3":
        return True  # glyphs are drawn by the PDF itself
    target = font
    if subtype == "/Type0":
        desc = font.get("/DescendantFonts")
        if desc is None or len(desc) == 0:
            return False
        target = desc[0]
    fd = target.get("/FontDescriptor")
    if fd is None:
        return False
    return any(k in fd for k in ("/FontFile", "/FontFile2", "/FontFile3"))


def _iter_fonts(pdf: pikepdf.Pdf) -> Iterable[pikepdf.Dictionary]:
    for obj in pdf.objects:
        try:
            if not isinstance(obj, pikepdf.Dictionary):
                continue
            if obj.get("/Type") != "/Font":
                continue
            if str(obj.get("/Subtype", "")) in ("/CIDFontType0", "/CIDFontType2"):
                continue  # reached through its /Type0 parent
            yield obj
        except Exception:  # noqa: BLE001 - a damaged object must not stop the audit
            continue


def audit_pdf_fonts(src: Path) -> list[dict[str, Any]]:
    """Every font in the PDF: ``{name, family, bold, italic, type, embedded}``."""
    rows: dict[tuple[str, bool], dict[str, Any]] = {}
    with pikepdf.open(str(src)) as pdf:
        for font in _iter_fonts(pdf):
            base = str(font.get("/BaseFont", "/Unnamed"))
            family, bold, italic = split_font_name(base)
            embedded = _is_embedded(font)
            row = {
                "name": _SUBSET_PREFIX.sub("", base.lstrip("/")),
                "family": family,
                "bold": bold,
                "italic": italic,
                "type": str(font.get("/Subtype", "")).lstrip("/"),
                "embedded": embedded,
            }
            rows.setdefault((row["name"], embedded), row)
    return sorted(rows.values(), key=lambda r: (r["embedded"], r["name"]))


def pdf_font_report(src: Path, library: FontLibrary | None = None) -> dict[str, Any]:
    """Font report for an uploaded PDF. Never raises."""
    library = library or system_library()
    try:
        fonts = audit_pdf_fonts(src)
    except Exception as exc:  # noqa: BLE001
        log.warning("font_check: PDF audit failed: %s", exc)
        return {"checked": False, "source": "pdf", "status": STATUS_REJECTED, "missing": []}
    decided = []
    for f in fonts:
        if f["type"] == "Type0" and not f["embedded"]:
            # Composite fonts cannot be re-attached reliably after the fact.
            decision = {"action": "missing", "replacement": None}
        else:
            decision = classify_font(f["family"], library, embedded=f["embedded"])
        decided.append({**f, **decision, "family": display_name(f["family"], library)})
    return summarise(decided, source="pdf")


# ---------------------------------------------------------------------------
# PDF repair
# ---------------------------------------------------------------------------
_BOX_KEYS = ("/CropBox", "/TrimBox", "/BleedBox", "/ArtBox")
_LAST_RESORT = ("Liberation Sans", "Arial", "DejaVu Sans", "Nimbus Sans", "Noto Sans")


def _snapshot_boxes(src: Path) -> list[dict[str, list[float]]]:
    with pikepdf.open(str(src)) as pdf:
        return [
            {k: [float(v) for v in page[k]] for k in _BOX_KEYS if k in page}
            for page in pdf.pages
        ]


def _restore_boxes(target: Path, snapshot: list[dict[str, list[float]]]) -> None:
    """Ghostscript drops TrimBox/BleedBox; put the print geometry back."""
    with pikepdf.open(str(target), allow_overwriting_input=True) as pdf:
        if len(pdf.pages) != len(snapshot):
            raise RuntimeError("page count changed while repairing fonts")
        for page, boxes in zip(pdf.pages, snapshot):
            for key, box in boxes.items():
                page[key] = pikepdf.Array(box)
        pdf.save(str(target))


def _replacement_file(row: dict[str, Any], library: FontLibrary) -> tuple[str | None, str]:
    """Pick the font file for one un-embedded font: ``(path, action)``."""
    decision = classify_font(row["family"], library)
    candidates: list[str] = []
    if decision["replacement"]:
        candidates.append(decision["replacement"])
    key = font_key(row["family"])
    for table in (_EXACT_BY_KEY, _SIMILAR_BY_KEY):
        if key in table:
            candidates.extend(table[key][1])
    for family in candidates:
        path = library.file_for(family, row["bold"], row["italic"])
        # Ghostscript cannot address one face inside a .ttc collection by path.
        if path and not path.lower().endswith(".ttc"):
            return path, decision["action"]
    return None, decision["action"]


def _gs_base(gs_bin: str, read_dirs: Iterable[str]) -> list[str]:
    args = [
        gs_bin, "-dSAFER", "-dBATCH", "-dNOPAUSE", "-dQUIET",
        "-dAutoRotatePages=/None",
        "-sDEVICE=pdfwrite",
        "-dCompatibilityLevel=1.7",
        "-dEmbedAllFonts=true", "-dSubsetFonts=true",
        # Fonts only: leave images and colours exactly as supplied.
        "-dPassThroughJPEGImages=true", "-dPassThroughJPXImages=true",
        "-dDownsampleColorImages=false", "-dDownsampleGrayImages=false",
        "-dDownsampleMonoImages=false",
        "-dAutoFilterColorImages=false", "-dAutoFilterGrayImages=false",
        "-dColorImageFilter=/FlateEncode", "-dGrayImageFilter=/FlateEncode",
        "-dPreserveOverprintSettings=true",
    ]
    for d in sorted(set(read_dirs)):
        args.append(f"--permit-file-read={d.rstrip('/')}/")
    return args


def _run_gs(args: list[str], src: Path, out: Path, timeout: int) -> None:
    cmd = [*args, f"-sOutputFile={out}", "-c", "<</NeverEmbed [ ]>> setdistillerparams", "-f", str(src)]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
    diagnostics = (proc.stdout + proc.stderr).lower()
    if proc.returncode != 0 or not out.exists() or out.stat().st_size == 0 or any(
        message in diagnostics for message in _GS_DAMAGE
    ):
        raise RuntimeError(f"ghostscript failed ({proc.returncode}): {(proc.stderr or proc.stdout)[-400:]}")


def _unembedded(path: Path) -> list[dict[str, Any]]:
    return [f for f in audit_pdf_fonts(path) if not f["embedded"]]


def _ink_renders(src: Path, tmp: str, gs_bin: str, timeout: int) -> list[Path]:
    """Tiny greyscale renders of every page, in page order.

    Drawn with Poppler, not Ghostscript: a check must not share the faults of
    the tool it is checking. A page Ghostscript cannot draw would otherwise
    measure as empty before *and* after, and pass. Ghostscript is used only
    where Poppler is not installed.
    """
    try:
        proc = subprocess.run(
            ["pdftoppm", "-r", "24", "-gray", "-png", str(src), f"{tmp}/p"],
            capture_output=True, text=True, timeout=timeout,
        )
    except FileNotFoundError:
        proc = subprocess.run(
            [
                gs_bin, "-dSAFER", "-dBATCH", "-dNOPAUSE", "-dQUIET",
                "-sDEVICE=pnggray", "-r24", "-dTextAlphaBits=4", "-dGraphicsAlphaBits=4",
                f"-sOutputFile={tmp}/p-%06d.png", str(src),
            ],
            capture_output=True, text=True, timeout=timeout,
        )
    files = sorted(Path(tmp).glob("p-*.png"), key=lambda f: int(f.stem.rsplit("-", 1)[1]))
    if proc.returncode != 0 or not files:
        raise RuntimeError(f"could not render pages to compare ({proc.returncode})")
    return files


def image_ink(path: Path) -> float:
    """Share of an image that is not white paper."""
    from PIL import Image

    with Image.open(path) as im:
        im.draft("L", (200, 200))
        hist = im.convert("L").histogram()
    return sum(hist[:250]) / max(1, sum(hist))


def page_ink(src: Path, *, gs_bin: str = "gs", timeout: int = 900) -> list[float]:
    """Share of each page that is not white paper, read from tiny renders."""
    with tempfile.TemporaryDirectory(prefix="dc-ink-") as tmp:
        return [image_ink(f) for f in _ink_renders(src, tmp, gs_bin, timeout)]


#: A page counts as carrying artwork above this share of non-white pixels.
_MIN_INK = 0.0005
#: ...and as having lost it when less than this fraction of the ink is left.
_KEPT_INK = 0.25


def lost_pages(
    before: Path | list[float],
    after: Path,
    *,
    gs_bin: str = "gs",
    timeout: int = 900,
    min_ink: float = _MIN_INK,
    kept: float = _KEPT_INK,
) -> list[int]:
    """1-based pages that carried artwork in ``before`` and are empty, or
    nearly so, in ``after``.

    Ghostscript can drop a page's whole content while rewriting a PDF and
    still exit cleanly, so every rewrite is checked before it is used: a
    blank page must never reach the customer's preview or the press.
    ``before`` may be a ready :func:`page_ink` list to avoid rendering twice.
    ``min_ink`` and ``kept`` loosen the test for steps that may crop a page.
    """
    was = before if isinstance(before, list) else page_ink(before, gs_bin=gs_bin, timeout=timeout)
    now = page_ink(after, gs_bin=gs_bin, timeout=timeout)
    if len(was) != len(now):
        raise RuntimeError(f"page count changed from {len(was)} to {len(now)}")
    return [i + 1 for i, (a, b) in enumerate(zip(was, now)) if a >= min_ink and b < a * kept]


def _require_pages_kept(before: Path | list[float], after: Path, gs_bin: str, timeout: int) -> None:
    lost = lost_pages(before, after, gs_bin=gs_bin, timeout=timeout)
    if lost:
        raise RuntimeError("Artwork disappeared from page(s) " + ", ".join(map(str, lost[:20])))


def redraw_blank_previews(
    src: Path,
    preview_dir: Path,
    page_count: int,
    *,
    ext: str = "jpg",
    dpi: int = 150,
    quality: int = 85,
    gs_bin: str = "gs",
) -> list[int]:
    """Redraw, with Poppler, every ``page-NNN`` preview image that came out
    white although its page in ``src`` carries artwork; returns those pages.

    The preview renderer can write a clean, valid, all-white image for a page
    it failed to draw, and nothing else would notice.
    """
    ink = page_ink(src, gs_bin=gs_bin)
    blank: list[int] = []
    for page in range(1, min(page_count, len(ink)) + 1):
        path = preview_dir / f"page-{page:03d}.{ext}"
        want = ink[page - 1]
        if want < 0.002 or not path.exists() or image_ink(path) >= want * 0.02:
            continue
        blank.append(page)
        redo = preview_dir / f"redo-{page:03d}"
        drawn = redo.with_suffix(".jpg")
        try:
            subprocess.run(
                [
                    "pdftoppm", "-r", str(dpi), "-jpeg", "-jpegopt", f"quality={int(quality)}",
                    "-f", str(page), "-l", str(page), "-singlefile", str(src), str(redo),
                ],
                capture_output=True, timeout=120, check=True,
            )
            if image_ink(drawn) >= want * 0.02:
                drawn.replace(path)
        except Exception as exc:  # noqa: BLE001
            log.warning("font_check: could not redraw blank preview page %s: %s", page, exc)
        finally:
            drawn.unlink(missing_ok=True)
    return blank


def outline_pdf_fonts(src: Path, out_pdf: Path, *, gs_bin: str = "gs", timeout: int = 900) -> None:
    """Convert every glyph to vector outlines; the result has no fonts at all."""
    boxes = _snapshot_boxes(src)
    _run_gs([*_gs_base(gs_bin, []), "-dNoOutputFonts"], src, out_pdf, timeout)
    try:
        _require_pages_kept(src, out_pdf, gs_bin, timeout)
    except Exception:
        out_pdf.unlink(missing_ok=True)
        raise
    _restore_boxes(out_pdf, boxes)


def fix_pdf_fonts(
    src: Path,
    out_pdf: Path,
    *,
    library: FontLibrary | None = None,
    gs_bin: str = "gs",
    timeout: int = 900,
    outline_always: bool = False,
) -> dict[str, Any]:
    """Make sure ``src`` carries no font that is not embedded.

    Returns ``{"mode": "none" | "embedded" | "outlined" | "failed", ...}``.
    ``out_pdf`` is written only for ``embedded`` and ``outlined``; on ``none``
    the source already complies and is left alone.

    Embedding keeps live text and each glyph's original spacing from the PDF,
    so nothing reflows; only the letter shapes of a replaced font change.
    """
    library = library or system_library()
    try:
        missing = _unembedded(src)
    except Exception as exc:  # noqa: BLE001
        return {"mode": "failed", "error": f"audit: {exc}"[:300]}
    if not missing and not outline_always:
        return {"mode": "none", "fonts": []}

    names = sorted({m["name"] for m in missing})
    unknown = [m["name"] for m in missing if m["type"] == "Type0" or classify_font(m["family"], library)["action"] == "missing"]
    if unknown:
        return {"mode": "failed", "fonts": unknown, "error": "Font not embedded and no approved match is installed: " + ", ".join(unknown)}
    try:
        ink = page_ink(src, gs_bin=gs_bin, timeout=timeout)
    except Exception as exc:  # noqa: BLE001
        return {"mode": "failed", "fonts": names, "error": f"render: {exc}"[:300]}
    if missing and not outline_always:
        try:
            if _embed_with_fontmap(src, out_pdf, missing, library, gs_bin, timeout, ink=ink):
                return {"mode": "embedded", "fonts": names}
        except Exception as exc:  # noqa: BLE001
            log.warning("font_check: embedding failed, outlining instead: %s", exc)
    try:
        if missing:
            # Never let Ghostscript pick its own generic fallback. The same
            # explicit font map used for embedding must be used for outlines.
            if not _embed_with_fontmap(src, out_pdf, missing, library, gs_bin, timeout, outline=True, ink=ink):
                raise RuntimeError("Could not outline using the approved font files")
        else:
            outline_pdf_fonts(src, out_pdf, gs_bin=gs_bin, timeout=timeout)
        left = _unembedded(out_pdf)
        if left:
            raise RuntimeError(f"fonts remain after outlining: {[f['name'] for f in left]}")
        return {"mode": "outlined", "fonts": names}
    except Exception as exc:  # noqa: BLE001
        out_pdf.unlink(missing_ok=True)
        return {"mode": "failed", "fonts": names, "error": str(exc)[:300]}


def _stage_fontmap(
    src: Path, missing: list[dict[str, Any]], library: FontLibrary, work: Path,
) -> tuple[Path, Path, list[str]] | None:
    """Write, into ``work``, a copy of ``src`` whose missing fonts carry
    Fontmap-safe names and the Fontmap that points each at a chosen file.

    Returns ``(pdf, fontmap, folders Ghostscript must be allowed to read)``,
    or None when a font has no file we may use.

    A custom Fontmap replaces Ghostscript's own, so *every* missing font must
    have an entry: one without would be dropped from the page.
    """
    by_name: dict[str, str] = {}
    for row in missing:
        if row["type"] == "Type0":
            return None
        path, _ = _replacement_file(row, library)
        if not path:
            return None
        by_name[row["name"]] = path

    aliased = work / "aliased.pdf"
    entries: dict[str, str] = {}
    with pikepdf.open(str(src)) as pdf:
        counter = 0
        for font in _iter_fonts(pdf):
            if _is_embedded(font):
                continue
            name = _SUBSET_PREFIX.sub("", str(font.get("/BaseFont", "/Unnamed")).lstrip("/"))
            path = by_name.get(name)
            if not path:
                return None
            alias = name
            if not _SAFE_PS_NAME.match(name):
                # A Fontmap cannot name fonts with spaces or symbols.
                counter += 1
                alias = f"DCFont{counter:04d}"
                font["/BaseFont"] = pikepdf.Name("/" + alias)
                fd = font.get("/FontDescriptor")
                if fd is not None:
                    fd["/FontName"] = pikepdf.Name("/" + alias)
            entries[alias] = path
        pdf.save(str(aliased))

    fontmap = work / "Fontmap"
    fontmap.write_text(
        "".join(f"/{alias} ({path}) ;\n" for alias, path in sorted(entries.items())),
        encoding="utf-8",
    )
    return aliased, fontmap, [str(work), *sorted({str(Path(p).parent) for p in entries.values()})]


def _require_text_kept(src: Path, staged: Path) -> None:
    """A damaged or incomplete Fontmap can produce a valid PDF while dropping
    whole lines. Compare the characters, not their order: embedding can change
    the order text is read out in without moving anything on the page."""
    before = _pdf_text(src)
    after = _pdf_text(staged)
    if before is None or after is None or sorted(before) != sorted(after):
        raise RuntimeError("Text changed or disappeared while embedding fonts")


def _embed_with_fontmap(
    src: Path,
    out_pdf: Path,
    missing: list[dict[str, Any]],
    library: FontLibrary,
    gs_bin: str,
    timeout: int,
    *,
    outline: bool = False,
    ink: list[float] | None = None,
) -> bool:
    """Embed a chosen file for every missing font. False = could not be done
    safely (the caller outlines instead)."""
    with tempfile.TemporaryDirectory(prefix="dc-fonts-") as tmp:
        work = Path(tmp)
        plan = _stage_fontmap(src, missing, library, work)
        if plan is None:
            return False
        aliased, fontmap, read_dirs = plan
        staged = work / "embedded.pdf"
        boxes = _snapshot_boxes(src)
        args = _gs_base(gs_bin, read_dirs)
        _run_gs([*args, f"-sFONTMAP={fontmap}", *(["-dNoOutputFonts"] if outline else [])], aliased, staged, timeout)
        if _unembedded(staged):
            return False
        if not outline:
            _require_text_kept(src, staged)
        _require_pages_kept(ink if ink is not None else src, staged, gs_bin, timeout)
        with pikepdf.open(str(staged)) as check:
            if len(check.pages) != len(boxes):
                return False
        _restore_boxes(staged, boxes)
        shutil.copy2(str(staged), str(out_pdf))
    return True


#: Ghostscript messages that mean a page was written with something missing,
#: even though the run reports success.
_GS_DAMAGE = ("error executing pdf token", "errors were encountered", "undefined glyph")


def single_pass_fonts(src: Path, work: Path, *, library: FontLibrary | None = None) -> dict[str, Any] | None:
    """What another Ghostscript rewrite of ``src`` needs to embed the missing
    fonts itself, so the file is rewritten once instead of twice.

    Every Ghostscript rewrite re-encodes the fonts already in the file, and
    each one is a chance to damage them; the colour conversion rewrites the
    file anyway, so the missing fonts go in during that pass.

    Returns None when nothing is missing, or when the fonts cannot be embedded
    from our own files (the caller then takes the separate fonts step, which
    reports the reason). Otherwise ``{"src", "args", "before_input", "fonts"}``:
    run Ghostscript on ``src`` with ``args`` added and ``before_input`` placed
    just before the input file, then call :func:`check_single_pass`.
    """
    library = library or system_library()
    missing = _unembedded(src)
    if not missing:
        return None
    if any(m["type"] == "Type0" or classify_font(m["family"], library)["action"] == "missing" for m in missing):
        return None
    work.mkdir(parents=True, exist_ok=True)
    plan = _stage_fontmap(src, missing, library, work)
    if plan is None:
        return None
    aliased, fontmap, read_dirs = plan
    return {
        "src": aliased,
        "fonts": sorted({m["name"] for m in missing}),
        "args": [
            "-dEmbedAllFonts=true", "-dSubsetFonts=true", f"-sFONTMAP={fontmap}",
            *(f"--permit-file-read={d.rstrip('/')}/" for d in read_dirs),
        ],
        "before_input": ["-c", "<</NeverEmbed [ ]>> setdistillerparams", "-f"],
    }


def check_single_pass(src: Path, out_pdf: Path, *, gs_output: str = "") -> None:
    """Raise unless ``out_pdf`` carries every font embedded and all of
    ``src``'s text. ``gs_output`` is what Ghostscript printed."""
    if any(message in gs_output.lower() for message in _GS_DAMAGE):
        raise RuntimeError("Ghostscript reported damage while embedding fonts")
    left = _unembedded(out_pdf)
    if left:
        raise RuntimeError(f"fonts still not embedded: {sorted({f['name'] for f in left})}")
    _require_text_kept(src, out_pdf)


# ---------------------------------------------------------------------------
# Office documents
# ---------------------------------------------------------------------------
_W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
_A = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
_S = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"


def _theme_fonts(zf: zipfile.ZipFile, prefix: str) -> dict[str, str]:
    """``{"major": "Aptos Display", "minor": "Aptos"}`` from the first theme."""
    out: dict[str, str] = {}
    themes = sorted(n for n in zf.namelist() if n.startswith(f"{prefix}/theme/theme") and n.endswith(".xml"))
    if not themes:
        return out
    root = ET.fromstring(zf.read(themes[0]))
    for kind in ("major", "minor"):
        node = root.find(f".//{_A}{kind}Font/{_A}latin")
        if node is not None and node.get("typeface"):
            out[kind] = node.get("typeface")
    return out


def _docx_fonts(zf: zipfile.ZipFile) -> set[str]:
    theme = _theme_fonts(zf, "word")
    fonts: set[str] = set()

    def take(rfonts: ET.Element | None) -> None:
        if rfonts is None:
            return
        for attr in ("ascii", "hAnsi"):
            value = rfonts.get(f"{_W}{attr}")
            if value:
                fonts.add(value)
            ref = rfonts.get(f"{_W}{attr}Theme") or ""
            kind = "major" if ref.startswith("major") else "minor" if ref.startswith("minor") else ""
            if kind and theme.get(kind):
                fonts.add(theme[kind])

    used_styles: set[str] = set()
    parts = [
        n for n in zf.namelist()
        if re.fullmatch(r"word/(document|header\d*|footer\d*|footnotes|endnotes)\.xml", n)
    ]
    for part in parts:
        root = ET.fromstring(zf.read(part))
        for node in root.iter(f"{_W}rFonts"):
            take(node)
        for tag in ("pStyle", "rStyle", "tblStyle"):
            for node in root.iter(f"{_W}{tag}"):
                if node.get(f"{_W}val"):
                    used_styles.add(node.get(f"{_W}val"))

    if "word/styles.xml" in zf.namelist():
        root = ET.fromstring(zf.read("word/styles.xml"))
        take(root.find(f"{_W}docDefaults/{_W}rPrDefault/{_W}rPr/{_W}rFonts"))
        styles = {s.get(f"{_W}styleId"): s for s in root.iter(f"{_W}style")}
        queue = [sid for sid, s in styles.items() if s.get(f"{_W}default") == "1"] + list(used_styles)
        seen: set[str] = set()
        while queue:
            sid = queue.pop()
            if sid in seen or sid not in styles:
                continue
            seen.add(sid)
            style = styles[sid]
            take(style.find(f"{_W}rPr/{_W}rFonts"))
            for tag in ("basedOn", "link"):
                ref = style.find(f"{_W}{tag}")
                if ref is not None and ref.get(f"{_W}val"):
                    queue.append(ref.get(f"{_W}val"))
    return fonts


def _pptx_fonts(zf: zipfile.ZipFile) -> set[str]:
    theme = _theme_fonts(zf, "ppt")
    fonts: set[str] = set(theme.values())
    for name in zf.namelist():
        if not re.fullmatch(r"ppt/(slides|slideMasters|slideLayouts)/[^/]+\.xml", name):
            continue
        root = ET.fromstring(zf.read(name))
        for node in root.iter(f"{_A}latin"):
            face = node.get("typeface") or ""
            if face.startswith("+mj"):
                face = theme.get("major", "")
            elif face.startswith("+mn"):
                face = theme.get("minor", "")
            if face:
                fonts.add(face)
    return fonts


def _xlsx_fonts(zf: zipfile.ZipFile) -> set[str]:
    if "xl/styles.xml" not in zf.namelist():
        return set()
    root = ET.fromstring(zf.read("xl/styles.xml"))
    defined = [
        (f.find(f"{_S}name").get("val") if f.find(f"{_S}name") is not None else None)
        for f in root.findall(f"{_S}fonts/{_S}font")
    ]
    used = {int(xf.get("fontId", "0")) for xf in root.findall(f"{_S}cellXfs/{_S}xf")} or {0}
    return {defined[i] for i in used if i < len(defined) and defined[i]}


def office_requested_fonts(src: Path) -> list[str] | None:
    """Fonts an Office file asks for, or None when the format cannot be read
    (legacy .doc/.xls/.ppt, .rtf, OpenDocument)."""
    readers: dict[str, Callable[[zipfile.ZipFile], set[str]]] = {
        ".docx": _docx_fonts, ".pptx": _pptx_fonts, ".xlsx": _xlsx_fonts,
    }
    reader = readers.get(src.suffix.lower())
    if not reader:
        return None
    try:
        with zipfile.ZipFile(src) as zf:
            return sorted(f for f in reader(zf) if f and not f.startswith("+"))
    except Exception as exc:  # noqa: BLE001
        log.warning("font_check: could not read fonts from %s: %s", src.name, exc)
        return None


def office_font_report(src: Path, library: FontLibrary | None = None) -> dict[str, Any]:
    """Font report for an Office upload. Never raises.

    Office can carry embedded fonts, but this pipeline does not extract them.
    LibreOffice lays out the document rather than Word, so the customer must
    sign the converted preview off even when the installed fonts match.
    """
    library = library or system_library()
    requested = office_requested_fonts(src)
    if requested is None:
        return {
            "checked": False, "source": "office", "status": STATUS_REJECTED,
            "total": 0, "missing": [], "converted": [], "embedded_by_us": [],
            "converted_document": True,
        }
    decided = [
        {"family": name, **classify_font(name, library, office=True)} for name in requested
    ]
    return summarise(decided, source="office", converted_document=True)


def _pdf_text(src: Path) -> str | None:
    tool = shutil.which("pdftotext")
    if not tool:
        return None
    result = subprocess.run([tool, str(src), "-"], capture_output=True, text=True, timeout=120)
    return re.sub(r"\s", "", result.stdout) if result.returncode == 0 else None


def require_font_signoffs(checks: list[dict[str, Any]]) -> None:
    """Validate the frozen source reports before any production assembler runs.
    Historical jobs without reports still pass the final PDF font audit."""
    for check in checks:
        report = check.get("fonts") or {}
        if report.get("status") == STATUS_REJECTED:
            raise ValueError("Missing fonts: replace " + str(check.get("file_name") or "the source file"))
        if report.get("status") == STATUS_NEEDS_ACCEPTANCE:
            signed = check.get("acceptance") or {}
            if signed.get("version") != 1 or not signed.get("accepted_at"):
                raise ValueError("The customer must approve the converted preview: " + str(check.get("file_name") or "the source file"))
