# Document Centre - developer integration handover

Packaged 3 December 2026. This is the CUSTOMER-FACING DOCUMENT CENTRE PRINT SERVICE website. PressShop / Pressfloor software marketing is a separate project and is not in this archive.

## Included

- src/: complete React 19 + TypeScript application, content, styles and routing.
- public/: all bundled product renders, supporting photographs, interface captures, fonts and video files used by the website.
- scripts/prerender.mjs: build-time generation of readable HTML for the 30 knowledge-library pages.
- dist/: freshly built production output, including those HTML pages and copied public assets.
- package.json, package-lock.json, tsconfig.json, index.html and preview helper.
- Existing design, asset provenance and validation notes, preserved for context.

node_modules is intentionally excluded. Dependencies are reproducible from package-lock.json. No live backend, database exports, credentials, checkout or production engine code are part of this marketing project.

## Run and build

Use a current Node.js LTS release compatible with Vite 6 (Node 22 LTS or later).

    npm ci
    npm run dev
    npm run build
    npm run preview

The delivered build passed TypeScript and Vite compilation and generated 30 readable knowledge entry pages. This is not an end-to-end checkout, payment or fulfilment test.

## Integrate with the existing Document Centre application

1. Copy or merge src/ and public/assets/ into the existing React project. Preserve any existing application assets with colliding filenames.
2. Merge the marketing routes with the EXISTING router. Do not mount another BrowserRouter inside the production application's router. Keep tenant routes, login, product configuration and checkout intact.
3. src/config.ts centralises engine, shop, bookshelf, account, terms and privacy handoffs. They currently point to the demo tenant. Replace them with verified production destinations.
4. Reconcile shared/global styles and header/footer behaviour. Check desktop and mobile views after integration.
5. Connect contact and Bookshop onboarding to the agreed existing services. There is no working lead-submission backend in this marketing layer.
6. Review the actual personal bookshelf, Company Library and commercial Bookshop offerings separately. Payment arrangements, subscriptions and supplier handoffs require operational integration.

## Before switching the public site

- Confirm production tenant/product links, contact details, legal links, availability and delivery commitments.
- Multiple-address ordering remains qualified as planned where applicable; do not remove the qualifier without supplier/engine confirmation.
- Inspect supplied sample artwork and interface/video captures before public marketing use. IMAGE-DIRECTION.md and INTERFACE-CAPTURES.md record provenance and limitations.
- Remove internal /launch-plan navigation and decide whether /for-print-businesses should be removed or redirected to the separate software brand.
- The site deliberately retains noindex. Configure production metadata, canonical URLs, sitemap and crawler access before removing it. The current build prerenders the 30 knowledge pages, not every marketing route; adapt prerendering/SSR to the production host/router.
- Configure host fallback to index.html for client-side routes without intercepting existing engine/API/tenant endpoints. Retain direct access to the generated guide HTML files.
- Connect analytics and verify real events across the marketing-to-engine handoff.
- Validate on staging, including direct deep links, refreshing routes, image/font/video loading, sign-in and one complete approved test order, before switching production traffic.

## Other documents

README.md: project overview. HANDOVER.md: historical design and launch notes. VALIDATION.md: checks from prior revisions. IMAGE-DIRECTION.md and render JSON files: art direction and credits. INTERFACE-CAPTURES.md: real-interface capture provenance. ASSET-MANIFEST.json: bundled public file sizes and SHA-256 checksums.

Historical notes describe earlier design iterations; the files in src/ and public/ are the delivered implementation. Do not use screenshots or old prose as the source of truth for integration.
