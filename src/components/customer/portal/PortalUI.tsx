import type { ComponentType, ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Page title bar for the customer's account pages: compact title, optional lead-in and actions. */
export function PortalHeader({ title, description, leading, meta, actions, className }: {
  title: ReactNode; description?: ReactNode; leading?: ReactNode; meta?: ReactNode; actions?: ReactNode; className?: string;
}) {
  return (
    <header className={cn("flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-border pb-4", className)}>
      {leading}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <h1 className="text-xl font-semibold tracking-tight text-foreground">{title}</h1>
          {meta}
        </div>
        {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

/** A bordered panel with an optional slim title row. `flush` removes body padding for tables and lists. */
export function PortalPanel({ title, icon: Icon, actions, children, className, bodyClassName, flush }: {
  title?: ReactNode; icon?: ComponentType<{ className?: string }>; actions?: ReactNode; children: ReactNode;
  className?: string; bodyClassName?: string; flush?: boolean;
}) {
  return (
    <section className={cn("overflow-hidden rounded-xl border border-border bg-card", className)}>
      {title && (
        <div className="flex min-h-11 flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            {Icon && <Icon className="h-4 w-4 text-muted-foreground" />}
            {title}
          </h2>
          {actions}
        </div>
      )}
      <div className={cn(!flush && "p-4", bodyClassName)}>{children}</div>
    </section>
  );
}

export function StatusPill({ label, tone, className }: { label: ReactNode; tone?: string; className?: string }) {
  return (
    <span className={cn("inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium", tone ?? "border-border bg-muted text-muted-foreground", className)}>
      {label}
    </span>
  );
}

/** Label on the left, value right-aligned: order summaries and totals. Wrap rows in a <dl>. */
export function InfoRow({ label, children, className }: { label: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cn("flex items-baseline justify-between gap-4 py-1.5 text-sm", className)}>
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-right font-medium text-foreground">{children}</dd>
    </div>
  );
}

/** Label and value in aligned columns: print specifications. Wrap rows in a <dl>. */
export function SpecRow({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[8.5rem_minmax(0,1fr)] gap-x-3 py-1 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words font-medium text-foreground">{children}</dd>
    </div>
  );
}

export function PortalEmpty({ icon: Icon, title, children, action }: {
  icon?: ComponentType<{ className?: string }>; title: ReactNode; children?: ReactNode; action?: ReactNode;
}) {
  return (
    <div className="px-6 py-12 text-center">
      {Icon && <Icon className="mx-auto mb-3 h-8 w-8 text-muted-foreground/60" />}
      <p className="text-sm font-medium text-foreground">{title}</p>
      {children && <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">{children}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/** Small filter chip used above lists. */
export function FilterChip({ active, children, onClick }: { active: boolean; children: ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "inline-flex h-8 items-center rounded-full border px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        active ? "border-foreground bg-foreground text-background" : "border-border bg-card text-muted-foreground hover:border-foreground/30 hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}
