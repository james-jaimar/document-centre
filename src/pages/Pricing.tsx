import MarketingMetadata from "@/components/marketing/MarketingMetadata";
import { Link } from "react-router-dom";
import { Check, ArrowRight, Linkedin, Youtube, Mail, Building2, Headphones, Palette, ListChecks, Layers, Handshake } from "lucide-react";
import Logo from "@/components/marketing/MarketingLogo";
import { getMarketingBrand } from "@/lib/marketingBrand";
import { useRegionalPricing } from "@/hooks/useRegionalPricing";
import { Skeleton } from "@/components/ui/skeleton";
import ChatWidget from "@/components/ChatWidget";
import {
  getPublicOnboardingFee,
  getPublicPlanFallbacks,
  resolvePublicPricingRegionCode,
} from "@/lib/subscriptionPlans";

const FLAG_MAP: Record<string, string> = {
  US: "🇺🇸", UK: "🇬🇧", EU: "🇪🇺", AU: "🇦🇺", ZA: "🇿🇦", CA: "🇨🇦",
};

/* ───────── Static plan metadata ───────── */
const planMeta: Record<string, {
  desc: string;
  features: string[];
  cta: string;
  ctaLink: string;
  note: string;
  featured: boolean;
}> = {
  core: {
    desc: "For established print shops that want a professional storefront, reliable artwork checks and a smoother production workflow.",
    features: [
      "1 store / location",
      "Your logo, colours, fonts and imagery",
      "Customer upload and automatic PDF checks",
      "Size, resolution, bleed and colour detection",
      "Online previews and print-ready PDF output",
      "Optional imposed output",
      "Flexible products, pricing and delivery",
      "Personal one-to-one onboarding",
    ],
    cta: "Explore the Demo",
    ctaLink: "/try",
    note: "The complete platform for one print business, set up with you personally.",
    featured: true,
  },
  multi_branch: {
    desc: "For print groups that need consistent control across branches, teams and central production.",
    features: [
      "Everything in Core",
      "Up to 3 branches included",
      "Central admin across locations",
      "Branch-specific products and pricing",
      "Branch-based order routing",
      "Shared customer account management",
      "Consolidated oversight and reporting",
      "Personal onboarding for your team",
    ],
    cta: "Talk Through Your Setup",
    ctaLink: "/contact",
    note: "One connected system for up to three branches, with room to grow.",
    featured: false,
  },
};

const comparisonRows = [
  ["Customer file upload", true, true],
  ["Automatic PDF conversion", true, true],
  ["Size / resolution checks", true, true],
  ["Bleed / crop checks", true, true],
  ["Colour / B&W detection", true, true],
  ["Flipbook preview", true, true],
  ["Print-ready PDF output", true, true],
  ["Optional imposed output", true, true],
  ["Branded customer experience", true, true],
  ["Personal onboarding", true, true],
  ["Multi-branch admin", false, true],
  ["Branch routing", false, true],
  ["Up to 3 branches included", false, true],
] as const;

const faqs = [
  { q: "Can I use my own branding?", a: "Yes. Core and Multi-Branch include your logo, colours, fonts, imagery and business details." },
  { q: "Do you generate print-ready PDFs?", a: "Yes. The system prepares a print-ready PDF for production, with imposed output where configured." },
  { q: "Is Core suitable for a single print shop?", a: "Yes. Core includes the complete ordering, artwork-checking and production workflow for one store or location." },
  { q: "What if I have more than three branches?", a: "Choose Bespoke / Enterprise. We will scope the branch structure, storefront and support you need with you." },
  { q: "Can I try it before subscribing?", a: "Yes. Explore the live product demo, then talk through your own products, pricing and workflow with us." },
];

const onboardingIncludes = [
  { Icon: Palette, title: "Your storefront, branded", desc: "Logo, colours, imagery and business details applied to your white-label storefront." },
  { Icon: ListChecks, title: "Products and rate cards", desc: "Your catalogue, paper stocks, finishing and pricing loaded and checked with you." },
  { Icon: Layers, title: "Production presets", desc: "Imposition templates and print-ready PDF output matched to your presses and sheet sizes." },
  { Icon: Handshake, title: "Walkthrough and test order", desc: "One-to-one training for your team and a live test order before customers arrive." },
];

