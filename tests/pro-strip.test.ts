import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  PRO_STRIP_DISMISSED_KEY,
  isProPage,
  readDismissed,
  shouldShowProStrip,
  writeDismissed,
  type StorageLike,
} from "../src/lib/proStrip";

const root = join(__dirname, "..");
const read = (rel: string) => readFileSync(join(root, rel), "utf8");
const ROUTES = [
  "index.html",
  "mulch-calculator/index.html",
  "gravel-calculator/index.html",
  "topsoil-calculator/index.html",
  "sod-calculator/index.html",
  "raised-bed-soil-calculator/index.html",
  "about/index.html",
  "privacy/index.html",
  "pro/index.html",
  "terms/index.html",
];
const COPY =
  "For contractors: YardWork Buddy Pro gives you branded, clean printable quotes with your logo, pricing, tax and markup, from $15/mo.";

function memoryStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
  };
}

describe("Pro nav link", () => {
  it("adds a Pro link to /pro/ in the header of all 10 routes", () => {
    for (const route of ROUTES) {
      const html = read(route);
      const header = html.slice(html.indexOf("<header"), html.indexOf("</header>"));
      // On /pro the Pro link is marked as the current page.
      const expected =
        route === "pro/index.html"
          ? '<a class="pro-nav-link" href="/pro/" aria-current="page">Pro</a>'
          : '<a class="pro-nav-link" href="/pro/">Pro</a>';
      expect(header, route).toContain(expected);
    }
  });
});

describe("Pro benefits strip markup", () => {
  it("is present, hidden by default, accessible, and carries the approved copy on non-Pro pages", () => {
    for (const route of ROUTES.filter((r) => r !== "pro/index.html")) {
      const html = read(route);
      const start = html.indexOf('id="pro-strip"');
      expect(start, route).toBeGreaterThan(-1);
      const tag = html.slice(html.lastIndexOf("<aside", start), html.indexOf(">", start));
      expect(tag, route).toContain('role="region"');
      expect(tag, route).toContain('aria-label="YardWork Buddy Pro for contractors"');
      expect(tag, route).toContain("hidden");
      const strip = html.slice(start, html.indexOf("</aside>", start));
      expect(strip, route).toContain(COPY);
      expect(strip, route).toContain('<a href="/pro/">See Pro</a>');
      expect(strip, route).toContain('<button type="button" class="pro-strip-dismiss" id="pro-strip-dismiss" aria-label="Dismiss Pro benefits">');
    }
  });

  it("is absent on /pro", () => {
    expect(read("pro/index.html")).not.toContain('id="pro-strip"');
  });

  it("has visible focus styles and no inline styles or scripts", () => {
    const css = read("src/styles/main.css");
    expect(css).toContain(".pro-strip-dismiss:focus-visible");
    expect(css).toContain(".pro-nav-link:focus-visible");
    for (const route of ROUTES) {
      for (const tag of read(route).match(/<script[^>]*>/g) ?? []) {
        expect(tag.includes("src=") || tag.includes('type="application/ld+json"'), route + " " + tag).toBe(true);
      }
      expect(read(route), route).not.toMatch(/\sstyle="/);
    }
  });
});

describe("Pro strip visibility logic", () => {
  it("shows on later visits when the welcome banner is not visible and the strip was not dismissed", () => {
    expect(shouldShowProStrip({ path: "/", welcomeVisible: false, dismissed: false })).toBe(true);
    expect(shouldShowProStrip({ path: "/mulch-calculator/", welcomeVisible: false, dismissed: false })).toBe(true);
    expect(shouldShowProStrip({ path: "/about", welcomeVisible: false, dismissed: false })).toBe(true);
  });

  it("never stacks with the welcome banner", () => {
    expect(shouldShowProStrip({ path: "/", welcomeVisible: true, dismissed: false })).toBe(false);
  });

  it("stays hidden after dismissal", () => {
    expect(shouldShowProStrip({ path: "/", welcomeVisible: false, dismissed: true })).toBe(false);
  });

  it("is hidden on /pro in every path form", () => {
    for (const path of ["/pro", "/pro/", "/pro/index.html"]) {
      expect(isProPage(path), path).toBe(true);
      expect(shouldShowProStrip({ path, welcomeVisible: false, dismissed: false }), path).toBe(false);
    }
    expect(isProPage("/privacy")).toBe(false);
  });

  it("remembers dismissal in localStorage", () => {
    const storage = memoryStorage();
    expect(readDismissed(storage)).toBe(false);
    writeDismissed(storage);
    expect(storage.data.get(PRO_STRIP_DISMISSED_KEY)).toBe("1");
    expect(readDismissed(storage)).toBe(true);
  });

  it("degrades gracefully when storage throws or is unavailable", () => {
    const broken: StorageLike = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(readDismissed(broken)).toBe(false);
    expect(() => writeDismissed(broken)).not.toThrow();
    expect(readDismissed(null)).toBe(false);
    expect(() => writeDismissed(null)).not.toThrow();
  });
});
