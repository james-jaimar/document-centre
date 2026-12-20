# Font checks and print safety

The image already bundles Aptos (including Display/Narrow/Mono/Serif), Calibri,
Cambria, Candara, Consolas, Constantia, Corbel and Century Gothic. The Dockerfile
also installs Microsoft Core fonts, Carlito/Caladea, Noto, Liberation and URW.
The extended open library includes Open Sans, Roboto, Montserrat, Inter, Lato,
EB Garamond, Gillius, Baskervald, League Spartan and other common design fonts.
See fonts/README.md for inventory and possible licensed additions.

## Rules

- Audit the original PDF before any rewriting; store `metadata.fonts` on assets.
- Read OOXML font requests before LibreOffice conversion. Fontconfig uses the
  same explicit substitution tables as the audit. An installed real font wins.
- Embedded fonts pass; a known installed/exact-fit font is embedded quietly.
- A similar font substitution or Office conversion requires customer preview
  approval. Every preview page must be available before confirmation.
- Unknown fonts or fonts that cannot be checked are rejected. Legacy Office
  formats (.doc/.xls/.ppt/RTF/OpenDocument) currently require a PDF export;
  their original font requests are not reliably extracted by this checker.
- Order submission reads saved file checks (not submitted font claims), scopes
  source items to the caller/tenant, and freezes reports/approval in
  `production_specs.font_checks`. Production validates the frozen approval.
- Font repair embeds explicit approved font files. Only when necessary it
  outlines using the same explicit map. It must never outline an unknown font
  using Ghostscript's generic fallback. Final production uploads reject any
  remaining unembedded font; a failed repair stops output, not just a warning.
- Existing historical jobs without reports still undergo final output checks;
  they cannot acquire retrospective proof approval automatically.

## Checks and limitations

`python -m pytest tests/test_font_check.py` exercises the policy, embedding,
text survival, outlining, Office requests and frozen approvals. Fontconfig's
checked-in file is tested against the tables. `diagnostics.fonts` returns
installed-family count and uncovered mappings; Docker build prints key families.
Actual deployed font inventory must be verified after the image rebuild.

Current OOXML detection focuses on Latin font names, defaults and referenced
styles; it is not a complete shaping/glyph-coverage, licensing-bit or RIP audit.
Font embedding does not guarantee a PDF is entirely print-ready: CMYK fallback,
image resolution, transparency and other checks remain separate.

No automatic downloads, no new proprietary font files, no changes to prices.
