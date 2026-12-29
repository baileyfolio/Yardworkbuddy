import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { pageDefaultCalculator, resolveInitialCalculator } from "../src/lib/defaultCalculator";
import { DISCLAIMER } from "../src/config/siteConfig";

const root = join(__dirname, "..");

const pages = [
  { file: "mulch-calculator/index.html", calc: "mulch", canonical: "https://yardworkbuddy.com/mulch-calculator/" },
  { file: "gravel-calculator/index.html", calc: "gravel", canonical: "https://yardworkbuddy.com/gravel-calculator/" },
  { file: "topsoil-calculator/index.html", calc: "topsoil", canonical: "https://yardworkbuddy.com/topsoil-calculator/" },
  { file: "sod-calculator/index.html", calc: "sod", canonical: "https://yardworkbuddy.com/sod-calculator/" },
  { file: "raised-bed-soil-calculator/index.html", calc: "raised", canonical: "https://yardworkbuddy.com/raised-bed-soil-calculator/" },
] as const;

describe("default calculator selection", () => {
  it("preselects each material page and falls back to mulch", () => {
    expect(pageDefaultCalculator(undefined)).toBe("mulch");
    expect(pageDefaultCalculator("")).toBe("mulch");
    expect(pageDefaultCalculator("gravel")).toBe("gravel");
    expect(pageDefaultCalculator("topsoil")).toBe("topsoil");
    expect(pageDefaultCalculator("sod")).toBe("sod");
    expect(pageDefaultCalculator("raised")).toBe("raised");
    expect(pageDefaultCalculator("mulch")).toBe("mulch");
    expect(pageDefaultCalculator("unknown")).toBe("mulch");
  });

  it("lets a valid share link override the page default", () => {
    expect(resolveInitialCalculator("sod", "gravel")).toBe("gravel");
    expect(resolveInitialCalculator("raised", null)).toBe("raised");
    expect(resolveInitialCalculator(undefined, null)).toBe("mulch");
  });

  it("sets each calculator page body attribute", () => {
    for (const page of pages) {
      const html = readFileSync(join(root, page.file), "utf8");
      expect(html).toContain(`data-default-calculator="${page.calc}"`);
    }
    expect(readFileSync(join(root, "index.html"), "utf8")).not.toContain("data-default-calculator");
  });
});

describe("SEO pages, about, footer, sitemap", () => {
  it("gives the five calculator pages and about unique titles, descriptions, and canonicals", () => {
    const files = [...pages.map((p) => p.file), "about/index.html"];
    const titles = new Set<string>();
    const descriptions = new Set<string>();
    for (const file of files) {
      expect(existsSync(join(root, file)), file).toBe(true);
      const html = readFileSync(join(root, file), "utf8");
      const title = html.match(/<title>([^<]+)<\/title>/)?.[1] ?? "";
      const desc = html.match(/<meta name="description" content="([^"]+)"/)?.[1] ?? "";
      expect(title.length).toBeGreaterThan(10);
      expect(desc.length).toBeGreaterThan(20);
      titles.add(title);
      descriptions.add(desc);
      expect(html).toMatch(/<link rel="canonical" href="https:\/\/yardworkbuddy\.com\/[^"]+"/);
      expect(html).toContain('property="og:title"');
      expect(html).toContain('name="twitter:title"');
      expect(/\sstyle\s*=/.test(html), file).toBe(false);
      expect(html).toContain('id="disclaimer-footer"');
    }
    expect(titles.size).toBe(files.length);
    expect(descriptions.size).toBe(files.length);
    for (const page of pages) {
      const html = readFileSync(join(root, page.file), "utf8");
      expect(html).toContain(`<link rel="canonical" href="${page.canonical}" />`);
      expect(html).toContain('id="disclaimer-near"');
      expect(html).toContain('src="/src/main.ts"');
    }
  });

  it("uses the privacy contact email on about and links the calculators", () => {
    const privacy = readFileSync(join(root, "privacy/index.html"), "utf8");
    const about = readFileSync(join(root, "about/index.html"), "utf8");
    const email = privacy.match(/mailto:([^"]+)/)?.[1];
    expect(email).toBe("privacy@yardworkbuddy.com");
    expect(about).toContain(`mailto:${email}`);
    for (const href of ["/", "/mulch-calculator/", "/gravel-calculator/", "/topsoil-calculator/", "/sod-calculator/", "/raised-bed-soil-calculator/", "/privacy/"]) {
      expect(about).toContain(`href="${href}"`);
    }
    expect(about).toContain("WGS84");
  });

  it("puts footer links on home, calculator pages, about, and privacy without changing the header", () => {
    const files = ["index.html", ...pages.map((p) => p.file), "about/index.html", "privacy/index.html"];
    for (const file of files) {
      const html = readFileSync(join(root, file), "utf8");
      const footer = html.slice(html.indexOf("<footer"));
      for (const href of ["/mulch-calculator/", "/gravel-calculator/", "/topsoil-calculator/", "/sod-calculator/", "/raised-bed-soil-calculator/", "/about/", "/privacy/"]) {
        expect(footer, file + " " + href).toContain(`href="${href}"`);
      }
      const header = html.slice(html.indexOf("<header"), html.indexOf("</header>"));
      expect(header).not.toContain("/mulch-calculator");
      expect(header).not.toContain("/about");
    }
  });

  it("lists all 8 canonical URLs in the sitemap", () => {
    const xml = readFileSync(join(root, "public/sitemap.xml"), "utf8");
    for (const loc of [
      "https://yardworkbuddy.com/",
      "https://yardworkbuddy.com/mulch-calculator/",
      "https://yardworkbuddy.com/gravel-calculator/",
      "https://yardworkbuddy.com/topsoil-calculator/",
      "https://yardworkbuddy.com/sod-calculator/",
      "https://yardworkbuddy.com/raised-bed-soil-calculator/",
      "https://yardworkbuddy.com/about/",
      "https://yardworkbuddy.com/privacy/",
    ]) {
      expect(xml).toContain(`<loc>${loc}</loc>`);
    }
  });

  it("keeps the strict CSP", () => {
    const h = readFileSync(join(root, "public/_headers"), "utf8");
    expect(h).toContain("script-src 'self'");
    expect(h).toContain("style-src 'self'");
    expect(h).toContain("connect-src 'self'");
    expect(h).not.toContain("unsafe-inline");
  });

  it("keeps the exact legal disclaimer constant available for the pages", () => {
    expect(DISCLAIMER.startsWith("Estimates only")).toBe(true);
  });
});
