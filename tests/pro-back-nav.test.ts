import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..");
const read = (rel: string) => readFileSync(join(root, rel), "utf8");
const header = (html: string) => html.slice(html.indexOf("<header"), html.indexOf("</header>"));
const pills = (html: string) => [...header(html).matchAll(/<button type="button" class="pill" data-calc="([a-z]+)"[^>]*>([^<]+)<\/button>/g)].map((m) => m[1] + ":" + m[2]);

describe("/pro back navigation", () => {
  const pro = read("pro/index.html");

  it("has a Back to calculators link to / between the header and the main content", () => {
    const link = '<a class="pro-back-link" href="/"><span aria-hidden="true">←</span> Back to calculators</a>';
    const i = pro.indexOf(link);
    expect(i).toBeGreaterThan(pro.indexOf("</header>"));
    expect(i).toBeLessThan(pro.indexOf("<main"));
  });

  it("styles the back link with a visible focus state and no inline styles", () => {
    const css = read("src/styles/main.css");
    expect(css).toMatch(/\.pro-back-link:focus-visible \{\s*outline: 2px solid/);
    expect(pro).not.toMatch(/\sstyle\s*=/);
  });

  it("has the same calculator nav in the /pro header as the home page", () => {
    const home = pills(read("index.html"));
    expect(home.length).toBe(5);
    expect(pills(pro)).toEqual(home);
    expect(header(pro)).toContain('<nav class="pill-nav" aria-label="Calculators">');
    expect(header(pro)).toContain('href="#satellite"');
  });

  it("marks the Pro link as the current page on /pro only", () => {
    expect(header(pro)).toContain('<a class="pro-nav-link" href="/pro/" aria-current="page">Pro</a>');
    for (const page of ["index.html", "mulch-calculator/index.html", "about/index.html", "privacy/index.html", "terms/index.html"]) {
      expect(header(read(page)), page).not.toContain("aria-current");
    }
  });

  it("keeps the Pro strip hidden on /pro and loads no ads there", () => {
    expect(pro).not.toContain('id="pro-strip"');
    expect(pro).not.toContain("adsbygoogle");
    expect(pro).not.toContain("ad-slot");
  });

  it("matches the built dist output", () => {
    const dist = join(root, "dist", "pro", "index.html");
    if (!existsSync(dist)) return;
    const built = readFileSync(dist, "utf8");
    expect(built).toContain('<a class="pro-back-link" href="/"><span aria-hidden="true">←</span> Back to calculators</a>');
    expect(built).toContain('aria-current="page">Pro</a>');
    expect(pills(built)).toEqual(pills(read("index.html")));
    expect(built.indexOf("pro-back-link")).toBeLessThan(built.indexOf("<main"));
  });
});
