import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const read = (name: string) => readFileSync(resolve(process.cwd(), "public", name), "utf8");

/** Rules of the catch-all group, matched the way Google documents: `*` wildcard, `$` end anchor. */
function disallowRules(agent: string): RegExp[] {
  const rules: RegExp[] = [];
  let active = false;
  for (const line of read("robots.txt").split(/\r?\n/)) {
    const [key, ...rest] = line.split(":");
    const value = rest.join(":").trim();
    if (/^user-agent$/i.test(key.trim())) active = value === agent;
    else if (active && /^disallow$/i.test(key.trim()) && value) {
      const anchored = value.endsWith("$");
      const body = (anchored ? value.slice(0, -1) : value)
        .split("*")
        .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
        .join(".*");
      rules.push(new RegExp(`^${body}${anchored ? "$" : ""}`));
    }
  }
  return rules;
}

const AGENTS = ["*", "Googlebot", "Bingbot"];
const blocked = (agent: string, path: string) => disallowRules(agent).some((rule) => rule.test(path));

describe("robots.txt private shop paths", () => {
  const privatePages = ["programmes", "bookshelf", "quotes", "account", "settings", "dashboard", "cart", "checkout", "orders"];

  it.each(AGENTS)("keeps %s out of signed-in shop pages", (agent) => {
    for (const page of privatePages) {
      expect(blocked(agent, `/t/document-centre/${page}`), page).toBe(true);
      expect(blocked(agent, `/t/document-centre/main/${page}`), page).toBe(true);
      expect(blocked(agent, `/${page}`), page).toBe(true);
    }
    expect(blocked(agent, "/t/document-centre/main/programmes/abc-123")).toBe(true);
    expect(blocked(agent, "/t/document-centre/main/quotes/abc-123")).toBe(true);
  });

  it.each(AGENTS)("leaves every sitemap page open to %s", (agent) => {
    const urls = ["sitemap-document-centre.txt", "sitemap-printshopsoftware.txt"]
      .flatMap((name) => read(name).split(/\r?\n/))
      .map((line) => line.trim())
      .filter(Boolean);
    expect(urls.length).toBeGreaterThan(20);
    for (const url of urls) expect(blocked(agent, new URL(url).pathname), url).toBe(false);
    expect(blocked(agent, "/t/document-centre/main/shop")).toBe(false);
  });
});
