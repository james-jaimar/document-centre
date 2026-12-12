import { Link } from "react-router-dom";
import {
  ArrowRight,
  Check,
  ClipboardCheck,
  Code2,
  Headphones,
  MonitorSmartphone,
  Palette,
  Plus,
  Settings2,
  Store,
} from "lucide-react";

const onboardingSteps = [
  {
    number: "01",
    Icon: Palette,
    colour: "blue",
    title: "Make it yours",
    description:
      "Start with the essentials: your logo, brand colours, imagery, contact details and business settings. Your storefront begins to feel like your shop, not somebody else's.",
    note: "Simple steps · You control",
  },
  {
    number: "02",
    Icon: Settings2,
    colour: "green",
    title: "Tune the print engine",
    description:
      "In a one-to-one working session, we help configure your products, paper stocks, finishes, quantities, rates, delivery options and production settings.",
    note: "Guided together · Your prices",
  },
  {
    number: "03",
    Icon: ClipboardCheck,
    colour: "orange",
    title: "Test the whole journey",
    description:
      "We place a test order together, check the customer proof, production files and job workflow, then walk your team through the daily routine before launch.",
    note: "Tested first · Team handover",
  },
] as const;

const faqs = [
  {
    question: "Will the storefront look like our print business?",
    answer:
      "Yes. Your logo, colours, imagery and business details make the standard storefront feel like part of your brand. You can also use your own web address, so customers enjoy a consistent experience from first visit to reorder.",
  },
  {
    question: "What can our team control?",
    answer:
      "You control your product catalogue, paper stocks, finishes, quantities, prices, delivery settings and customer-facing content. Depending on your plan, you can also manage branches, team permissions, customer accounts and the production workflow from one place.",
  },
  {
    question: "Do we need a web developer?",
    answer:
      "Not for the standard storefront. The ordering experience is already built and optimised for print, and we guide you through the branding and business settings. If you want a bespoke design beyond that, we can scope it with you separately.",
  },
  {
    question: "Will somebody help with our products and pricing?",
    answer:
      "Yes. Personal onboarding is part of the service. We work through your catalogue, rates and production setup with you, then test an order together. You are not handed a blank system and left to work it out alone.",
  },
  {
    question: "Can customers order from their phones?",
    answer:
      "Yes. The storefront and ordering flow are mobile-friendly, including product selection, file upload and proof review. QR mobile upload also lets a customer move artwork from their phone to an order they started on another screen.",
  },
  {
    question: "What happens to the artwork customers upload?",
    answer:
      "The platform checks common print issues such as size, resolution, bleed and colour, then prepares production PDFs, with imposition where configured. Your team can review the proof, production files and job status before work proceeds.",
  },
  {
    question: "Can we use our own domain name?",
    answer:
      "Yes. Your storefront can run on a domain such as order.yourprintshop.co.uk. We help you with the connection and the sign-in settings so the customer experience stays on your brand.",
  },
  {
    question: "What if we have more than one branch?",
    answer:
      "Multi-branch setups are supported, with central administration, branch-aware products and pricing, order routing and consolidated oversight. We will help you choose the right structure during onboarding.",
  },
] as const;

function SectionHeading({
  eyebrow,
  title,
  description,
  align = "center",
}: {
  eyebrow: string;
  title: string;
  description: string;
  align?: "center" | "left";
}) {
  return (
    <div className={align === "center" ? "mx-auto max-w-[760px] text-center" : "max-w-[680px]"}>
      <span className="dc-eyebrow">{eyebrow}</span>
      <h2
        className="mt-5 font-extrabold tracking-tight leading-[1.15]"
        style={{ fontSize: "clamp(1.9rem, 3.2vw, 2.75rem)", color: "hsl(var(--dc-navy))" }}
      >
        {title}
      </h2>
      <p className="mt-5 text-[16px] dc-muted leading-relaxed">{description}</p>
    </div>
  );
}

