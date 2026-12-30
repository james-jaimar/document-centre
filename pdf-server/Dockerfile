#
# Document Centre PDF stack — single image, multi-role.
#
# Build once, deploy as 3+ Cloud Run services by setting ROLE at runtime:
#   ROLE=api              → uvicorn FastAPI server (port 8000)
#   ROLE=worker-heavy     → Celery worker for imposition / large PDF assembly
#   ROLE=worker-light     → Celery worker for thumbnails / preflight / conversions
#   ROLE=worker-emails-http → Cloud Run email worker (Cloud Tasks push)
#   ROLE=worker-emails      → disabled legacy VPS Celery email worker
#   ROLE=listener-emails    → disabled legacy VPS LISTEN/NOTIFY dispatcher
#   ROLE=beat             → Celery beat scheduler
#
# Versions are pinned against pdf-server/docker/MANIFEST.md.
# Base image matches the live VPS (Ubuntu 24.04 + Python 3.12) to eliminate
# wheel / font / LibreOffice rendering drift.

# ───────────────────────────── ghostscript ──────────────────────────────
# Ubuntu 24.04 is held on Ghostscript 10.02.1, which can drop a page's whole
# content while rewriting a PDF and still exit cleanly. Build the upstream
# release instead (its own bundled libraries, checksum-verified) and put it
# ahead of the Ubuntu one on PATH. To move to a newer release change the three
# values below; the SHA512 is in that release's SHA512SUMS file.
FROM ubuntu:24.04 AS ghostscript-build
ARG GS_VERSION=10.08.0
ARG GS_TAG=gs10080
ARG GS_SHA512=8006e2a32d03759a905b9548bdd83d4563173041006750e17e428b9eea24ad519aa4452ceecd7c073d3c420a68bf1b07ccc9e0533b1a05935f6b39ea8d9ce875
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
        build-essential ca-certificates curl xz-utils pkg-config libfontconfig1-dev \
    && rm -rf /var/lib/apt/lists/*
RUN set -eux; \
    cd /tmp; \
    curl -fsSL -o gs.tar.xz \
      "https://github.com/ArtifexSoftware/ghostpdl-downloads/releases/download/${GS_TAG}/ghostscript-${GS_VERSION}.tar.xz"; \
    echo "${GS_SHA512}  gs.tar.xz" | sha512sum -c -; \
    tar -xJf gs.tar.xz; \
    cd "ghostscript-${GS_VERSION}"; \
    ./configure --prefix=/opt/ghostscript --without-x --disable-cups --disable-gtk --without-tesseract; \
    make -j"$(nproc)"; \
    make install; \
    test "$(/opt/ghostscript/bin/gs --version)" = "${GS_VERSION}"

# ───────────────────────────────── base ─────────────────────────────────
FROM ubuntu:24.04 AS base

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_BREAK_SYSTEM_PACKAGES=1 \
    DEBIAN_FRONTEND=noninteractive \
    LANG=C.UTF-8 \
    LC_ALL=C.UTF-8

# Pre-accept the Microsoft Core Fonts EULA so apt can install them non-interactively.
RUN echo "ttf-mscorefonts-installer msttcorefonts/accepted-mscorefonts-eula select true" \
    | debconf-set-selections

# Enable Ubuntu multiverse (required for ttf-mscorefonts-installer).
RUN apt-get update && apt-get install -y --no-install-recommends \
        software-properties-common ca-certificates \
    && add-apt-repository -y multiverse \
    && rm -rf /var/lib/apt/lists/*

RUN apt-get update && apt-get install -y --no-install-recommends \
        # Python 3.12 (matches VPS)
        python3.12 python3.12-venv python3-pip \
        # PDF stack
        libreoffice \
        libreoffice-java-common \
        libreoffice-gtk3 \
        ghostscript \
        qpdf \
        poppler-utils \
        poppler-data \
        mupdf-tools \
        # Image / colour stack
        imagemagick \
        libjpeg-turbo8 \
        libtiff6 \
        libpng16-16t64 \
        libwebp7 \
        liblcms2-2 \
        # Fonts (apt-installable set — must match VPS, see MANIFEST.md)
        fontconfig \
        fonts-dejavu \
        fonts-dejavu-core \
        fonts-dejavu-extra \
        fonts-liberation \
        fonts-liberation-sans-narrow \
        fonts-noto \
        fonts-noto-core \
        fonts-noto-extra \
        fonts-noto-cjk \
        fonts-noto-cjk-extra \
        fonts-noto-color-emoji \
        fonts-noto-mono \
        fonts-noto-ui-core \
        fonts-noto-ui-extra \
        fonts-noto-unhinted \
        fonts-crosextra-caladea \
        fonts-crosextra-carlito \
        fonts-linuxlibertine \
        fonts-sil-gentium \
        fonts-sil-gentium-basic \
        fonts-texgyre \
        fonts-urw-base35 \
        fonts-droid-fallback \
        fonts-opensymbol \
        ttf-mscorefonts-installer \
        # Extended library (open licences). Stand-ins for Office and design
        # fonts we may not ship, plus the fonts Canva and Google Docs use most.
        # Which font replaces which: app/services/font_check.py.
        fonts-croscore \
        fonts-wine \
        fonts-open-sans \
        fonts-roboto \
        fonts-roboto-slab \
        fonts-lato \
        fonts-montserrat \
        fonts-inter \
        fonts-ubuntu \
        fonts-ebgaramond \
        fonts-adf-gillius \
        fonts-adf-baskervald \
        fonts-league-spartan \
        fonts-comfortaa \
        fonts-quicksand \
        fonts-karla \
        fonts-cabin \
        fonts-lobster \
        fonts-dancingscript \
        fonts-bebas-neue \
        fonts-vollkorn \
        fonts-play \
        fonts-comic-neue \
        fonts-freefont-ttf \
        fonts-stix \
        fonts-symbola \
        # Build/runtime helpers
        curl \
        unzip \
        xz-utils \
        tini \
    && rm -rf /var/lib/apt/lists/*

# Ghostscript — upstream build from the stage above. /usr/local/bin comes
# before /usr/bin, so every `gs` call (ours and ImageMagick's) uses it; the
# Ubuntu package stays installed only because other packages depend on it.
COPY --from=ghostscript-build /opt/ghostscript /opt/ghostscript
RUN set -eux; \
    ln -sf /opt/ghostscript/bin/gs /usr/local/bin/gs; \
    hash -r; \
    v="$(gs --version)"; echo "ghostscript on PATH: $v"; \
    case "$v" in 10.02.*) echo "Ubuntu Ghostscript is still first on PATH"; exit 1;; esac; \
    printf '%%!\n/Helvetica findfont 12 scalefont setfont 72 72 moveto (ok) show showpage\n' > /tmp/gs-smoke.ps; \
    gs -dSAFER -dBATCH -dNOPAUSE -dQUIET -sDEVICE=pdfwrite -o /tmp/gs-smoke.pdf /tmp/gs-smoke.ps; \
    test -s /tmp/gs-smoke.pdf; rm -f /tmp/gs-smoke.*

# pdfcpu — pinned binary. Build fails loudly if unavailable (don't ship without it).
RUN set -eux; \
    curl -fsSL -o /tmp/pdfcpu.tar.xz \
      https://github.com/pdfcpu/pdfcpu/releases/download/v0.6.0/pdfcpu_0.6.0_Linux_x86_64.tar.xz; \
    tar -xJf /tmp/pdfcpu.tar.xz -C /tmp; \
    mv /tmp/pdfcpu_0.6.0_Linux_x86_64/pdfcpu /usr/local/bin/pdfcpu; \
    chmod +x /usr/local/bin/pdfcpu; \
    rm -rf /tmp/pdfcpu*; \
    pdfcpu version

# Proprietary fonts bundled in the repo under pdf-server/fonts/.
# These mirror /usr/local/share/fonts/{microsoft,century-gothic}/ on the VPS.
# Tenant manages licensing for redistribution; see pdf-server/fonts/README.md.
COPY pdf-server/fonts/ /usr/local/share/fonts/
# Which installed font stands in for a missing one (generated from
# app/services/font_check.py, so LibreOffice and the font check agree).
COPY pdf-server/docker/31-dc-font-substitutes.conf /etc/fonts/conf.d/31-dc-font-substitutes.conf
# fonts-wine ships a Tahoma with the real font's spacing, in a folder
# fontconfig does not scan. Expose Tahoma only: its Symbol, Wingdings and
# Courier are partial and must not shadow the real ones.
RUN mkdir -p /usr/local/share/fonts/wine-tahoma \
    && ln -sf /usr/share/wine/fonts/tahoma.ttf /usr/share/wine/fonts/tahomabd.ttf /usr/local/share/fonts/wine-tahoma/ \
    && fc-cache -fv >/dev/null \
    && echo "Installed font families: $(fc-list : family | sort -u | wc -l)" \
    && for f in "Arial" "Times New Roman" "Courier New" "Verdana" "Georgia" "Tahoma" "Calibri" "Cambria" "Aptos" "Century Gothic" "Carlito" "Caladea" "Open Sans" "Roboto" "Montserrat" "EB Garamond" "Gillius ADF"; do \
         if fc-list : family | grep -qiF "$f"; then echo "  font ok: $f"; else echo "  FONT MISSING: $f"; fi; \
       done

# ──────────────────────────── python-deps ───────────────────────────────
FROM base AS python-deps

# Create a venv on Python 3.12 (matches VPS layout: /opt/document-centre-api/.venv).
RUN python3.12 -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH" \
    VIRTUAL_ENV=/opt/venv

WORKDIR /app
COPY pdf-server/requirements.txt ./requirements.txt
RUN --mount=type=cache,target=/root/.cache/pip \
    pip install --upgrade pip \
 && pip install --no-cache-dir -r requirements.txt

# ───────────────────────────── runtime ──────────────────────────────────
FROM python-deps AS runtime

WORKDIR /app

# App source
COPY pdf-server/ /app/

# ICC profiles are vendored in the repo (pdf-server/icc/) and copied in — no
# build-time downloads. An image without the press profiles silently degrades
# every colour conversion, so the verification step below fails the build.
COPY pdf-server/icc/eci_offset_2009/ECI_Offset_2009/ISOcoated_v2_eci.icc \
     pdf-server/icc/eci_offset_2009/ECI_Offset_2009/ISOcoated_v2_300_eci.icc \
     pdf-server/icc/pso-coated_v3/PSOcoated_v3.icc \
     pdf-server/icc/sRGB_v4_ICC_preference.icc \
     /opt/document-centre-api/icc/

# Verify each profile referenced by app/services/icc_profiles.py PROFILE_MAP:
# a real ICC file carries the ASCII tag 'acsp' at byte offset 36.
RUN set -eux; \
    for f in ISOcoated_v2_eci.icc ISOcoated_v2_300_eci.icc PSOcoated_v3.icc sRGB_v4_ICC_preference.icc; do \
      p="/opt/document-centre-api/icc/$f"; \
      test -s "$p" || { echo "MISSING ICC profile: $p"; exit 1; }; \
      magic="$(dd if="$p" bs=1 skip=36 count=4 2>/dev/null)"; \
      [ "$magic" = "acsp" ] || { echo "INVALID ICC profile: $p"; exit 1; }; \
      echo "[ ok ] $f ($(stat -c%s "$p") bytes)"; \
    done

RUN mkdir -p /app/storage /tmp/printforge /tmp/celery \
    && chmod +x /app/scripts/*.sh

# Default env (overridden per Cloud Run service).
# Cloud Run injects PORT=8080 at runtime; entrypoint honours $PORT first and
# falls back to API_PORT for local docker run.
ENV ROLE=api \
    API_HOST=0.0.0.0 \
    API_PORT=8080 \
    LOG_LEVEL=INFO

EXPOSE 8080

# tini → entrypoint dispatches on $ROLE
ENTRYPOINT ["/usr/bin/tini", "--", "/app/scripts/entrypoint.sh"]
