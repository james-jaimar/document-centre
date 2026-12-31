import CompanyAccount from "@/pages/dashboard/CompanyAccount";
import CompanyApprovals from "@/pages/dashboard/CompanyApprovals";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Route, Routes, Navigate } from "react-router-dom";
import OAuthReturnRedirect from "@/components/auth/OAuthReturnRedirect";
import DocumentCentreSiteBoundary from "@/components/DocumentCentreSiteBoundary";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider } from "@/hooks/useAuth";
import { TenantProvider } from "@/hooks/useTenantContext";
import { ImpersonationProvider } from "@/contexts/ImpersonationContext";
import { ImpersonationBanner } from "@/components/ImpersonationBanner";
import { useGAPageViews } from "@/hooks/useGAPageViews";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import AppLayout from "@/components/AppLayout";
import BranchLayout from "@/components/BranchLayout";
import CustomerLayout from "@/components/CustomerLayout";
import DemoGateGuard from "@/components/legal/DemoGateGuard";
import SoftLaunchGuard from "@/components/storefront/SoftLaunchGuard";

import Auth from "@/pages/Auth";
import AuthCallback from "@/pages/AuthCallback";
import AuthVerify from "@/pages/AuthVerify";
import ResetPassword from "@/pages/ResetPassword";
import Welcome from "@/pages/Welcome";
import Activate from "@/pages/Activate";
import NotFound from "@/pages/NotFound";
import { StorefrontRedirect } from "@/components/StorefrontRedirect";
import { AppEntryRedirect } from "@/components/AppEntryRedirect";
import { SubdomainWrapper, useSubdomainTenant } from "@/components/SubdomainRouter";
import BranchSlugRoute from "@/components/BranchSlugRoute";
import { isPlatformHost } from "@/lib/tenantUrl";

import MarketingLanding from "@/pages/MarketingLanding";
import Try from "@/pages/Try";
import GuidesIndex from "@/pages/guides/GuidesIndex";
import GuideArticle from "@/pages/guides/GuideArticle";
import Pricing from "@/pages/Pricing";
import Contact from "@/pages/Contact";
import PrivacyPolicy from "@/pages/legal/PrivacyPolicy";
import TermsOfService from "@/pages/legal/TermsOfService";
import LegalIndex from "@/pages/legal/LegalIndex";
import DataProcessingAddendum from "@/pages/legal/DataProcessingAddendum";
import AcceptableUsePolicy from "@/pages/legal/AcceptableUsePolicy";
import ServiceLevel from "@/pages/legal/ServiceLevel";
import BillingPolicy from "@/pages/legal/BillingPolicy";
import SubProcessors from "@/pages/legal/SubProcessors";
import SecurityStatement from "@/pages/legal/SecurityStatement";
import CookiePolicy from "@/pages/legal/CookiePolicy";
import PlatformDemoActivity from "@/pages/platform/PlatformDemoActivity";
import MobileUpload from "@/pages/MobileUpload";
import MicrosoftCallbackResult from "@/pages/oauth/MicrosoftCallbackResult";
import PayfastHandoff from "@/pages/PayfastHandoff";
import ImpersonationConsume from "@/pages/ImpersonationConsume";

// Customer
import CustomerDashboard from "@/pages/dashboard/CustomerDashboard";
import StorefrontIndex from "@/pages/storefront/StorefrontIndex";
import StorefrontShop from "@/pages/storefront/StorefrontShop";
import StorefrontProduct from "@/pages/storefront/StorefrontProduct";
import SamplePack from "@/pages/storefront/SamplePack";
import CustomerOrders from "@/pages/dashboard/CustomerOrders";
import CustomerBookshelf from "@/pages/dashboard/CustomerBookshelf";
import CustomerProgrammes from "@/pages/dashboard/CustomerProgrammes";
import ProgrammeBuilder from "@/pages/dashboard/ProgrammeBuilder";
import AdminProgrammes from "@/pages/admin/AdminProgrammes";
import AdminProgrammeDetail from "@/pages/admin/AdminProgrammeDetail";
import CustomerAccount from "@/pages/dashboard/CustomerAccount";
import NewOrder from "@/pages/dashboard/NewOrder";
import OrderFiles from "@/pages/dashboard/OrderFiles";
import OrderBuild from "@/pages/dashboard/OrderBuild";
import PhotoPrintsBuilder from "@/pages/dashboard/PhotoPrintsBuilder";
import TemplatedArtworkBuilder from "@/pages/dashboard/TemplatedArtworkBuilder";
import CanvasPrintsBuilder from "@/pages/dashboard/CanvasPrintsBuilder";
import Cart from "@/pages/dashboard/Cart";
import Checkout from "@/pages/dashboard/Checkout";
import OrderConfirmation from "@/pages/dashboard/OrderConfirmation";
import CustomerOrderDetail from "@/pages/dashboard/CustomerOrderDetail";
import PortalTerms from "@/pages/dashboard/PortalTerms";
import PortalPrivacy from "@/pages/dashboard/PortalPrivacy";
import CustomerQuotes from "@/pages/dashboard/CustomerQuotes";
import CustomerQuoteDetail from "@/pages/dashboard/CustomerQuoteDetail";