function OnboardingSection() {
  return (
    <section id="how-it-works" className="scroll-mt-28 bg-[hsl(var(--dc-bg-soft))] py-20 lg:py-24">
      <div className="max-w-[1240px] mx-auto px-6">
        <SectionHeading
          eyebrow="Personal onboarding, included"
          title="From sign-up to your first order, together."
          description="You know your print business. We know the platform. We will help turn your products, pricing and production routine into an online workflow your team can trust."
        />

        <div className="mt-12 grid md:grid-cols-3 gap-5 lg:gap-7">
          {onboardingSteps.map(({ number, Icon, colour, title, description, note }) => (
            <article key={number} className="dc-card relative overflow-hidden p-7 lg:p-8 flex flex-col">
              <div className="flex items-center justify-between gap-4">
                <div
                  className="h-12 w-12 rounded-2xl flex items-center justify-center"
                  style={{
                    color: `hsl(var(--dc-${colour}))`,
                    background: `hsl(var(--dc-${colour}) / 0.1)`,
                  }}
                >
                  <Icon className="h-6 w-6" strokeWidth={1.8} />
                </div>
                <span
                  className="text-[2.6rem] font-extrabold leading-none tracking-[-0.06em]"
                  style={{ color: `hsl(var(--dc-${colour}) / 0.22)` }}
                  aria-hidden="true"
                >
                  {number}
                </span>
              </div>
              <h3 className="mt-6 text-xl font-bold" style={{ color: "hsl(var(--dc-navy))" }}>
                {title}
              </h3>
              <p className="mt-3 text-[14px] dc-muted leading-relaxed flex-1">{description}</p>
              <p
                className="mt-6 pt-4 border-t border-[hsl(var(--dc-border))] text-[11px] font-bold uppercase tracking-[0.11em]"
                style={{ color: "hsl(var(--dc-navy))" }}
              >
                {note}
              </p>
            </article>
          ))}
        </div>

        <div className="mt-9 dc-card p-6 lg:px-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="flex items-start gap-4 max-w-[650px]">
            <div
              className="h-11 w-11 rounded-full flex items-center justify-center shrink-0"
              style={{ color: "hsl(var(--dc-blue))", background: "hsl(var(--dc-blue) / 0.1)" }}
            >
              <Headphones className="h-5 w-5" />
            </div>
            <div>
              <h3 className="font-bold text-[16px]" style={{ color: "hsl(var(--dc-navy))" }}>
                A real person guides your setup
              </h3>
              <p className="mt-1 text-[14px] dc-muted leading-relaxed">
                Bring your print knowledge. We will bring the product knowledge and stay with you through testing and team handover.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-3 shrink-0">
            <Link to="/contact" className="dc-btn dc-btn-primary" style={{ padding: "0.7rem 1.25rem" }}>
              Talk through your setup <ArrowRight className="h-4 w-4" />
            </Link>
            <Link to="/try" className="dc-btn dc-btn-outline" style={{ padding: "0.7rem 1.25rem" }}>
              Explore the demo
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}

function StorefrontSection() {
  return (
    <section id="storefront" className="scroll-mt-28 bg-[hsl(var(--dc-surface))] py-20 lg:py-24">
      <div className="max-w-[1240px] mx-auto px-6">
        <SectionHeading
          eyebrow="Your brand, your way"
          title="A storefront that looks like your business"
          description="Start with a polished, proven ordering experience. Add bespoke design only where your business needs it."
        />

        <div className="mt-12 grid lg:grid-cols-2 gap-6 lg:gap-8 items-stretch">
          <article className="dc-card p-7 sm:p-9 lg:p-10 border-2 border-[hsl(var(--dc-blue)/0.24)]">
            <div className="flex items-start justify-between gap-5">
              <div
                className="h-12 w-12 rounded-2xl flex items-center justify-center"
                style={{ color: "hsl(var(--dc-blue))", background: "hsl(var(--dc-blue) / 0.1)" }}
              >
                <Store className="h-6 w-6" strokeWidth={1.8} />
              </div>
              <span
                className="rounded-full px-3 py-1 text-[11px] font-bold uppercase tracking-[0.1em]"
                style={{ color: "hsl(var(--dc-navy))", background: "hsl(var(--dc-green) / 0.1)" }}
              >
                Included
              </span>
            </div>
            <p className="mt-7 text-[12px] font-bold uppercase tracking-[0.14em]" style={{ color: "hsl(var(--dc-blue))" }}>
              Turnkey storefront
            </p>
            <h3 className="mt-2 text-2xl font-extrabold" style={{ color: "hsl(var(--dc-navy))" }}>
              Your identity, built in
            </h3>
            <p className="mt-3 text-[14px] dc-muted leading-relaxed">
              Everything your customers need to order confidently, presented under your brand and ready for your team to manage.
            </p>
            <ul className="mt-7 space-y-4">
              {[
                "Your logo, brand colours, fonts and hero imagery",
                "Your own domain, contact information and business details",
                "Control over products, papers, finishes, prices and delivery",
                "Mobile-friendly uploads, live previews and customer accounts",
              ].map((item) => (
                <li key={item} className="flex items-start gap-3 text-[14px] leading-relaxed" style={{ color: "hsl(var(--dc-navy))" }}>
                  <span
                    className="mt-0.5 h-5 w-5 rounded-full flex items-center justify-center shrink-0"
                    style={{ background: "hsl(var(--dc-green) / 0.12)", color: "hsl(var(--dc-green))" }}
                  >
                    <Check className="h-3 w-3" strokeWidth={3} />
                  </span>
                  {item}
                </li>
              ))}
            </ul>
          </article>

          <article
            className="relative overflow-hidden rounded-[24px] p-7 sm:p-9 lg:p-10 border border-[hsl(var(--dc-navy)/0.15)]"
            style={{ background: "linear-gradient(145deg, hsl(var(--dc-navy)), hsl(var(--dc-navy-deep)))" }}
          >
            <div
              className="absolute -right-20 -top-20 h-64 w-64 rounded-full pointer-events-none"
              style={{ background: "hsl(var(--dc-sky) / 0.12)", filter: "blur(2px)" }}
              aria-hidden="true"
            />
            <div className="relative">
              <div className="flex items-start justify-between gap-5">
                <div className="h-12 w-12 rounded-2xl flex items-center justify-center bg-[hsl(var(--dc-surface))]/10 text-[hsl(var(--dc-sky))]">
                  <Code2 className="h-6 w-6" strokeWidth={1.8} />
                </div>
                <span className="rounded-full px-3 py-1 text-[11px] font-bold uppercase tracking-[0.1em] bg-[hsl(var(--dc-surface))]/10 text-[hsl(var(--dc-on-dark))]/80">
                  Optional
                </span>
              </div>
              <p className="mt-7 text-[12px] font-bold uppercase tracking-[0.14em] text-[hsl(var(--dc-sky))]">
                Bespoke storefront
              </p>
              <h3 className="mt-2 text-2xl font-extrabold text-[hsl(var(--dc-on-dark))]">Something more specific?</h3>
              <p className="mt-3 text-[14px] text-[hsl(var(--dc-on-dark))]/70 leading-relaxed">
                For a custom homepage, campaign pages or a more tailored customer journey, we can design a bespoke front end around the same proven print engine.
              </p>
              <ul className="mt-7 space-y-4">
                {[
                  "Custom page layouts, content and visual design",
                  "Campaign or customer-specific landing pages",
                  "A separate project, shaped and scoped around your needs",
                ].map((item) => (
                  <li key={item} className="flex items-start gap-3 text-[14px] leading-relaxed text-[hsl(var(--dc-on-dark))]/90">
                    <span className="mt-0.5 h-5 w-5 rounded-full flex items-center justify-center shrink-0 bg-[hsl(var(--dc-surface))]/10 text-[hsl(var(--dc-sky))]">
                      <Check className="h-3 w-3" strokeWidth={3} />
                    </span>
                    {item}
                  </li>
                ))}
              </ul>
              <Link to="/contact" className="dc-btn dc-btn-light-outline mt-8 w-full sm:w-auto !whitespace-normal text-center" style={{ padding: "0.7rem 1.25rem" }}>
                Discuss a custom storefront <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </article>
        </div>

        <p className="mt-8 text-center text-[14px] dc-muted">
          The ordering engine stays proven. <strong style={{ color: "hsl(var(--dc-navy))" }}>The personality is yours.</strong>
        </p>
      </div>
    </section>
  );
}

function FaqSection() {
  return (
    <section id="faqs" className="scroll-mt-28 bg-[hsl(var(--dc-bg-soft))] py-20 lg:py-24">
      <div className="max-w-[1100px] mx-auto px-6 grid lg:grid-cols-[0.72fr_1.28fr] gap-10 lg:gap-16 items-start">
        <div className="lg:sticky lg:top-36">
          <SectionHeading
            align="left"
            eyebrow="Straight answers"
            title="Questions before you commit?"
            description="The practical details, without the sales fog. Open any question, or talk through your own setup with us."
          />
          <div className="mt-7 flex flex-wrap gap-3">
            <Link to="/contact" className="dc-btn dc-btn-primary" style={{ padding: "0.7rem 1.2rem" }}>
              Ask us anything <ArrowRight className="h-4 w-4" />
            </Link>
            <Link to="/try" className="dc-btn dc-btn-outline" style={{ padding: "0.7rem 1.2rem" }}>
              Try the demo
            </Link>
          </div>
          <div className="mt-8 flex items-center gap-3 text-[12px] dc-muted">
            <MonitorSmartphone className="h-4 w-4" style={{ color: "hsl(var(--dc-green))" }} />
            <span>Live product demo · No signup needed</span>
          </div>
        </div>

        <div className="space-y-3">
          {faqs.map(({ question, answer }, index) => (
            <details key={question} className="dc-card group overflow-hidden" open={index === 0}>
              <summary className="cursor-pointer list-none px-5 sm:px-6 py-5 flex items-center justify-between gap-5 font-bold text-[15px] leading-snug focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--dc-blue)/0.35)] focus-visible:ring-inset">
                <span>{question}</span>
                <span
                  className="h-8 w-8 rounded-full flex items-center justify-center shrink-0 transition-colors bg-[hsl(var(--dc-blue)/0.08)] text-[hsl(var(--dc-blue))] group-open:bg-[hsl(var(--dc-blue))] group-open:text-[hsl(var(--dc-on-dark))]"
                  aria-hidden="true"
                >
                  <Plus className="h-4 w-4 transition-transform duration-200 group-open:rotate-45" />
                </span>
              </summary>
              <div className="px-5 sm:px-6 pb-6 pr-16 sm:pr-[4.5rem] text-[14px] dc-muted leading-relaxed">
                {answer}
              </div>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

export default function MarketingSalesGuide() {
  return (
    <>
      <OnboardingSection />
      <StorefrontSection />
      <FaqSection />
    </>
  );
}
