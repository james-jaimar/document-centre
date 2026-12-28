import type { ReactNode } from "react";
import { ArrowRight, BookOpen, Boxes, Check, CheckCircle2, ClipboardList, Layers3, MapPin, Package, ShieldCheck } from "lucide-react";
import { cn } from "@/lib/utils";
import type { ProgrammePlan } from "@/lib/programmes/rules";

export const PROGRAMME_STEPS = [
  { key: "programme", label: "Programme", icon: ClipboardList, title: "Give your programme a beginning.", description: "A name, a reference and a date. The little details that keep everything together." },
  { key: "documents", label: "Documents", icon: BookOpen, title: "Your documents. Ready to go.", description: "Choose from your bookshelf. Your saved print choices come with each document." },
  { key: "packs", label: "Packs", icon: Package, title: "What goes in each pack?", description: "Create a pack for each audience. Choose the documents, copies and packing style." },
  { key: "quantities", label: "Quantities", icon: Layers3, title: "How many people are you printing for?", description: "Tell us how many packs you need. We'll work out the combined copies of each document." },
  { key: "locations", label: "Delivery locations", icon: MapPin, title: "A place for every pack.", description: "Add your venues and share out the packs. You can add loose spare copies here too." },
  { key: "review", label: "Review", icon: CheckCircle2, title: "See the whole picture.", description: "Check your documents, packing and delivery plan before submitting your programme." },
] as const;
export type ProgrammeStepKey = typeof PROGRAMME_STEPS[number]["key"];

export function ProgrammeIntro({ title, description, action, compact = false }: { title: string; description: string; action?: ReactNode; compact?: boolean }) {
  return <header className={cn("programme-intro", compact && "programme-intro-compact")}>
    <div className="relative z-10 min-w-0 flex-1">
      <p className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-primary"><Boxes className="h-4 w-4" aria-hidden="true" />Build a Pack</p>
      <h1 className="max-w-2xl break-words text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">{title}</h1>
      <p className="mt-3 max-w-xl text-sm leading-relaxed text-muted-foreground sm:text-base">{description}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
    {!compact && <div className="programme-pack-art hidden sm:flex" aria-hidden="true">
      <div className="programme-art-sheet programme-art-sheet-back"><BookOpen className="h-7 w-7" /><span /><span /></div>
      <div className="programme-art-sheet programme-art-sheet-front"><Package className="h-8 w-8" /><strong>Your next<br />great programme.</strong><span /></div>
      <div className="programme-art-seal"><Check className="h-5 w-5" /></div>
    </div>}
  </header>;
}

export function ProgrammeWorkspace({ name, step, onStep, saveStatus, plan, totals, packSummaries, children, footer }: {
  name: string; step: ProgrammeStepKey; onStep: (step: ProgrammeStepKey) => void; saveStatus: ReactNode;
  plan: ProgrammePlan; totals: { packs: number; items: number };
  packSummaries: { id: string; requested: number; allocated: number; remaining: number; items_per_pack: number }[];
  children: ReactNode; footer: ReactNode;
}) {
  const current = PROGRAMME_STEPS.find(s => s.key === step)!;
  const index = PROGRAMME_STEPS.indexOf(current);
  const Icon = current.icon;
  return <div className="programme-workspace min-w-0 space-y-6">
    <ProgrammeIntro compact title={name || "New programme"} description="From your saved documents to everyone's pack — bring it all together, one simple step at a time." action={<div className="inline-flex items-center gap-2 rounded-full border border-border bg-card/80 px-3 py-1.5 text-xs text-muted-foreground" role="status"><ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />{saveStatus}</div>} />
    <nav aria-label="Programme steps" className="programme-step-grid">
      {PROGRAMME_STEPS.map((s, i) => { const StepIcon = s.icon; return <button key={s.key} type="button" onClick={() => onStep(s.key)} aria-current={s.key === step ? "step" : undefined}
        className={cn("programme-step", s.key === step && "programme-step-active")}>
        <span className="programme-step-icon"><StepIcon className="h-4 w-4" aria-hidden="true" /></span>
        <span className="min-w-0 text-left"><span className="block text-[10px] font-medium uppercase tracking-wider opacity-70">Step {i + 1}</span><span className="block text-xs font-semibold sm:text-sm">{s.label}</span></span>
      </button>; })}
    </nav>
    <div className="grid min-w-0 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_280px]">
      <main className="programme-panel min-w-0">
        <div className="flex items-start gap-4 border-b border-border/70 p-5 sm:p-7">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary"><Icon className="h-5 w-5" aria-hidden="true" /></span>
          <div><p className="mb-1 text-xs font-medium text-primary">Step {index + 1} of {PROGRAMME_STEPS.length}</p><h2 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">{current.title}</h2><p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">{current.description}</p></div>
        </div>
        <div className="programme-fields min-w-0 p-5 sm:p-7">{children}</div>
        <div className="border-t border-border/70 bg-muted/25 p-5 sm:px-7">{footer}</div>
      </main>
      <aside aria-label="Programme overview" className="programme-panel overflow-hidden xl:sticky xl:top-28">
        <div className="border-b border-border/70 p-5"><p className="text-xs font-semibold uppercase tracking-wider text-primary">The whole picture</p><h2 className="mt-2 text-lg font-semibold">Your programme at a glance</h2></div>
        <dl className="grid grid-cols-2 gap-5 p-5">{[
          { label: "Documents", value: plan.documents.length, icon: BookOpen }, { label: "Packs", value: totals.packs, icon: Package },
          { label: "Printed items", value: totals.items, icon: Layers3 }, { label: "Locations", value: plan.locations.length, icon: MapPin },
        ].map(({ label, value, icon: StatIcon }) => <div key={label}><dt className="flex items-center gap-1.5 text-xs text-muted-foreground"><StatIcon className="h-3.5 w-3.5" aria-hidden="true" />{label}</dt><dd className="mt-1 text-2xl font-semibold tabular-nums tracking-tight">{value.toLocaleString()}</dd></div>)}</dl>
        <div className="border-t border-border/70 p-5">
          {plan.packs.length ? <ul className="space-y-4">{plan.packs.map(p => { const summary = packSummaries.find(s => s.id === p.id); return <li key={p.id}>
            <div className="flex items-center justify-between gap-2 text-sm"><span className="min-w-0 break-words font-medium">{p.name || "Unnamed pack"}</span><span className="shrink-0 rounded-lg bg-primary/10 px-2 py-1 text-xs font-semibold text-primary">× {p.quantity}</span></div>
            <p className="mt-1 text-xs text-muted-foreground">{summary?.items_per_pack ?? 0} items in each pack · {summary?.allocated ?? 0} allocated</p>
          </li>; })}</ul> : <p className="text-sm leading-relaxed text-muted-foreground">Your packs will appear here as you build them. Start with the documents you already know and trust.</p>}
        </div>
        <div className="flex items-start gap-2 border-t border-border/70 bg-accent/10 p-5 text-xs leading-relaxed text-muted-foreground"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />Shared documents are printed at their combined quantity, for the full volume price.</div>
        {step !== "review" && <button type="button" onClick={() => onStep("review")} className="flex w-full items-center justify-between px-5 py-4 text-sm font-medium text-primary hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">View programme review<ArrowRight className="h-4 w-4" aria-hidden="true" /></button>}
      </aside>
    </div>
  </div>;
}