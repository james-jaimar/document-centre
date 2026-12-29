# Phase 2 — Internal company bookshelf and approval ordering

## Goal
Give organisations a private, approved document library that their teams can order from, with company administrators controlling spending and payment. Keep the public online bookstore for later, after the internal library has been running successfully.

Approval covers **everything a standard team member orders** when enabled for their company: shared books, personal saved books, new uploads, reorders, orders from quotes and Build a Pack programmes. It is not limited to company bookshelf items.

## Current position
Personal snapshots, company memberships and shared addresses exist; bookshelf screens and ordering still select by individual owner.

Preparatory fields/access rules are inactive: **no shared books, companies enabled or pending approvals**. Phase 2 screens/ordering are not implemented. Gateway holds expire after 24 hours and cannot serve as approval requests.

## The customer experience

### 1. A private company bookshelf
Retain the current covers, categories and search, with two separate views:
- **My bookshelf** — personal work, visible only to its owner.
- **Company bookshelf** — approved titles, labelled with company and revision.

Administrators can add, update, organise and archive shared titles. Members can preview, choose quantities/destinations and order, but cannot alter artwork, paper, cover or binding. Enforce locked selections on the order service, not just in the screen.

Sharing creates an independent company copy; private drafts never become shared automatically. Updating artwork changes future orders only, not placed orders or frozen approval requests.

### 2. Company setup
Reuse shop-admin company setup: link people, mark administrators/main contacts, confirm an active administrator with email, add approved delivery addresses, then enable **Team orders need approval** for that company. Its administrators manage the bookshelf and approval inbox in their customer portal.

Keep the switch off for existing companies; never automatically share private books. Self-service invitations can follow later.

### 3. Checkout becomes an approval request
Members see printing, packing, delivery and VAT. Use the company billing identity and approved company delivery addresses; PO and cost centre stay optional.

Replace payment choices with **Send for approval**. Freeze files, quantities, packing, delivery, references and price. Take no payment, charge no credit account and send nothing to production. Confirmation and Orders say **Sent for company approval** and explain the next step.

### 4. An administrator's approval inbox
Add **Company approvals** to the customer portal. Lists cover waiting, approved/awaiting payment, declined and completed requests. Show requester, date, reference, required date, total including VAT, document previews, quantities, packing and every destination.

- **Approve & pay** confirms the frozen request, then offers existing online payment or EFT against a pro forma.
- **Decline** requires a reason. The member copies/amends it and sends a new request.

Administrators cannot silently change a frozen request. With multiple administrators, the first valid decision wins.

### 5. Approval and payment are separate
```text
Member completes checkout
          |
          v
Awaiting company approval  ---> Declined (reason shown)
          |
     Administrator approves
          |
          v
Approved — awaiting payment
          |
     Card payment confirmed OR EFT received and recorded
          |
          v
Normal paid order, proof/production, dispatch and tracking
```

Approval does not mean money has been received. Choosing EFT does not mean paid. Company-library purchasing is upfront payment, not a 30-day credit account. Company administrators can place their own orders without requesting another administrator's approval, but still pay upfront when this company workflow is enabled.

Only active company administrators approve or pay. Recheck approval at submission; members cannot bypass it via quotes, reorders, reopened carts or direct payment calls.

### 6. Email and audit trail
Notify active company administrators of new requests using the shop's existing email system and a sign-in-required review link. Notify requesters of approval/decline, including the reason. Send pro forma/banking instructions after approval and normal invoices after payment.

Record requester, company, frozen revisions, administrator decision and timestamps. The inbox remains authoritative if email fails: show a warning and retry rather than claiming delivery. No unsigned email approval/payment links.

## Build a Pack and quotes
Company books appear alongside personal books in the programme selector, clearly labelled. Verify their revisions and locked print selections when pricing, quoting, restoring and freezing. Keep combined-quantity prices, packing charges and per-location fees; company programmes use approved company addresses.

