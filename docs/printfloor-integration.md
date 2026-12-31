# PrintShop Software → PrintFloor bridge: build instructions for PrintFloor

Paste this whole document into the PrintFloor project. It describes exactly what
PrintShop Software (the storefront/order system) already sends and accepts, and
what PrintFloor has to build to receive orders and report progress back.

The PrintShop side is built and deployed. Nothing below needs changing there.

---

## 1. How the two systems talk

```text
PrintShop Software                               PrintFloor
──────────────────                               ──────────
job approved for production
  └─ POST  type:"order"   ───────────────────►   printshop-bridge  (NEW edge function)
                                                   creates production job + stage instances
  ◄─────────────────────  { ok, floor_job_id, reference }

settings screen
  └─ POST  type:"ping"    ───────────────────►   printshop-bridge  → { ok: true }
  └─ POST  type:"stages"  ───────────────────►   printshop-bridge  → { stages: [...] }

                                                 operator starts / finishes a stage
printfloor-inbound  ◄───────────────────────   POST type:"stage_event"
printfloor-inbound  ◄───────────────────────   POST type:"job_event"
printfloor-inbound  ◄───────────────────────   POST type:"files"   (fresh PDF links)
```

- One PrintFloor installation serves one print shop. Each shop has one
  **connection** on the PrintShop side, identified by a `connection_id` (UUID).
- Every request in both directions is a JSON `POST`, signed with one shared key.

### PrintFloor secrets to add

| Secret | Value |
| --- | --- |
| `PRINTSHOP_BRIDGE_KEY` | The shared key. PrintShop Software generates it and shows it once (64 hex characters). |
| `PRINTSHOP_CONNECTION_ID` | The connection UUID shown beside the key. |
| `PRINTSHOP_CALLBACK_URL` | `https://lcvdhtaqoumyokjqaqfw.supabase.co/functions/v1/printfloor-inbound` |

The address PrintShop Software needs from PrintFloor is the full URL of the new
function: `https://<printfloor-project>.supabase.co/functions/v1/printshop-bridge`.

---

## 2. Request signing (both directions, identical)

Headers on every request:

| Header | Value |
| --- | --- |
| `X-Bridge-Connection` | the connection UUID |
| `X-Bridge-Timestamp` | Unix time in **seconds**, as a string |
| `X-Bridge-Signature` | lowercase hex of `HMAC-SHA256(key, "<timestamp>.<raw request body>")` |

Rules for the receiver:

1. Read the body as **raw text** first; verify against those exact bytes, then `JSON.parse`.
2. Reject (401) if `X-Bridge-Connection` is not the expected connection id.
3. Reject (401) if the timestamp is more than 300 seconds from now.
4. Compare signatures in constant time.

Check your implementation against this fixed example:

```text
key        = key
timestamp  = 1700000000
body       = {"type":"ping"}
signature  = 46a119fdf6af5bf2655d44ee1d0061fa579e4862ff491b452e97495d9cd86783
```

Reference implementation (Deno):

