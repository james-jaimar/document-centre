import {useMyCompany} from "@/hooks/useMyCompany";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { withAuthRedirect } from "@/lib/auth/authReturnPath";
import { ArrowLeft, ShoppingCart, User, LogOut, Settings as SettingsIcon, ClipboardList, LogIn, MapPin, ChevronDown, BookOpen, Menu } from "lucide-react";
import { useBookshelfEnabled } from "@/hooks/useBookshelf";
import { useBuildAPackEnabled } from "@/hooks/useProgrammes";
import { useAuth } from "@/hooks/useAuth";
import { useTenantFromSlug } from "@/hooks/useTenantFromSlug";
import { useTenantBranding } from "@/hooks/useTenantBranding";
import { useCartItemCount } from "@/hooks/useCart";
import { useTenantSlug } from "@/hooks/useTenantSlug";
import { useStorefrontNav } from "@/hooks/useStorefrontNav";
import { setTenantSignOutFlag, isAnonymousUser, resolvePostSignOutPath, normaliseExternalUrl } from "@/lib/tenantSignOut";
import { useQueryClient } from "@tanstack/react-query";
import { cn } from "@/lib/utils";
import { useBranch, clearSavedBranch } from "@/contexts/BranchContext";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import MessagesBell from "@/components/customer/MessagesBell";
import CountryFlagBadge from "@/components/customer/CountryFlagBadge";
import { useRegionalPricing } from "@/hooks/useRegionalPricing";
import { Button } from "@/components/ui/button";


