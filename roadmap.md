## Document Centre communications refresh (31 Dec 2026)
- [x] Unify printing-shop orders, accounts, company notices, quotes and enquiry replies without changing sending rules or other shop branding; eleven email services deployed.
- [x] Add three editable Document Centre marketing templates with accurate printing, bookshelf and company guidance; stored live, no campaigns started or emails sent.
- [x] Six email previews checked at desktop/phone widths; 39 email/company/contact tests passed, build clean, independent review clean.
- [ ] Check a real order email and company invitation in Outlook/Gmail, and review the sender postal address before a marketing send; waits on James’s inbox and signed-in account.

## Document Centre Microsoft mailbox (31 Dec 2026)
- [x] Allow the platform sender for the real Document Centre tenant only; isolated live trigger tests passed for platform/tenant/branch permissions, forbidden tenants and activation. Existing mailboxes unchanged; independent review clean.
- [ ] Connect and test the separate tenant Microsoft account; waits on James signing in to Microsoft from tenant email settings.

## Feature walkthrough videos (30 Dec 2026)
- [x] Place the four supplied recordings in matching homepage previews, guides and perfect-bound product page; exact upload hashes and inline playback verified on desktop/phone through real site navigation. Staged site rebuilt; live Amplify deployment remains external.

## Honest cover previews (30 Dec 2026)
- [x] Square book artwork corners and add compact CMYK converters for Cover Studio; all three pickers and square wraps/bookshelf covers checked with sample data on desktop/phone, 415 tests passed. Signed-in owner screen awaits Amplify deployment; existing print conversion unchanged.

## Presentation right-hand starts (30 Dec 2026)
- [x] Restore the presentation section choice; keep live/saved previews and print instructions aligned, verify the 35+18 page case and preserve other families. Order service deployed; signed-in confirmation waits on the owner.

## Self-service company setup (30 Dec 2026)
- [x] Customer company creation, invitation acceptance and team management with confirmed-email and last-administrator safeguards.
- [x] Customer screens and account/company bookshelf entry points; desktop/mobile checked with simulated service responses.
- [x] 396 app tests, seven company-service tests and transactional permission checks passed; independent review finding fixed; company-account and order-engine deployed.
- [ ] Real signed-in pilot and invitation delivery confirmation; waits on customer accounts and inbox.

## Company bookshelf Phase 2 (29 Dec 2026)
- [x] Confirm scope: internal company library first; public bookstore later; approval for all standard team-member orders when enabled per company.
- [x] Inspect current company memberships, shared address books, personal bookshelf, order placement and held-payment behaviour.
- [x] Add inactive preparatory company bookshelf access and approval safeguard fields; no company enabled and no book shared.
- [x] Prepare the complete Phase 2 design for approval, including company library, approval/payment workflow, rollout checks and help/article content after launch.
- [x] Check inactive safeguards: eight temporary SQL assertions passed; 44 existing bookshelf/programme tests passed; independent review found no critical/high issues.
- [x] Prepare company bookshelf, member/admin approval screens and payment/production safeguards, kept off for every company.
- [x] Verify 383 app tests and 17 order-service tests; prototype browser checks passed for admin/member views.
- [ ] Release blocker: repair the historical 20261229211854 migration’s live-data-dependent test block through supported migration-history tooling; current tools cannot amend a successful generated migration. Do not edit generated migration files manually.
- [ ] Signed-in pilot: verify sharing, member checkout, approval/rejection, emails, pro forma/EFT and paid production with a real company; user-managed authentication prevents agent sign-in. No company enabled.
- [ ] Publish the drafted flagship article and four help guides after the pilot; keep draft content unlinked until then.

## Month-to-month terms and 12-month price hold (2026-12-21)
- [x] Every subscription records the price it started on and holds it for 12 months from its first payment; later catalogue changes do not touch it
- [x] Platform subscription lists show the held price and date, flag the last 60 days and offer "Move to today's price" once the hold has ended
- [x] Customer wording: pricing page note and FAQ, sign-up disclosure, branch billing screen, Terms of Service
- [ ] Change the amount actually charged at the payment provider on each anniversary (manual today; PayFast switch waits on the South African company)
- [ ] Update legal entity details to Jaimar Developments (Pty) Ltd and its divisions; waits on the owner's registered company details

