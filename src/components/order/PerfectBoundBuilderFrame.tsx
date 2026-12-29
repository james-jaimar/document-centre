import { useLayoutEffect, useRef, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";

export function usePerfectBoundStage() {
  const [params, setParams] = useSearchParams();
  const stage = params.get("bookStage") === "paper" ? "paper" : "cover";
  const setStage = (value: "paper" | "cover") => setParams((previous) => {
    const next = new URLSearchParams(previous);
    next.set("bookStage", value);
    return next;
  }, { replace: true });
  return [stage, setStage] as const;
}

/** Shared screen-height configure workspace; short screens and phones scroll naturally. */
export default function PerfectBoundBuilderFrame({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!enabled || !ref.current) return;
    const element = ref.current;
    const measure = () => {
      const top = Math.max(0, element.getBoundingClientRect().top + window.scrollY);
      element.style.setProperty("--book-builder-top", `${top}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    // Header/brand-strip height can settle after the tenant loads.
    for (const child of document.querySelectorAll("header, [role='banner']")) observer.observe(child);
    if (element.parentElement) observer.observe(element.parentElement);
    window.addEventListener("resize", measure);
    return () => { observer.disconnect(); window.removeEventListener("resize", measure); };
  }, [enabled]);
  return <div ref={ref} className={`md:-m-6 xl:-m-8 ${enabled ? "md:p-2 xl:p-3" : "md:p-3 xl:p-4"} flex flex-col space-y-3 md:space-y-2 min-h-0 overflow-auto ${enabled ? "perfect-book-builder" : "md:h-[calc(100%+3rem)] xl:h-[calc(100%+4rem)]"}`}>
    {children}
  </div>;
}
