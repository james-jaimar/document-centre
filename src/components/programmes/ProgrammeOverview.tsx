import type { ReactNode } from "react";
import { format } from "date-fns";
import { Boxes, CheckCircle2, FileText, MapPin, Truck } from "lucide-react";
import { formatPrice } from "@/lib/formatCurrency";
import { PACKING_OPTIONS, type ProgrammeSnapshot } from "@/lib/programmes/rules";

const day = (value: string | null | undefined) => { try { return value ? format(new Date(value), "dd MMM yyyy") : ""; } catch { return value ?? ""; } };
const packingLabel = (key: string) => PACKING_OPTIONS.find((o) => o.key === key)?.label ?? key;

/**
 * The customer's view of a finalised programme: what is in each pack, where it
 * goes and what it costs. Production and packing paperwork is for the shop only.
 */
export function ProgrammeOverview({ s, number, status, show = (n) => n, suffix = "", delivery, actions }: {
  s: ProgrammeSnapshot; number: string;
  status: { label: string; detail?: string; done?: boolean };
  show?: (amount: number) => number; suffix?: string;
  /** How delivery is described in the price table. */
  delivery: string;
  actions?: ReactNode;
}) {
  const money = (n: number | null) => (n === null ? "To be confirmed" : formatPrice(show(n), s.currency));
  const docName = (id: string) => s.documents.find((d) => d.id === id)?.name ?? "Document";
  return <div className="min-w-0 space-y-6">
    <header className="programme-panel flex flex-wrap items-start justify-between gap-5 p-6">
      <div className="min-w-0">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{number}</p>
        <h1 className="mt-1 break-words text-2xl font-bold tracking-tight">{s.name}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {s.roll.totals.packs} packs · {s.roll.totals.items} printed items · {s.plan.locations.length} {s.plan.locations.length === 1 ? "delivery location" : "delivery locations"}
          {s.reference ? ` · Your reference ${s.reference}` : ""}{s.needed_by ? ` · Needed by ${day(s.needed_by)}` : ""}
        </p>
        <p className="mt-3 inline-flex items-center gap-2 rounded-full bg-primary/10 px-3 py-1 text-sm font-medium text-foreground">
          {status.done ? <CheckCircle2 className="h-4 w-4 text-primary" aria-hidden="true" /> : <FileText className="h-4 w-4 text-primary" aria-hidden="true" />}{status.label}
        </p>
        {status.detail && <p className="mt-2 max-w-xl text-sm text-muted-foreground">{status.detail}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>

    <section aria-labelledby="overview-packs" className="space-y-3">
      <h2 id="overview-packs" className="flex items-center gap-2 text-lg font-semibold tracking-tight"><Boxes className="h-5 w-5 text-primary" aria-hidden="true" />What is in each pack</h2>
      <ul className="grid gap-4 md:grid-cols-2">{s.plan.packs.map((p) => <li key={p.id} className="programme-list-card">
        <div className="flex items-baseline justify-between gap-3"><h3 className="min-w-0 break-words font-semibold">{p.name}</h3><span className="shrink-0 text-sm font-medium tabular-nums">× {p.quantity}</span></div>
        <p className="mt-1 text-xs text-muted-foreground">{packingLabel(p.method)}{p.labelled ? ` · Labelled${p.label_text ? `: “${p.label_text}”` : ""}` : ""}</p>
        <ul className="mt-3 divide-y divide-border/70 text-sm">{p.items.map((i) => <li key={i.document_id} className="flex items-center justify-between gap-3 py-1.5"><span className="min-w-0 break-words">{docName(i.document_id)}</span><span className="shrink-0 tabular-nums text-muted-foreground">{i.copies} per pack</span></li>)}</ul>
      </li>)}</ul>
    </section>

    <section aria-labelledby="overview-locations" className="space-y-3">
      <h2 id="overview-locations" className="flex items-center gap-2 text-lg font-semibold tracking-tight"><Truck className="h-5 w-5 text-primary" aria-hidden="true" />Where it is going</h2>
      <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{s.plan.locations.map((l) => { const r = s.roll.locations.find((x) => x.id === l.id); return <li key={l.id} className="programme-list-card">
        <h3 className="flex items-start gap-2 font-semibold"><MapPin className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" /><span className="min-w-0 break-words">{l.name}</span></h3>
        <p className="mt-1 break-words text-xs text-muted-foreground">{[l.line1, l.line2, l.suburb, l.city, l.province, l.postal_code].filter(Boolean).join(", ")}</p>
        <p className="text-xs text-muted-foreground">{l.contact_name}{l.phone ? ` · ${l.phone}` : ""}{l.needed_by ? ` · Required by ${day(l.needed_by)}` : ""}</p>
        <ul className="mt-3 divide-y divide-border/70 text-sm">
          {s.plan.packs.filter((p) => (l.packs[p.id] ?? 0) > 0).map((p) => <li key={p.id} className="flex items-center justify-between gap-3 py-1.5"><span className="min-w-0 break-words">{p.name}</span><span className="shrink-0 tabular-nums">{l.packs[p.id]} {l.packs[p.id] === 1 ? "pack" : "packs"}</span></li>)}
          {Object.entries(l.loose).filter(([, n]) => n > 0).map(([id, n]) => <li key={id} className="flex items-center justify-between gap-3 py-1.5"><span className="min-w-0 break-words">{docName(id)} (loose)</span><span className="shrink-0 tabular-nums">{n} copies</span></li>)}
        </ul>
        <p className="mt-2 text-xs text-muted-foreground">{r?.packs ?? 0} packs · {r?.items ?? 0} printed items</p>
      </li>; })}</ul>
    </section>

    <section aria-labelledby="overview-price" className="programme-panel p-6">
      <h2 id="overview-price" className="text-lg font-semibold tracking-tight">Price{suffix ? ` (${suffix})` : ""}</h2>
      <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[30rem] text-sm">
        <thead><tr className="border-b border-border text-left text-muted-foreground"><th className="py-2 font-medium">Item</th><th className="py-2 text-right font-medium">Quantity</th><th className="py-2 text-right font-medium">Each</th><th className="py-2 text-right font-medium">Total</th></tr></thead>
        <tbody>
          {s.documents.map((d) => <tr key={d.id} className="border-b border-border/70"><td className="py-2 pr-3">{d.name}<span className="block text-xs text-muted-foreground">{d.product_name} · {d.page_count} pages</span></td><td className="py-2 text-right tabular-nums">{d.total}</td><td className="py-2 text-right tabular-nums">{d.estimate ? money(d.estimate.unit) : "—"}</td><td className="py-2 text-right tabular-nums">{money(d.estimate?.total ?? null)}</td></tr>)}
          {s.packing.lines.map((l, i) => <tr key={i} className="border-b border-border/70"><td className="py-2 pr-3">Packing — {l.description}: {l.pack_name}</td><td className="py-2 text-right tabular-nums">{l.quantity}</td><td className="py-2 text-right tabular-nums">{l.per_pack === null ? "—" : money(l.per_pack)}</td><td className="py-2 text-right tabular-nums">{money(l.total)}</td></tr>)}
          <tr className="border-b border-border/70"><td className="py-2 pr-3" colSpan={3}>Delivery to {s.plan.locations.length} {s.plan.locations.length === 1 ? "location" : "locations"}</td><td className="py-2 text-right text-muted-foreground">{delivery}</td></tr>
          <tr><td className="py-3 font-semibold" colSpan={3}>Total before delivery</td><td className="py-3 text-right text-lg font-bold tabular-nums">{money(s.totals.before_delivery)}</td></tr>
        </tbody>
      </table></div>
      <p className="mt-2 text-xs text-muted-foreground">Each document is printed once at its combined copy count across all packs, so you get the full volume price.</p>
    </section>
  </div>;
}