## Onboarding fee (2026-12-21)
- [x] Per-region one-off onboarding fee in Platform → Pricing Regions (R2,500 / £125 / $150 / €125 / A$200 / C$200)
- [x] Pricing page: fee under each plan price, onboarding card, FAQ; homepage no longer says "No setup fees"; code fallbacks match the owner's new monthly prices
- [ ] Charge the fee at checkout (currently invoiced separately); waits on the owner asking for it

## PrintFloor connection (2026-12-14)
- [x] Branch staff access fix: job-scoped visibility/send checks, connection setup remains private; 26 tests passed, live permission assertions passed for INV-01011 and forbidden jobs, preview card/send checked with simulated responses, services redeployed. Actual signed-in screen and real hand-off await the owner after Amplify deployment.
- [x] This side: connection, factory stage list, mapping rules, hand-off log; automatic hand-off when a job is approved for production; signed status updates and fresh file links back (7 mapping/status tests + 4 signing tests passed; unsigned and signed-out calls refused on the deployed services)
- [x] Full build instructions for PrintFloor written (docs/printfloor-integration.md, copy in Files)
- [x] Receiving side built in the PrintFloor project (signed ping, stage list, orders, presets); confirmed by reading that project
- [x] Screens here (2026-12-15): system-area PrintFloor page (per-shop availability + setup), shop Settings → Factory (address, key, test, stage fetch, status choices, stage rules, factory product codes, real-job check), PrintFloor card with send/resend on each job; 11 rule tests + 2 screen tests passed, services redeployed and refuse signed-out calls
- [x] Factory product codes: per product, send the code only (factory preset workflow) or code plus mapped stages; option rules can match part of a value
- [ ] Signed-in check of the new screens; external Supabase sign-in unavailable here
- [x] PrintFloor's stage-options update (2026-12-15): stage options stored on fetch, rules can name an option, orders carry section pages/colour/sides/n-up and option details, factory warnings and factory-added steps shown on the job; 20 tests passed, services redeployed
- [ ] Offer PrintFloor's product codes in a list (its signed `presets` call now exists) instead of typing them
- [ ] First real end-to-end hand-off and status round trip; waits on the owner sending INV-01011 after Amplify deployment and PrintFloor reporting stage progress back
- [ ] Later, if needed: a factory per branch (owner chose one factory per shop for now); PrintFloor status column on the Production Queue; automatic later retry of failed hand-offs

## PrintShop Software contact and bot protection (2026-12-12)
- [x] Check updated Cloudflare token and add approved software apex/www to existing Turnstile widget, retaining all existing domains
- [x] Update software contact links and fixed enquiry recipient; preserve Document Centre and existing authenticated sender
- [x] Ten contact/host tests passed, browser contact links verified, deployed submit-contact and checked live Cloudflare widget shows normal human check instead of connection error
- [ ] Confirm receipt of a human-verified test enquiry at info@printshopsoftware.net; waits on manual Cloudflare challenge and inbox confirmation. New public email links wait on Amplify deployment

## PrintShop Software search setup (2026-12-12)
- [x] Connect the second Google account and confirm sc-domain:printshopsoftware.net is returned with siteOwner access
- [x] Preserve the Document Centre sitemap and add a dedicated software-domain sitemap with all public guides
- [x] Remove misleading static Document Centre canonical links; update public-page canonicals on navigation and normalise software www to apex
- [x] Verify 24 tests, canonical/title/schema navigation on software apex/www and Document Centre, sitemap contents and crawler exclusions
- [x] Add Google-supported plain-text software sitemap because the live XML address returns app HTML; preserve the original Document Centre sitemap
- [ ] Confirm the next Amplify deployment serves sitemap-printshopsoftware.txt and submit it via the verified second Google account; waits on external deployment

## PrintShop Software Analytics (2026-12-12)
- [x] Isolate the supplied software GA4 property on printshopsoftware.net and www; preserve Document Centre and tenant tracking
- [x] Prevent duplicate manual software page views; 16 tests and three host browser journeys passed without sending test visits to Google
- [x] Owner confirmed Google Analytics is working after deployment; GTM remains intentionally separate from the direct Analytics tag.

