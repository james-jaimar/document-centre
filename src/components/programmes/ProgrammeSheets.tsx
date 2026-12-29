import { format } from "date-fns";
import { formatPrice } from "@/lib/formatCurrency";
import { PACKING_OPTIONS, packingListRef, type ProgrammeSnapshot } from "@/lib/programmes/rules";

/** One stylesheet for the on-screen sheets and the printed copy, so they always match. */
export const SHEET_CSS = `
.programme-sheet{font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#111;line-height:1.45}
.programme-sheet section{padding:20px 0;border-top:1px solid #d4d4d4;page-break-after:always;break-after:page}
.programme-sheet section:last-child{page-break-after:auto;break-after:auto}
.programme-sheet h2{font-size:18px;margin:0 0 2px;font-weight:700}
.programme-sheet h3{font-size:14px;margin:14px 0 4px;font-weight:700}
.programme-sheet .meta{color:#555;margin:0 0 10px}
.programme-sheet table{width:100%;border-collapse:collapse;margin:6px 0 10px}
.programme-sheet th,.programme-sheet td{border:1px solid #bbb;padding:5px 7px;text-align:left;vertical-align:top}
.programme-sheet th{background:#f1f1f1;font-size:12px}
.programme-sheet .num{text-align:right;white-space:nowrap}
.programme-sheet .tick{width:54px}
.programme-sheet .warn{font-weight:700}
.programme-sheet .sign{margin-top:16px;display:flex;gap:32px;flex-wrap:wrap}
.programme-sheet .sign span{flex:1;min-width:160px;border-top:1px solid #111;padding-top:4px}
@media print{@page{margin:14mm}}
`;

const packingLabel = (key: string) => PACKING_OPTIONS.find((o) => o.key === key)?.label ?? key;
const day = (value: string | null | undefined) => { try { return value ? format(new Date(value), "dd MMM yyyy") : ""; } catch { return value ?? ""; } };
const docName = (s: ProgrammeSnapshot, id: string) => s.documents.find((d) => d.id === id)?.name ?? "Removed document";

function Heading({ title, s, number, extra }: { title: string; s: ProgrammeSnapshot; number: string; extra?: string }) {
  return <><h2>{title}</h2><p className="meta">{number} · {s.name}{s.reference ? ` · Ref ${s.reference}` : ""}{s.needed_by ? ` · Needed by ${day(s.needed_by)}` : ""}{extra ? ` · ${extra}` : ""}<br />Customer: {s.customer.name || s.customer.email}{s.customer.name && s.customer.email ? ` (${s.customer.email})` : ""}{s.customer.phone ? ` · ${s.customer.phone}` : ""}</p></>;
}

/** What to print: one line per unique document at its combined copy count. */
export function ProductionSummary({ s, number }: { s: ProgrammeSnapshot; number: string }) {
  return <section>
    <Heading title="Production summary" s={s} number={number} extra={`${s.roll.totals.items} printed items · ${s.roll.totals.packs} packs`} />
    <table><thead><tr><th>Document</th><th>Product and specification</th><th className="num">Pages</th><th className="num">In packs</th><th className="num">Loose</th><th className="num">Print</th><th className="tick">Printed</th></tr></thead>
      <tbody>{s.documents.map((d) => <tr key={d.id}>
        <td><strong>{d.name}</strong>{d.sku ? <><br />{d.sku}</> : null}<br />Saved version {d.revision}</td>
        <td>{d.product_name}{d.specs.length ? <><br />{d.specs.join(" · ")}</> : null}</td>
        <td className="num">{d.page_count}</td><td className="num">{d.from_packs}</td><td className="num">{d.loose}</td><td className="num"><strong>{d.total}</strong></td><td /></tr>)}
        <tr><td colSpan={5}><strong>Total printed items</strong></td><td className="num"><strong>{s.roll.totals.items}</strong></td><td /></tr></tbody></table>
  </section>;
}

