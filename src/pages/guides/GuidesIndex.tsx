import { useEffect } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Clock } from "lucide-react";
import GuidesLayout from "@/components/marketing/GuidesLayout";
import GuideMetadata from "@/components/marketing/GuideMetadata";
import { GUIDES } from "@/content/guides";

export default function GuidesIndex() {
  useEffect(() => { window.scrollTo(0, 0); }, []);
  return (
    <GuidesLayout>
      <GuideMetadata
        title="Web-to-Print Guides for Print Shops"
        description="Practical guides on web-to-print: automated preflight, online flipbook and 3D proofing, print-ready PDFs with bleed and crop marks, imposition and multi-branch print operations."
        path="/guides"
      />
      <section className="bg-[hsl(var(--dc-bg-soft))] py-16 lg:py-24">
        <div className="max-w-[820px] mx-auto px-6 text-center">
          <span className="dc-eyebrow">Guides</span>
          <h1 className="mt-4 font-extrabold tracking-tight leading-[1.12]" style={{ fontSize: "clamp(2rem, 4vw, 3rem)", color: "hsl(var(--dc-navy))" }}>
            Web-to-print, explained by people who know the press room
          </h1>
          <p className="mt-5 text-lg dc-muted">
            Practical, plain-language guides on file checking, online proofing, print-ready output, imposition and running print across branches.
          </p>
        </div>
      </section>
      <section className="py-14 lg:py-20">
        <div className="max-w-[1240px] mx-auto px-4 sm:px-6 grid gap-6 md:grid-cols-2 lg:grid-cols-3">
          {GUIDES.map((g) => (
            <Link key={g.slug} to={`/guides/${g.slug}`} className="dc-card flex flex-col p-6 sm:p-7 group">
              <span className="dc-eyebrow">{g.eyebrow}</span>
              <h2 className="mt-3 text-xl font-bold leading-snug" style={{ color: "hsl(var(--dc-navy))" }}>{g.title}</h2>
              <p className="mt-3 text-sm dc-muted flex-1">{g.description}</p>
              <div className="mt-6 flex items-center justify-between text-sm">
                <span className="inline-flex items-center gap-1.5 dc-muted"><Clock className="h-4 w-4" />{g.readMinutes} min read</span>
                <span className="inline-flex items-center gap-1 font-semibold text-[hsl(var(--dc-blue))]">Read guide <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" /></span>
              </div>
            </Link>
          ))}
        </div>
      </section>
    </GuidesLayout>
  );
}