**Save as quote** remains a quotation, not spending approval. Ordering it still needs company approval. If a changed/removed source invalidates it, require a fresh quote instead of substituting another version or price. Preserve ordinary personal programmes.

## Implementation order
1. Company permissions, independent copies, locked member ordering and the two bookshelf views; update quote, programme and file paths too.
2. Per-company setup switch, billing/address checks and Send for approval with frozen requests.
3. Company approval inbox, atomic decisions, requester status and emails.
4. Administrator payment, pro forma/EFT and confirmed-payment production safeguards across every path.
5. Signed-in member/admin/outsider tests, then pilot with one agreed Document Centre company; all others unchanged.
6. Publish help and articles only after the full pilot journey is verified.

## Technical details
- Use existing tenant/company memberships, never editable profile metadata. Verify company, tenant, app and branch together; handle multiple branch memberships consistently.
- Finish `bookshelf_items.company_id` mutations and file access alongside read permissions. No broad tenant-wide library visibility.
- Add a company approval record linked to the frozen order/request: company, requester, status, decision actor, reason and timestamps. Service-only atomic decision functions prevent double approvals; never trust client approval flags.
- Use a dedicated awaiting-company-approval state, not cart/draft or `pending_payment`. Update status displays, staff visibility, cleanup and notifications together; pending requests must survive both draft cleanup and gateway expiry.
- Protect the parent order **and jobs, pricing, adjustments, delivery rows and files** while waiting. Enforce approval/payer checks on direct payment requests, EFT activation and webhooks too.
- Do not reuse broad `can_view_all_orders` for company admins. Exact-company access must cover orders, jobs, addresses, invoices and signed file links. Keep requester ownership and record payer/decision-maker separately.
- Approval must not set production “approved”, charge credit or trigger print-ready/supplier/PrintFloor hand-off. Require confirmed full payment on automatic and manual production paths.
- Commit requests and frozen writes atomically; failures/retries must not leave partial orders or duplicates.
- Reuse existing pricing, tax, PDF preparation, invoice and fulfilment systems. Preserve immutable placed jobs and ordinary checkout.

## Acceptance checks
- Personal books stay private; another company or tenant cannot read them or shared company titles.
- Members can order but cannot change shared titles/specifications; administrators can manage them.
- Every member ordering path requires approval when enabled, including mixed carts, quotes, reorders and company Build a Pack. Company/metadata tampering cannot bypass it.
- Missing administrator or approved address gives a setup error, not a stuck request.
- Waiting requests survive cleanup and never enter production/dispatch. Concurrent decisions, retries and payment callbacks are idempotent.
- Declined requests cannot be paid or revived. Removed memberships block new actions without losing history.
- Administrators see only their company's approval orders/files; members cannot self-approve, pay or read others' drafts.
- Exercise paid card, failed/retried card, approved EFT and recorded receipt. Approval/choosing EFT never starts production; no duplicate charges or jobs.
- Verify changed bookshelf revisions, quote validity, split delivery and immutable request prices/files.
- Existing personal customers and companies with approval off retain current behaviour; laptop/phone layouts explain every next step.

## Help and article content after verification
1. **How your company bookshelf works** — flagship article covering approved documents, team ordering, approval and upfront payment.
2. **Order manuals from your company bookshelf** — member guide with quantities, approved addresses, references and tracking a request.
3. **Manage your company's approved documents** — administrator guide to sharing, revisions, archived titles and personal-versus-company books.
4. **Approve team print orders and pay by EFT or card** — approval inbox, decline reasons, pro forma and payment confirmation.
5. **Build training packs from your company bookshelf** — shared documents, programme quantities, destinations, quotes and approval.

Add contextual help, update Document Libraries and Build a Pack guides, and add article metadata, cross-links and sitemap entries. Use tested screenshots; do not advertise the bookstore as live.

## Deferred
Public bookstore, retail markups, publisher payouts, public/shareable titles, budgets, multi-level approval thresholds, self-service team invitations, delivery waves and saved pack templates. These are separate later improvements, not part of this Phase 2 launch.