const valueCards = [
  { title: "Fewer file problems", desc: "Catch common artwork issues before they become production delays." },
  { title: "Less manual checking", desc: "Spend less time fixing files and more time producing jobs." },
  { title: "Better customer confidence", desc: "Customers see a clear preview before the order reaches production." },
  { title: "Print-ready output", desc: "Receive a production-ready PDF, straight or imposed to suit your workflow." },
];

function formatPrice(price: number, symbol: string): string {
  // For ZAR-like large prices, format with commas
  if (price >= 1000) {
    return symbol + price.toLocaleString("en", { minimumFractionDigits: 0, maximumFractionDigits: 0 });
  }
  // Remove decimals if whole number
  return symbol + (price % 1 === 0 ? price.toFixed(0) : price.toFixed(2));
}

/* ───────── Page ───────── */
export default function Pricing() {
  const brand = getMarketingBrand();
  const { region, regions, plans, loading, detected, setRegion } = useRegionalPricing();

  const pricingRegionCode = resolvePublicPricingRegionCode(region?.region_code);
  const pricingRegion = pricingRegionCode === region?.region_code
    ? region
    : regions.find((r) => r.region_code === pricingRegionCode) ?? null;
  const symbol = pricingRegion?.currency_symbol || ({ ZA: "R", UK: "£", US: "$", CA: "C$", EU: "€", AU: "A$" } as const)[pricingRegionCode];
  const taxNote = pricingRegion?.tax_note;
  const fallbackPlans = getPublicPlanFallbacks(pricingRegionCode);
  const displayPlans = fallbackPlans.map((fallback) =>
    plans.find((plan) => plan.plan_slug === fallback.plan_slug) ?? fallback
  );
  const corePlan = displayPlans[0];
  const multiBranchPlan = displayPlans[1];
  const heroStartPrice = formatPrice(corePlan.price, symbol);
  const heroMultiBranchPrice = formatPrice(multiBranchPlan.price, symbol);
  const onboardingFee = getPublicOnboardingFee(pricingRegionCode, pricingRegion?.onboarding_fee);
  const onboardingPrice = onboardingFee > 0 ? formatPrice(onboardingFee, symbol) : null;
  const pageFaqs = [
    {
      q: "Is there an onboarding fee?",
      a: onboardingPrice
        ? `Yes. A one-off ${onboardingPrice} covers personal onboarding: we set up your branding, products, rate cards and production presets with you, then run a test order together. It is charged once, not monthly.`
        : "No. Personal onboarding is included with your subscription.",
    },
    {
      q: "Am I tied into a contract?",
      a: "No. Subscriptions run month to month and you can cancel any time. Your monthly price is held for 12 months from the day you start, so a price change during that year does not affect you. After that, any change comes with 30 days' notice.",
    },
    ...faqs,
  ];

  return (
    <div className="dc-marketing">
      <MarketingMetadata page="Pricing" />
      <ChatWidget />
      {/* ───────── Header ───────── */}
      <header className="sticky top-0 z-50 bg-white/95 backdrop-blur-sm border-b border-[hsl(var(--dc-border))]">
        <div className="max-w-[1240px] mx-auto px-4 sm:px-6 h-[112px] flex items-center justify-between">
          <Link to="/"><Logo /></Link>
          <nav aria-label="Main navigation" className="hidden lg:flex items-center gap-6 xl:gap-8 text-[14px] font-medium" style={{ color: "hsl(var(--dc-navy))" }}>
            <Link to="/#features" className="hover:text-[hsl(var(--dc-blue))]">Features</Link>
            <Link to="/#how-it-works" className="hover:text-[hsl(var(--dc-blue))]">Onboarding</Link>
            <Link to="/#storefront" className="hover:text-[hsl(var(--dc-blue))]">Storefront</Link>
            <Link to="/pricing" className="text-[hsl(var(--dc-blue))]">Pricing</Link>
            <Link to="/guides" className="hover:text-[hsl(var(--dc-blue))]">Guides</Link>
            <Link to="/#faqs" className="hover:text-[hsl(var(--dc-blue))]">FAQs</Link>
          </nav>
          <div className="flex items-center gap-3">
            <Link
              to="/auth"
              className="hidden sm:inline-flex items-center justify-center rounded-full border-[1.5px] border-[hsl(var(--dc-border))] px-5 py-2 text-sm font-semibold hover:border-[hsl(var(--dc-blue))]"
              style={{ color: "hsl(var(--dc-navy))" }}
            >
              Login
            </Link>
            <Link to="/try" className="dc-btn dc-btn-primary !px-3 sm:!px-5">
              Try it now
            </Link>
          </div>
        </div>
      </header>

      {/* ───────── Hero ───────── */}
      <section className="bg-[hsl(var(--dc-bg-soft))] py-20 lg:py-28">
        <div className="max-w-[800px] mx-auto px-6 text-center">
          <span className="dc-eyebrow">Simple pricing for print shops</span>
          <h1
            className="mt-4 font-extrabold tracking-tight leading-[1.12]"
            style={{ fontSize: "clamp(2rem, 4vw, 3rem)", color: "hsl(var(--dc-navy))" }}
          >
            Online ordering for print shops, without the usual file headaches
          </h1>
          <p className="mt-5 text-lg dc-muted max-w-2xl mx-auto leading-relaxed">
            Give your customers a simple way to upload files, preview their job,
            and approve with confidence. You get cleaner files, fewer delays,
            and print-ready PDFs your team can use straight away.
          </p>
          <div className="mt-3 text-sm dc-muted">
            {loading ? (
              <Skeleton className="h-4 w-64 mx-auto" />
            ) : (
              <>
                Core from <strong style={{ color: "hsl(var(--dc-navy))" }}>{heroStartPrice}/month</strong> · Multi-Branch at <strong style={{ color: "hsl(var(--dc-navy))" }}>{heroMultiBranchPrice}/month</strong>
                {taxNote && <span className="ml-1 text-xs">({taxNote})</span>}
              </>
            )}
          </div>
          <p className="mt-4 text-xs dc-muted">
            {loading
              ? "Personal one-to-one onboarding."
              : onboardingPrice
                ? `Personal onboarding: one-off ${onboardingPrice}.`
                : "Personal onboarding included."}{" "}
            No clunky storefront. No prepress ping-pong.
          </p>
          <p className="mt-2 text-xs font-semibold" style={{ color: "hsl(var(--dc-navy))" }} data-testid="price-hold-note">
            Month-to-month, cancel any time. Your price is held for 12 months from the day you start.
          </p>
          {/* Region selector */}
          {regions.length > 1 && (
            <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
              {regions.map((r) => (
                <button
                  key={r.region_code}
                  onClick={() => setRegion(r.region_code)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all border ${
                    pricingRegionCode === r.region_code
                      ? "border-[hsl(var(--dc-blue))] bg-[hsl(var(--dc-blue)/0.08)] text-[hsl(var(--dc-blue))]"
                      : "border-[hsl(var(--dc-border))] text-[hsl(var(--dc-navy)/0.6)] hover:border-[hsl(var(--dc-blue)/0.4)]"
                  }`}
                >
                  <span>{FLAG_MAP[r.region_code] || ""}</span>
                  <span>{r.currency_code}</span>
                  {detected && region?.region_code === r.region_code && (
                    <span className="text-[10px] opacity-60">(detected)</span>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* ───────── Pricing cards ───────── */}
      <section className="bg-white py-20 lg:py-24">
        <div className="max-w-[1240px] mx-auto px-6">
          <div className="grid md:grid-cols-2 gap-7 items-stretch max-w-[980px] mx-auto">
            {displayPlans.map((plan) => {
              const meta = planMeta[plan.plan_slug];
              if (!meta) return null;
              return (
                <div
                  key={plan.plan_slug}
                  className={`dc-card relative flex flex-col p-6 sm:p-8 ${
                    meta.featured
                      ? "border-2 border-[hsl(var(--dc-blue))] shadow-xl"
                      : ""
                  }`}
                >
                  {meta.featured && (
                    <span
                      className="absolute -top-3.5 left-7 text-[13px] font-bold text-[hsl(var(--dc-on-dark))] px-4 py-1.5 rounded-full"
                      style={{
                        background: "linear-gradient(90deg, hsl(var(--dc-blue)), hsl(var(--dc-sky)))",
                        boxShadow: "0 8px 20px hsl(var(--dc-blue) / 0.25)",
                      }}
                    >
                      Most Popular
                    </span>
                  )}

                  <h3 className="text-2xl font-bold" style={{ color: "hsl(var(--dc-navy))" }}>{plan.plan_name}</h3>
                  <div className="mt-3 flex flex-wrap items-baseline gap-x-1">
                    {loading ? (
                      <Skeleton className="h-12 w-32" />
                    ) : (
                      <>
                        <span className="text-4xl sm:text-5xl font-extrabold" style={{ color: "hsl(var(--dc-navy))" }}>
                          {formatPrice(plan.price, symbol)}
                        </span>
                        <span className="text-base font-semibold dc-muted">/month</span>
                      </>
                    )}
                  </div>
                  {taxNote && (
                    <p className="mt-1 text-xs dc-muted">{taxNote}</p>
                  )}
                  {!loading && (
                    <p className="mt-2 text-sm font-semibold" style={{ color: "hsl(var(--dc-navy))" }} data-testid={`onboarding-fee-${plan.plan_slug}`}>
                      {onboardingPrice ? `+ ${onboardingPrice} one-off onboarding` : "Personal onboarding included"}
                    </p>
                  )}
                  <p className="mt-3 text-sm dc-muted leading-relaxed">{meta.desc}</p>

                  <ul className="mt-6 space-y-3 flex-1">
                    {meta.features.map((f) => (
                      <li key={f} className="flex items-start gap-2.5 text-sm" style={{ color: "hsl(var(--dc-navy))" }}>
                        <span
                          className="mt-0.5 h-[18px] w-[18px] rounded-full flex items-center justify-center shrink-0"
                          style={{ background: "hsl(var(--dc-green))" }}
                        >
                          <Check className="h-2.5 w-2.5 text-[hsl(var(--dc-on-dark))]" strokeWidth={3.5} />
                        </span>
                        <span className="font-medium">{f}</span>
                      </li>
                    ))}
                  </ul>

                  <Link
                    to={meta.ctaLink}
                    className={`dc-btn mt-7 w-full justify-center text-center ${
                      meta.featured ? "dc-btn-primary" : "dc-btn-outline"
                    }`}
                    style={{ padding: "0.75rem 1.5rem" }}
                  >
                    {meta.cta}
                  </Link>
                  <p className="mt-3 text-xs dc-muted text-center">{meta.note}</p>
                </div>
              );
            })}
          </div>

          <div className="dc-card mt-8 max-w-[980px] mx-auto p-6 sm:p-9" data-testid="onboarding-card">
            <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
              <div>
                <span className="dc-eyebrow">Personal onboarding</span>
                <h3 className="mt-2 text-2xl font-extrabold" style={{ color: "hsl(var(--dc-navy))" }}>
                  We set it up with you, not for you to figure out
                </h3>
                <p className="mt-2 text-sm dc-muted leading-relaxed max-w-xl">
                  Rate cards, finishing options and production presets take print know-how to get right. We work through them with you, one-to-one, on either plan.
                </p>
              </div>
              <div className="sm:text-right shrink-0">
                {loading ? (
                  <Skeleton className="h-10 w-28" />
                ) : onboardingPrice ? (
                  <>
                    <div className="text-3xl sm:text-4xl font-extrabold" style={{ color: "hsl(var(--dc-navy))" }}>{onboardingPrice}</div>
                    <div className="text-xs font-semibold dc-muted">one-off{taxNote ? ` · ${taxNote}` : ""}</div>
                  </>
                ) : (
                  <div className="text-lg font-bold" style={{ color: "hsl(var(--dc-navy))" }}>Included</div>
                )}
              </div>
            </div>
            <div className="mt-6 grid sm:grid-cols-2 gap-x-8 gap-y-5">
              {onboardingIncludes.map(({ Icon, title, desc }) => (
                <div key={title} className="flex items-start gap-3">
                  <div
                    className="h-10 w-10 rounded-xl flex items-center justify-center shrink-0"
                    style={{ background: "hsl(var(--dc-blue) / 0.08)", color: "hsl(var(--dc-blue))" }}
                  >
                    <Icon className="h-5 w-5" />
                  </div>
                  <div>
                    <h4 className="font-bold text-sm" style={{ color: "hsl(var(--dc-navy))" }}>{title}</h4>
                    <p className="mt-1 text-sm dc-muted leading-relaxed">{desc}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div
            className="mt-8 max-w-[980px] mx-auto rounded-[24px] p-7 sm:p-9 flex flex-col lg:flex-row lg:items-center gap-7"
            style={{ background: "hsl(var(--dc-navy-deep))", color: "hsl(var(--dc-on-dark))" }}
          >
            <div className="flex items-start gap-4 flex-1">
              <div
                className="h-12 w-12 rounded-2xl flex items-center justify-center shrink-0"
                style={{ background: "hsl(var(--dc-on-dark) / 0.1)", color: "hsl(var(--dc-sky))" }}
              >
                <Building2 className="h-6 w-6" />
              </div>
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.14em]" style={{ color: "hsl(var(--dc-sky))" }}>
                  Bespoke / Enterprise · Custom quote
                </p>
                <h3 className="mt-2 text-2xl font-extrabold">Need more than three branches or something uniquely yours?</h3>
                <p className="mt-3 text-sm leading-relaxed" style={{ color: "hsl(var(--dc-on-dark) / 0.76)" }}>
                  We can scope larger branch networks, bespoke storefronts, campaign pages, workflow integrations and tailored support as a separate project.
                </p>
              </div>
            </div>
            <Link to="/contact" className="dc-btn dc-btn-green justify-center lg:shrink-0 w-full lg:w-auto text-center !whitespace-normal" style={{ padding: "0.8rem 1.4rem" }}>
              Discuss Your Requirements <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
          <p className="mt-6 text-center text-sm dc-muted flex items-start sm:items-center justify-center gap-2">
            <Headphones className="h-4 w-4" /> Not sure which fits? We will help you choose during a no-pressure setup call.
          </p>
        </div>
      </section>

      {/* ───────── Value section ───────── */}
      <section className="bg-[hsl(var(--dc-bg-soft))] py-20 lg:py-24">
        <div className="max-w-[1240px] mx-auto px-6">
          <div className="grid lg:grid-cols-2 gap-12 items-start">
            <div>
              <span className="dc-eyebrow">Why shops choose {brand.name}</span>
              <h2
                className="mt-4 font-extrabold tracking-tight leading-[1.15]"
                style={{ fontSize: "clamp(1.6rem, 3vw, 2.4rem)", color: "hsl(var(--dc-navy))" }}
              >
                Built for real-world print shops
              </h2>
              <p className="mt-4 dc-muted leading-relaxed">
                This isn't generic ecommerce software dressed up for print.
                It's built for the way print shops actually work: customers upload whatever
                they have, the system checks it automatically, they preview before approval,
                and your team gets a usable production file.
              </p>
            </div>
            <div className="grid sm:grid-cols-2 gap-5">
              {valueCards.map((v) => (
                <div key={v.title} className="dc-card p-6">
                  <h4 className="font-bold text-lg" style={{ color: "hsl(var(--dc-navy))" }}>{v.title}</h4>
                  <p className="mt-2 text-sm dc-muted leading-relaxed">{v.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ───────── Comparison table ───────── */}
      <section className="bg-white py-20 lg:py-24">
        <div className="max-w-[1240px] mx-auto px-6">
          <div className="text-center mb-12">
            <span className="dc-eyebrow">Compare plans</span>
            <h2
              className="mt-4 font-extrabold tracking-tight"
              style={{ fontSize: "clamp(1.6rem, 3vw, 2.2rem)", color: "hsl(var(--dc-navy))" }}
            >
              Choose the plan that fits your print business
            </h2>
          </div>

          <div className="dc-card overflow-x-auto">
            <table className="w-full min-w-[560px] border-collapse">
              <thead>
                <tr className="bg-[hsl(var(--dc-bg-soft))]">
                  <th className="text-left px-5 py-4 text-sm font-bold" style={{ color: "hsl(var(--dc-navy))" }}>Feature</th>
                  <th className="px-5 py-4 text-sm font-bold text-center" style={{ color: "hsl(var(--dc-blue))" }}>Core</th>
                  <th className="px-5 py-4 text-sm font-bold text-center" style={{ color: "hsl(var(--dc-navy))" }}>Multi-Branch</th>
                </tr>
              </thead>
              <tbody>
                {comparisonRows.map(([feature, c, m], i) => (
                  <tr key={feature} className={i % 2 === 0 ? "" : "bg-[hsl(var(--dc-bg-soft)/0.5)]"}>
                    <td className="text-left px-5 py-3.5 text-sm font-medium" style={{ color: "hsl(var(--dc-navy))" }}>{feature}</td>
                    {[c, m].map((v, j) => (
                      <td key={j} className="px-5 py-3.5 text-center">
                        {v ? (
                          <Check className="h-4.5 w-4.5 mx-auto" style={{ color: "hsl(var(--dc-green))" }} strokeWidth={3} />
                        ) : (
                          <span className="dc-muted">—</span>
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* ───────── FAQ ───────── */}
      <section className="bg-[hsl(var(--dc-bg-soft))] py-20 lg:py-24">
        <div className="max-w-[1240px] mx-auto px-6">
          <div className="text-center mb-12">
            <span className="dc-eyebrow">Questions</span>
            <h2
              className="mt-4 font-extrabold tracking-tight"
              style={{ fontSize: "clamp(1.6rem, 3vw, 2.2rem)", color: "hsl(var(--dc-navy))" }}
            >
              Frequently asked questions
            </h2>
          </div>
          <div className="grid md:grid-cols-2 gap-5 max-w-[900px] mx-auto">
            {pageFaqs.map((f) => (
              <div key={f.q} className="dc-card p-6">
                <h4 className="font-bold" style={{ color: "hsl(var(--dc-navy))" }}>{f.q}</h4>
                <p className="mt-2 text-sm dc-muted leading-relaxed">{f.a}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ───────── Bottom CTA ───────── */}
      <section className="bg-white py-20 lg:py-24">
        <div className="max-w-[800px] mx-auto px-6">
          <div
            className="dc-card text-center p-6 sm:p-10 lg:p-14"
            style={{
              background: "linear-gradient(135deg, #ffffff, hsl(var(--dc-bg-soft)))",
              border: "1px solid hsl(var(--dc-border))",
            }}
          >
            <h2
              className="font-extrabold tracking-tight"
              style={{ fontSize: "clamp(1.6rem, 3vw, 2.2rem)", color: "hsl(var(--dc-navy))" }}
            >
              Sell print online without making it complicated
            </h2>
            <p className="mt-3 dc-muted">
              Simple for your customers. Practical for your team. Built for print.
            </p>
            <div className="mt-7 flex flex-wrap gap-3 justify-center">
              <Link to="/try" className="dc-btn dc-btn-green" style={{ padding: "0.8rem 1.8rem" }}>
                Explore the Live Demo <ArrowRight className="h-4 w-4" />
              </Link>
              <Link to="/contact" className="dc-btn dc-btn-outline" style={{ padding: "0.8rem 1.8rem" }}>
                Talk Through Your Setup
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* ───────── Footer ───────── */}
      <footer className="bg-white border-t border-[hsl(var(--dc-border))] py-10">
        <div className="max-w-[1240px] mx-auto px-6 flex flex-wrap items-center justify-between gap-6">
          <Link to="/"><Logo /></Link>
          <nav className="flex flex-wrap gap-7 text-sm font-medium" style={{ color: "hsl(var(--dc-navy))" }}>
            <Link to="/#features" className="hover:text-[hsl(var(--dc-blue))]">Features</Link>
            <Link to="/#how-it-works" className="hover:text-[hsl(var(--dc-blue))]">How It Works</Link>
            <Link to="/pricing" className="hover:text-[hsl(var(--dc-blue))]">Pricing</Link>
            <Link to="/guides" className="hover:text-[hsl(var(--dc-blue))]">Guides</Link>
            {["Support", "Contact"].map((l) => (
              <a key={l} href="#" className="hover:text-[hsl(var(--dc-blue))]">{l}</a>
            ))}
          </nav>
          <div className="flex gap-2.5">
            {[Linkedin, Youtube, Mail].map((Icon, i) => (
              <a
                key={i}
                href="#"
                className="h-9 w-9 rounded-full flex items-center justify-center border border-[hsl(var(--dc-border))] hover:border-[hsl(var(--dc-blue))]"
                style={{ color: "hsl(var(--dc-blue))" }}
              >
                <Icon className="h-4 w-4" />
              </a>
            ))}
          </div>
        </div>
        <div className="max-w-[1240px] mx-auto px-6 mt-8 pt-5 border-t border-[hsl(var(--dc-border))] flex flex-wrap gap-3 justify-between text-xs dc-muted">
          <span>© {new Date().getFullYear()} {brand.name}. All rights reserved.</span>
          <span>Web-to-Print software for copy shops &amp; small printers · <a href="#" className="hover:text-[hsl(var(--dc-blue))]">Privacy</a> · <a href="#" className="hover:text-[hsl(var(--dc-blue))]">Terms</a></span>
        </div>
      </footer>
    </div>
  );
}