// Admin
import AdminDashboard from "@/pages/admin/AdminDashboard";
import AdminBranches from "@/pages/admin/AdminBranches";
import AdminProducts from "@/pages/admin/AdminProducts";
import AdminProductCatalogue from "@/pages/admin/AdminProductCatalogue";
import AdminPricing from "@/pages/admin/AdminPricing";
import AdminRateCard from "@/pages/admin/AdminRateCard";
import AdminCatalogPricing from "@/pages/admin/AdminCatalogPricing";
import AdminSuppliers from "@/pages/admin/AdminSuppliers";

import AdminDelivery from "@/pages/admin/AdminDelivery";
import AdminBranchDelivery from "@/pages/admin/AdminBranchDelivery";
import AdminUsers from "@/pages/admin/AdminUsers";
import AdminSettings from "@/pages/admin/AdminSettings";
import AdminCommunications from "@/pages/admin/AdminCommunications";
import AdminOrders from "@/pages/admin/AdminOrders";
import AdminOrderDetail from "@/pages/admin/AdminOrderDetail";
import AdminProductionQueue from "@/pages/admin/AdminProductionQueue";
import AdminBranchDetail from "@/pages/admin/AdminBranchDetail";
import AdminCustomers from "@/pages/admin/AdminCustomers";
import AdminCompanies from "@/pages/admin/AdminCompanies";
import AdminCompanyDetail from "@/pages/admin/AdminCompanyDetail";
import AdminCustomerDetail from "@/pages/admin/AdminCustomerDetail";
import AdminSentMail from "@/pages/admin/AdminSentMail";
import AdminDocuments from "@/pages/admin/AdminDocuments";
import AdminBindingArtworkAudit from "@/pages/admin/AdminBindingArtworkAudit";
import AdminQuotes from "@/pages/admin/AdminQuotes";
import AdminQuoteDetail from "@/pages/admin/AdminQuoteDetail";
import AdminQuoteCreate from "@/pages/admin/AdminQuoteCreate";
import AdminQuoteSpecCreate from "@/pages/admin/AdminQuoteSpecCreate";

// Branch portal
import BranchDashboard from "@/pages/branch/BranchDashboard";
import BranchOrders from "@/pages/branch/BranchOrders";
import BranchOrderDetail from "@/pages/branch/BranchOrderDetail";
import BranchProducts from "@/pages/branch/BranchProducts";
import BranchCatalogPricing from "@/pages/branch/BranchCatalogPricing";

import BranchDelivery from "@/pages/branch/BranchDelivery";
import BranchQuotes from "@/pages/branch/BranchQuotes";
import BranchQuoteDetail from "@/pages/branch/BranchQuoteDetail";
import BranchQuoteSpecCreate from "@/pages/branch/BranchQuoteSpecCreate";
import BranchSettings from "@/pages/branch/BranchSettings";
import BranchCustomers from "@/pages/branch/BranchCustomers";
import BranchCompanies from "@/pages/branch/BranchCompanies";
import BranchCompanyDetail from "@/pages/branch/BranchCompanyDetail";
import BranchSentMail from "@/pages/branch/BranchSentMail";
import BranchReports from "@/pages/branch/Reports";
import BranchDiscounts from "@/pages/branch/BranchDiscounts";