## Two-tier SaaS pricing (2026-12-12)
- [x] Replace Starter with Core as the default and remove Starter from the tenant catalogue without changing live subscriptions
- [x] Set Core / Multi-Branch monthly prices to R3,995 / R6,995; £179 / £319; $229 / $399; €209 / €369; A$349 / A$599
- [x] Add Canada-specific Core / Multi-Branch monthly prices at C$319 / C$559, including public display, tests and future Stripe sync
- [x] Update pricing cards, comparison, admin choices and checkout defaults; six currencies, seven widths (320–2880px), contact/demo navigation, 13 frontend tests and five Stripe-matching tests verified
- [ ] Run the platform-admin Stripe sync after deployment so checkout uses newly created monthly prices; signed-in external-Supabase checks are unavailable here

## Public SaaS buying guide (2026-12-12)
- [x] Add a clear guided-onboarding journey, storefront choices and practical buyer FAQs to the existing landing page
- [x] Connect navigation and calls to action to the new sections and the real demo/contact flows
- [x] Verify mouse/keyboard FAQs, same-page and cross-page anchors, demo/contact journeys, six branding tests, and 320/390/768/1440/2880px layouts with no overflow, broken images or page errors

## Demo storefront layout (2026-12-11)
- [x] Align the opening image/text with the catalogue’s bounded width and keep gutters consistent on wide screens
- [x] Keep laptop/tablet navigation reachable and protect phone header spacing
- [x] Verified the real demo storefront at 12 widths from 320–2880px: matching opening/catalogue edges, no sideways overflow or broken visible images; menu → Shop succeeded, no page errors, and four storefront regression tests passed

## PrintShop Software branding (2026-12-07)
- [x] Upload supplied logo and matching tab icon; apply host-specific public-page name, logo and metadata without changing Document Centre, tenant identities, contact addresses or legal entity details
- [x] Seven host-selection/tenant-isolation tests passed; click-through homepage → pricing → contact → terms verified for both domains at 1056×755 and 390×844, with loaded logos, no page errors and no horizontal overflow
- [x] Serve the logo and tab icon as bundled project files after the CDN preview-proxy path 404ed on Amplify; six branding tests passed and both files verified over the dev server

## Website rework — ordered chunks (2026-12-04)
- [x] Chunk 1: full-width bands, snap/anchor fixes, reachable training note, compact closing and guide spacing; checked at 1107×755, 1440×900 and 390×844, no broken images or horizontal overflow
- Chunk 2 (scheduled after chunk 1 review): redesign every existing page's offer, imagery, hierarchy and layout
- [x] Chunk 3: build “What else do we print?” with supporting products and unlisted-product enquiry

## Staged website preview (2026-12-03)
- [x] Allow the same-origin admin iframe and make its document independent of hosting rewrites
- [x] Add a platform-admin direct-link fallback; browser-check static pages, embedded navigation and deep-link routing
- [ ] Confirm the signed-in admin preview and live Amplify headers after deployment; blocked by user-managed authentication and external deployment

## Rotatable print previews (2026-11-30)
- [x] Unlock canvas rotation and zoom with a reset control and all-angle framing
- [x] Add shared business-card/flyer front-and-back 3D view alongside the flat preview, including fullscreen
- [x] Check sample PDF artwork/trim, rotation, front/back, reset, fullscreen and flat switching at 974×674 and 390×844; ten preview regression tests passed
- [ ] Verify customer signed-in builder and real-device smoothness; blocked by user-managed authentication and sandbox software rendering

## Multi-address delivery (2026-11-29)
- [x] Company address manager: shared company addresses in My Account → Addresses (main contacts edit, all members use)
- [x] Checkout split: allocate each line's copies across saved addresses, per-address delivery quote, blocked until every copy is placed
- [x] Consignment records per destination, checked server-side (6 frontend + 5 server tests passed; order-engine deployed)
- [x] Admin/supplier dispatch: delivery note DN-<order>-A/B per address, carrier + tracking, order auto-dispatched when all are sent
- [x] Customer order page: per-address tracking cards
- [x] Customer confirmed a split order placed successfully (order 1010), with 10/15 copies at the two destinations

## Perfect-bound body press sheet (2026-11-26)
- [x] Inside pages: one sheet size with kept bleed, white bleed for plain files, crop marks
- [ ] Redeploy print server and re-assemble INV-01008 (needs GitHub/Cloud Run deploy)

