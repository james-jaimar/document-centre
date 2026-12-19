# Proprietary fonts bundled into the Docker image

This directory is `COPY`'d into `/usr/local/share/fonts/` during Docker build
(see `pdf-server/Dockerfile`) and then registered with `fc-cache -fv`. It
mirrors the layout of the live VPS at `/usr/local/share/fonts/`.

## Expected subdirectories

```
pdf-server/fonts/
├── microsoft/        # Aptos, Calibri, Cambria, Candara, Consolas, Constantia, Corbel
└── century-gothic/   # GOTHIC.TTF, GOTHICB.TTF, GOTHICBI.TTF, GOTHICI.TTF
```

## How to populate (one-time, from the VPS)

```bash
# On the VPS:
tar czf /tmp/dc-fonts.tgz -C /usr/local/share/fonts microsoft century-gothic

# On your laptop:
scp <vps>:/tmp/dc-fonts.tgz .
tar xzf dc-fonts.tgz -C pdf-server/fonts/
git add pdf-server/fonts/microsoft pdf-server/fonts/century-gothic
git commit -m "Bundle proprietary fonts for Docker image parity with VPS"
git push
```

## Licensing

These fonts are proprietary (Microsoft + Monotype). Redistribution responsibility
sits with the project owner — confirm your licensing covers shipping them inside
a private Docker image to GCP Artifact Registry.

The repo is private, the Artifact Registry repo (`dc-pdf`) is private, and the
Cloud Run services are not user-facing (only the running container sees the
fonts) — but this is **not** legal advice.

## What's already covered by apt

The following are installed via `apt-get` and don't need to live here:

- DejaVu, Liberation, Noto (+ CJK + emoji), Symbola, Droid
- Carlito (Calibri metric-compatible substitute)
- Caladea (Cambria metric-compatible substitute)
- Linux Libertine, SIL Gentium, TeX Gyre, URW Base35
- Microsoft Core Fonts: Arial, Times New Roman, Courier New, Verdana, Trebuchet,
  Andale, Georgia, Impact, Webdings (via `ttf-mscorefonts-installer`)

## Extended library and substitutes

The image also installs an open-licence extended set (see the "Extended
library" block in the Dockerfile): Arimo/Tinos/Cousine, Open Sans, Roboto,
Roboto Slab, Lato, Montserrat, Inter, Ubuntu, EB Garamond, Gillius ADF,
Baskervald ADF, League Spartan, Comfortaa, Quicksand, Karla, Cabin, Lobster,
Dancing Script, Bebas Neue, Vollkorn, Play, Comic Neue, FreeFont, STIX,
Symbola, and Tahoma (the metric-compatible Wine build).

`app/services/font_check.py` holds two tables saying which installed font may
replace a missing one:

- `EXACT_FIT` — same spacing, text cannot move, replaced quietly.
- `SIMILAR` — a look-alike; the customer must sign the preview off.

A font in neither table that is not installed is rejected at upload. The
server never downloads fonts.

After changing a table run `python scripts/gen_font_substitutes.py` (from
`pdf-server/`) and commit `docker/31-dc-font-substitutes.conf`; a test fails
when they drift apart.

Fonts the tables name but that we do not ship as the real thing (licensed
fonts you could add here to turn a "similar" into the real font): Tahoma
(real), Segoe UI, Arial Narrow, Garamond, Book Antiqua, Bookman
Old Style, Century Schoolbook, Gill Sans MT, Franklin Gothic, Rockwell,
Lucida Sans, Palatino Linotype, Wingdings 1-3, Symbol.

## Drift detection

If you add a new font on the VPS:

1. Drop it under the matching subdirectory here.
2. Re-run `pdf-server/scripts/audit-vps.sh` and commit the regenerated
   `pdf-server/docker/MANIFEST.md`.

The `dockerfile-drift` workflow will block PRs that change dependency files
without an accompanying MANIFEST/Dockerfile update.