// Platform
import PlatformTenants from "@/pages/platform/PlatformTenants";
import PlatformUsers from "@/pages/platform/PlatformUsers";
import PlatformLiveActivity from "@/pages/platform/PlatformLiveActivity";
import { PresenceHeartbeat } from "@/hooks/usePresenceHeartbeat";
import PlatformSettings from "@/pages/platform/PlatformSettings";
import PlatformPricingRegions from "@/pages/platform/PlatformPricingRegions";
import PlatformProducts from "@/pages/platform/PlatformProducts";
import PlatformMasterPricing from "@/pages/platform/PlatformMasterPricing";
import PlatformCatalog from "@/pages/platform/PlatformCatalog";
import PlatformSubscriptions from "@/pages/platform/PlatformSubscriptions";
import PlatformBranchSubscriptions from "@/pages/platform/PlatformBranchSubscriptions";
import PlatformLegalStatus from "@/pages/platform/PlatformLegalStatus";
import PlatformLegalDocuments from "@/pages/platform/PlatformLegalDocuments";
import PlatformLegalEditor from "@/pages/platform/PlatformLegalEditor";
import PlatformAuditLog from "@/pages/platform/PlatformAuditLog";
import PlatformDemoPrintPricing from "@/pages/platform/PlatformDemoPrintPricing";
import PlatformImposition from "@/pages/platform/PlatformImposition";
import DocumentCentreLayout from "@/components/platform/DocumentCentreLayout";
import PlatformDocumentCentreOverview from "@/pages/platform/PlatformDocumentCentreOverview";
import PlatformDocumentCentreQueues from "@/pages/platform/PlatformDocumentCentreQueues";
import PlatformDocumentCentreWorkers from "@/pages/platform/PlatformDocumentCentreWorkers";
import PlatformDocumentCentreJobs from "@/pages/platform/PlatformDocumentCentreJobs";
import PlatformDocumentCentreAssets from "@/pages/platform/PlatformDocumentCentreAssets";
import PlatformDocumentCentreMetrics from "@/pages/platform/PlatformDocumentCentreMetrics";
import PlatformDocumentCentreStorage from "@/pages/platform/PlatformDocumentCentreStorage";
import PlatformDocumentCentreConfig from "@/pages/platform/PlatformDocumentCentreConfig";
import PlatformDocumentCentreAudit from "@/pages/platform/PlatformDocumentCentreAudit";
import PlatformSentMail from "@/pages/platform/PlatformSentMail";
import PlatformCommunications from "@/pages/platform/PlatformCommunications";
import PlatformEnquiries from "@/pages/platform/PlatformEnquiries";
import PlatformSitePreview, { PlatformSitePreviewStandalone } from "@/pages/platform/PlatformSitePreview";
import PlatformStorefronts from "@/pages/platform/PlatformStorefronts";
import PlatformPrintFloor from "@/pages/platform/PlatformPrintFloor";
import PlatformProductCategories from "@/pages/platform/PlatformProductCategories";
import PlatformStorefrontDetail from "@/pages/platform/PlatformStorefrontDetail";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      staleTime: 30_000,
      retry: 1,
    },
  },
});

const adminRoles = ["head_office_admin", "platform_admin"] as const;
const operationsRoles = ["branch_manager", "store_operator", "head_office_admin", "platform_admin"] as const;
const branchRoles = ["branch_manager", "store_operator", "head_office_admin", "platform_admin"] as const;

// Membership-role allowances (parallel to legacy app roles, evaluated together).
const adminMembershipRoles = ["owner", "admin"];
const operationsMembershipRoles = ["owner", "admin", "sales", "production", "accounts"];