## Perfect-bound cover crop marks (2026-11-26)
- [x] Add outer press margin and crop marks to guided/designer cover PDFs, preserving 3 mm bleed and stamping Media/Crop/Trim/Bleed boxes; invalidate old assembly caches
- [x] Verify guided/designer boxes and eight crop marks (20 cover tests + 4 body tests passed); Ghostscript render confirms visible marks outside bleed; read template/preview, production downloads/retry, automatic trigger/proxy/resolver and imposition paths
- [ ] Verify deployed order → cover output; blocked by external Cloud Run deployment and unavailable user-managed authentication

## Perfect-bound chapter starts and manual inserts (2026-11-26)
- [x] Share a physical body-page plan across preview, spine and frozen PDF instructions; default chapters to right-hand starts
- [x] Add coloured sheets and single blank pages to the existing drawer without tabs; preserve choices on cart/bookshelf copies and deploy order-engine
- [x] Verify 151-page chapter alignment and the actual worker directive loop with real PDFs; 43 frontend and 22 Python tests passed, isolated desktop/mobile drawer controls checked, preview builds clean
- [ ] Verify signed-in order → deployed Cloud Run output; blocked by external print-server redeployment and unavailable user-managed authentication

## Paper and finishing price-break controls (2026-11-25)
- [x] Add the shared tier editor beside saved paper-size prices and each finishing price, preserving master/tenant/branch scope and ZAR defaults
- [x] Check scoped editor wiring and ZAR defaults with six integration tests; eight existing pricing tests passed and preview builds clean
- [ ] Verify saving and reopening tiers on the signed-in pricing screen; blocked by external unmanaged authentication

## Placed perfect-bound books (2026-11-26)
- [x] Limit bookshelf thumbnail copies to first/selected cover pages, preserve full independent PDFs; 15 regression tests passed and order-engine deployed
- [x] Bypass the body-document size advisory for Cover Studio uploads so preparation and previews chain immediately
- [x] Add a customer order-preview toggle between the frozen 3D cover and inside pages
- [x] Save placed-order jobs to the bookshelf from frozen production assets, including after draft cleanup
- [x] Render the saved perfect-bound front cover on the bookshelf and run regression checks (22 tests passed; order-engine deployed)
- [ ] Signed-in save from INV-01007 and shelf view; blocked by external unmanaged authentication

## Perfect bound books (2026-11-23)
- [x] Set the admin-owned perfect-binding charge to 7.50 per book (printing, paper and lamination excluded)
- [x] Admin min/max body page setting per product (40-page default for perfect bound); block add-to-cart outside limits
- [x] Perfect Bound product preset in the catalogue; existing family options seeded without changing page limits
- [x] Consistent perfect-bound detection including perf-bound and binding metadata
- [x] Body-only Files step with automatic assignment, body-page counting and configurable limits
- [x] Cover Studio guided path: front + back upload, spine colour, spine title/author
- [x] Cover Studio pro path: wrap size guidance, downloadable cover template, single wrap upload
- [x] Implement separate vector cover-wrap production output; four compositor tests passed
- [x] Desktop/mobile 3D cover controls checked; 38 frontend/helper tests and four edge-function tests passed; order-engine deployed
- [ ] Configure full-wrap printing + cover-stock prices and enable chosen sizes/stocks; blocked on print-shop pricing choices
- [ ] Verify deployed Cloud Run wrap output and enable perfect-bound production; blocked on external GitHub/Cloud Run deployment
- [ ] Verify real signed-in upload → cover → cart → placed order → production PDFs; external unmanaged authentication prevents a session here

## Architectural bookshelf (2026-11-23)
- [x] Group saved products into product-category shelves with upright covers and subtle shelf rails
- [x] Add enabled-only customer header/account/dashboard links and a direct link after saving
- [x] Verify desktop/mobile shelf browsing, thumbnail display, search, category filtering and review navigation using isolated fixtures; 17 regression tests passed
- [ ] Verify the real signed-in customer's shelf and restored order end-to-end; blocked by external unmanaged authentication

## Optional customer bookshelf (2026-11-22)
- [x] Add a disabled-by-default per-tenant switch; confirmed zero tenants enabled
- [x] Save configured PDF products and independent thumbnails to a private named bookshelf with SKU and retained revisions
- [x] Browse, rename, remove, and restore copies for current-price review or artwork revision using existing order flows
- [x] Verify safeguards: 19 frontend/helper tests and four order-engine tests passed; preview builds clean; order-engine deployed
- [ ] Signed-in save → revise → review → cart verification blocked by external unmanaged Supabase authentication


