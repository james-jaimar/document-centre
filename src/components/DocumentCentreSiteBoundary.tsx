import { useEffect, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { shouldServeDocumentCentreSite } from "@/lib/documentCentreSite";

/** Re-run the entry-point gate when the app navigates without a document load. */
export default function DocumentCentreSiteBoundary({ children }: { children: ReactNode }) {
  const location = useLocation();
  const serveSite = shouldServeDocumentCentreSite(window.location.hostname, location.pathname);
  const target = location.pathname + location.search + location.hash;

  useEffect(() => {
    if (serveSite) window.location.replace(target);
  }, [serveSite, target]);

  // Never flash the retired homepage or mix the two sites' routers and CSS.
  return serveSite ? null : <>{children}</>;
}