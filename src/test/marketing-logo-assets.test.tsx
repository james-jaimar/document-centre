import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import MarketingLogo from "@/components/marketing/MarketingLogo";
import MarketingMetadata from "@/components/marketing/MarketingMetadata";

const originalLocation = window.location;

function setHostname(hostname: string) {
  Object.defineProperty(window, "location", {
    configurable: true,
    writable: true,
    value: { hostname, href: `https://${hostname}/`, origin: `https://${hostname}` },
  });
}

afterEach(() => {
  cleanup();
  Object.defineProperty(window, "location", {
    configurable: true,
    writable: true,
    value: originalLocation,
  });
  document.head.querySelectorAll('link[rel="icon"]').forEach(node => node.remove());
});

describe("PrintShop Software public branding assets", () => {
  it("renders the bundled logo file, never a preview-proxy path", () => {
    setHostname("printshopsoftware.net");
    const { container } = render(<MarketingLogo />);
    const img = container.querySelector("img");
    expect(img?.getAttribute("alt")).toBe("PrintShop Software");
    const src = img?.getAttribute("src") ?? "";
    expect(src).toBeTruthy();
    expect(src).not.toContain("/__l5e/");
  });

  it("keeps Document Centre's own logo on its own domain", () => {
    setHostname("document-centre.com");
    const { container } = render(<MarketingLogo />);
    const img = container.querySelector("img");
    expect(img?.getAttribute("alt")).toBe("Document Centre");
    expect(img?.getAttribute("src")).toContain("doc-centre-logo");
  });

  it("points the favicon at a deployed file, not the preview proxy", () => {
    setHostname("printshopsoftware.net");
    const link = document.createElement("link");
    link.rel = "icon";
    link.href = "/favicon.svg";
    document.head.appendChild(link);

    render(<MemoryRouter><MarketingMetadata page="Web-to-Print Software" /></MemoryRouter>);

    const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    expect(icon?.href).toMatch(/\/favicon-printshop\.png$/);
    expect(icon?.href).not.toContain("/__l5e/");
  });
});
