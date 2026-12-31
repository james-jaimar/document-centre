import { Outlet, useLocation } from "react-router-dom";
import { isAccountPage } from "@/lib/customerPortalArea";
import MobileHeader from "./MobileHeader";
import MobileTabBar, { useTabBarHidden } from "./MobileTabBar";

export default function CustomerMobileLayout() {
  const tabHidden = useTabBarHidden();
  const accountPage = isAccountPage(useLocation().pathname);
  return (
    <div className="flex min-h-[100dvh] w-full flex-col bg-background">
      <MobileHeader />
      <main
        className={`flex-1 px-4 py-4 ${accountPage ? "bg-background" : "customer-body"}`}
        style={{ paddingBottom: tabHidden ? "1rem" : "calc(5rem + env(safe-area-inset-bottom))" }}
      >
        <Outlet />
      </main>
      <MobileTabBar />
    </div>
  );
}