## Invoice / pro forma documents (2026-09-03)
- [x] Customer VAT + account number on the invoice metadata strip (currently the seller's)
- [x] Editable pro forma / invoice Terms & Conditions in Tenant Settings > Documents
- [x] Re-render stored PDF when document settings (terms/footer/titles) change, not only totals

## Tenant Communications (2026-09-07)
- [ ] Tenant-scoped templates, campaigns, triggers, history (owner/admin only)
- [ ] Audience: business accounts + individual customers
- [ ] Per-campaign link type: activation page or one-time sign-in
- [ ] Send from tenant's own email account
- [ ] Unsubscribe handling: token link, suppression list, send-time filtering

## Resend for tenant email (2026-09-07)
- [x] Resend mailbox per tenant (own API key in vault, domain verification check)
- [x] Mail worker sends via Resend when the tenant's mailbox uses it
- [x] Campaigns send as Resend broadcasts with hosted unsubscribe
- [x] Webhook folds opens/clicks/bounces/complaints/unsubscribes into history + suppression
- [ ] Live run: verify domain in Resend, connect Impress Print, test send, dry run, small broadcast

## The 2027 Edition second campaign (2026-09-17)
- [x] Finalise the advanced email template and remove the unresolved custom pixel
- [x] Add a previous-campaign recipient audience with suppression reapplied
- [x] Preserve safe campaign attribution across storefront navigation and activation completion
- [x] Prepare the eligible follow-up campaign without sending

## Original-density watermarks (2026-10-22)
- [x] Add opt-in original-density checkbox and production-review note
- [x] Preserve the choice in saved artwork and flag it in the admin proof
- [x] Verify density rules and checkbox behaviour (8 tests passed; authenticated tenant end-to-end check unavailable)

## Cart-edit artwork storage (2026-10-26)
- [x] Remap uploaded, template, photo and canvas artwork to cloned documents; stop edits on failed copies or saves
- [x] Include template uploads in Customer Files with original file extensions
- [x] Run regression tests (18 passed) and confirm preview build; authenticated live checks unavailable with external unmanaged Supabase

## Invoice send tracking (2026-10-27)
- [x] Record confirmed invoice/pro forma sends in the order timeline; rolled-back database regression passed
- [x] Show send state, last recipient/time and resend control on document icons
- [x] Twelve invoice/payment tests passed; deployed function rejects invalid input without sending mail; package download issue resolved
- [ ] Authenticated customer-send UI verification unavailable with external unmanaged Supabase

## Finishing, tickets and placed-order artwork (2026-10-29)
- [x] Preserve custom finishing selections in new snapshots and show legacy selections in job details
- [x] Include finishing, PO, company and schedule details in job-ticket renderer; three Python tests passed
- [x] Add controlled customer/staff artwork updates with retained originals, timeline audit and stale-output invalidation; seven frontend and two Deno tests passed
- [x] Preview builds clean and sign-in page loads without runtime errors
- [ ] Live customer/staff revision verification blocked by external unmanaged authentication; photo/canvas layout replacement not supported
- [ ] Regenerate CAL-26023 ticket after Cloud Run deployment; deployed renderer and GitHub/Amplify sync not verifiable here

## Automatic landscape-page direction
- [x] Turn landscape pages counterclockwise in orientation normalisation and atomic resize fallback; retain presentation and manual rotation behaviour
- [x] Correct existing-rotation box mapping, no-box dimensions and temporary-page removal; 22 rendered PDF/resize/number-format checks passed
- [ ] Verify a new mixed-orientation bound-document upload after GCP deployment (needs deployed worker and signed-in access); previously prepared PDFs are not rewritten

## Automatic mirror bleed
- [x] Print server mirrors missing bleed at imposition, only for templates with bleed
- [x] Template setting and production-panel note
- [ ] Confirm on a real job after the next print-server deployment (needs the Cloud Run build to finish)
- [ ] Owner decision: replace the older "scale up" bleed used for print-to-edge products at the print-ready step

## Font checks and the extended library
- [x] Inventory bundled Microsoft fonts and add extended open font coverage to the image
- [x] Audit original PDF and Office fonts; embed approved replacements, outline only when needed, reject unknown fonts
- [x] Customer notice/sign-off and file/cart/server gates; freeze the saved confirmation on placed jobs
- [x] Passed 36 Python font/bleed checks, 27 frontend regression tests, browser confirmation/withdrawal check, and incremental review; order-engine deployed and rejects unsigned callers
- [ ] Verify a real Office upload and print file after the GCP/Amplify deployment (needs deployed services and signed-in access)
- [x] Owner confirmed the existing proprietary fonts' GCP/server and embedding licences

## INV-01012 production fixes
- [x] Guided unbled covers: mirror from the outer cut edges, preserve spine and real bleed, invalidate cached wraps; 100 PDF tests and four subtests passed, rendered A4/front and two-panel edge checks passed
- [ ] Verify INV-01012 regenerated cover after Cloud Run deployment; requires the deployed worker and signed-in assembly
- [x] Imposed sheets no longer fail the font check: marks-only overlays carry no font (n-up, sheet, booklet, body marks); 4 checks passed
- [x] Cover wrap mirrors bleed where placed artwork stops short of the edge near the cut line; picked colours go through Fogra39 (neutrals black-only); 7 rendered checks passed
- [x] Production panel: Open shows the PDF in a new tab, Download saves it; 3 checks passed
- [ ] Re-impose and re-assemble INV-01012 after the print-server deployment (needs the Cloud Run build and signed-in access)
- [x] Inspect the owner's downloaded INV-01012 cover: front clips about 2.2 mm short of the bleed boundary; reproduce and fix the extra source CropBox clipping, with a rendered regression check

## Document Centre → PrintShop Software search move (2026-12-28)
- [x] Document Centre sitemap lists only its own pages (home, contact, privacy, terms); software pages and guides live only in the software sitemap
- [x] Crawler rules now keep cart, checkout, order and sign-in pages out of search on every shop address; Document Centre gets a plain-text sitemap
- [ ] Permanent redirects for /pricing, /try, /guides and each guide from document-centre.com to printshopsoftware.net; waits on the owner adding the Cloudflare rule (Amplify cannot limit a path redirect to one domain)
- [ ] Submit sitemap-document-centre.txt in Search Console after the next Amplify deployment; waits on the owner

## Document Centre main shop (2026-12-28)
- [x] Created the Document Centre shop (`document-centre`, branch `main`) as a ZAR-only copy of the demo: catalogue, prices, price breaks, product switches and settings match the demo row for row; shop page loads
- [x] james@jaimar.dev made Owner of the Document Centre shop and its single branch, with access to all orders
- [x] Website's Start printing, Upload your files, Sign in, bookshelf, what-else-we-print and legal links now open the Document Centre shop in the same tab; the "for print businesses" pages keep using the Print Shop Software demo
- [ ] Payment connection, real bank details and company details; waits on the owner
- [ ] Artwork design templates and shop pictures need their own file copies (not copied; pictures still use the demo's files)

## Build a Pack (28 Dec 2026)
- [x] Customer experience refresh: welcoming programme cards, guided workspace and live pack summary; 13 tests passed and shared workspace checked on desktop/phone with illustrative data; real signed-in flow remains under the Stage 1 release check
- [x] Save the full programme plan and owner decisions to memory: four admin-priced packing options; no size-only forced quote gate
- [x] Stage 1 foundation: saved programmes, pack recipes, copy roll-up, delivery allocations and admin packing-price controls
- [x] Stage 1 paperwork: submitted programme reference, frozen specification summary, production / kitting / per-location checking sheets
- [ ] Stage 1 signed-in end-to-end check; order service deployed 29 Dec 2026 and Build a Pack enabled for Document Centre (set-up fees blank); waits on the owner's own signed-in test programme
- [x] Stage 2 built (29 Dec 2026): Order now (programme → cart → checkout with per-location delivery, packing lines, optional PO) and Save as quote (quote with packing and delivery, reorderable as the same programme); customer summary replaces printer paperwork; packing listed on invoices; order service and invoice service deployed; 18 programme tests pass
- [ ] Stage 2 signed-in end-to-end check by the owner: order one programme by EFT and save one as a quote; confirm delivery prices per location, the pro forma/invoice lines and the dispatch panel per location
- [ ] Stage 2 follow-up: show each location's pack breakdown on the order's dispatch panel (today it is on the programme's packing lists in admin); tune product weights and delivery rates with the owner
- [ ] Stage 3 repeated cohorts, saved templates and CSV allocations; follows Stage 2 approval

## Perfect-bound laptop experience (2026-12-29)
- [x] Open Cover Studio by default, retain Paper & Printing navigation, and add separate-cover guidance without changing print specifications or pricing
- [x] Fit the perfect-bound workspace to available laptop height with independently scrolling settings and visible ordering controls; 20 regression tests passed, real cover controls checked with sample data at 1043×676, 1366×768, 1280×1800 and phone width
- [x] Compact the left-hand panel: inline reference field, slim cover guidance, combined quantity/price and side-by-side Add to Cart / Save to Bookshelf; 36 related tests passed, with 328px settings height and 104px ordering bar at 1043×676 in the browser harness
- [ ] Confirm the owner's saved book in the signed-in builder after Amplify deployment; user-managed authentication prevents access here

## Configure-screen laptop layout (2026-12-29)
- [x] Extend the compact settings, quantity/price bar and side-by-side actions to presentations and all standard product configure screens
- [x] Verify shared frame, presentation preview panel and ordering controls with sample settings at 1043×677, 1366×768, 1280×1800 and 390×844; 27 regression tests passed
- [ ] Confirm the owner’s saved presentation after Amplify deployment; user-managed authentication prevents access here

## Company printing page and guides (2026-12-31)
- [x] `/company-printing` page and five company guides (setup, company bookshelf, team ordering, approval and payment, addresses and split deliveries), linked from the homepage, libraries, Bookshop, training and footer; site paths and sitemap updated; checked on desktop and phone widths
- [ ] Owner to supply real company bookshelf, company page and approval-request screen grabs; the page currently shows the personal bookshelf captures

## Customer account pages restyle (2026-12-31)
- [x] Calm centred frame for orders, bookshelf, quotes, company and account pages; shop, builders, cart, checkout and Build a Pack unchanged
- [x] My Orders as a searchable, filterable table (compact rows on phones); drafts and templates as tidy lists
- [x] Order page: slim top bar with Pay now / Reorder / Save as template / Manage menu, three columns (summary, items, messages), aligned spec rows with a full-specification toggle
- [x] Quotes, quote page, Company & team, Company approvals, My Account and Bookshelf headers brought to the same look; checked with sample orders at 1440, 1043 and 390 px
- [ ] Owner to confirm with his own signed-in orders after the Amplify deploy; sign-in is not possible from here
- [x] Owner confirmed the customer order layout. Cart and Checkout refresh requested separately.

## Cart and Checkout refinement (31 Dec 2026)
- [x] Match the calm customer frame, refine cart items and summary, and tighten checkout sections without changing purchasing rules.
- [x] Sample cart → checkout → delivery/collection → cart and consent checked at 1280×1800, 972×677 and 390×844, with no overflow or page errors; 440 tests passed and build clean.
- [ ] Confirm real cart covers and a real payment after Amplify deployment; waits on the owner’s signed-in account.

## Official PSP access (31 Dec 2026)
- [x] Save the chosen partner workflow: full production and shipping, no invoices, hold only (no cancelling).
- [x] Add Repro and Finishing to database stages and automatic job roll-up; secure invoice/payment records.
- [x] Print partner login: lands on orders, sees Order Manager and Production Queue only; prices, invoices, payments, cancel, quantities and customer sign-in hidden and refused by the order service and database.
- [x] Stage buttons, filters, production queue and factory mapping updated; order, invoice and factory services deployed; 446 tests pass.
- [x] Checked with a sample print-partner session and a sample owner session in the browser; stage roll-up dry-run on a real order (undone).
- [ ] Real print-partner sign-in check after Amplify deploys; waits on the owner (sign-in is not possible from here).
- [ ] Order totals stored on the order itself are hidden on screen but not sealed at data level for a technical print partner; offer a sealed view if the owner wants it.
- [ ] Invite the chosen PSP; waits on owner supplying their email and choosing the partner.


## PSP message isolation (31 Dec 2026)
- [x] Print partners write internal notes to Document Centre only; customer conversations and their attachments are blocked by access rules and the attachment service.
- [x] Clearly label PSP notes, remove customer-message choices and unread alerts for PSPs, retain delivery contacts and owner customer messaging.
- [x] Block direct new-message emails, deploy order-engine and send-order-email; 448 frontend tests and 20 order-engine tests pass, clean build and independent access review.
- [x] Verify PSP note sending, customer-message hiding and owner conversation/PSP labels in the browser with sample sessions.
- [ ] Confirm the real PSP/owner message exchange after Amplify deployment; waits on the owner's signed-in check (user-managed sign-in unavailable here).
