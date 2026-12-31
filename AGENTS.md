# Architecture rules

- Share the storefront content-width and gutter tokens between the split hero and catalogue; bounded columns preserve alignment on zoomed-out screens, and collapsed customer navigation must retain the same permitted links.

- Share business-card/flyer 3D face selection and artwork fitting through sheet3d helpers; render cached PDFs with the existing trim/fit selections and keep this preview display-only, so rotation cannot change print specifications.

- Rebuild every perfect-bound body page onto one press sheet after merge (exact trim, customer bleed capped at 3 mm or white, waste margin, crop marks); per-page boxes keep mixed bleed/no-bleed uploads in one consistent file.

- Add press margins and crop marks after perfect-bound wrap composition, with nested Media/Crop, Bleed and Trim boxes; this preserves Cover Studio placement and designer input dimensions while keeping marks outside artwork.

- Compile perfect-bound chapters and anchored inserts through the shared physical body layout for preview, spine and PDF directives; persist right-hand starts on sections and freeze editable sections beside sliced production directives so copies preserve choices without double-padding.

- Reuse TiersButton for catalogue paper-size and finishing price-row IDs, converting minor-unit defaults to ZAR; this keeps all scopes on the existing quantity-tier editor and pricing engine.

- Group bookshelf rows by the customer-chosen `snapshot.shelf_category` (set by order-engine beside the frozen spec, preserved on revise), falling back to the product-family label; shelf labels and cover shapes are presentation-only and must never change specs or pricing.
- Reuse BookshelfCover for shelf, detail, express-order, cart and checkout previews from saved/restored thumbnails and print selections; use the shared binding resolver and closed-front assets with clearance outside the clipped cover so all views agree without changing saved specifications.

- Store bookshelf products as private, versioned snapshots with independent PDF and thumbnail copies; restore into new drafts through order-engine and a service-only transaction so cart cleanup and artwork revisions cannot change saved products or placed orders.
- Copy only first-page and explicitly selected cover-page thumbnails in the shared bookshelf copier, retaining empty page-index placeholders and full PDFs; this bounds storage calls without sharing deletable previews or losing print artwork.
- Require an explicit tenant-local bookshelf setting for reads and mutations, without platform fallback; use the existing builder for current pricing and preflight before bookshelf copies enter the cart.

- Keep watermark density normalisation in the artwork value helpers and apply it on hydration, edits and spec saves; store the explicit original-density opt-in alongside effective opacity so browser proofs and the existing PDF compositor agree without changing immutable placed orders.
- Remap all editable artwork-family storage references through the shared cart-clone helper after matching copied document paths; fail on copy or persistence errors rather than share deletable originals, so replacing a cart item cannot strand its artwork.
- Track invoice email sends from confirmed email_outbox sent transitions in a tenant/order-scoped database trigger, not enqueue responses; this covers both Cloud Run and legacy dispatchers without falsely reporting delivery.
- Preserve display-labelled custom selections in production snapshots and read raw selections for legacy job details/tickets; never reprice historical orders for a display fix.
- Apply placed-order artwork revisions through order-engine and a service-only atomic RPC; keep originals and prices, enforce tenant/production boundaries, retire old proofs/outputs and require renewed proof review.- Track signed-in presence only via the presence_heartbeat RPC (validates tenant membership, skips anonymous sessions) into user_presence; reads are RLS-scoped (platform admins all, tenant owners/admins their tenant) so no client-side filtering is trusted.
- Compute perfect-bound spine width in the shared spine helper (sheets × paper caliper + glue allowance) for preview and guidance only; never feed it into pricing.
- Keep perfect-bound covers as versioned document-ID selections separate from body sections; resolve frozen cover assets in production and remap IDs on cart/bookshelf copies so covers cannot consume inner pages or share deletable originals.
- Price full-wrap printing/stock with an explicit admin-authored per-book cover option, separate from body clicks and binding; require explicit production readiness before ordering so undeployed cover assembly cannot silently produce body-only jobs.
- Keep cover placement maths (frame fills trim+bleed at scale 1, mm offsets y-down) mirrored between workflow.placementFrame and pdf-server placement_frame; previews and the compositor must agree; artwork is clipped to its own panel.
- Preview perfect-bound covers from browser rasters of the cover PDF's artwork box (TrimBox, or BleedBox with ~3 mm bleed), mirroring pdf-server artwork_box; server thumbnails are unreliable for covers cut from larger sheets.
- Save placed orders to the bookshelf by rebuilding the snapshot from the job's frozen production assets (merge directives + cover asset IDs) in order-engine; checkout cleans up cart drafts, and placed orders may only create, never revise.
- Treat perfect-bound cover PDFs as placed artwork: checkout must not size-normalise them, and production, bookshelf and order previews read the cover asset's original upload, so print and previews match what Cover Studio placed.