```ts
async function signBody(secret: string, timestamp: string, body: string) {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}.${body}`));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
```

---

## 3. What PrintFloor must build

### 3.1 Database changes

Add to `production_jobs`:

| Column | Type | Purpose |
| --- | --- | --- |
| `source_system` | text, nullable | `'printshopsoftware'` for bridged jobs |
| `source_job_id` | text, nullable, **unique** | PrintShop job UUID — the idempotency key |
| `source_order_number` | text, nullable | e.g. `INV-01005` |
| `source_payload` | jsonb, nullable | the full order payload as received |
| `source_files` | jsonb, nullable | last known file links (they expire) |

Add `printshop_outbox` (for reliable progress reporting):

| Column | Type |
| --- | --- |
| `id` | uuid PK (this is the `event_id` sent to PrintShop) |
| `job_id` | uuid → production_jobs |
| `payload` | jsonb |
| `status` | text: `pending` / `sent` / `failed` |
| `attempts` | int |
| `last_error` | text |
| `created_at`, `sent_at` | timestamptz |

RLS on, service-role only.

### 3.2 Edge function `printshop-bridge` (`verify_jwt = false`, signature-verified)

Handles three `type` values.

#### `type: "ping"`

Request: `{ "type": "ping", "version": 1, "connection_id": "…" }`
Response `200`: `{ "ok": true }`

#### `type: "stages"`

Returns the factory's stage list so the print shop can map products to stages.
Read from `production_stages` joined to `stage_groups`.

Response `200`:

```json
{
  "stages": [
    {
      "id": "<production_stages.id>",
      "name": "Printing - HP 12000",
      "group": "Printing",
      "order_index": 30,
      "supports_parts": true,
      "is_active": true
    }
  ]
}
```

- `id` must be the stable `production_stages.id` (max 100 chars). It comes back in every order.
- `order_index` is important: **PrintShop Software sequences a job's stages by this
  number**, so it must reflect the real running order of the factory (DTP/Proof
  first, Packaging/Dispatch last). Return all stages, max 500.

#### `type: "order"`

One request per job (an order with three line items arrives as three requests).

```json
{
  "type": "order",
  "version": 1,
  "connection_id": "…",
  "sent_at": "2026-12-14T12:00:00.000Z",
  "source": {
    "system": "printshopsoftware",
    "tenant_id": "…", "tenant_name": "Acme Print",
    "order_id": "…", "order_number": "INV-01005",
    "job_id": "…", "job_number": "INV-01005-1"
  },
  "customer": { "name": "…", "company": "…", "email": "…", "po_number": "…" },
  "job": {
    "name": "Annual report",
    "product_name": "Perfect Bound Books",
    "product_slug": "perfect-bound",
    "sku": "PB-A5-100",
    "quantity": 100,
    "unit_label": "books",
    "urgency": "normal",
    "due_date": "2026-12-20",
    "turnaround": "3-5 working days",
    "ordered_at": "2026-12-14T11:58:00Z",
    "notes": "customer note", "internal_notes": "staff note",
    "page_count": 128, "page_width_mm": 210, "page_height_mm": 297,
    "print_colour": "full_colour", "print_sides": "duplex",
    "sections": [
      { "section_type": "front_cover", "label": "Front Cover", "is_color": true, "is_duplex": true,
        "paper_stock": null, "paper_weight_gsm": null }
    ],
    "options": [
      { "name": "Cover Lamination", "value": "Matt Lamination", "code": "lam-matt",
        "group": "lamination", "details": { "catalog_code": "lam-matt" } },
      { "name": "Paper Stock", "value": "130gsm Gloss", "code": "130gsm-gloss",
        "group": "130gsm", "details": { "weight_gsm": 130, "finish": "gloss" } }
    ]
  },
  "delivery": {
    "method": "delivery",
    "address": { "contact_name": "…", "company_name": "…", "phone": "…", "line1": "…", "line2": "…",
                 "suburb": "…", "city": "…", "province": "…", "postal_code": "…", "country": "ZA",
                 "instructions": "…" },
    "consignments": [ { "sequence_no": 1, "reference": "A", "city": "…", "allocations": {}, "method_label": "…" } ]
  },
  "files_ready": true,
  "files": [
    { "kind": "print_ready", "part": "whole", "file_name": "….pdf", "n_up": null,
      "url": "https://…signed…", "expires_in_seconds": 3600 },
    { "kind": "imposed", "part": "text", "file_name": "….pdf", "n_up": 2, "url": "…", "expires_in_seconds": 3600 },
    { "kind": "job_ticket", "part": "whole", "file_name": "….pdf", "n_up": null, "url": "…", "expires_in_seconds": 3600 }
  ],
  "stages": [
    { "sequence": 1, "stage_id": "<production_stages.id>", "stage_name": "DTP", "group": "Prepress", "part": "whole", "quantity": 100 },
    { "sequence": 2, "stage_id": "…", "stage_name": "Printing - 7900", "group": "Printing", "part": "cover", "quantity": 100 },
    { "sequence": 3, "stage_id": "…", "stage_name": "Printing - HP 12000", "group": "Printing", "part": "text", "quantity": 100 },
    { "sequence": 4, "stage_id": "…", "stage_name": "Perfect Binding", "group": "Binding", "part": "whole", "quantity": 100 }
  ],
  "callbacks": { "url": "https://lcvdhtaqoumyokjqaqfw.supabase.co/functions/v1/printfloor-inbound" }
}
```

Field notes:

- `stages` is the **complete, ordered workflow** for this job. PrintFloor should not
  apply a category template on top; create exactly these stage instances.
- `part` is `whole`, `cover` or `text`. `cover`/`text` only appear when the job has
  a separately produced cover. Map to `job_stage_instances.part_assignment`
  (`cover` / `text` / `both`) the way the existing multi-part importer does.
- `quantity` is copies of the finished item, not sheets.
- Any field may be null; `files` may be empty when `files_ready` is `false`
  (the print-ready PDF is assembled a few moments after approval — see `files` below).
- `files[].url` links are short-lived. Never store them as permanent links.

What to do on receipt:

1. Verify the signature. Validate the body (Zod). `400` with field errors if invalid.
2. **Idempotency:** look up `production_jobs.source_job_id = source.job_id`.
   - Found and no stage has started → replace its details and stage instances (a re-send after a fix).
   - Found and work has started → update details only (due date, notes, files); do **not** rebuild stages.
   - Not found → create.
3. Create the `production_jobs` row. Suggested mapping:

   | production_jobs | from |
   | --- | --- |
   | `wo_no` | `source.job_number` (already unique per job) |
   | `so_no` / `reference` | `source.order_number` / `customer.po_number` |
   | `customer`, `contact`, `contact_email` | `customer.company` or `customer.name`, `customer.name`, `customer.email` |
   | `qty` | `job.quantity` |
   | `due_date` | `job.due_date` |
   | `specification` | `job.product_name` + readable option list |
   | `size` | `page_width_mm × page_height_mm` |
   | `status` | the normal "new job" status the importers use |
   | `has_custom_workflow` | `true` |
   | `is_expedited` | `job.urgency` is `high` or `urgent` |
   | `paper_specifications`, `finishing_specifications`, `printing_specifications`, `delivery_specifications` | derived from `job.options`, `job.sections`, `delivery` |
   | `user_id` | **required by the table** — use a dedicated "PrintShop bridge" system user |
   | `source_*` | as in 3.1 |

4. Create stage instances, in `stages[].sequence` order, for `stages[].stage_id`.
   The existing `initialize_custom_job_stages(p_job_id, p_job_table_name, p_stage_ids, p_stage_orders)`
   creates them; it does not set parts or quantities, so follow it with an update of
   `part_assignment` and `quantity` per instance (or write a dedicated service-only
   function that does all three atomically — preferred).
   - Unknown `stage_id` → respond `422 { "ok": false, "error": "Unknown stage: <name>" }` and create nothing.
5. Do everything for one job in **one transaction** (a service-only database function),
   so a failure never leaves a job without stages.
6. Run the normal post-import steps the Excel importers run (due-date calculation,
   scheduling eligibility). Proof stages: PrintShop only sends jobs whose proof is
   already approved, so a mapped Proof stage can be created as already completed if
   that suits the floor — decide this in PrintFloor.
7. Respond `200`:

   ```json
   { "ok": true, "floor_job_id": "<production_jobs.id>", "reference": "<wo_no>" }
   ```

   Any non-2xx or `ok: false` is shown to the print shop's staff as a failed hand-off
   using the `error` string, so make `error` a plain sentence.
   PrintShop retries twice on network errors and 5xx, never on 4xx.

### 3.3 Reporting progress back (PrintFloor → PrintShop)

`POST` to `PRINTSHOP_CALLBACK_URL`, signed as in section 2.

#### `stage_event` — whenever a bridged job's stage changes

```json
{
  "type": "stage_event",
  "event_id": "<printshop_outbox.id>",
  "source_job_id": "<production_jobs.source_job_id>",
  "stage_id": "<production_stages.id>",
  "stage_name": "Printing - HP 12000",
  "part": "text",
  "status": "started",
  "occurred_at": "2026-12-15T08:30:00Z",
  "note": "optional, max 1000 chars"
}
```

`status`: `started` | `completed` | `held` | `resumed` | `skipped`.
`part`: `whole` | `cover` | `text` (omit for whole). For per-part runs recorded in
`stage_part_executions`, send one event per part.

#### `job_event` — whole-job changes

```json
{
  "type": "job_event",
  "event_id": "<printshop_outbox.id>",
  "source_job_id": "…",
  "status": "completed",
  "occurred_at": "2026-12-16T14:00:00Z",
  "tracking": { "carrier": "The Courier Guy", "number": "TCG123456" },
  "note": "optional"
}
```

`status`: `completed` (all stages done) | `on_hold` | `released` | `cancelled` | `shipped`.
`tracking` only with `shipped`.

Responses: `200 { "ok": true, "job_status": "…" }`; a repeated `event_id` returns
`200 { "ok": true, "duplicate": true }`. `401` bad signature, `404` unknown job,
`409` link switched off, `400` invalid body.

How to emit them reliably:

- Add database triggers on `job_stage_instances` (status changes) and
  `stage_part_executions` (per-part start/finish) that insert a `printshop_outbox`
  row **only when the job has `source_system = 'printshopsoftware'`**.
- A small edge function drains the outbox: sign, POST, mark `sent`; on failure keep
  `pending`, increase `attempts`, retry later (e.g. alongside the existing overnight
  scheduler plus an immediate kick). Use the outbox row id as `event_id` so retries
  are safe.
- Status mapping from PrintFloor: `pending`/`scheduled` → nothing; `active` → `started`;
  `completed` → `completed`; `on_hold` → `held`; back to `active` from hold → `resumed`;
  `skipped` → `skipped`.
- Send `job_event: completed` when the last stage instance completes, and
  `job_event: shipped` from the existing shipping/dispatch completion.

#### `files` — fresh download links at any time

```json
{ "type": "files", "source_job_id": "…" }
```

Response: `{ "ok": true, "files_ready": true, "files": [ …same shape as in the order… ] }`.

Use this whenever an operator opens a bridged job's PDFs (the links in the original
order expire, and the print-ready file may not have existed yet when the order
arrived). If `files_ready` is `false`, show "files still being prepared".

### 3.4 What PrintShop Software does with these events

So PrintFloor knows what to expect on the other side:

- Every event is written to the order's internal timeline (staff only).
- The print shop chooses, per stage, which job status a stage's start or completion
  sets (`repro`, `in_production`, `sent_to_print`, `finishing`, `qa`, `ready`). `job_event: completed` sets `ready`.
- Statuses only ever move forward and never past `ready`. **Dispatch, tracking
  emails and customer notifications stay with the print shop's staff in PrintShop
  Software for now**; `shipped` and its tracking number are recorded on the timeline only.
- `on_hold`, `released` and `cancelled` are recorded for staff and change nothing automatically.

### 3.5 UI in PrintFloor (small)

- Settings page for the bridge: shows whether the three secrets are set, the
  function URL to copy into PrintShop Software, last order received, outbox backlog.
- A "PrintShop" badge and order number on bridged jobs; a "Get files" action that
  calls `files`.

---

## 4. Test checklist for PrintFloor

1. Signature example in section 2 produces the documented value.
2. `ping` with a bad signature → 401; with a good one → `{ ok: true }`.
3. `stages` returns every active stage with a sensible `order_index`.
4. `order` creates one job with exactly the stage instances sent, parts and quantities set.
5. The same `order` sent twice creates one job.
6. An `order` with an unknown `stage_id` creates nothing and returns 422 with a clear `error`.
7. Starting and completing a stage on a bridged job queues exactly one event each;
   a non-bridged job queues none.
8. An event that fails to send is retried and arrives once.


## 5. Product codes and factory presets (added 15 Dec 2026)

PrintFloor already matches a product preset from `job.sku`, then `job.product_slug`, then `job.product_name`
(SKU code, "other systems' product codes", or preset name) and applies the preset's own workflow **only when the
order arrives without `stages`**. PrintShop Software now uses both routes, per product:

| Shop setting for the product | What is sent | What PrintFloor does |
|---|---|---|
| Factory product code + "Use the factory's workflow" | `job.sku` = the code, `stages: []` | Applies the matching preset's stages; refuses the order (422) if no preset matches |
| Factory product code, factory workflow off | `job.sku` + mapped `stages` | Uses the stages as sent; the preset supplies sheet maths and the category |
| No code | mapped `stages`, `job.sku: null` | Uses the stages as sent (slug/name may still match a preset) |
| No code and no matching rule | nothing is sent | — (the hand-off is marked "not sent") |

The success response's optional `preset` (name) and `stages` (`[{ name, part, quantity }]`) are stored on this side
and shown on the order when the factory workflow was used, so staff see the stages the factory applied.

Option rules here can match a chosen value exactly or by part of it (`value_match`: `exact` | `contains`).

### Who can use it
The system area (platform admins) makes PrintFloor available per print shop (`printfloor_connections.is_available`).
Until then the shop's owners cannot see or change the settings and nothing is sent. Removing availability also
switches the link off.

Active staff (including branch managers and production operators) can view hand-offs and send jobs only for
their order branch or assigned production branch; tenant-wide staff and platform admins retain their wider access.
The browser checks `printfloor_job_enabled(job_id)` rather than reading connection details. Both dispatch reads
and authenticated send/preview use `printfloor_can_access_job(job_id)` with the caller's identity. These deliberately
authenticated SECURITY DEFINER checks return booleans only, use a fixed search path and no dynamic SQL, and
exclude anonymous callers. Connection credentials and setup remain owner/admin-only; system availability stays platform-only.

### Suggested PrintFloor addition (not built yet)
A signed `type: "presets"` call returning `{ presets: [{ code, name }] }` would let this side offer the factory's
product codes in a list instead of typing them.

## 6. Stage options, sheet facts and factory warnings (added 15 Dec 2026)

Follows PrintFloor's "Stage Options & Auto-Trimming" update. All of it is live on the PrintShop side.

### Stage sync
`type: "stages"` may return `speed_unit` and `specifications: [{ id, name, speed_per_hour, setup_minutes, speed_unit }]`
per stage (max 200 each). They are stored per print shop on `printfloor_stages` and replaced on every sync; a stage
sent without them is stored with none.

### Rules
A rule may name one of its stage's options (`printfloor_stage_rules.specification_id`). When two matching rules add
the same stage for the same part, the one naming an option wins. An option the factory has since removed is not
sent, so PrintFloor's own resolver decides.

### What the order now carries
- `stages[].specification_id` — only when a rule chose an option that still exists.
- `job.page_count` — all pages of the job's documents (never below 1; otherwise `null`).
- `job.n_up` — the smallest n-up of the job's imposed files, `null` before imposition.
- `job.sections[]` — `section_type`, `label`, `page_count`, `page_range_start`, `page_range_end`, `is_color`,
  `is_duplex`, `lamination`, `paper_stock`, `paper_weight_gsm`, `n_up`. `page_count` comes from the section's page
  range or its own document; `n_up` from the imposed file for that part (cover vs inside pages).
- A perfect-bound wrap cover is sent as its own section `{ "section_type": "cover", "page_count": null, ... }`.
  `page_count` is deliberately `null`: PrintFloor's sheet maths counts a cover with no page count as **one sheet per
  copy**, whereas `page_count: 4` with `is_duplex: false` would be counted as four sheets.
- `job.options[].details` — the product's own option data plus, where missing, `finish` (`gloss` | `matt` |
  `soft_touch`) and `both_sides` read from a lamination option's wording, `bleed` for a print-to-edge option, and
  `scope: "covers"` for an option named for the cover.

### Trimming
PrintShop sends no trimming rule of its own for n-up or bleed work; PrintFloor adds its configured trimming step.

### Response
`warnings: string[]` is stored on `printfloor_dispatches.warnings` and shown on the job. The returned
`stages: [{ name, part, quantity, specification, added_by_factory }]` replaces the stored stage list for the job in
every mode, so staff see the option the factory settled on and any step it added. `part: "both"` is read as the
whole job.

### Note for PrintFloor
`pickSpecification` reads finish words from any option that shares a word with the stage's options, so a paper
option such as "130gsm Gloss" can vote "gloss" for a laminating stage. An explicit `specification_id` avoids it;
ignoring options whose name is paper/stock would fix it at the source.
