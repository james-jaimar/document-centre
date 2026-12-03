import { useState } from "react";
import { useLocation } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { SitePreviewFrame } from "@/components/platform/SitePreviewFrame";
import { Globe, ExternalLink, Monitor, Smartphone, RotateCcw } from "lucide-react";

/** Staged preview of the new Document Centre print-service website (built from /marketing-site). */
const SITE_URL = "/site-preview/";

export default function PlatformSitePreview() {
  const [mobile, setMobile] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  return (
    <div className="px-6 py-4 space-y-4 max-w-[1600px] mx-auto">
      <div className="flex flex-wrap items-center gap-3">
        <Globe className="h-6 w-6 text-primary" />
        <div className="flex-1 min-w-[200px]">
          <h1 className="text-xl font-semibold">New website preview</h1>
          <p className="text-sm text-muted-foreground">
            Staged Document Centre print-service site. Not public — hidden from search engines and not linked from the live site.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant={mobile ? "outline" : "default"} size="sm" onClick={() => setMobile(false)} aria-pressed={!mobile}>
            <Monitor className="h-4 w-4 mr-1" /> Desktop
          </Button>
          <Button variant={mobile ? "default" : "outline"} size="sm" onClick={() => setMobile(true)} aria-pressed={mobile}>
            <Smartphone className="h-4 w-4 mr-1" /> Phone
          </Button>
          <Button variant="outline" size="sm" onClick={() => setReloadKey((k) => k + 1)} aria-label="Back to home page">
            <RotateCcw className="h-4 w-4" />
          </Button>
          <Button variant="outline" size="sm" asChild>
            <a href={SITE_URL} target="_blank" rel="noreferrer">
              <ExternalLink className="h-4 w-4 mr-1" /> Open in new tab
            </a>
          </Button>
        </div>
      </div>
      <div className="flex justify-center rounded-lg border bg-muted/40 p-2">
        <SitePreviewFrame
          key={reloadKey}
          title="New Document Centre website"
          className="bg-background rounded-md border h-[calc(100vh-11rem)] transition-all"
          style={{ width: mobile ? 390 : "100%" }}
        />
      </div>
    </div>
  );
}

/** Full-window fallback when hosting sends a staged-site deep link to the main app. */
export function PlatformSitePreviewStandalone() {
  const { pathname } = useLocation();

  return (
    <main className="h-dvh w-full bg-background">
      <SitePreviewFrame
        path={pathname}
        title="Document Centre website preview"
        className="h-full w-full border-0"
      />
    </main>
  );
}
