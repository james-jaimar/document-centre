import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isDocumentCentreSitePath } from "@/lib/documentCentreSite";

const source = readFileSync(resolve(__dirname, "../../marketing-site/src/knowledgeContent.ts"), "utf8");
const pages = JSON.parse(source.split(" = ")[1].trim().replace(/;$/, "")) as { slug: string; kind: string; series?: string }[];
const sitemap = readFileSync(resolve(__dirname, "../../public/sitemap-document-centre.txt"), "utf8").split(/\r?\n/);

describe("Document Centre help guides", () => {
  it("serves every published guide on document-centre.com and lists it in the sitemap", () => {
    const guides = pages.filter((page) => page.kind === "guides");
    expect(guides.length).toBeGreaterThan(0);
    for (const guide of guides) {
      expect(isDocumentCentreSitePath(`/guides/${guide.slug}`), guide.slug).toBe(true);
      expect(sitemap, guide.slug).toContain(`https://document-centre.com/guides/${guide.slug}`);
    }
  });

  it("publishes the five Build a Pack guides, led by the training packs guide", () => {
    const series = pages.filter((page) => page.series === "build-a-pack").map((page) => page.slug);
    expect(series).toHaveLength(5);
    expect(series[0]).toBe("how-to-build-training-packs");
  });
});
