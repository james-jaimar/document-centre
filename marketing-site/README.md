# Document Centre marketing site

Local React + TypeScript + Vite marketing concept. Uses the existing Document Centre logo, locally bundled Manrope/Sora fonts and two existing brand/product images. No Supabase connection or credentials are required.

The refined edition adds `DocumentStudio.tsx` and `refinement.css`: an interactive mixed-file builder illustration, tactile document artwork, revised typography and editorial sections. It now describes owner-confirmed Word, PowerPoint, PDF and image ingestion, multi-file composition, section colour choices and tabs. The studio is an illustration of capabilities, not a replica or screenshot of the production UI.

The expanded catalogue adds `DocumentCatalogue.tsx`: 16 buyer-facing document types, category filters and synonym search, separate from finish selection. Two Pexels supporting photographs and one generated product render are included. See `IMAGE-DIRECTION.md` for source credits, licences, shortlist and the render prompt.

## Run

```sh
npm install
npm run dev
```

Production check: `npm run build`. Preview the build with `npm run preview`.

## Integration into Lovable

Copy `src/` and `public/assets/` into the existing React application, adapting the router to its existing route tree rather than adding a second BrowserRouter. Dependencies: react-router-dom and lucide-react. Use `src/config.ts` to replace every demo-engine destination with verified production routes. The marketing site does not replace the configurator, authentication, checkout or Supabase schema.

Public routes: /, /printing, /training-manual-printing, /workbook-printing, /wire-bound-printing, /saddle-stitch-printing, /perfect-bound-printing, /document-library, /document-stores, /training-providers, /how-it-works, /resources, /file-preparation, /binding-guide, /delivery, /contact, /for-print-businesses. Internal review route: /launch-plan.

## Current boundaries

- All print calls to action explicitly open the existing DEMO in a new tab. Set production destinations before publishing.
- The library/store illustration changes audience, selected document and quantity. It creates no orders and deliberately uses no invented prices.
- Store onboarding, lead capture, company approval/payment and split payments are not implemented in this marketing layer.
- Perfect binding uses a discussion path until production availability is confirmed.
- Delivery promises and store capabilities are qualified pending operational confirmation.
- No testimonials, invented customer logos or fabricated performance statistics.
- Contact page offers useful existing paths and setup questions, with no pretend form submission.
- `index.html` is noindex. Keep that until canonical URLs, prerendering/SSR, sitemap and launch copy are configured.
- Legal links point to demo legal pages and need replacement.

See `HANDOVER.md` for the graphic/video brief and launch checklist, also available at `/launch-plan` in the site.

## Actual software workflow update — 28 November 2026

Supersedes earlier simulated-builder and library descriptions. The homepage proof panel now uses screenshots from the real configurator and bookshelf. The library page separates a personal bookshelf from configured Company Libraries and the proposed commercial Bookshop. How it works now covers five stages, including saving for repeat ordering, and explains first-upload preparation. Perfect-bound product copy describes Cover Studio and the calculated spine.

The dedicated /for-print-businesses page now explains document assembly, section settings, binding/tab options, product-specific previews, Cover Studio, animated leaflet folding and repeat-order documents. It has software demo CTAs rather than the generic consumer-print CTA. Printer branding, pricing, data handling, production integration and commercial terms remain setup matters, not implied guarantees.

See INTERFACE-CAPTURES.md for screenshot provenance, inspection scope and replacement artwork. The next valuable recordings are Cover Studio (interior → calculated spine → 3D cover) and leaflet folding; a clean save-to-bookshelf-to-order clip should follow the thumbnail fix. Existing Bookshop payment and multi-address qualifications remain.