/** How to assemble each pack type, and how many to make. */
export function KittingSheets({ s, number }: { s: ProgrammeSnapshot; number: string }) {
  return <>{s.plan.packs.map((p) => {
    const roll = s.roll.packs.find((r) => r.id === p.id);
    return <section key={p.id}>
      <Heading title={`Kitting sheet — ${p.name}`} s={s} number={number} />
      <p><strong>Make {p.quantity}</strong> · {packingLabel(p.method)}{p.labelled ? ` · Labelled${p.label_text ? `: “${p.label_text}”` : ""}` : ""} · {roll?.items_per_pack ?? 0} items per pack</p>
      {p.method === "loose" && <p className="warn">Do not assemble: box each document by title for the customer's team.</p>}
      <table><thead><tr><th>Document in this pack</th><th className="num">Per pack</th><th className="num">For {p.quantity} packs</th><th className="tick">Counted</th></tr></thead>
        <tbody>{p.items.map((i) => <tr key={i.document_id}><td>{docName(s, i.document_id)}</td><td className="num">{i.copies}</td><td className="num">{i.copies * p.quantity}</td><td /></tr>)}</tbody></table>
      <p className="warn">Only the documents listed above go into this pack. Keep other pack types separate.</p>
      <h3>Where these packs go</h3>
      <table><thead><tr><th>Delivery location</th><th className="num">Packs</th><th className="tick">Packed</th></tr></thead>
        <tbody>{s.plan.locations.filter((l) => (l.packs[p.id] ?? 0) > 0).map((l) => <tr key={l.id}><td>{l.name}</td><td className="num">{l.packs[p.id]}</td><td /></tr>)}</tbody></table>
    </section>;
  })}</>;
}

/** One checking sheet per delivery location: what goes in the cartons and to whom. */
export function PackingLists({ s, number }: { s: ProgrammeSnapshot; number: string }) {
  return <>{s.plan.locations.map((l, index) => {
    const roll = s.roll.locations.find((r) => r.id === l.id);
    const packs = s.plan.packs.filter((p) => (l.packs[p.id] ?? 0) > 0);
    const loose = Object.entries(l.loose).filter(([, n]) => n > 0);
    return <section key={l.id}>
      <Heading title={`Packing list — ${l.name}`} s={s} number={number} extra={packingListRef(number, index)} />
      <p><strong>Deliver to:</strong> {[l.contact_name, l.phone].filter(Boolean).join(" · ")}<br />{[l.line1, l.line2, l.suburb, l.city, l.province, l.postal_code].filter(Boolean).join(", ")}{l.needed_by ? <><br /><strong>Required by:</strong> {day(l.needed_by)}</> : null}{l.notes ? <><br /><strong>Notes:</strong> {l.notes}</> : null}</p>
      {packs.length > 0 && <><h3>Packs</h3><table><thead><tr><th>Pack</th><th>Packing</th><th>Each pack contains</th><th className="num">Packs</th><th className="tick">Checked</th></tr></thead>
        <tbody>{packs.map((p) => <tr key={p.id}><td><strong>{p.name}</strong></td><td>{packingLabel(p.method)}{p.labelled ? <><br />Label{p.label_text ? `: “${p.label_text}”` : ""}</> : null}</td><td>{p.items.map((i) => `${i.copies} × ${docName(s, i.document_id)}`).join(", ")}</td><td className="num"><strong>{l.packs[p.id]}</strong></td><td /></tr>)}</tbody></table></>}
      {loose.length > 0 && <><h3>Loose extra copies (not in packs)</h3><table><thead><tr><th>Document</th><th className="num">Copies</th><th className="tick">Checked</th></tr></thead>
        <tbody>{loose.map(([id, n]) => <tr key={id}><td>{docName(s, id)}</td><td className="num">{n}</td><td /></tr>)}</tbody></table></>}
      <h3>Item check — everything for this location</h3>
      <table><thead><tr><th>Document</th><th className="num">Total copies</th><th className="tick">Checked</th></tr></thead>
        <tbody>{Object.entries(roll?.documents ?? {}).map(([id, n]) => <tr key={id}><td>{docName(s, id)}</td><td className="num">{n}</td><td /></tr>)}
          <tr><td><strong>Total items · {roll?.packs ?? 0} packs</strong></td><td className="num"><strong>{roll?.items ?? 0}</strong></td><td /></tr></tbody></table>
      <p>Cartons: ______ of ______ &nbsp;&nbsp; Carrier: ____________________ &nbsp;&nbsp; Tracking / waybill no: ____________________</p>
      <div className="sign"><span>Packed by</span><span>Checked by</span><span>Received by (name, signature, date)</span></div>
    </section>;
  })}</>;
}

/** Prices as frozen at submission. `show` converts a stored amount for the audience (e.g. adds VAT for customers). */
export function ProgrammePrices({ s, show = (n) => n, suffix = "" }: { s: ProgrammeSnapshot; show?: (amount: number) => number; suffix?: string }) {
  const money = (n: number | null) => (n === null ? "To be confirmed" : formatPrice(show(n), s.currency));
  return <section>
    <h2>Price summary{suffix ? ` (${suffix})` : ""}</h2>
    <p className="meta">Printing is priced once per document at its combined copy count. Print prices are those on the order, or on the quote if it has not been ordered yet.</p>
    <table><thead><tr><th>Item</th><th className="num">Quantity</th><th className="num">Each</th><th className="num">Total</th></tr></thead>
      <tbody>
        {s.documents.map((d) => <tr key={d.id}><td>{d.name}</td><td className="num">{d.total}</td><td className="num">{d.estimate ? money(d.estimate.unit) : "—"}</td><td className="num">{money(d.estimate?.total ?? null)}</td></tr>)}
        {s.packing.lines.map((l, i) => <tr key={i}><td>{l.description} — {l.pack_name}{l.setup ? ` (includes ${formatPrice(show(l.setup), s.currency)} set-up)` : ""}</td><td className="num">{l.quantity}</td><td className="num">{l.per_pack === null ? "—" : money(l.per_pack)}</td><td className="num">{money(l.total)}</td></tr>)}
        <tr><td colSpan={3}>Delivery to {s.plan.locations.length} {s.plan.locations.length === 1 ? "location" : "locations"}</td><td className="num">On the order or quote</td></tr>
        <tr><td colSpan={3}><strong>Total before delivery</strong></td><td className="num"><strong>{money(s.totals.before_delivery)}</strong></td></tr>
      </tbody></table>
  </section>;
}

/** Print the sheets inside `element` in their own window. */
export function printSheets(element: HTMLElement | null, title: string): boolean {
  if (!element) return false;
  const w = window.open("", "_blank", "width=900,height=1000");
  if (!w) return false;
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${title.replace(/[<>&]/g, "")}</title><style>${SHEET_CSS}</style></head><body><div class="programme-sheet">${element.innerHTML}</div><script>window.onload=function(){window.print()}</script></body></html>`);
  w.document.close();
  return true;
}
