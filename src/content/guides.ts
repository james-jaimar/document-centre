/** Public, presentation-only guide content for the marketing site. */
export type GuideBlock =
  | { type: "p"; text: string }
  | { type: "h2"; text: string }
  | { type: "list"; items: string[] }
  | { type: "callout"; title: string; text: string };

export interface Guide {
  slug: string;
  title: string;
  description: string;
  eyebrow: string;
  readMinutes: number;
  published: string;
  keywords: string[];
  tryPrompt: string;
  body: GuideBlock[];
  sources: { label: string; url: string }[];
}

export const GUIDES: Guide[] = [
  {
    slug: "automated-preflight-file-checking",
    eyebrow: "Preflight",
    title: "Why File Checking Belongs at Upload, Not in Prepress",
    description:
      "How automated preflight at the moment of upload catches wrong sizes, missing bleed, low-resolution images and colour surprises before a job ever reaches your prepress desk.",
    readMinutes: 7,
    published: "2026-12-12",
    keywords: ["web to print preflight", "online PDF bleed check", "automated print file checking", "PDF preflight software"],
    tryPrompt: "Upload a PDF in the live demo and watch the size, bleed and colour checks run in seconds.",
    body: [
      { type: "p", text: "Every print shop knows the pattern. A customer emails a file at 16:40, the job is promised for the morning, and only when prepress opens it do you discover it is US Letter instead of A4, the images are 72 dpi screenshots and there is no bleed anywhere. Now somebody is on the phone, the deadline is slipping and the margin on the job has evaporated." },
      { type: "p", text: "The problem is not that bad files exist. It is when they are discovered. A file problem found in prepress costs operator time, customer goodwill and often a reprint. The same problem found at the moment of upload costs nothing, because the customer is still sitting in front of the screen and can fix it themselves." },
      { type: "h2", text: "What preflight actually means" },
      { type: "p", text: "Preflight is the prepress habit of inspecting a file before it goes to press: page size, bleed, image resolution, fonts and colour. Industry standards such as PDF/X (ISO 15930) exist precisely because a general-purpose PDF can contain things that are useless or dangerous in print, and PDF/X-4 requires, for example, that all fonts and images are embedded." },
      { type: "p", text: "Traditionally that inspection happens on a prepress operator's desk with desktop tools. Web-to-print moves it to the front door. Instead of a person opening every file, the system reads the file the moment it arrives and tells the customer, in plain language, what it found." },
      { type: "h2", text: "The checks that matter most" },
      { type: "list", items: [
        "Page size detection — reading the PDF's page boxes and matching them to the expected trim, including non-ISO sizes that are close to A4 or A5 but not quite.",
        "Box fallback — using the TrimBox where the designer set one, then the CropBox, then the MediaBox, so files from InDesign, Word and phone scanners are all measured sensibly.",
        "Bleed detection — checking whether artwork extends beyond the trim (typically 3 mm) so there are no white slivers after guillotining.",
        "Resolution checks — flagging raster images that will print soft or pixelated at their placed size.",
        "Colour detection — telling mono pages from colour pages, so a 200-page document with six colour charts is quoted correctly rather than as full colour.",
        "Format conversion — turning Word, images and other formats into PDF automatically, so the production line only ever handles one predictable format.",
      ] },
      { type: "h2", text: "Why the customer should see the result" },
      { type: "p", text: "Silent fixing is tempting, but it creates its own disputes. If the system quietly scales a Letter document to A4, the customer may later complain that their margins changed. Showing the finding — \"Your file is 216 × 279 mm; we will fit it to A4\" — turns a potential complaint into an informed choice. Transparency is what makes automation trustworthy." },
      { type: "callout", title: "The real saving", text: "A digital press job that has to be reprinted because of an undetected file problem typically costs the paper, the clicks, the finishing and the operator's time twice over. Catching a single bad job a month can be worth more than the software that caught it." },
      { type: "h2", text: "Where people still matter" },
      { type: "p", text: "Automated preflight does not replace your prepress expertise; it protects it. Operators stop spending their day on routine corrections and spend it on the jobs that genuinely need judgement: tricky spot colours, unusual stocks and customers who need advice. The routine 90 percent is handled at the counter, before the job is accepted." },
      { type: "h2", text: "How we approach it" },
      { type: "p", text: "Our storefronts run size, bleed, resolution and colour checks the moment a file is uploaded, convert non-PDF formats automatically, and show the customer exactly what was found before they add the job to their cart. By the time an order reaches your production queue, the file has already been checked against the product the customer chose." },
    ],
    sources: [
      { label: "ISO 15930-7:2010 — PDF/X-4 (International Organization for Standardization)", url: "https://www.iso.org/standard/55843.html" },
      { label: "What is PDF/X-4 — Prepressure", url: "https://www.prepressure.com/pdf/basics/pdfx-4" },
    ],
  },
  {
    slug: "wysiwyg-3d-print-preview",
    eyebrow: "Online proofing",
    title: "Ending \"That's Not What I Ordered\": Flipbooks and 3D Cover Previews",
    description:
      "Why flat 2D proofs still cause reprints, and how interactive flipbook and 3D previews let customers see the finished, folded and bound product before they pay.",
    readMinutes: 6,
    published: "2026-12-12",
    keywords: ["WYSIWYG web to print", "3D print preview software", "interactive flipbook proof", "online print proofing"],
    tryPrompt: "Open the demo, upload a booklet and flip through it page by page, then turn a cover in 3D.",
    body: [
      { type: "p", text: "Most print disputes are not about quality. The colours are right, the paper is right, the trimming is clean — and the customer still says it is wrong. The page they expected on the right is on the left. The tri-fold opens the wrong way. The spine text reads upside down on the shelf. The job was printed exactly as supplied; it simply was not what they imagined." },
      { type: "p", text: "These are imagination failures, and a flat PDF proof does very little to prevent them. A PDF shows pages one after another. It does not show which pages face each other, which panel greets you when a leaflet is closed, or how a cover wraps around a spine." },
      { type: "h2", text: "What \"what you see is what you get\" should mean in print" },
      { type: "p", text: "For a print shop, WYSIWYG is not about editing text in a browser. It is about showing the physical object the customer will receive. That means pages in reader spreads with the cover on its own, blank backs where a single-sided sheet has nothing printed, tabs and insert sheets where they will physically sit, and folds that behave like folds." },
      { type: "list", items: [
        "Flipbook previews — pages turn in true spreads, so odd and even pages land where the bound book will put them.",
        "Binding-aware layouts — a calendar or top-bound document flips from the top edge, not the side.",
        "Folded leaflet previews — tri-folds, Z-folds and gate folds open panel by panel along real hinge lines.",
        "3D cover previews — the full wrap shown on a book with the correct spine width, so spine text and back-cover copy can be checked before printing.",
        "Finishing cues — laminations, card stocks and print-to-edge treatments shown, so the customer understands what they are paying for.",
      ] },
      { type: "h2", text: "Why this reduces reprints" },
      { type: "p", text: "A customer who has flipped through their own booklet, opened their own leaflet and turned their own book in their hands on screen has effectively signed off a physical proof. When they press \"add to cart\", they are confirming what they saw rather than hoping for the best. That shifts responsibility to where it belongs and dramatically cuts the \"I thought it would…\" conversations." },
      { type: "callout", title: "Spine width is maths, not guesswork", text: "A perfect-bound spine is roughly the number of sheets multiplied by the paper's caliper, plus an allowance for glue. Show the customer a cover at the right spine width and their designer can place spine text correctly the first time." },
      { type: "h2", text: "It also sells" },
      { type: "p", text: "Previews are not only defensive. Seeing a report as a real, bound book is persuasive; customers upgrade to better stocks and finishes when they can see the difference. A good preview is the shop window your website never had." },
      { type: "h2", text: "How we approach it" },
      { type: "p", text: "Our storefronts generate spread-correct flipbooks from the customer's own pages, render folded leaflets along physical hinges in 3D, and show perfect-bound covers on a book with a spine calculated from the page count and paper. Previews are built from the same files that go to production, so what the customer approves is what you print." },
    ],
    sources: [
      { label: "Saddle stitch binding: what is creep? — Color Vision Printing", url: "https://www.colorvisionprinting.com/blog/saddle-stitch-binding-what-is-creep" },
    ],
  },
  {
    slug: "print-ready-pdf-bleed-crop-marks",
    eyebrow: "Print-ready output",
    title: "From Browser to Press: Print-Ready PDFs with Bleed and Crop Marks",
    description:
      "What makes a PDF genuinely press-ready — trim, bleed and media boxes, crop marks, embedded fonts and colour — and how web-to-print can produce it automatically.",
    readMinutes: 7,
    published: "2026-12-12",
    keywords: ["print-ready PDF", "bleed and crop marks", "TrimBox BleedBox", "CMYK PDF for print"],
    tryPrompt: "Place a demo order and see how the uploaded artwork becomes a trimmed, marked production file.",
    body: [
      { type: "p", text: "\"Print-ready\" is one of the most abused phrases in the industry. Customers say it about Word documents. Designers say it about files with no bleed. A truly print-ready PDF is a specific thing, and when a web-to-print system produces one automatically it removes hours of fiddly prepress work every week." },
      { type: "h2", text: "The boxes inside every PDF" },
      { type: "p", text: "A PDF page can carry several boxes that describe different areas of the same sheet. Understanding them is the foundation of reliable automated output." },
      { type: "list", items: [
        "MediaBox — the full physical sheet the file describes, including any space for marks.",
        "BleedBox — the trim size plus bleed; artwork should run to here.",
        "TrimBox — the finished size after cutting. This is the box that matters most for imposition and finishing.",
        "CropBox — what most viewers display; often equal to the MediaBox and not reliable for production.",
      ] },
      { type: "p", text: "When boxes are set correctly, every downstream tool — imposition, RIP and finishing — knows exactly where to cut. When they are missing, as they usually are in files from office software, the system has to infer them sensibly." },
      { type: "h2", text: "Bleed: the 3 mm that saves the job" },
      { type: "p", text: "Guillotines and trimmers are accurate, but not perfect. If background colour or images stop exactly at the trim line, any tiny shift leaves a white sliver on the edge. Bleed — artwork extended beyond the trim, commonly 3 mm — absorbs that tolerance. Files without bleed should either be printed with a white border by design or flagged before production." },
      { type: "h2", text: "Crop marks and waste margins" },
      { type: "p", text: "Crop marks are short lines placed outside the bleed area that show the operator where to cut. They must sit in the waste margin, never inside the artwork, and they must be aligned to the TrimBox rather than the edge of the sheet. Adding them after the page is composed, not before, keeps them outside the customer's artwork." },
      { type: "h2", text: "Colour, fonts and vectors" },
      { type: "p", text: "Standards such as PDF/X-4 require fonts and images to be embedded and allow colour-managed RGB, CMYK and spot data, which gives the RIP everything it needs. Good automation preserves vector text and graphics rather than flattening pages to images, so a business card's fine type stays crisp and file sizes stay sensible." },
      { type: "callout", title: "Consistency across mixed uploads", text: "A single book may combine pages with bleed and pages without. Rebuilding every page onto one consistent press sheet — exact trim, bleed capped or filled, waste margin and crop marks — means production receives one predictable file instead of a patchwork." },
      { type: "h2", text: "How we approach it" },
      { type: "p", text: "Our production output reads each page's trim and bleed, rebuilds pages onto a consistent sheet with the bleed the job needs, adds a waste margin and crop marks outside the artwork, and sets nested media, bleed and trim boxes so your RIP and finishing equipment know exactly where everything is. The customer's vector artwork is preserved rather than re-rasterised." },
    ],
    sources: [
      { label: "What is PDF/X-4 — Prepressure", url: "https://www.prepressure.com/pdf/basics/pdfx-4" },
      { label: "ISO 15930-7:2010 — PDF/X-4", url: "https://www.iso.org/standard/55843.html" },
    ],
  },
  {
    slug: "automated-imposition-print-shops",
    eyebrow: "Imposition",
    title: "Built-in Imposition: Taking the Repetitive Work Out of Prepress",
    description:
      "A practical guide to imposition for digital print shops — step-and-repeat, booklets, creep and press sheets — and what changes when imposed output comes straight from the order.",
    readMinutes: 7,
    published: "2026-12-12",
    keywords: ["automated imposition software", "booklet imposition", "step and repeat printing", "creep compensation"],
    tryPrompt: "Explore the demo to see how orders arrive with production files ready for your press.",
    body: [
      { type: "p", text: "Imposition is the art of arranging pages on a press sheet so that, once printed, folded and cut, everything ends up the right way up and in the right order. It is skilled work — and much of it is also highly repetitive. Laying out 21 business cards on an SRA3 sheet for the fortieth time this week is not a good use of an experienced operator." },
      { type: "h2", text: "The main imposition patterns" },
      { type: "list", items: [
        "Step-and-repeat — the same item placed many times on a sheet: business cards, labels, postcards and flyers.",
        "Booklet (saddle-stitch) imposition — pages paired so that, once sheets are nested and folded, they read in order. An 8-page booklet puts pages 8 and 1 side by side on the outside of the sheet.",
        "Perfect-bound book blocks — pages output in order, trimmed and marked consistently, ready for gathering and gluing.",
        "Work-and-turn and work-and-tumble — both sides of a job printed from one plate or one set of sheets, flipped along different edges.",
      ] },
      { type: "h2", text: "Creep: why booklet pages move" },
      { type: "p", text: "When sheets are nested for a saddle-stitched booklet, each sheet wraps around the ones inside it, so the inner pages push out further at the fore-edge. After trimming, their outer margins shrink and content near the edge can be cut off. Creep compensation shifts inner pages towards the spine — roughly one paper thickness per sheet wrapped around them. With 0.1 mm paper, the centre spread of a four-sheet booklet moves about 0.3 mm." },
      { type: "p", text: "Professional imposition tools such as Kodak Preps and Adobe InDesign's booklet feature handle this, and it matters more as page counts and paper weights increase. Perfect binding behaves differently: creep is limited to the inner pages of each individual section." },
      { type: "h2", text: "Where imposition time really goes" },
      { type: "p", text: "In many shops the imposition itself is quick; the time goes on everything around it: opening the customer's file, checking its size, fixing missing bleed, working out the page count, deciding the layout and exporting. When the order arrives with a checked file, a known trim, a known quantity and a known product, most of those decisions are already made." },
      { type: "callout", title: "Keep the operator in control", text: "Automated imposition should produce the routine jobs and leave the unusual ones — special stocks, odd sizes, spot colours — to the people who know your press. The goal is fewer clicks on ordinary work, not a black box." },
      { type: "h2", text: "How we approach it" },
      { type: "p", text: "Every order arrives with a checked, print-ready production PDF built from the product the customer chose, and imposed output is available as an option for shops that want press sheets straight from the order. Your team keeps full control over how and when jobs are printed." },
    ],
    sources: [
      { label: "Creep in saddle stitching explained — Metre2", url: "https://www.metre2.co.uk/guide-creep-in-saddle-stitching-explained.html" },
      { label: "Shingling page images for creep compensation — Kodak Preps documentation", url: "https://workflowhelp.kodak.com/display/PREPS10/Shingling+the+page+images+for+creep+compensation" },
      { label: "Adjust creep in booklets — Adobe InDesign", url: "https://helpx.adobe.com/indesign/desktop/print/print-booklets/adjust-creep-settings-in-booklets.html" },
    ],
  },
  {
    slug: "multi-branch-web-to-print",
    eyebrow: "Multi-branch",
    title: "Running Multi-Location Print: Branches, Corporate Accounts and Split Deliveries",
    description:
      "How print groups and franchises keep pricing, products and customers consistent across branches — and serve corporate clients with credit accounts, address books and split deliveries.",
    readMinutes: 6,
    published: "2026-12-12",
    keywords: ["multi-branch web to print", "B2B print portal", "corporate print ordering", "print franchise software"],
    tryPrompt: "See how a branded storefront looks to customers, then talk to us about connecting your branches.",
    body: [
      { type: "p", text: "A single print shop can run on spreadsheets, email and a good memory. Three branches cannot. Prices drift between locations, the same customer is set up twice with different terms, and head office has no clear view of what is being produced where. Corporate clients notice too: they want one way to order, wherever their offices are." },
      { type: "h2", text: "What changes when you add branches" },
      { type: "list", items: [
        "Pricing — a group rate card with room for branch-specific prices where local costs genuinely differ.",
        "Products — a shared catalogue, with branches able to offer or hide products based on their equipment.",
        "Routing — orders landing at the branch that will produce them, not in a shared inbox.",
        "Customers — one customer record, so terms, history and artwork follow the customer between branches.",
        "Oversight — head office seeing activity across every location in one place.",
      ] },
      { type: "h2", text: "Corporate accounts done properly" },
      { type: "p", text: "Business customers are where print groups earn steady, repeat revenue, and they expect more than a checkout page. They want credit terms, approval before spend, saved company addresses and the ability to reorder last quarter's brochure without hunting for the file." },
      { type: "list", items: [
        "Credit facilities — set at group level with branch overrides where needed.",
        "Company address books — shared delivery addresses that main contacts can manage.",
        "Split deliveries — one print run, priced on the full quantity, delivered to several offices with each consignment tracked separately.",
        "Saved products — approved documents kept on a shelf so staff can reorder the exact same specification.",
      ] },
      { type: "callout", title: "One print run, many destinations", text: "Splitting delivery should never split pricing. Printing 1,000 brochures once and delivering them to five offices keeps the customer on the 1,000-copy price tier, while each parcel is dispatched and tracked on its own." },
      { type: "h2", text: "Consistency is the brand" },
      { type: "p", text: "For a print group, consistency is the product. A customer who gets the same price, the same quality and the same experience at every branch trusts the group as a whole. Systems that enforce that consistency let each branch manager focus on service rather than admin." },
      { type: "h2", text: "How we approach it" },
      { type: "p", text: "Our Multi-Branch plan includes central administration across up to three branches, branch-specific products and pricing, branch-based order routing and shared customer accounts. Corporate customers get credit accounts, company address books, split deliveries and a shelf of saved products for repeat orders." },
    ],
    sources: [],
  },
];

export function getGuide(slug: string | undefined) {
  return GUIDES.find((g) => g.slug === slug);
}
