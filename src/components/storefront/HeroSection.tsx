import { Button } from "@/components/ui/button";
import { ArrowRight } from "lucide-react";
import type { StorefrontPagesConfig } from "@/hooks/useStorefrontPages";
import defaultHero from "@/assets/storefront-hero.jpg.asset.json";

interface Props {
  config: StorefrontPagesConfig;
  heroImageUrl?: string | null;
  onPrimary: () => void;
  onSecondary: () => void;
}

const HEIGHTS: Record<string, string> = {
  standard: "md:min-h-[420px]",
  tall: "md:min-h-[560px]",
  screen: "md:min-h-[calc(100vh-160px)]",
};

export default function HeroSection({ config, heroImageUrl, onPrimary, onSecondary }: Props) {
  const image = config.hero_image_url || heroImageUrl || defaultHero.url;
  const full = config.hero_layout === "full";
  const height = HEIGHTS[config.hero_height] ?? HEIGHTS.standard;
  const align = config.hero_align ?? "left";
  const specs = config.hero_spec_items ?? [];

  const copy = (
    <>
      {config.hero_eyebrow && (
        <p className="mb-3 text-[11px] font-semibold uppercase tracking-[0.18em] text-foreground/70">
          {config.hero_eyebrow}
        </p>
      )}
      <h1 className="sf-hero-title break-words text-foreground">{config.hero_heading}</h1>
      <p className="mt-4 max-w-[44ch] text-[15px] leading-relaxed text-foreground/80">
        {config.hero_subcopy}
      </p>

      <div className="mt-6 flex flex-col items-stretch gap-3 sm:mt-7 sm:flex-row sm:flex-wrap sm:items-center sm:gap-5">
        <Button
          size="lg"
          className="h-12 w-full rounded-none px-7 text-[12px] font-bold uppercase tracking-[0.12em] sm:w-auto"
          onClick={onPrimary}
        >
          {config.hero_cta_primary}
        </Button>

        {config.hero_cta_secondary &&
          (config.hero_secondary_style === "link" ? (
            <Button
              variant="link"
              onClick={onSecondary}
              className="group h-auto whitespace-normal px-0 py-1 text-[12px] font-semibold uppercase tracking-[0.12em] text-foreground sm:justify-start"
            >
              {config.hero_cta_secondary}
              <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
            </Button>
          ) : (
            <Button
              size="lg"
              variant="outline"
              className="h-12 w-full rounded-none border-2 border-primary bg-background/90 px-7 text-[12px] font-bold uppercase tracking-[0.12em] text-primary hover:bg-background sm:w-auto"
              onClick={onSecondary}
            >
              {config.hero_cta_secondary}
            </Button>
          ))}
      </div>

      {specs.length > 0 && (
        <ul
          className={`mt-7 flex flex-col gap-2 border-t pt-4 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-5 sm:gap-y-2 ${
            align === "center" ? "sm:justify-center" : ""
          }`}
        >
          {specs.map((spec, i) => (
            <li
              key={spec}
              className={`text-[11px] font-medium uppercase tracking-[0.12em] text-foreground/70 ${
                i ? "sm:border-l sm:pl-5" : ""
              }`}
            >
              {spec}
            </li>
          ))}
        </ul>
      )}
    </>
  );

  /** Phones: picture on top, words underneath — never text over image. */
  const stacked = (
    <section className="border-b bg-background md:hidden">
      <div className="relative aspect-[4/3] w-full bg-muted sm:aspect-[16/9]">
        <img
          src={image}
          alt={config.hero_heading}
          className="absolute inset-0 h-full w-full object-cover"
          loading="eager"
        />
      </div>
      <div className={`sf-container py-8 ${align === "center" ? "text-center" : ""}`}>{copy}</div>
    </section>
  );

  if (full) {
    const place =
      align === "center"
        ? "justify-center text-center"
        : align === "right"
          ? "justify-end"
          : "justify-start";
    return (
      <>
        {stacked}
        <section className={`relative hidden overflow-hidden border-b md:block ${height}`}>
          <img
            src={image}
            alt={config.hero_heading}
            className="absolute inset-0 h-full w-full object-cover object-center"
            loading="eager"
          />
          <div className={`sf-container relative flex items-center py-10 ${height}`}>
            <div className={`flex w-full ${place}`}>
              <div className="max-w-[560px]">{copy}</div>
            </div>
          </div>
        </section>
      </>
    );
  }

  return (
    <>
      {stacked}
      <section className="hidden border-b bg-background md:block">
        <div className="sf-container">
        <div className="grid grid-cols-[minmax(0,48fr)_minmax(0,52fr)] items-stretch">
          <div className="flex min-w-0 items-center">
            <div className={`w-full py-10 pr-6 lg:pr-10 ${align === "center" ? "text-center" : align === "right" ? "text-right" : ""}`}>
              {copy}
            </div>
          </div>

          <div className={`relative bg-muted ${height}`}>
            <img
              src={image}
              alt={config.hero_heading}
              className="absolute inset-0 h-full w-full object-cover"
              loading="eager"
            />
          </div>
        </div>
        </div>
      </section>
    </>
  );
}