function customerRoutes() {
  return (
    <>
      <Route index element={<StorefrontIndex />} />
      <Route path="dashboard" element={<CustomerDashboard />} />
      <Route path="print-centre" element={<CustomerDashboard />} />
      {/* Ecommerce storefront pages (platform-admin enabled per tenant) */}
      <Route path="shop" element={<StorefrontShop />} />
      <Route path="shop/c/:categorySlug" element={<StorefrontShop />} />
      <Route path="shop/:familySlug" element={<StorefrontProduct />} />
      <Route path="sample-pack" element={<SamplePack />} />

      {/* Public routes */}
      <Route path="orders/new" element={<NewOrder />} />
      <Route path="orders/new/photo-prints" element={<PhotoPrintsBuilder />} />
      <Route path="orders/new/canvas-prints" element={<CanvasPrintsBuilder />} />
      <Route path="orders/new/custom-artwork" element={<TemplatedArtworkBuilder />} />
      <Route path="orders/new/:familyId/custom-artwork" element={<TemplatedArtworkBuilder />} />
      <Route path="orders/new/:familyId" element={<OrderFiles />} />
      <Route path="orders/:id/files" element={<OrderFiles />} />
      <Route path="orders/:id/build" element={<OrderBuild />} />
      <Route path="orders/:id/photo-prints" element={<PhotoPrintsBuilder />} />
      <Route path="orders/:id/canvas-prints" element={<CanvasPrintsBuilder />} />
      <Route path="orders/:id/custom-artwork" element={<TemplatedArtworkBuilder />} />
      <Route path="cart" element={<Cart />} />
      <Route path="checkout" element={<SoftLaunchGuard><Checkout /></SoftLaunchGuard>} />
      <Route path="terms" element={<PortalTerms />} />
      <Route path="privacy" element={<PortalPrivacy />} />
      {/* Auth-required routes */}
      <Route path="orders/:id" element={<ProtectedRoute><CustomerOrderDetail /></ProtectedRoute>} />
      <Route path="orders/:id/confirmation" element={<ProtectedRoute><OrderConfirmation /></ProtectedRoute>} />
      <Route path="orders" element={<ProtectedRoute><CustomerOrders /></ProtectedRoute>} />
      <Route path="bookshelf" element={<ProtectedRoute><CustomerBookshelf /></ProtectedRoute>} />
      <Route path="programmes" element={<ProtectedRoute><CustomerProgrammes /></ProtectedRoute>} />
      <Route path="programmes/:id" element={<ProtectedRoute><ProgrammeBuilder /></ProtectedRoute>} />
      <Route path="quotes" element={<ProtectedRoute><CustomerQuotes /></ProtectedRoute>} />
      <Route path="quotes/:id" element={<ProtectedRoute><CustomerQuoteDetail /></ProtectedRoute>} />
      <Route path="account/company" element={<ProtectedRoute><CompanyAccount /></ProtectedRoute>} />
      <Route path="account/approvals" element={<ProtectedRoute><CompanyApprovals /></ProtectedRoute>} />
      <Route path="account/approvals/:id" element={<ProtectedRoute><CompanyApprovals /></ProtectedRoute>} />
      <Route path="account" element={<ProtectedRoute><CustomerAccount /></ProtectedRoute>} />
      <Route path="settings" element={<ProtectedRoute><CustomerAccount /></ProtectedRoute>} />
    </>
  );
}

