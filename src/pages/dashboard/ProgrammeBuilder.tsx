import {useMyCompany} from "@/hooks/useMyCompany";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { AlertTriangle, ArrowLeft, ArrowRight, Check, Copy, FileText, Loader2, Plus, ShoppingCart, Trash2 } from "lucide-react";
import { useBuildAPackEnabled, usePackingPrices, useProgramme, useProgrammeActions, type Programme } from "@/hooks/useProgrammes";
import { useBookshelf, type BookshelfItem } from "@/hooks/useBookshelf";
import { useCustomerAddresses } from "@/hooks/useCustomerAddresses";
import { useAuth } from "@/hooks/useAuth";
import { useTenantContext } from "@/hooks/useTenantContext";
import { useBranch } from "@/contexts/BranchContext";
import { useTenantSlug } from "@/hooks/useTenantSlug";
import { useRegionalPricing } from "@/hooks/useRegionalPricing";
import { usePriceDisplay } from "@/lib/tax/usePriceDisplay";
import { formatPrice } from "@/lib/formatCurrency";
import { BookshelfCover } from "@/components/customer/BookshelfRow";
import { ProgrammeDocPrice } from "@/components/programmes/ProgrammeDocPrice";
import { ProgrammeOverview } from "@/components/programmes/ProgrammeOverview";
import { useProgrammeLinks, useProgrammeOrdering } from "@/hooks/useProgrammeOrdering";
import { PACKING_METHODS, PACKING_OPTIONS, packingCharges, rollUp, validatePlan, type PriceEstimate, type ProgrammeLocation, type ProgrammePack, type ProgrammePlan } from "@/lib/programmes/rules";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { ProgrammeWorkspace, PROGRAMME_STEPS, type ProgrammeStepKey } from "@/components/programmes/ProgrammeWorkspace";

const STEPS = PROGRAMME_STEPS;
type StepKey = ProgrammeStepKey;
interface Draft { name: string; reference: string; needed_by: string; plan: ProgrammePlan }

/** Whole-number field: empty reads as 0; anything else is kept as typed so mistakes are reported, not hidden. */
function Qty({ value, onChange, label, className }: { value: number; onChange: (n: number) => void; label: string; className?: string }) {
  return <Input type="number" inputMode="numeric" min={0} step={1} aria-label={label} className={cn("h-9 w-20 text-right", className)}
    value={value ? String(value) : ""} placeholder="0" onChange={(e) => onChange(e.target.value === "" ? 0 : Number(e.target.value))} />;
}
const specLine = (item: BookshelfItem) => Object.entries(item.snapshot.spec.selected_options ?? {}).filter(([key]) => /Binding|Size|Paper/i.test(key)).map(([, v]) => v).join(" · ");

