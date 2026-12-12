import { ReactNode } from "react";
import { Link } from "react-router-dom";
import Logo from "@/components/marketing/MarketingLogo";
import { getMarketingBrand } from "@/lib/marketingBrand";

const navLink = "hover:text-[hsl(var(--dc-blue))]";

export default function GuidesLayout({ children }: { children: ReactNode }) {
  const brand = getMarketingBrand();
  return (
    <div className="dc-marketing min-h-screen flex flex-col">
      <header className="sticky top-0 z-50 bg-white/95 backdrop-blur-sm border-b border-[hsl(var(--dc-border))]">
        <div className="max-w-[1240px] mx-auto px-4 sm:px-6 h-20 sm:h-[112px] flex items-center justify-between gap-4">
          <Link to="/" aria-label={`${brand.name} home`}><Logo /></Link>
          <nav aria-label="Main navigation" className="hidden lg:flex items-center gap-8 text-[14px] font-medium" style={{ color: "hsl(var(--dc-navy))" }}>
            <Link to="/#features" className={navLink}>Features</Link>
            <Link to="/pricing" className={navLink}>Pricing</Link>
            <Link to="/guides" className="text-[hsl(var(--dc-blue))]">Guides</Link>
            <Link to="/contact" className={navLink}>Contact</Link>
          </nav>
          <div className="flex items-center gap-3">
            <Link to="/guides" className="lg:hidden text-sm font-semibold" style={{ color: "hsl(var(--dc-navy))" }}>Guides</Link>
            <Link to="/try" className="dc-btn dc-btn-primary !px-3 sm:!px-5">Try it now</Link>
          </div>
        </div>
      </header>
      <main className="flex-1">{children}</main>
      <footer className="bg-white border-t border-[hsl(var(--dc-border))] py-10">
        <div className="max-w-[1240px] mx-auto px-6 flex flex-wrap items-center justify-between gap-6">
          <Link to="/"><Logo /></Link>
          <nav className="flex flex-wrap gap-7 text-sm font-medium" style={{ color: "hsl(var(--dc-navy))" }}>
            <Link to="/pricing" className={navLink}>Pricing</Link>
            <Link to="/guides" className={navLink}>Guides</Link>
            <Link to="/try" className={navLink}>Live demo</Link>
            <Link to="/contact" className={navLink}>Contact</Link>
          </nav>
        </div>
        <div className="max-w-[1240px] mx-auto px-6 mt-8 pt-5 border-t border-[hsl(var(--dc-border))] flex flex-wrap gap-3 justify-between text-xs dc-muted">
          <span>© {new Date().getFullYear()} {brand.name}. All rights reserved.</span>
          <span><Link to="/privacy" className={navLink}>Privacy</Link> · <Link to="/terms" className={navLink}>Terms</Link></span>
        </div>
      </footer>
    </div>
  );
}