function AppRoutes() {
  const { matched } = useSubdomainTenant();
  const onPlatformHost =
    typeof window === "undefined" ? true : isPlatformHost(window.location.hostname);

  return (
    <Routes>
      {/* Public */}
      <Route path="/auth" element={<Auth />} />
      <Route path="/t/:slug/auth" element={<Auth />} />
      <Route path="/t/:slug/:branchSlug/auth" element={<Auth />} />
      <Route path="/auth/callback" element={<AuthCallback />} />
      <Route path="/t/:slug/auth/callback" element={<AuthCallback />} />
      <Route path="/t/:slug/:branchSlug/auth/callback" element={<AuthCallback />} />
      <Route path="/auth/verify" element={<AuthVerify />} />
      <Route path="/t/:slug/auth/verify" element={<AuthVerify />} />
      <Route path="/t/:slug/:branchSlug/auth/verify" element={<AuthVerify />} />
      <Route path="/welcome" element={<Welcome />} />
      <Route path="/t/:slug/welcome" element={<Welcome />} />
      <Route path="/activate/:slug" element={<Activate />} />
      <Route path="/t/:tenantSlug/activate/:slug" element={<Activate />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/t/:slug/reset-password" element={<ResetPassword />} />
      <Route path="/t/:slug/:branchSlug/reset-password" element={<ResetPassword />} />

      {/* Public legal pages */}
      <Route path="/privacy" element={<PrivacyPolicy />} />
      <Route path="/terms" element={<TermsOfService />} />
      <Route path="/legal" element={<LegalIndex />} />
      <Route path="/legal/dpa" element={<DataProcessingAddendum />} />
      <Route path="/legal/aup" element={<AcceptableUsePolicy />} />
      <Route path="/legal/sla" element={<ServiceLevel />} />
      <Route path="/legal/billing" element={<BillingPolicy />} />
      <Route path="/legal/sub-processors" element={<SubProcessors />} />
      <Route path="/legal/security" element={<SecurityStatement />} />
      <Route path="/legal/cookies" element={<CookiePolicy />} />
      <Route path="/contact" element={<Contact />} />
      <Route path="/pricing" element={<Pricing />} />
      <Route path="/try" element={<Try />} />
      <Route path="/guides" element={<GuidesIndex />} />
      <Route path="/guides/:slug" element={<GuideArticle />} />

      {/* Public mobile upload — no auth required */}
      <Route path="/upload/:token" element={<MobileUpload />} />

      {/* OAuth popup result page — Microsoft connect flow redirects here */}
      <Route path="/oauth/microsoft/callback-result" element={<MicrosoftCallbackResult />} />

      {/* PayFast handoff — same-origin page that renders the signed form */}
      <Route path="/pay/payfast" element={<PayfastHandoff />} />

      {/* Impersonation handoff — opened in a new tab by staff */}
      <Route path="/impersonation/consume" element={<ImpersonationConsume />} />

      {/* Customer portal — slug-based storefront (public layout, auth only where needed) */}
      <Route path="/t/:slug" element={<DemoGateGuard><CustomerLayout /></DemoGateGuard>}>
        {customerRoutes()}
        {/* Branch-scoped variants: /t/:slug/:branchSlug/... */}
        <Route path=":branchSlug" element={<BranchSlugRoute />}>
          {customerRoutes()}
        </Route>
      </Route>

      {/* Customer portal — subdomain-based (same routes as /t/:slug but at root) — only when on a tenant subdomain */}
      {matched && (
        <>
          <Route path="/:branchSlug/auth" element={<Auth />} />
          <Route path="/:branchSlug/auth/callback" element={<AuthCallback />} />
          <Route path="/" element={<DemoGateGuard><CustomerLayout /></DemoGateGuard>}>
            {customerRoutes()}
            <Route path=":branchSlug" element={<BranchSlugRoute />}>
              {customerRoutes()}
            </Route>
          </Route>
        </>
      )}

      {/* Platform marketing landing — only when NOT on a tenant custom domain */}
      {!matched && onPlatformHost && <Route path="/" element={<MarketingLanding />} />}

      {/* Legacy /dashboard redirects to slug-based URL */}
      <Route path="/dashboard/*" element={<ProtectedRoute><StorefrontRedirect /></ProtectedRoute>} />

      {/* Branch Portal — dedicated layout */}
      <Route element={<ProtectedRoute allowedRoles={[...branchRoles]} allowedMembershipRoles={["branch_manager", "store_operator", "owner", "admin"]}><BranchLayout /></ProtectedRoute>}>
        <Route path="/branch" element={<BranchDashboard />} />
        <Route path="/branch/orders" element={<BranchOrders />} />
        <Route path="/branch/orders/:id" element={<BranchOrderDetail />} />
        <Route path="/branch/products" element={<BranchProducts />} />
        <Route path="/branch/catalog-pricing" element={<BranchCatalogPricing />} />
        <Route path="/branch/pricing" element={<Navigate to="/branch/catalog-pricing" replace />} />
        <Route path="/branch/rate-card" element={<Navigate to="/branch/catalog-pricing" replace />} />

        <Route path="/branch/delivery" element={<BranchDelivery />} />
        <Route path="/branch/quotes" element={<BranchQuotes />} />
        <Route path="/branch/quotes/new-spec" element={<BranchQuoteSpecCreate />} />
        <Route path="/branch/quotes/:id" element={<BranchQuoteDetail />} />
        <Route path="/branch/customers" element={<BranchCustomers />} />
        <Route path="/branch/companies" element={<BranchCompanies />} />
        <Route path="/branch/companies/:id" element={<BranchCompanyDetail />} />
        <Route path="/branch/sent-mail" element={<BranchSentMail />} />
        <Route path="/branch/reports" element={<BranchReports />} />
        <Route path="/branch/settings" element={<BranchSettings />} />
        <Route path="/branch/discounts" element={<BranchDiscounts />} />
      </Route>
      <Route path="/admin/branch/products" element={<Navigate to="/branch/products" replace />} />
      <Route path="/admin/branch/settings" element={<Navigate to="/branch/settings" replace />} />

      {/* Staged website deep links — full-window, platform-admin only */}
      <Route path="/site-preview/*" element={
        <ProtectedRoute allowedRoles={["platform_admin"]}>
          <PlatformSitePreviewStandalone />
        </ProtectedRoute>
      } />

      {/* Admin & Platform — shared AppLayout */}
      <Route element={<ProtectedRoute><AppLayout /></ProtectedRoute>}>
        {/* Admin — Operations */}
        <Route path="/admin" element={
          <ProtectedRoute allowedRoles={[...operationsRoles]} allowedMembershipRoles={operationsMembershipRoles}>
            <AdminDashboard />
          </ProtectedRoute>
        } />
        <Route path="/admin/orders" element={
          <ProtectedRoute allowedRoles={[...operationsRoles]} allowedMembershipRoles={operationsMembershipRoles}>
            <AdminOrders />
          </ProtectedRoute>
        } />
        <Route path="/admin/orders/:id" element={
          <ProtectedRoute allowedRoles={[...operationsRoles]} allowedMembershipRoles={operationsMembershipRoles}>
            <AdminOrderDetail />
          </ProtectedRoute>
        } />
        <Route path="/admin/quotes" element={
          <ProtectedRoute allowedRoles={[...operationsRoles]} allowedMembershipRoles={operationsMembershipRoles}>
            <AdminQuotes />
          </ProtectedRoute>
        } />
        <Route path="/admin/quotes/new" element={
          <ProtectedRoute allowedRoles={[...operationsRoles]} allowedMembershipRoles={operationsMembershipRoles}>
            <AdminQuoteCreate />
          </ProtectedRoute>
        } />
        <Route path="/admin/quotes/new-spec" element={
          <ProtectedRoute allowedRoles={[...operationsRoles]} allowedMembershipRoles={operationsMembershipRoles}>
            <AdminQuoteSpecCreate />
          </ProtectedRoute>
        } />
        <Route path="/admin/quotes/:id" element={
          <ProtectedRoute allowedRoles={[...operationsRoles]} allowedMembershipRoles={operationsMembershipRoles}>
            <AdminQuoteDetail />
          </ProtectedRoute>
        } />
        <Route path="/admin/programmes" element={
          <ProtectedRoute allowedRoles={[...operationsRoles]} allowedMembershipRoles={operationsMembershipRoles}>
            <AdminProgrammes />
          </ProtectedRoute>
        } />
        <Route path="/admin/programmes/:id" element={
          <ProtectedRoute allowedRoles={[...operationsRoles]} allowedMembershipRoles={operationsMembershipRoles}>
            <AdminProgrammeDetail />
          </ProtectedRoute>
        } />
        <Route path="/admin/production" element={
          <ProtectedRoute allowedRoles={[...operationsRoles]} allowedMembershipRoles={operationsMembershipRoles}>
            <AdminProductionQueue />
          </ProtectedRoute>
        } />

        {/* Admin — Configuration */}
        <Route path="/admin/branches" element={
          <ProtectedRoute allowedRoles={[...adminRoles]} allowedMembershipRoles={adminMembershipRoles}>
            <AdminBranches />
          </ProtectedRoute>
        } />
        <Route path="/admin/branches/:id" element={
          <ProtectedRoute allowedRoles={[...adminRoles]} allowedMembershipRoles={adminMembershipRoles}>
            <AdminBranchDetail />
          </ProtectedRoute>
        } />
        <Route path="/admin/products" element={
          <ProtectedRoute allowedRoles={[...adminRoles]} allowedMembershipRoles={adminMembershipRoles}>
            <AdminProductCatalogue />
          </ProtectedRoute>
        } />
        <Route path="/admin/binding-artwork-audit" element={
          <ProtectedRoute allowedRoles={[...adminRoles]} allowedMembershipRoles={adminMembershipRoles}>
            <AdminBindingArtworkAudit />
          </ProtectedRoute>
        } />
        {/* Tenant rate card (clone of master) */}
        <Route path="/admin/pricing" element={
          <ProtectedRoute allowedRoles={[...adminRoles]} allowedMembershipRoles={adminMembershipRoles}>
            <AdminRateCard />
          </ProtectedRoute>
        } />
        <Route path="/admin/catalog-pricing" element={
          <ProtectedRoute allowedRoles={[...adminRoles]} allowedMembershipRoles={adminMembershipRoles}>
            <AdminCatalogPricing />
          </ProtectedRoute>
        } />
        <Route path="/admin/suppliers" element={
          <ProtectedRoute allowedRoles={[...adminRoles]} allowedMembershipRoles={adminMembershipRoles}>
            <AdminSuppliers />
          </ProtectedRoute>
        } />

        <Route path="/admin/delivery" element={
          <ProtectedRoute allowedRoles={[...adminRoles]} allowedMembershipRoles={adminMembershipRoles}>
            <AdminDelivery />
          </ProtectedRoute>
        } />
        <Route path="/admin/branches/:id/delivery" element={
          <ProtectedRoute allowedRoles={[...adminRoles]} allowedMembershipRoles={adminMembershipRoles}>
            <AdminBranchDelivery />
          </ProtectedRoute>
        } />
        <Route path="/admin/users" element={
          <ProtectedRoute allowedRoles={[...adminRoles]} allowedMembershipRoles={adminMembershipRoles}>
            <AdminUsers />
          </ProtectedRoute>
        } />
        <Route path="/admin/customers" element={
          <ProtectedRoute allowedRoles={[...adminRoles]} allowedMembershipRoles={adminMembershipRoles}>
            <AdminCustomers />
          </ProtectedRoute>
        } />
        <Route path="/admin/customers/:id" element={
          <ProtectedRoute allowedRoles={[...adminRoles]} allowedMembershipRoles={adminMembershipRoles}>
            <AdminCustomerDetail />
          </ProtectedRoute>
        } />
        <Route path="/admin/companies" element={
          <ProtectedRoute allowedRoles={[...adminRoles]} allowedMembershipRoles={adminMembershipRoles}>
            <AdminCompanies />
          </ProtectedRoute>
        } />
        <Route path="/admin/companies/:id" element={
          <ProtectedRoute allowedRoles={[...adminRoles]} allowedMembershipRoles={adminMembershipRoles}>
            <AdminCompanyDetail />
          </ProtectedRoute>
        } />

        {/* Admin — Communications */}
        <Route path="/admin/communications" element={
          <ProtectedRoute allowedRoles={[...adminRoles]} allowedMembershipRoles={adminMembershipRoles}>
            <AdminCommunications />
          </ProtectedRoute>
        } />
        <Route path="/admin/sent-mail" element={
          <ProtectedRoute allowedRoles={[...adminRoles]} allowedMembershipRoles={adminMembershipRoles}>
            <AdminSentMail />
          </ProtectedRoute>
        } />
        <Route path="/admin/documents" element={
          <ProtectedRoute allowedRoles={[...adminRoles]} allowedMembershipRoles={adminMembershipRoles}>
            <AdminDocuments />
          </ProtectedRoute>
        } />

        {/* Admin — Settings */}
        <Route path="/admin/settings" element={
          <ProtectedRoute allowedRoles={[...adminRoles]} allowedMembershipRoles={adminMembershipRoles}>
            <AdminSettings />
          </ProtectedRoute>
        } />

        {/* Platform */}
        <Route path="/platform" element={
          <ProtectedRoute allowedRoles={["platform_admin"]}>
            <PlatformTenants />
          </ProtectedRoute>
        } />
        <Route path="/platform/live" element={
          <ProtectedRoute allowedRoles={["platform_admin"]}>
            <PlatformLiveActivity />
          </ProtectedRoute>
        } />
        <Route path="/platform/users" element={
          <ProtectedRoute allowedRoles={["platform_admin"]}>
            <PlatformUsers />
          </ProtectedRoute>
        } />
        <Route path="/platform/settings" element={
          <ProtectedRoute allowedRoles={["platform_admin"]}>
            <PlatformSettings />
          </ProtectedRoute>
        } />
        <Route path="/platform/sent-mail" element={
          <ProtectedRoute allowedRoles={["platform_admin"]}>
            <PlatformSentMail />
          </ProtectedRoute>
        } />
        <Route path="/platform/communications" element={
          <ProtectedRoute allowedRoles={["platform_admin"]}>
            <PlatformCommunications />
          </ProtectedRoute>
        } />
        <Route path="/platform/site-preview" element={
          <ProtectedRoute allowedRoles={["platform_admin"]}>
            <PlatformSitePreview />
          </ProtectedRoute>
        } />
        <Route path="/platform/enquiries" element={
          <ProtectedRoute allowedRoles={["platform_admin"]}>
            <PlatformEnquiries />
          </ProtectedRoute>
        } />
        <Route path="/platform/product-categories" element={
          <ProtectedRoute allowedRoles={["platform_admin"]}>
            <PlatformProductCategories />
          </ProtectedRoute>
        } />
        <Route path="/platform/printfloor" element={
          <ProtectedRoute allowedRoles={["platform_admin"]}>
            <PlatformPrintFloor />
          </ProtectedRoute>
        } />
        <Route path="/platform/storefronts" element={
          <ProtectedRoute allowedRoles={["platform_admin"]}>
            <PlatformStorefronts />
          </ProtectedRoute>
        } />
        <Route path="/platform/storefronts/:tenantId" element={
          <ProtectedRoute allowedRoles={["platform_admin"]}>
            <PlatformStorefrontDetail />
          </ProtectedRoute>
        } />
        <Route path="/platform/demo" element={
          <ProtectedRoute allowedRoles={["platform_admin"]}>
            <PlatformDemoActivity />
          </ProtectedRoute>
        } />
        <Route path="/platform/products" element={
          <ProtectedRoute allowedRoles={["platform_admin"]}>
            <PlatformProducts />
          </ProtectedRoute>
        } />
        <Route path="/platform/master-pricing" element={
          <ProtectedRoute allowedRoles={["platform_admin"]}>
            <PlatformMasterPricing />
          </ProtectedRoute>
        } />
        <Route path="/platform/catalog" element={
          <ProtectedRoute allowedRoles={["platform_admin"]}>
            <PlatformCatalog />
          </ProtectedRoute>
        } />
        <Route path="/platform/pricing" element={
          <ProtectedRoute allowedRoles={["platform_admin"]}>
            <PlatformPricingRegions />
          </ProtectedRoute>
        } />
        <Route path="/platform/subscriptions" element={
          <ProtectedRoute allowedRoles={["platform_admin"]}>
            <PlatformSubscriptions />
          </ProtectedRoute>
        } />
        <Route path="/platform/branch-subscriptions" element={
          <ProtectedRoute allowedRoles={["platform_admin"]}>
            <PlatformBranchSubscriptions />
          </ProtectedRoute>
        } />
        <Route path="/platform/legal-status" element={
          <ProtectedRoute allowedRoles={["platform_admin"]}>
            <PlatformLegalStatus />
          </ProtectedRoute>
        } />
        <Route path="/platform/legal" element={
          <ProtectedRoute allowedRoles={["platform_admin"]}>
            <PlatformLegalDocuments />
          </ProtectedRoute>
        } />
        <Route path="/platform/legal/:slug" element={
          <ProtectedRoute allowedRoles={["platform_admin"]}>
            <PlatformLegalEditor />
          </ProtectedRoute>
        } />
        <Route path="/platform/audit-log" element={
          <ProtectedRoute allowedRoles={["platform_admin"]}>
            <PlatformAuditLog />
          </ProtectedRoute>
        } />
        <Route path="/platform/demo-print-pricing" element={
          <ProtectedRoute allowedRoles={["platform_admin"]}>
            <PlatformDemoPrintPricing />
          </ProtectedRoute>
        } />
        <Route path="/platform/imposition" element={
          <ProtectedRoute allowedRoles={["platform_admin"]}>
            <PlatformImposition />
          </ProtectedRoute>
        } />
        <Route path="/platform/document-centre" element={
          <ProtectedRoute allowedRoles={["platform_admin"]}>
            <DocumentCentreLayout />
          </ProtectedRoute>
        }>
          <Route index element={<PlatformDocumentCentreOverview />} />
          <Route path="queues" element={<PlatformDocumentCentreQueues />} />
          <Route path="workers" element={<PlatformDocumentCentreWorkers />} />
          <Route path="jobs" element={<PlatformDocumentCentreJobs />} />
          <Route path="assets" element={<PlatformDocumentCentreAssets />} />
          <Route path="metrics" element={<PlatformDocumentCentreMetrics />} />
          <Route path="storage" element={<PlatformDocumentCentreStorage />} />
          <Route path="config" element={<PlatformDocumentCentreConfig />} />
          <Route path="audit" element={<PlatformDocumentCentreAudit />} />
        </Route>
      </Route>

      {/* Catch-all */}
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}

function GAPageViewTracker() {
  useGAPageViews();
  return null;
}


const App = () => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Toaster />
      <Sonner />
      <BrowserRouter>
        <DocumentCentreSiteBoundary>
        <GAPageViewTracker />
        <SubdomainWrapper>
          <AuthProvider>
            <OAuthReturnRedirect />
            <TenantProvider>
              <ImpersonationProvider>
                <PresenceHeartbeat />
                <AppRoutes />
              </ImpersonationProvider>
            </TenantProvider>
          </AuthProvider>
        </SubdomainWrapper>
        </DocumentCentreSiteBoundary>
      </BrowserRouter>
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;