- Render folded leaflets in WebGL (FoldedLeaflet3D) from the physical hinge plan in src/lib/brochure/fold3d.ts with no classic CSS fallback (owner rejected it); true hinges avoid CSS depth hacks.
- Save guided perfect-bound bookshelf fronts once as `snapshot.cover_thumbnail_path` (browser-rendered JPEG, set via owner-checked `set_bookshelf_cover_thumbnail` RPC) and show it instead of rasterising the cover PDF; revisions rebuild the snapshot so the image regenerates. Display only.
- Never fetch() a `data:` URL to build an upload Blob — production CSP `connect-src` refuses it; decode base64 in memory (src/lib/dataUrlToBlob.ts) so uploads to S3 stay CSP-clean.
- Split delivery keeps one print run per job (tier price on full quantity) and stores one `order_consignments` row per destination, validated in order-engine (`consignments.ts`: every copy allocated once, fees sum to delivery); staff dispatch each via the `dispatch_order_consignment` RPC and the last one moves the order to dispatched through the normal status flow so customer emails stay in one place.
- Company address books are `customer_addresses` rows with `company_id`; RLS lets company members read and main contacts (`is_primary_contact`) manage them, while personal rows require `company_id IS NULL`.
- Serve the standalone Document Centre site (`marketing-site/`, built into `public/site-preview/`) directly on `document-centre.com` marketing paths via `documentCentreSite.ts` before `bootstrapApp.tsx`, isolating its CSS/router while keeping `/platform/site-preview`, `printshopsoftware.net`, `/t/*` and `*.document-centre.com`.
- Snap the marketing homepage one viewport per section only on screens ≥1001px wide and ≥600px tall (html.home-snap toggled by Home); phones scroll naturally, so long sections never trap users.

- Put staged marketing intro/closing backgrounds on full-width page-band/closing-band sections, retaining grid/copy classes on inner wraps; shared foundations.css prevents constrained backgrounds and preserves page-specific layouts.
- Send staged marketing enquiries straight to the shared submit-contact edge function via fetch with the publishable key (marketing-site/src/config.ts); one stored, spam-filtered pipeline serves both sites.
- Treat printshopsoftware.net as a platform host (tenantUrl.isPlatformHost, useTenantFromHost bail-out); never look it up as a tenant custom domain.
- Select public marketing name and logo through the shared presentation-only marketingBrand/MarketingLogo helpers by hostname; reuse existing pages so branding cannot change tenant routing, legal entity details or print-service staging.
- Serve public marketing media (logo, favicon) as Vite-bundled files from src/assets or public; Lovable Asset pointers 404 on Amplify custom domains.

- Keep public tenant plan defaults and display fallbacks in subscriptionPlans; Stripe sync and tenant checkout share _shared/subscription-pricing validation, replacing catalogue prices only and never repricing existing subscriptions.
- Keep public marketing guides as typed data in src/content/guides.ts rendered by /guides and /guides/:slug, with per-page meta via GuideMetadata; add each new slug to the software sitemaps only (see sitemap rule).
- Select the software GA4 destination in index.html only for the exact software apex/www hosts; use enhanced-measurement navigation there and preserve legacy tracking elsewhere, avoiding duplicate direct/GTM installs.

- Keep the shared static head brand-neutral and free of homepage canonicals; marketingSeo normalises software page URLs to its HTTPS apex while preserving other origins. Keep each brand's sitemap to its own pages (software owns pricing, try, guides) and advertise the text versions in robots.txt; live XML URLs return app HTML. Amplify serves one shared artifact, so client metadata is not server-rendered.

- Select public contact links through marketingBrand and fixed enquiry recipients through submit-contact/contact-site using exact origin hosts; preserve the authenticated platform sender and never accept recipient addresses from form input.

- Bridge PrintFloor only through printfloor-dispatch/-inbound/-settings with HMAC-signed JSON (contract: docs/printfloor-integration.md, keep it in step with the code); resolve stages solely via the pure `_shared/printfloor-rules` (shared with the browser) in the factory's own stage order, keep keys in Vault, and let factory updates move job status forward only up to `ready` — dispatch and customer emails stay in the normal status flow.
- Build PrintFloor section sheet facts and option details in the pure `floorJobShape`/`floorOptionDetails`, and send a stage option only when a rule names one the synced stage still has; never send page or sheet counts below 1 (the factory rejects them) and leave a wrap cover's page count empty so it counts as one sheet.
- Decide each job's PrintFloor hand-off in the pure `planForJob` (factory product code with the factory's own workflow sends no stages; otherwise mapped stages); platform admins grant per-shop availability through printfloor-settings and shops never write `printfloor_connections` directly, so the browser preview, the hand-off and access stay in step.
- Scope PrintFloor job visibility and send/preview through `printfloor_can_access_job` using the caller's authenticated client; check availability with the boolean-only `printfloor_job_enabled` RPC, so branch staff cannot read other branches or connection credentials.
- Manufacture missing bleed only in pdf-server imposition (`mirror_bleed.py`, vector reflection per edge) when the template has bleed and `auto_mirror_bleed` is on; never alter uploads or print-ready PDFs, since a cut sheet at its own size has no room for bleed.

- Audit original upload fonts before conversion, preserve the report in assets metadata, and share customer sign-off rules through order-engine/font-gate; freeze saved confirmations on placed jobs and require every final production PDF to pass font embedding checks, with explicit-map outlining only as fallback and no runtime font downloads.
- Offer clear acetate/PVC front sheets as a separate `front_sheet` finishing category and option, resolved via the pure orders/frontSheet helpers; a cover with its own clear front suppresses it so it is never charged or drawn twice.

- Share pack rules and pricing inputs; optimistic saves prevent tab conflicts.
- Order programmes via normal cart/checkout (cart `metadata.programme_id`); order-engine rebuilds consignments and packing. Quote from bookshelf snapshots; copy files on ordering.

- Treat the `production` membership as the external print partner: decide it via `_shared/psp-access` in the browser and order-engine and `user_is_production_only` in the database (restrictive policies on order commercials, money/cancel guard triggers); screens alone must never be the only barrier.
- Keep order and job stage lists (status-maps, order-engine maps, `rollup_order_status`, printfloor-rules, DB check constraints) in step when a stage is added; the roll-up shows the slowest item's stage.
