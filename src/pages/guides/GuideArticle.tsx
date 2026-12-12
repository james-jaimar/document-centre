import { useEffect, useMemo } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import { ArrowLeft, ArrowRight, Clock } from "lucide-react";
import GuidesLayout from "@/components/marketing/GuidesLayout";
import GuideMetadata from "@/components/marketing/GuideMetadata";
import { GUIDES, getGuide } from "@/content/guides";
import { getMarketingBrand } from "@/lib/marketingBrand";
import { getMarketingPageUrl } from "@/lib/marketingSeo";

const navy = { color: "hsl(var(--dc-navy))" };

export default function GuideArticle() {
  const { slug } = useParams();
  const guide = getGuide(slug);
  const brand = getMarketingBrand();
  useEffect(() => { window.scrollTo(0, 0); }, [slug]);
  const jsonLd = useMemo(() => guide && ({
    "@context": "https://schema.org",
    "@type": "TechArticle",
    headline: guide.title,
    description: guide.description,
    datePublished: guide.published,
    keywords: guide.keywords.join(", "),
    author: { "@type": "Organization", name: brand.name },
    publisher: { "@type": "Organization", name: brand.name },
    mainEntityOfPage: getMarketingPageUrl(`/guides/${guide.slug}`),
  }), [guide, brand.name]);

  if (!guide) return <Navigate to="/guides" replace />;
  const others = GUIDES.filter((g) => g.slug !== guide.slug).slice(0, 3);

  return (
    <GuidesLayout>
      <GuideMetadata title={guide.title} description={guide.description} path={`/guides/${guide.slug}`} jsonLd={jsonLd} />
      <article>
        <header className="bg-[hsl(var(--dc-bg-soft))] py-14 lg:py-20">
          <div className="max-w-[760px] mx-auto px-6">
            <nav aria-label="Breadcrumb" className="text-sm dc-muted">
              <Link to="/guides" className="inline-flex items-center gap-1 hover:text-[hsl(var(--dc-blue))]"><ArrowLeft className="h-4 w-4" />All guides</Link>
            </nav>
            <span className="dc-eyebrow mt-6 block">{guide.eyebrow}</span>
            <h1 className="mt-3 font-extrabold tracking-tight leading-[1.15]" style={{ fontSize: "clamp(1.9rem, 4vw, 2.75rem)", ...navy }}>{guide.title}</h1>
            <p className="mt-5 text-lg dc-muted">{guide.description}</p>
            <p className="mt-5 inline-flex items-center gap-1.5 text-sm dc-muted"><Clock className="h-4 w-4" />{guide.readMinutes} min read</p>
          </div>
        </header>
        <div className="max-w-[760px] mx-auto px-6 py-12 lg:py-16 text-[17px] leading-[1.75]" style={navy}>
          {guide.body.map((b, i) => {
            if (b.type === "h2") return <h2 key={i} className="mt-12 mb-4 text-2xl font-bold tracking-tight">{b.text}</h2>;
            if (b.type === "list") return (
              <ul key={i} className="my-6 space-y-3 pl-5 list-disc marker:text-[hsl(var(--dc-blue))]">
                {b.items.map((it) => <li key={it}>{it}</li>)}
              </ul>
            );
            if (b.type === "callout") return (
              <aside key={i} className="my-8 rounded-2xl border-l-4 border-[hsl(var(--dc-blue))] bg-[hsl(var(--dc-bg-soft))] p-6">
                <p className="font-bold">{b.title}</p>
                <p className="mt-2 dc-muted">{b.text}</p>
              </aside>
            );
            return <p key={i} className="my-5">{b.text}</p>;
          })}

          <div className="mt-14 rounded-3xl p-8 sm:p-10 text-center" style={{ background: "hsl(var(--dc-navy))" }}>
            <h2 className="text-2xl font-bold" style={{ color: "hsl(0 0% 100%)" }}>See it working</h2>
            <p className="mt-3" style={{ color: "hsl(0 0% 100% / 0.8)" }}>{guide.tryPrompt}</p>
            <div className="mt-6 flex flex-col sm:flex-row gap-3 justify-center">
              <Link to="/try" className="dc-btn dc-btn-primary">Try the live demo</Link>
              <Link to="/contact" className="inline-flex items-center justify-center rounded-full border border-white/40 px-5 py-2.5 text-sm font-semibold" style={{ color: "hsl(0 0% 100%)" }}>Talk to us</Link>
            </div>
          </div>

          {guide.sources.length > 0 && (
            <section className="mt-12 text-sm">
              <h2 className="font-bold text-base">Sources and further reading</h2>
              <ul className="mt-3 space-y-2">
                {guide.sources.map((s) => (
                  <li key={s.url}><a href={s.url} target="_blank" rel="noopener noreferrer" className="text-[hsl(var(--dc-blue))] hover:underline break-words">{s.label}</a></li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </article>
      <section className="border-t border-[hsl(var(--dc-border))] py-14">
        <div className="max-w-[1240px] mx-auto px-4 sm:px-6">
          <h2 className="text-xl font-bold" style={navy}>More guides</h2>
          <div className="mt-6 grid gap-6 md:grid-cols-3">
            {others.map((g) => (
              <Link key={g.slug} to={`/guides/${g.slug}`} className="dc-card p-6 group">
                <span className="dc-eyebrow">{g.eyebrow}</span>
                <h3 className="mt-2 font-bold leading-snug" style={navy}>{g.title}</h3>
                <span className="mt-4 inline-flex items-center gap-1 text-sm font-semibold text-[hsl(var(--dc-blue))]">Read <ArrowRight className="h-4 w-4" /></span>
              </Link>
            ))}
          </div>
        </div>
      </section>
    </GuidesLayout>
  );
}