export default function CustomerHeader() {
  const { slug, tenantPath } = useTenantSlug();
  const navigate = useNavigate();
  const location = useLocation();
  const { user, signOut } = useAuth();
  const { tenant } = useTenantFromSlug();
  const { data: branding } = useTenantBranding(tenant?.id ?? null);
  const queryClient = useQueryClient();
  const isAnon = isAnonymousUser(user);
  const { activeBranch, isMultiBranch, openPicker, loading: branchesLoading } = useBranch();
  const { multiCurrency } = useRegionalPricing();
  const { homePath, shopPath, shopEnabled, showHomeLink } = useStorefrontNav();
  const { data: bookshelfEnabled } = useBookshelfEnabled();
  const {data:company}=useMyCompany();
  const { data: buildAPackEnabled } = useBuildAPackEnabled();


  const handleSignOut = async () => {
    if (slug) setTenantSignOutFlag(slug);
    if (tenant?.id) clearSavedBranch(tenant.id);
    await signOut();
    queryClient.clear();
    // Stay on the Print Centre instead of bouncing to the brand's public site.
    window.location.href = resolvePostSignOutPath(slug);
  };
  const cartCount = useCartItemCount();
  // Treat anonymous users as guests — only show full nav for real users
  const isAuthenticated = !!user && !isAnon;

  const portalName = branding?.portal_name || tenant?.name || "Print Centre";

  // Logo resolution: explicit branding > tenant table > extract from scraped header HTML
  let logoUrl = branding?.logo_url || tenant?.logo_url || "";
  if (!logoUrl && branding?.facsimile_enabled && branding?.header_html) {
    const match = branding.header_html.match(/<img[^>]+src=["']([^"']+)["']/i);
    if (match?.[1]) logoUrl = match[1];
  }
  const initial = (user?.email?.[0] || "U").toUpperCase();
  const mainSiteUrl = normaliseExternalUrl(branding?.origin_url);
  const showBackToWebsite = !showHomeLink && !!mainSiteUrl;

  // Build nav items based on auth state
  const publicNavItems = [
    ...(showHomeLink ? [{ to: homePath, label: "Home", end: true }] : []),
    ...(shopEnabled ? [{ to: shopPath, label: "Shop", end: false }] : []),
    ...(shopEnabled ? [] : [{ to: tenantPath("orders/new"), label: "Create", end: false }]),
    { to: tenantPath("cart"), label: "Cart", end: false },
  ];
  const authNavItems = [
    ...(showHomeLink ? [{ to: homePath, label: "Home", end: true }] : []),
    ...(shopEnabled ? [{ to: shopPath, label: "Shop", end: false }] : []),
    ...(shopEnabled ? [] : [{ to: tenantPath("orders/new"), label: "Create", end: false }]),
    { to: tenantPath("orders"), label: "Orders", end: false },
    ...(bookshelfEnabled === true ? [{ to: tenantPath("bookshelf"), label: "Bookshelf", end: false }] : []),
    ...(buildAPackEnabled === true ? [{ to: tenantPath("programmes"), label: "Build a Pack", end: false }] : []),
    { to: tenantPath("quotes"), label: "Quotes", end: false },
    { to: tenantPath("cart"), label: "Cart", end: false },
    {to:tenantPath("account/company"),label:"Company & team",end:false},
    ...(company ? [{to:tenantPath("account/approvals"),label:"Company approvals",end:false}]:[]),
    { to: tenantPath("account"), label: "My Account", end: false },
  ];
  const navItems = isAuthenticated ? authNavItems : publicNavItems;

  // Right controls renderer
  const renderRightControls = () => {
    if (!isAuthenticated) {
      return (
        <>
          <Link
            to={tenantPath("cart")}
            className="relative rounded-xl p-2 hover:bg-secondary transition-colors"
            aria-label="Cart"
          >
            <ShoppingCart className="h-5 w-5 text-muted-foreground" />
            {cartCount > 0 && (
              <span
                className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[9px] font-bold text-primary-foreground"
                style={{ background: "hsl(var(--tenant-primary, var(--primary)))" }}
              >
                {cartCount}
              </span>
            )}
          </Link>
          <Link
            to={withAuthRedirect(tenantPath("auth"), location)}
            className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors hover:bg-secondary"
          >
            <LogIn className="h-4 w-4" />
            Sign In
          </Link>
        </>
      );
    }

    return (
      <>
        {bookshelfEnabled === true && <Button asChild variant="ghost" size="icon" className="xl:hidden" title="My Bookshelf">
          <Link to={tenantPath("bookshelf")} aria-label="My Bookshelf"><BookOpen className="h-5 w-5" /></Link>
        </Button>}
        <Link
          to={tenantPath("cart")}
          className="relative rounded-xl p-2 hover:bg-secondary transition-colors"
          aria-label="Cart"
        >
          <ShoppingCart className="h-5 w-5 text-muted-foreground" />
          {cartCount > 0 && (
            <span
              className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[9px] font-bold text-primary-foreground"
              style={{ background: "hsl(var(--tenant-primary, var(--primary)))" }}
            >
              {cartCount}
            </span>
          )}
        </Link>

        <MessagesBell />

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              className="rounded-full border border-border bg-card shadow-sm hover:shadow-md transition-shadow p-1"
              aria-label="Account menu"
            >
              <div
                className="flex h-9 w-9 items-center justify-center rounded-full text-sm font-semibold text-primary-foreground"
                style={{
                  background:
                    "linear-gradient(135deg, hsl(var(--tenant-primary, var(--primary))), hsl(var(--tenant-accent, var(--tenant-primary, var(--primary)))))",
                }}
              >
                {initial}
              </div>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuLabel className="truncate">{user?.email ?? "Account"}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => navigate(tenantPath("account"))}>
              <SettingsIcon className="mr-2 h-4 w-4" />
              My Account
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => navigate(tenantPath("orders"))}>
              <ClipboardList className="mr-2 h-4 w-4" />
              My Orders
            </DropdownMenuItem>
            {bookshelfEnabled === true && <DropdownMenuItem onClick={() => navigate(tenantPath("bookshelf"))}>
              <BookOpen className="mr-2 h-4 w-4" />
              My Bookshelf
            </DropdownMenuItem>}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={handleSignOut}>
              <LogOut className="mr-2 h-4 w-4" />
              Sign Out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </>
    );
  };

  const logoContent = logoUrl ? (
    <img
      src={logoUrl}
      alt={portalName}
      className="h-12 w-auto max-w-[160px] object-contain sm:h-16 sm:max-w-[220px] xl:max-w-[260px]"
    />
  ) : (
    <span className="text-lg font-semibold text-foreground truncate">{portalName}</span>
  );

  return (
    <header className="print-topbar !h-auto min-h-[88px] flex-wrap !gap-x-3 gap-y-2 !px-4 py-3 sm:!px-6 lg:!px-10">
      <Link to={homePath} className="flex min-w-0 max-w-[50%] items-center shrink-0">
        {logoContent}
      </Link>

      {/* Branch indicator — always visible while loading or for multi-branch tenants */}
      {branchesLoading ? (
        <div
          className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-muted-foreground border border-border/50 ml-2 shrink-0"
          title="Loading branches"
        >
          <span className="h-3 w-3 rounded-full border-2 border-muted-foreground/30 border-t-muted-foreground/70 animate-spin" />
          <span>Loading branches…</span>
        </div>
      ) : isMultiBranch ? (
        <button
          onClick={openPicker}
          className={cn(
            "flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ml-2 shrink-0 border",
            activeBranch
              ? "text-muted-foreground hover:text-foreground hover:bg-secondary/80 border-border/50"
              : "text-foreground hover:bg-secondary/80 border-primary/40",
          )}
          title={activeBranch ? "Change branch" : "Select your branch"}
        >
          <MapPin className="h-3.5 w-3.5 shrink-0" style={{ color: "hsl(var(--tenant-primary, var(--primary)))" }} />
          <span className="truncate max-w-[140px]">{activeBranch?.name ?? "Select branch"}</span>
          <ChevronDown className="h-3 w-3 shrink-0 opacity-50" />
        </button>
      ) : activeBranch ? (
        <div
          aria-disabled="true"
          className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-muted-foreground border border-border/50 ml-2 shrink-0"
          title={activeBranch.name}
        >
          <MapPin className="h-3.5 w-3.5 shrink-0" style={{ color: "hsl(var(--tenant-primary, var(--primary)))" }} />
          <span className="truncate max-w-[140px]">{activeBranch.name}</span>
        </div>
      ) : null}

      {(tenant?.show_country_selector || multiCurrency) && <CountryFlagBadge countryCode={tenant?.country_code} />}




      <nav aria-label="Main navigation" className="hidden xl:flex items-center gap-4 mx-auto whitespace-nowrap">
        {navItems.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) => cn("header-nav-link", isActive && "active")}
          >
            {item.label}
          </NavLink>
        ))}
      </nav>

      <div className="ml-auto xl:ml-0 flex shrink-0 items-center gap-1 sm:gap-2">
        {showBackToWebsite && mainSiteUrl && (
          <a
            href={mainSiteUrl}
            className="hidden md:inline-flex items-center gap-1.5 rounded-lg border border-border/70 px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground whitespace-nowrap"
          >
            <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
            Back to website
          </a>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="xl:hidden" aria-label="Navigation menu">
              <Menu className="h-5 w-5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48 xl:hidden">
            {showBackToWebsite && mainSiteUrl && (
              <>
                <DropdownMenuItem asChild className="md:hidden">
                  <a href={mainSiteUrl} className="flex items-center gap-2">
                    <ArrowLeft className="h-3.5 w-3.5" />
                    Back to website
                  </a>
                </DropdownMenuItem>
                <DropdownMenuSeparator className="md:hidden" />
              </>
            )}
            {navItems.map((item) => (
              <DropdownMenuItem key={item.to} asChild>
                <Link to={item.to}>{item.label}</Link>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        {renderRightControls()}
      </div>
    </header>
  );
}
