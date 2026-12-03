import { useMemo } from "react";
import sitePreviewHtml from "../../../public/site-preview/index.html?raw";

const PREVIEW_BASE_PATH = "/site-preview/";

function normalisePreviewPath(pathname: string) {
  if (!pathname.startsWith(PREVIEW_BASE_PATH)) return PREVIEW_BASE_PATH;
  if (pathname.endsWith("/index.html")) return pathname.slice(0, -"index.html".length);
  return pathname;
}

type SitePreviewFrameProps = {
  path?: string;
  title: string;
  className?: string;
  style?: React.CSSProperties;
};

/**
 * Render the staged site's built HTML without depending on the host's handling
 * of /site-preview/index.html. Assets still load from their normal static URLs.
 */
export function SitePreviewFrame({ path = PREVIEW_BASE_PATH, title, className, style }: SitePreviewFrameProps) {
  const srcDoc = useMemo(() => {
    const previewPath = JSON.stringify(normalisePreviewPath(path)).replace(/</g, "\\u003c");
    const bootstrap = `<base href="${PREVIEW_BASE_PATH}"><script>window.__DC_PREVIEW_PATH__ = ${previewPath};<\/script>`;
    return sitePreviewHtml.replace("<head>", `<head>${bootstrap}`);
  }, [path]);

  return <iframe srcDoc={srcDoc} title={title} className={className} style={style} />;
}