export default function ProgrammeBuilder() {
  const { id } = useParams();
  const enabled = useBuildAPackEnabled();
  const programme = useProgramme(id);
  const { save } = useProgrammeActions();
  const navigate = useNavigate();
  const ordering = useProgrammeOrdering();
  const links = useProgrammeLinks(id);
  const shelf = useBookshelf();
  const prices = usePackingPrices();
  const { user } = useAuth();
  const {data:company}=useMyCompany();
  const addresses = useCustomerAddresses(user?.id,{companyId:company?.requiresApproval?company.companyId:undefined});
  const { branchId } = useTenantContext();
  const { activeBranch } = useBranch();
  const { tenantPath } = useTenantSlug();
  const { region, baseCurrency } = useRegionalPricing();
  const { toGross, inclSuffix } = usePriceDisplay();
  const currency = region?.currency_code ?? "ZAR";
  const [params, setParams] = useSearchParams();
  const step = (STEPS.find((s) => s.key === params.get("step"))?.key ?? "programme") as StepKey;
  const goTo = (key: StepKey) => { setParams((prev) => { const next = new URLSearchParams(prev); next.set("step", key); return next; }); window.scrollTo({ top: 0 }); };

  const [draft, setDraft] = useState<Draft | null>(null);
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">("saved");
  const dirty = useRef(false);
  const generation = useRef(0);
  const updatedAt = useRef("");
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => {
    if (programme.data && !draft) { updatedAt.current = programme.data.updated_at; setDraft({ name: programme.data.name, reference: programme.data.reference ?? "", needed_by: programme.data.needed_by ?? "", plan: programme.data.plan }); }
  }, [programme.data, draft]);
  const change = (patch: Partial<Draft>) => { dirty.current = true; generation.current += 1; setDraft((d) => (d ? { ...d, ...patch } : d)); };
  const plan = draft?.plan;
  const setPlan = (fn: (p: ProgrammePlan) => ProgrammePlan) => { dirty.current = true; generation.current += 1; setDraft((d) => (d ? { ...d, plan: fn(d.plan) } : d)); };

  const persist = useCallback((d: Draft): Promise<boolean> => {
    const version = generation.current;
    const run = async () => {
      if (!id || !d.name.trim()) return false;
      setSaveState("saving");
      try {
        updatedAt.current = await save.mutateAsync({ id, name: d.name.trim(), reference: d.reference.trim() || null, needed_by: d.needed_by || null, plan: d.plan, expectedUpdatedAt: updatedAt.current });
        if (version === generation.current) dirty.current = false;
        setSaveState("saved"); return true;
      } catch { setSaveState("error"); return false; }
    };
    const result = saveQueue.current.then(run, run);
    saveQueue.current = result;
    return result;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  // Debounced, serial autosave; stale edits in another tab are rejected.
  useEffect(() => {
    if (!draft || !dirty.current || programme.data?.status !== "draft") return;
    const timer = window.setTimeout(() => { void persist(draft); }, 800);
    return () => window.clearTimeout(timer);
  }, [draft, persist, programme.data?.status]);

  const [estimates, setEstimates] = useState<Record<string, { estimate: PriceEstimate | null; loading: boolean }>>({});
  const onPrice = useCallback((docId: string, estimate: PriceEstimate | null, loading: boolean) => {
    setEstimates((prev) => (prev[docId]?.loading === loading && prev[docId]?.estimate?.total === estimate?.total && prev[docId]?.estimate?.unit === estimate?.unit ? prev : { ...prev, [docId]: { estimate, loading } }));
  }, []);

  const roll = useMemo(() => (plan ? rollUp(plan) : null), [plan]);
  const issues = useMemo(() => (plan ? validatePlan(plan) : []), [plan]);
  const packing = useMemo(() => (plan && prices.data ? packingCharges(plan, prices.data) : null), [plan, prices.data]);
  const shelfById = useMemo(() => new Map((shelf.data ?? []).map((i) => [i.id, i])), [shelf.data]);
  const offered = PACKING_METHODS.filter((m) => prices.data?.[m.key].enabled);

  if (enabled.isLoading || programme.isLoading) return <Skeleton className="h-64 w-full" />;
  if (enabled.data === false) return <Navigate to={tenantPath("shop")} replace />;
  if (enabled.isError || programme.isError) return <div className="space-y-3"><p className="text-destructive">Could not load this programme.</p><Button variant="outline" onClick={() => { enabled.refetch(); programme.refetch(); }}>Retry</Button></div>;
  if (!programme.data) return <div className="space-y-3"><p>This programme could not be found.</p><Button asChild variant="outline"><Link to={tenantPath("programmes")}>Back to Build a Pack</Link></Button></div>;

  const busy = ordering.toCart.isPending || ordering.toQuote.isPending;
  const shelfRevisions = Object.fromEntries((shelf.data ?? []).map((i) => [i.id, i.revision]));
  type Estimates = Record<string, PriceEstimate | null | undefined>;
  const orderNow = async (row: Programme, estimateByDoc: Estimates) => {
    if (!prices.data) return;
    try {
      await ordering.toCart.mutateAsync({ programme: row, estimates: estimateByDoc, shelfRevisions, packingPrices: prices.data });
      navigate(tenantPath("checkout"));
    } catch (error) { toast.error(error instanceof Error ? error.message : "Could not add this programme to your cart"); }
  };
  const saveQuote = async (row: Programme, estimateByDoc: Estimates) => {
    if (!prices.data) return;
    try {
      const quote = await ordering.toQuote.mutateAsync({ programme: row, estimates: estimateByDoc, shelfRevisions, packingPrices: prices.data });
      toast.success(`Quote ${quote.quote_number} saved`);
      navigate(tenantPath(`quotes/${quote.id}`));
    } catch (error) { toast.error(error instanceof Error ? error.message : "Could not save this quote"); await programme.refetch(); }
  };
  const orderButtons = (disabled: boolean, onQuote: () => void, onOrder: () => void) => <>
    <Button variant="outline" size="lg" disabled={disabled || busy} onClick={onQuote}>{ordering.toQuote.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileText className="mr-2 h-4 w-4" />}Save as quote</Button>
    <Button size="lg" disabled={disabled || busy} onClick={onOrder}>{ordering.toCart.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ShoppingCart className="mr-2 h-4 w-4" />}Order now</Button>
  </>;

  // Finalised: the customer's summary, with its quote or order. The shop's
  // production and packing paperwork stays in the admin area.
  if (programme.data.status !== "draft" && programme.data.snapshot) {
    const s = programme.data.snapshot; const number = programme.data.programme_number ?? "";
    const order = links.data?.order; const quote = links.data?.quote;
    const quoteOpen = quote && (quote.quote_status === "active" || quote.quote_status === "approved");
    const frozen = Object.fromEntries(s.documents.map((d) => [d.id, d.estimate]));
    const status = order ? { label: `Ordered · ${order.order_number}`, detail: "This programme has been ordered. Follow its payment, production and delivery to each location on the order.", done: true }
      : quoteOpen ? { label: `Quoted · ${quote.quote_number}`, detail: `Your quote is ready to share for approval${quote.valid_until ? ` and is valid until ${new Date(quote.valid_until).toLocaleDateString()}` : ""}. Open it to download the PDF or to order.` }
      : { label: "Ready to order", detail: "This programme is finalised. Order it now, or save it as a quote to get it approved first." };
    return <div className="min-w-0 space-y-6">
      <Link to={tenantPath("programmes")} className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="mr-1 h-4 w-4" />Build a Pack</Link>
      <ProgrammeOverview s={s} number={number} status={status} show={toGross} suffix={inclSuffix}
        delivery={order ? "On your order" : quoteOpen ? "On your quote" : "Priced at checkout"}
        actions={links.isLoading ? <Skeleton className="h-11 w-40" />
          : order ? <Button asChild size="lg"><Link to={tenantPath(`orders/${order.id}`)}>View order<ArrowRight className="ml-2 h-4 w-4" /></Link></Button>
          : quoteOpen ? <Button asChild size="lg"><Link to={tenantPath(`quotes/${quote.id}`)}>View quote<ArrowRight className="ml-2 h-4 w-4" /></Link></Button>
          : orderButtons(prices.isLoading || shelf.isLoading, () => saveQuote(programme.data as Programme, frozen), () => orderNow(programme.data as Programme, frozen))} />
      {busy && <p className="text-sm text-muted-foreground" role="status">{ordering.progress || "Working…"}</p>}
      {!order && <p className="text-sm text-muted-foreground">Need to change something? Go back to Build a Pack and copy this programme to make a new version.</p>}
    </div>;
  }
  if (!draft || !plan || !roll) return <Skeleton className="h-64 w-full" />;

  const docName = (docId: string) => plan.documents.find((d) => d.id === docId)?.name ?? "";
  const updatePack = (packId: string, patch: Partial<ProgrammePack>) => setPlan((p) => ({ ...p, packs: p.packs.map((x) => (x.id === packId ? { ...x, ...patch } : x)) }));
  const updateLocation = (locId: string, patch: Partial<ProgrammeLocation>) => setPlan((p) => ({ ...p, locations: p.locations.map((x) => (x.id === locId ? { ...x, ...patch } : x)) }));
  const setCopies = (pack: ProgrammePack, docId: string, copies: number) => updatePack(pack.id, { items: [...pack.items.filter((i) => i.document_id !== docId), ...(copies ? [{ document_id: docId, copies }] : [])].sort((a, b) => plan.documents.findIndex((d) => d.id === a.document_id) - plan.documents.findIndex((d) => d.id === b.document_id)) });
  const without = (map: Record<string, number>, key: string) => { const next = { ...map }; delete next[key]; return next; };
  const setCount = (map: Record<string, number>, key: string, n: number) => (n ? { ...map, [key]: n } : without(map, key));
  const removeDocument = (docId: string) => setPlan((p) => ({
    documents: p.documents.filter((d) => d.id !== docId),
    packs: p.packs.map((x) => ({ ...x, items: x.items.filter((i) => i.document_id !== docId) })),
    locations: p.locations.map((l) => ({ ...l, loose: without(l.loose, docId) })),
  }));
  const addPack = (from?: ProgrammePack) => setPlan((p) => ({ ...p, packs: [...p.packs, from
    ? { ...from, id: crypto.randomUUID(), name: `${from.name} (copy)`.slice(0, 120), quantity: 0, items: from.items.map((i) => ({ ...i })) }
    : { id: crypto.randomUUID(), name: p.packs.length ? "" : "Learner pack", method: offered[0]?.key ?? "collated", labelled: false, label_text: "", quantity: 0, items: [] }] }));
  const addLocation = (from?: ProgrammeLocation) => setPlan((p) => ({ ...p, locations: [...p.locations, from
    ? { ...from, id: crypto.randomUUID(), name: `${from.name} (copy)`.slice(0, 120), packs: {}, loose: {} }
    : { id: crypto.randomUUID(), name: "", contact_name: "", phone: "", line1: "", line2: "", suburb: "", city: "", province: "", postal_code: "", needed_by: "", notes: "", packs: {}, loose: {} }] }));
  const index = STEPS.findIndex((s) => s.key === step);
  const pricesLoading = plan.documents.some((d) => shelfById.has(d.bookshelf_item_id) && estimates[d.id]?.loading !== false);
  const printTotal = plan.documents.every((d) => estimates[d.id]?.estimate) ? plan.documents.reduce((sum, d) => sum + (estimates[d.id]!.estimate as PriceEstimate).total, 0) : null;
  const beforeDelivery = printTotal !== null && packing && packing.total !== null ? printTotal + packing.total : null;
  const money = (n: number | null) => (n === null ? "To be confirmed" : formatPrice(toGross(n), currency));
  const staleIssues = plan.documents.flatMap(d => { const item = shelfById.get(d.bookshelf_item_id); return !item ? [`"${d.name}" is no longer on your bookshelf.`] : item.revision !== d.revision ? [`"${d.name}" has changed. Use its latest version in Documents.`] : []; });
  const blockers = [...staleIssues, ...issues.map((i) => i.message), ...(packing?.issues ?? [])];

  const liveEstimates = Object.fromEntries(plan.documents.map((d) => [d.id, estimates[d.id]?.estimate ?? null]));
  const unpriced = !pricesLoading && beforeDelivery === null;
  const startOrder = async (action: (row: Programme, e: Estimates) => Promise<void>) => {
    if (blockers.length || !id) return;
    if (!(await persist(draft))) { toast.error("Could not save your programme. Check your connection and try again."); return; }
    // Order from the saved programme, so the cart always matches what is stored.
    const fresh = await programme.refetch();
    if (!fresh.data) { toast.error("Could not load your programme. Try again."); return; }
    await action(fresh.data, liveEstimates);
  };

  return <div className="min-w-0 space-y-6">
    <Link to={tenantPath("programmes")} className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="mr-1 h-4 w-4" />Build a Pack</Link>
    <ProgrammeWorkspace name={draft.name} step={step} onStep={goTo} plan={plan} totals={roll.totals} packSummaries={roll.packs}
      saveStatus={saveState === "saving" ? "Saving…" : saveState === "error" ? "Not saved — check your connection" : "Draft saved"}
      footer={<div className="flex items-center justify-between gap-3">
        <Button variant="outline" disabled={index === 0} onClick={() => goTo(STEPS[index - 1].key)}><ArrowLeft className="mr-2 h-4 w-4" />Back</Button>
        {index < STEPS.length - 1 && <Button onClick={() => goTo(STEPS[index + 1].key)}>Next: {STEPS[index + 1].label}<ArrowRight className="ml-2 h-4 w-4" /></Button>}
      </div>}>

    {step === "programme" && <section className="max-w-xl space-y-6">
      <div className="space-y-2"><Label htmlFor="programme-name">Programme name</Label><Input id="programme-name" maxLength={160} value={draft.name} placeholder="Health & Safety Training – March" onChange={(e) => change({ name: e.target.value })} />{!draft.name.trim() && <p className="text-sm text-destructive">Give your programme a name so it can be saved.</p>}</div>
      <div className="space-y-2"><Label htmlFor="programme-reference">Your reference <span className="font-normal text-muted-foreground">(optional)</span></Label><Input id="programme-reference" maxLength={120} value={draft.reference} placeholder="Purchase order or cost centre" onChange={(e) => change({ reference: e.target.value })} /></div>
      <div className="space-y-2"><Label htmlFor="programme-date">Needed by <span className="font-normal text-muted-foreground">(optional)</span></Label><Input id="programme-date" type="date" className="w-48" value={draft.needed_by} onChange={(e) => change({ needed_by: e.target.value })} /></div>
    </section>}

    {step === "documents" && <section className="space-y-5">
      <p className="max-w-2xl text-sm text-muted-foreground">Choose the saved documents this programme uses. Add each one once — learners and facilitators can share the same document in different packs.</p>
      {shelf.feature.data === false ? <p className="text-sm">Saved documents are not switched on for this shop yet, so documents cannot be added.</p>
        : shelf.isLoading ? <Skeleton className="h-40 w-full" />
        : <>
          {plan.documents.length > 0 && <ul className="divide-y divide-border border-y border-border">{plan.documents.map((d) => { const item = shelfById.get(d.bookshelf_item_id); const stale = item && item.revision !== d.revision; return <li key={d.id} className="flex flex-wrap items-center gap-4 py-3">
            <div className="min-w-0 flex-1"><p className="break-words font-medium">{d.name}</p><p className="text-sm text-muted-foreground">{item ? `${item.snapshot.product_name} · ${item.snapshot.spec.page_count} pages${specLine(item) ? ` · ${specLine(item)}` : ""}` : "No longer on your bookshelf — remove it"}</p>
              {stale && <p className="mt-1 text-sm text-muted-foreground">This document was updated after you added it. <button type="button" className="underline" onClick={() => setPlan((p) => ({ ...p, documents: p.documents.map((x) => (x.id === d.id ? { ...x, revision: item.revision, name: item.name } : x)) }))}>Use the latest version</button></p>}</div>
            <Button variant="ghost" size="sm" onClick={() => removeDocument(d.id)}><Trash2 className="mr-2 h-4 w-4" />Remove</Button></li>; })}</ul>}
          <h2 className="pt-2 text-base font-semibold">Your saved documents</h2>
          {(shelf.data ?? []).filter((i) => !plan.documents.some((d) => d.bookshelf_item_id === i.id)).length === 0
            ? <p className="text-sm text-muted-foreground">{shelf.data?.length ? "Every saved document is already in this programme." : "You have no saved documents yet."}</p>
            : <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{(shelf.data ?? []).filter((i) => !plan.documents.some((d) => d.bookshelf_item_id === i.id)).map((item) => <li key={item.id} className="programme-document-tile">
              <div className="flex h-28 w-28 shrink-0 justify-center"><div className="origin-top shrink-0 scale-50"><BookshelfCover item={item} /></div></div>
              <div className="min-w-0 flex-1 space-y-2"><p className="break-words text-sm font-medium">{item.name}</p><p className="text-xs text-muted-foreground">{item.snapshot.product_name} · {item.snapshot.spec.page_count} pages</p>
                <Button size="sm" variant="outline" onClick={() => setPlan((p) => ({ ...p, documents: [...p.documents, { id: crypto.randomUUID(), bookshelf_item_id: item.id, revision: item.revision, name: item.name }] }))}><Plus className="mr-1 h-4 w-4" />Add</Button></div></li>)}</ul>}
          <div className="rounded-2xl border border-dashed border-primary/25 bg-primary/5 p-5 text-sm"><p className="font-medium">Need a document that isn't saved yet?</p><p className="mt-1 text-muted-foreground">Build it as usual, choose “Save to bookshelf”, then come back here. This programme is saved as a draft.</p><Button asChild variant="outline" size="sm" className="mt-3"><Link to={tenantPath("orders/new")}>Build a new document</Link></Button></div>
        </>}
    </section>}

    {step === "packs" && <section className="space-y-5">
      <p className="max-w-2xl text-sm text-muted-foreground">A pack is a recipe: which documents one person receives, and how many of each. Quantities and delivery come next.</p>
      {!plan.documents.length && <p className="text-sm text-muted-foreground">Add your documents first, then build packs from them.</p>}
      {prices.data && !offered.length && <p className="text-sm text-muted-foreground">This shop has not set up its packing options yet, so packs cannot be finalised.</p>}
      {plan.packs.map((pack) => <article key={pack.id} className="space-y-4 rounded-lg border border-border p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[12rem] flex-1 space-y-1"><Label htmlFor={`pack-name-${pack.id}`}>Pack name</Label><Input id={`pack-name-${pack.id}`} maxLength={120} placeholder="Facilitator pack" value={pack.name} onChange={(e) => updatePack(pack.id, { name: e.target.value })} /></div>
          <div className="w-full space-y-1 sm:w-64"><Label>How it is packed</Label><Select value={pack.method} onValueChange={(v) => updatePack(pack.id, { method: v as ProgrammePack["method"] })}><SelectTrigger aria-label="How it is packed"><SelectValue /></SelectTrigger><SelectContent>{(offered.length ? offered : PACKING_METHODS).map((m) => <SelectItem key={m.key} value={m.key}>{m.label}</SelectItem>)}</SelectContent></Select></div>
          <div className="flex gap-1"><Button variant="ghost" size="icon" aria-label={`Duplicate ${pack.name || "pack"}`} title="Duplicate pack" onClick={() => addPack(pack)}><Copy className="h-4 w-4" /></Button><Button variant="ghost" size="icon" aria-label={`Delete ${pack.name || "pack"}`} title="Delete pack" onClick={() => setPlan((p) => ({ ...p, packs: p.packs.filter((x) => x.id !== pack.id), locations: p.locations.map((l) => ({ ...l, packs: without(l.packs, pack.id) })) }))}><Trash2 className="h-4 w-4 text-destructive" /></Button></div>
        </div>
        <p className="text-xs text-muted-foreground">{PACKING_OPTIONS.find((o) => o.key === pack.method)?.help}</p>
        {prices.data?.labelled.enabled && <div className="flex flex-wrap items-center gap-3"><div className="flex items-center gap-2"><Checkbox id={`pack-label-${pack.id}`} checked={pack.labelled} onCheckedChange={(v) => updatePack(pack.id, { labelled: v === true })} /><Label htmlFor={`pack-label-${pack.id}`}>Label each pack</Label></div>
          {pack.labelled && <Input className="min-w-[12rem] flex-1" maxLength={200} aria-label="Label wording" placeholder="Label wording, e.g. Facilitator only" value={pack.label_text} onChange={(e) => updatePack(pack.id, { label_text: e.target.value })} />}</div>}
        <div><p className="mb-2 text-sm font-medium">Copies of each document in one pack</p>
          <ul className="divide-y divide-border border-y border-border">{plan.documents.map((d) => <li key={d.id} className="flex items-center justify-between gap-3 py-2"><span className="min-w-0 break-words text-sm">{d.name}</span><Qty label={`Copies of ${d.name} in ${pack.name || "this pack"}`} value={pack.items.find((i) => i.document_id === d.id)?.copies ?? 0} onChange={(n) => setCopies(pack, d.id, n)} /></li>)}</ul></div>
      </article>)}
      <Button variant="outline" disabled={!plan.documents.length} onClick={() => addPack()}><Plus className="mr-2 h-4 w-4" />Add a pack</Button>
    </section>}

    {step === "quantities" && <section className="space-y-6">
      <p className="max-w-2xl text-sm text-muted-foreground">Enter how many of each pack you need. The copies to print are worked out for you.</p>
      {!plan.packs.length ? <p className="text-sm text-muted-foreground">Create a pack first.</p> : <ul className="max-w-xl divide-y divide-border border-y border-border">{plan.packs.map((p) => <li key={p.id} className="flex items-center justify-between gap-3 py-3"><div className="min-w-0"><p className="break-words font-medium">{p.name || "Unnamed pack"}</p><p className="text-xs text-muted-foreground">{roll.packs.find((r) => r.id === p.id)?.items_per_pack ?? 0} items per pack</p></div><Qty label={`Number of ${p.name || "packs"}`} className="w-24" value={p.quantity} onChange={(n) => updatePack(p.id, { quantity: n })} /></li>)}</ul>}
      <div><h2 className="mb-2 text-base font-semibold">Copies to print</h2>
        <div className="overflow-x-auto"><table className="w-full min-w-[26rem] text-sm"><thead><tr className="border-b border-border text-left text-muted-foreground"><th className="py-2 font-medium">Document</th><th className="py-2 text-right font-medium">In packs</th><th className="py-2 text-right font-medium">Loose</th><th className="py-2 text-right font-medium">Total</th></tr></thead>
          <tbody>{roll.documents.map((d) => <tr key={d.id} className="border-b border-border"><td className="py-2 pr-3">{docName(d.id)}</td><td className="py-2 text-right tabular-nums">{d.from_packs}</td><td className="py-2 text-right tabular-nums">{d.loose}</td><td className="py-2 text-right font-semibold tabular-nums">{d.total}</td></tr>)}
            <tr><td className="py-2 font-semibold" colSpan={3}>{roll.totals.packs} packs · total printed items</td><td className="py-2 text-right font-semibold tabular-nums">{roll.totals.items}</td></tr></tbody></table></div>
        <p className="mt-2 text-xs text-muted-foreground">Loose extra copies are added per delivery location in the next step.</p></div>
    </section>}

    {step === "locations" && <section className="space-y-6">
      {company?.requiresApproval&&<p className="rounded-lg border bg-primary/5 p-3 text-sm">Choose your company’s approved addresses below. Your administrator approves the full programme at checkout.</p>}
      <p className="max-w-2xl text-sm text-muted-foreground">Add each venue or branch, then share out your packs. Every pack must be allocated to a location.</p>
      {plan.locations.map((l) => <article key={l.id} className="space-y-4 rounded-lg border border-border p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[12rem] flex-1 space-y-1"><Label htmlFor={`loc-name-${l.id}`}>Location name</Label><Input id={`loc-name-${l.id}`} maxLength={120} placeholder="Durban training centre" value={l.name} onChange={(e) => updateLocation(l.id, { name: e.target.value })} /></div>
          {(addresses.data?.length ?? 0) > 0 && <div className="w-full space-y-1 sm:w-64"><Label>{company?.requiresApproval?"Use an approved company address":"Use a saved address"}</Label><Select value="" onValueChange={(addressId) => { const a = addresses.data?.find((x) => x.id === addressId); if (a) updateLocation(l.id, { name: l.name || a.label || a.company_name || a.city || "", contact_name: a.contact_name ?? "", phone: a.phone ?? "", line1: a.line1 ?? "", line2: a.line2 ?? "", suburb: a.suburb ?? "", city: a.city ?? "", province: a.province ?? "", postal_code: a.postal_code ?? "", notes: l.notes || a.instructions || "" }); }}><SelectTrigger aria-label="Use a saved address"><SelectValue placeholder="Choose…" /></SelectTrigger><SelectContent>{addresses.data!.map((a) => <SelectItem key={a.id} value={a.id}>{a.label || [a.line1, a.city].filter(Boolean).join(", ")}</SelectItem>)}</SelectContent></Select></div>}
          <div className="flex gap-1"><Button variant="ghost" size="icon" aria-label={`Duplicate ${l.name || "location"}`} title="Duplicate location" onClick={() => addLocation(l)}><Copy className="h-4 w-4" /></Button><Button variant="ghost" size="icon" aria-label={`Delete ${l.name || "location"}`} title="Delete location" onClick={() => setPlan((p) => ({ ...p, locations: p.locations.filter((x) => x.id !== l.id) }))}><Trash2 className="h-4 w-4 text-destructive" /></Button></div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {([["contact_name", "Contact person", 120], ["phone", "Phone number", 40], ["line1", "Street address", 200], ["line2", "Building or unit (optional)", 200], ["suburb", "Suburb (optional)", 120], ["city", "City", 120], ["province", "Province", 120], ["postal_code", "Postal code", 20]] as const).map(([field, label, max]) =>
            <div key={field} className="space-y-1"><Label htmlFor={`loc-${field}-${l.id}`}>{label}</Label><Input disabled={company?.requiresApproval} id={`loc-${field}-${l.id}`} maxLength={max} value={l[field]} onChange={(e) => updateLocation(l.id, { [field]: e.target.value })} /></div>)}
          <div className="space-y-1"><Label htmlFor={`loc-date-${l.id}`}>Required by (optional)</Label><Input id={`loc-date-${l.id}`} type="date" value={l.needed_by} onChange={(e) => updateLocation(l.id, { needed_by: e.target.value })} /></div>
          <div className="space-y-1 sm:col-span-2 lg:col-span-3"><Label htmlFor={`loc-notes-${l.id}`}>Delivery notes (optional)</Label><Textarea id={`loc-notes-${l.id}`} rows={1} maxLength={500} value={l.notes} onChange={(e) => updateLocation(l.id, { notes: e.target.value })} /></div>
        </div>
        {plan.packs.length > 0 && <div className="md:hidden"><p className="mb-2 text-sm font-medium">Packs for this location</p><ul className="divide-y divide-border border-y border-border">{plan.packs.map((p) => <li key={p.id} className="flex items-center justify-between gap-3 py-2"><span className="min-w-0 break-words text-sm">{p.name || "Unnamed pack"}</span><Qty label={`${p.name || "Packs"} for ${l.name || "this location"}`} value={l.packs[p.id] ?? 0} onChange={(n) => updateLocation(l.id, { packs: setCount(l.packs, p.id, n) })} /></li>)}</ul></div>}
        <details className="text-sm" open={Object.keys(l.loose).length > 0}><summary className="cursor-pointer font-medium">Loose extra copies for this location</summary>
          <p className="mt-2 text-xs text-muted-foreground">Spare single copies that are not part of a pack, such as replacements.</p>
          <ul className="mt-2 divide-y divide-border border-y border-border">{plan.documents.map((d) => <li key={d.id} className="flex items-center justify-between gap-3 py-2"><span className="min-w-0 break-words">{d.name}</span><Qty label={`Loose copies of ${d.name} for ${l.name || "this location"}`} value={l.loose[d.id] ?? 0} onChange={(n) => updateLocation(l.id, { loose: setCount(l.loose, d.id, n) })} /></li>)}</ul></details>
        <p className="text-xs text-muted-foreground">{roll.locations.find((r) => r.id === l.id)?.packs ?? 0} packs · {roll.locations.find((r) => r.id === l.id)?.items ?? 0} printed items for this location</p>
      </article>)}
      <Button variant="outline" onClick={() => addLocation()}><Plus className="mr-2 h-4 w-4" />Add a delivery location</Button>
      {plan.packs.length > 0 && plan.locations.length > 0 && <div className="hidden md:block"><h2 className="mb-2 text-base font-semibold">Share out your packs</h2>
        <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b border-border text-left text-muted-foreground"><th className="py-2 pr-3 font-medium">Location</th>{plan.packs.map((p) => <th key={p.id} className="px-2 py-2 text-right font-medium">{p.name || "Unnamed pack"}</th>)}<th className="py-2 pl-2 text-right font-medium">Packs</th></tr></thead>
          <tbody>{plan.locations.map((l) => <tr key={l.id} className="border-b border-border"><td className="py-2 pr-3">{l.name || "Unnamed location"}</td>{plan.packs.map((p) => <td key={p.id} className="px-2 py-2"><div className="flex justify-end"><Qty label={`${p.name || "Packs"} for ${l.name || "this location"}`} value={l.packs[p.id] ?? 0} onChange={(n) => updateLocation(l.id, { packs: setCount(l.packs, p.id, n) })} /></div></td>)}<td className="py-2 pl-2 text-right tabular-nums">{roll.locations.find((r) => r.id === l.id)?.packs ?? 0}</td></tr>)}</tbody>
          <tfoot><tr className="text-muted-foreground"><td className="py-2 pr-3">Allocated of needed</td>{roll.packs.map((p) => <td key={p.id} className="px-2 py-2 text-right tabular-nums">{p.allocated} of {p.requested}</td>)}<td /></tr></tfoot></table></div></div>}
      {plan.packs.length > 0 && <ul className="space-y-1 text-sm" aria-label="Allocation check">{roll.packs.map((p) => { const name = plan.packs.find((x) => x.id === p.id)?.name || "Unnamed pack"; return <li key={p.id} className={cn("flex items-center gap-2", p.remaining === 0 ? "text-muted-foreground" : "font-medium text-destructive")}>{p.remaining === 0 ? <Check className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}{name}: {p.remaining === 0 ? `all ${p.requested} allocated` : p.remaining > 0 ? `${p.remaining} still to allocate` : `${-p.remaining} too many allocated`}</li>; })}</ul>}
    </section>}

    {step === "review" && <section className="space-y-6">
      {plan.documents.map((d) => { const item = shelfById.get(d.bookshelf_item_id); const total = roll.documents.find((r) => r.id === d.id)?.total ?? 0; return item ? <ProgrammeDocPrice key={d.id} docId={d.id} item={item} quantity={total} currency={currency} baseCurrency={baseCurrency} branchId={activeBranch?.id ?? branchId ?? null} onPrice={onPrice} /> : null; })}
      {blockers.length > 0 && <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-4" role="alert"><p className="flex items-center gap-2 font-medium text-destructive"><AlertTriangle className="h-4 w-4" />Fix these before you order</p><ul className="mt-2 list-disc space-y-1 pl-5 text-sm">{[...new Set(blockers)].map((m) => <li key={m}>{m}</li>)}</ul></div>}
      <div><h2 className="mb-2 text-base font-semibold">Printing{inclSuffix ? ` (${inclSuffix})` : ""}</h2>
        <div className="overflow-x-auto"><table className="w-full min-w-[30rem] text-sm"><thead><tr className="border-b border-border text-left text-muted-foreground"><th className="py-2 font-medium">Document</th><th className="py-2 text-right font-medium">Copies</th><th className="py-2 text-right font-medium">Each</th><th className="py-2 text-right font-medium">Total</th></tr></thead>
          <tbody>{roll.documents.map((d) => { const e = estimates[d.id]; return <tr key={d.id} className="border-b border-border"><td className="py-2 pr-3">{docName(d.id)}</td><td className="py-2 text-right tabular-nums">{d.total}</td><td className="py-2 text-right tabular-nums">{e?.estimate ? money(e.estimate.unit) : "—"}</td><td className="py-2 text-right tabular-nums">{!e || e.loading ? "Calculating…" : money(e.estimate?.total ?? null)}</td></tr>; })}</tbody></table></div>
        <p className="mt-2 text-xs text-muted-foreground">Each document is priced once at its combined copy count across all packs and loose copies, so you get the full volume price.</p></div>
      <div><h2 className="mb-2 text-base font-semibold">Packing</h2>
        {packing?.lines.length ? <ul className="divide-y divide-border border-y border-border text-sm">{packing.lines.map((l, i) => <li key={i} className="flex items-center justify-between gap-3 py-2"><span className="min-w-0 break-words">{l.description} — {l.pack_name || "Unnamed pack"} × {l.quantity}</span><span className="tabular-nums">{money(l.total)}</span></li>)}</ul> : <p className="text-sm text-muted-foreground">No packs yet.</p>}</div>
      <div><h2 className="mb-2 text-base font-semibold">Delivery</h2>
        <ul className="divide-y divide-border border-y border-border text-sm">{plan.locations.map((l) => { const r = roll.locations.find((x) => x.id === l.id); return <li key={l.id} className="flex items-center justify-between gap-3 py-2"><span className="min-w-0 break-words">{l.name || "Unnamed location"} — {r?.packs ?? 0} packs, {r?.items ?? 0} items{l.city ? ` · ${l.city}` : ""}</span><span className="text-muted-foreground">Priced next</span></li>; })}</ul>
        <p className="mt-2 text-xs text-muted-foreground">Delivery is priced for each location from its address and the weight of its parcel — at checkout when you order, and on your quote when you save one.</p></div>
      <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-4"><div><p className="text-sm text-muted-foreground">Total before delivery{inclSuffix ? ` (${inclSuffix})` : ""}</p><p className="text-2xl font-bold tabular-nums">{pricesLoading ? "Calculating…" : money(beforeDelivery)}</p>{unpriced && <p className="max-w-sm text-xs text-muted-foreground">An item here has no online price yet, so this programme cannot be ordered or quoted online. Please get in touch and we will price it for you.</p>}</div>
        <div className="flex flex-wrap items-center gap-2">{orderButtons(blockers.length > 0 || pricesLoading || unpriced || prices.isLoading || prices.isError || shelf.isError || saveState === "saving", () => void startOrder(saveQuote), () => void startOrder(orderNow))}</div></div>
      {busy && <p className="text-sm text-muted-foreground" role="status">{ordering.progress || "Working…"}</p>}
      <p className="text-xs text-muted-foreground">Order now takes you to checkout to confirm delivery, add a purchase order number and choose how to pay, including EFT against an invoice. Save as quote gives you a quote to share for approval, which you can order from later.</p>
    </section>}

    </ProgrammeWorkspace>
  </div>;
}
