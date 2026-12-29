import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { shouldHideProCard } from "../src/lib/proCard";
import { shouldShowProStrip } from "../src/lib/proStrip";
import {
  MAIN_TOUR_STEPS,
  PRO_TOUR_STEPS,
  TOUR_DONE_KEY,
  isTourDone,
  markTourDone,
  nextIndex,
  prevIndex,
  stepsForPath,
} from "../src/lib/tour";

const root = join(__dirname, "..");
const read = (rel: string) => readFileSync(join(root, rel), "utf8");
const CARD_PAGES = [
  "index.html",
  "mulch-calculator/index.html",
  "gravel-calculator/index.html",
  "topsoil-calculator/index.html",
  "sod-calculator/index.html",
  "raised-bed-soil-calculator/index.html",
];
const NO_CARD_PAGES = ["pro/index.html", "about/index.html", "terms/index.html", "privacy/index.html", "404.html"];

describe("For contractors Pro card", () => {
  it("is on the home and 5 calculator pages with the required copy and link", () => {
    for (const page of CARD_PAGES) {
      const html = read(page);
      const start = html.indexOf('id="pro-card"');
      expect(start, page).toBeGreaterThan(-1);
      const card = html.slice(start, html.indexOf("</aside>", start));
      for (const s of ["For contractors", "Branded printable quotes with your logo", "Your pricing, tax and markup built in", "Ad-free", "From $15/mo", '<a class="btn btn-primary pro-card-btn" href="/pro/">See Pro</a>']) {
        expect(card, page + " " + s).toContain(s);
      }
      const tag = html.slice(html.lastIndexOf("<aside", start), html.indexOf(">", start));
      expect(tag, page).not.toContain("hidden");
    }
  });

  it("sits after the workspace (results) and before the guide, outside the map and sticky sidebar", () => {
    for (const page of CARD_PAGES) {
      const html = read(page);
      const card = html.indexOf('id="pro-card"');
      expect(card, page).toBeGreaterThan(html.indexOf("</aside>", html.indexOf('class="workspace-side"')));
      expect(card, page).toBeLessThan(html.indexOf('<section class="guide"'));
      const mapStart = html.indexOf('id="map-shell"');
      const mapEnd = html.indexOf('id="panel-manual"');
      expect(html.slice(mapStart, mapEnd), page).not.toContain("pro-card");
      const side = html.slice(html.indexOf('class="workspace-side"'), html.indexOf("</aside>", html.indexOf('class="workspace-side"')));
      expect(side, page).not.toContain("pro-card");
      expect(card, page).toBeGreaterThan(html.indexOf('id="welcome-banner"'));
    }
  });

  it("is absent on /pro, /about, /terms, /privacy and 404", () => {
    for (const page of NO_CARD_PAGES) expect(read(page), page).not.toContain("pro-card");
  });

  it("is hidden only for a known Pro hint cookie", () => {
    expect(shouldHideProCard("ywb_pro_ads=pro")).toBe(true);
    expect(shouldHideProCard("a=1; ywb_pro_ads=pro; b=2")).toBe(true);
    expect(shouldHideProCard("ywb_pro_ads=free")).toBe(false);
    expect(shouldHideProCard("")).toBe(false);
  });

  it("hides the card without any network call", () => {
    expect(read("src/lib/proCard.ts")).not.toContain("fetch(");
  });

  it("does not show the Pro strip on pages that have the card", () => {
    const base = { path: "/", welcomeVisible: false, dismissed: false };
    expect(shouldShowProStrip({ ...base, hasProCard: true })).toBe(false);
    expect(shouldShowProStrip({ ...base, path: "/about", hasProCard: false })).toBe(true);
    expect(shouldShowProStrip({ ...base, path: "/about" })).toBe(true);
    expect(read("src/lib/proStrip.ts")).toContain('hasProCard: doc.querySelector("#pro-card") !== null');
  });

  it("matches dist", () => {
    if (!existsSync(join(root, "dist"))) return;
    for (const page of CARD_PAGES) expect(readFileSync(join(root, "dist", page), "utf8"), page).toContain('id="pro-card"');
  });
});

describe("Guided tour", () => {
  it("has 5 steps on home/calculators and 3 on /pro", () => {
    expect(MAIN_TOUR_STEPS.length).toBe(5);
    expect(PRO_TOUR_STEPS.length).toBe(3);
    expect(stepsForPath("/")).toBe(MAIN_TOUR_STEPS);
    expect(stepsForPath("/mulch-calculator/")).toBe(MAIN_TOUR_STEPS);
    expect(stepsForPath("/pro")).toBe(PRO_TOUR_STEPS);
    expect(stepsForPath("/pro/")).toBe(PRO_TOUR_STEPS);
  });

  it("navigates with Next and Back and finishes after the last step", () => {
    expect(nextIndex(0, 5)).toBe(1);
    expect(nextIndex(4, 5)).toBe("done");
    expect(nextIndex(2, 3)).toBe("done");
    expect(prevIndex(0)).toBe(0);
    expect(prevIndex(3)).toBe(2);
  });

  it("remembers completion in localStorage and tolerates blocked storage", () => {
    const data = new Map<string, string>();
    const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
    expect(isTourDone(storage)).toBe(false);
    markTourDone(storage);
    expect(data.get(TOUR_DONE_KEY)).toBe("1");
    expect(isTourDone(storage)).toBe(true);
    const blocked = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
    expect(() => markTourDone(blocked)).not.toThrow();
    expect(isTourDone(blocked)).toBe(false);
    expect(isTourDone(null)).toBe(false);
  });

  it("adds tour triggers on home, calculators and /pro, never auto-starts", () => {
    for (const page of CARD_PAGES) {
      const html = read(page);
      expect(html, page).toContain('class="tour-start welcome-tour" data-tour-start>Take the 30-second tour<');
      expect(html, page).toContain("data-tour-start>Take the tour<");
    }
    expect(read("pro/index.html")).toContain("data-tour-start>Take the quote tour<");
    const src = read("src/lib/tour.ts");
    expect(src).not.toMatch(/setTimeout\(\s*\(\)\s*=>\s*open/);
    expect(src).toContain('addEventListener("click", () => open(t))');
  });

  it("builds an accessible modal dialog with Esc and a focus trap", () => {
    const src = read("src/lib/tour.ts");
    for (const s of ['"role", "dialog"', '"aria-modal", "true"', '"aria-labelledby", "tour-title"', '"aria-describedby", "tour-body"', '"aria-live", "polite"', 'event.key === "Escape"', 'event.key !== "Tab"', "prefers-reduced-motion", "scrollIntoView", "back.disabled = index === 0"]) {
      expect(src, s).toContain(s);
    }
  });

  it("has no inline scripts or styles and leaves CSP unchanged", () => {
    for (const page of [...CARD_PAGES, ...NO_CARD_PAGES]) {
      expect(/\sstyle\s*=/.test(read(page)), page).toBe(false);
      expect(read(page), page).not.toMatch(/<script(?![^>]*\bsrc=)(?![^>]*ld\+json)/);
    }
    expect(read("public/_headers")).toContain("script-src 'self';");
    expect(read("public/_headers")).not.toContain("unsafe-inline");
  });
});
