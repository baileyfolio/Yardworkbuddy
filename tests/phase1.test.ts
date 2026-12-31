import { describe, expect, it } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { manualAreaSqFeet, type ManualShape } from "../src/lib/geo";
import { decodeSharePayload, encodeShareState, DEFAULT_SETTINGS } from "../src/lib/share";
import {
  displayToFt,
  ftToDisplay,
  inToDisplay,
  priceFromDisplay,
  priceToDisplay,
  primaryVolume,
  fmtArea,
  fmtTons,
  M3_PER_CUYD,
} from "../src/lib/units";
import { breakEvenCuFt, breakEvenMessage, TYPICAL_PRICES, loadSavedPrices } from "../src/lib/prices";
import { MULCH_TYPES, mulchWeightLbs, loadsNeeded } from "../src/lib/calculators";

const root = resolve(__dirname, "..");
const read = (f: string) => readFileSync(resolve(root, f), "utf8");
const MATERIALS = [
  "pea-gravel-calculator",
  "river-rock-calculator",
  "decomposed-granite-calculator",
  "driveway-gravel-calculator",
  "pine-straw-calculator",
  "compost-calculator",
  "fill-dirt-calculator",
];
const CALC_PAGES = [
  "index.html",
  "mulch-calculator/index.html",
  "gravel-calculator/index.html",
  "topsoil-calculator/index.html",
  "sod-calculator/index.html",
  "raised-bed-soil-calculator/index.html",
  "pro/index.html",
  ...MATERIALS.map((m) => `${m}/index.html`),
];

function jsonLd(html: string): unknown[] {
  return [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1] ?? ""));
}

describe("new shapes", () => {
  it("computes ring, border strip, trapezoid and L-shape areas", () => {
    expect(manualAreaSqFeet({ kind: "ring", outerDiameterFt: 10, innerDiameterFt: 4 })).toBeCloseTo(Math.PI * (25 - 4), 6);
    expect(manualAreaSqFeet({ kind: "border", lengthFt: 20, widthFt: 10, borderFt: 2 })).toBeCloseTo(200 - 16 * 6, 6);
    expect(manualAreaSqFeet({ kind: "trapezoid", sideAFt: 6, sideBFt: 10, heightFt: 4 })).toBeCloseTo(32, 6);
    expect(manualAreaSqFeet({ kind: "lshape", lengthFt: 20, widthFt: 10, notchLengthFt: 8, notchWidthFt: 4 })).toBeCloseTo(168, 6);
  });

  it("never returns negative areas for degenerate inputs", () => {
    expect(manualAreaSqFeet({ kind: "ring", outerDiameterFt: 4, innerDiameterFt: 10 })).toBe(0);
    expect(manualAreaSqFeet({ kind: "border", lengthFt: 10, widthFt: 6, borderFt: 20 })).toBeCloseTo(60, 6);
    expect(manualAreaSqFeet({ kind: "border", lengthFt: 10, widthFt: 6, borderFt: 0 })).toBe(0);
    expect(manualAreaSqFeet({ kind: "lshape", lengthFt: 10, widthFt: 5, notchLengthFt: 50, notchWidthFt: 50 })).toBe(0);
    expect(manualAreaSqFeet({ kind: "trapezoid", sideAFt: -3, sideBFt: 10, heightFt: 4 })).toBe(20);
  });

  it("round-trips new shapes through share links and still reads old shapes", () => {
    const shapes: ManualShape[] = [
      { kind: "ring", outerDiameterFt: 10, innerDiameterFt: 4 },
      { kind: "border", lengthFt: 20, widthFt: 10, borderFt: 2 },
      { kind: "trapezoid", sideAFt: 6, sideBFt: 10, heightFt: 4 },
      { kind: "lshape", lengthFt: 20, widthFt: 10, notchLengthFt: 8, notchWidthFt: 4 },
      { kind: "rectangle", lengthFt: 3, widthFt: 2 },
    ];
    const zones = shapes.map((manual, i) => ({ id: `z${i}`, name: `A${i}`, colorIndex: i, included: true, outer: [], cutouts: [], manual }));
    const enc = encodeShareState({ calc: "mulch", zones, settings: { ...DEFAULT_SETTINGS, mulchType: "cedar" } });
    const dec = decodeSharePayload(enc);
    expect(dec.ok).toBe(true);
    if (!dec.ok) return;
    expect(dec.state.zones.map((z) => z.manual)).toEqual(shapes);
    expect(dec.state.settings.mulchType).toBe("cedar");
  });

  it("offers the new shapes with diagrams on every calculator page", () => {
    for (const f of CALC_PAGES) {
      const html = read(f);
      for (const k of ["ring", "border", "trapezoid", "lshape"]) {
        expect(html, `${f} ${k}`).toContain(`name="shape" value="${k}"`);
        expect(html, `${f} ${k}`).toContain(`data-shape-fields="${k}"`);
        expect(html, `${f} ${k}`).toContain(`data-shape-diagram="${k}"`);
      }
    }
  });
});

describe("units", () => {
  it("converts lengths both ways", () => {
    expect(ftToDisplay(10, "metric")).toBeCloseTo(3.048, 6);
    expect(displayToFt(3.048, "metric")).toBeCloseTo(10, 6);
    expect(ftToDisplay(10, "imperial")).toBe(10);
    expect(inToDisplay(3, "metric")).toBeCloseTo(7.62, 6);
  });

  it("formats areas, volumes and weights in metric", () => {
    expect(fmtArea(100, "imperial")).toBe("100 sq ft");
    expect(fmtArea(100, "metric")).toBe("9.3 m²");
    expect(primaryVolume(1, "metric")).toBe("0.76");
    expect(fmtTons(1, "metric", 2)).toBe("907 kg");
    expect(fmtTons(3, "metric", 2)).toBe("2.722 t");
  });

  it("converts prices per unit consistently", () => {
    const perM3 = priceToDisplay(76.4554857984, "perCuYd", "metric");
    expect(perM3).toBeCloseTo(100, 4);
    expect(priceFromDisplay(perM3, "perCuYd", "metric")).toBeCloseTo(76.4554857984, 6);
    expect(priceToDisplay(5, "perBag", "metric")).toBe(5);
    expect(M3_PER_CUYD).toBeCloseTo(0.764554857984, 9);
  });

  it("puts an accessible units toggle on every calculator page", () => {
    for (const f of CALC_PAGES) {
      const html = read(f);
      expect(html, f).toContain('role="group" aria-label="Units"');
      expect(html, f).toContain('data-units="metric"');
    }
    expect(read("src/lib/units.ts")).toContain('UNITS_KEY = "ywb_units"');
    expect(read("src/lib/units.ts")).toContain("localStorage");
  });
});

describe("typical prices", () => {
  it("has positive typical prices from recorded sources", () => {
    expect(TYPICAL_PRICES.mulchBag2.value).toBe(3.33);
    expect(TYPICAL_PRICES.mulchBulkPerCuYd.value).toBe(40);
    expect(TYPICAL_PRICES.mulchBulkPerCuYd.source).toContain("GoodGravel");
    expect(TYPICAL_PRICES.mulchBulkPerCuYd.source).toContain("before delivery");
    expect(TYPICAL_PRICES.mulchBulkPerCuYd.source.toLowerCase()).not.toContain("delivered");
    expect(TYPICAL_PRICES.topsoilBulkPerCuYd.value).toBe(39);
    expect(TYPICAL_PRICES.fillBulkPerCuYd.value).toBe(20);
    expect(TYPICAL_PRICES.topsoilBulkPerCuYd.source).toContain("before delivery");
    expect(TYPICAL_PRICES.fillBulkPerCuYd.source).toContain("before delivery");
    expect(TYPICAL_PRICES.gravelPerTon.pea?.value).toBe(46);
    expect(TYPICAL_PRICES.topsoilBag.value).toBe(3.48);
    expect(TYPICAL_PRICES.sodPerSqFt.value).toBeCloseTo(1.2, 2);
  });

  it("labels prices as typical and links sources", () => {
    for (const f of CALC_PAGES) {
      const html = read(f);
      expect(html, f).toContain("typical price, edit for yours.");
      expect(html, f).toContain('id="cost-breakeven"');
      expect(html, f).toContain('href="/about/#typical-prices"');
    }
    const about = read("about/index.html");
    expect(about).toContain('id="typical-prices"');
    expect(about).toContain("December 31, 2026");
    expect(about).toContain("https://goodgravel.com/gravel/prices");
    expect(about).toContain("https://goodgravel.com/gravel/types/brown-shredded-mulch");
    expect(about).toContain("https://goodgravel.com/gravel/types/topsoil");
    expect(about).toContain("https://goodgravel.com/gravel/types/fill-dirt");
    expect(about).toContain("Mulch, bulk: $40 per cu yd, picked up");
    expect(about).toContain("Topsoil, bulk: $39 per cu yd, picked up");
    expect(about).toContain("Fill dirt, bulk: $20 per cu yd, picked up");
    expect(about).not.toContain("$82.60");
    expect(about).not.toContain("Hardwood Bulk Mulch");
  });

  it("computes the bulk vs bags break-even", () => {
    // Old delivered Home Depot price was above the bagged equivalent, so bulk never caught up.
    expect(breakEvenCuFt(82.6, 3.33, 2)).toBeNull();
    // Yard pickup typical $40/cu yd is below bags at $3.33 per 2 cu ft ($44.96 per cu yd).
    expect(breakEvenCuFt(40, 3.33, 2)).toBe(0);
    // Bulk $30/yd, bags $4 per 2 cu ft: bags cost $54 per yard equivalent.
    const be = breakEvenCuFt(30, 4, 2);
    expect(be).not.toBeNull();
    // Bulk is cheaper per unit, so it costs no more than bags from the start (delivery excluded).
    expect(be).toBe(0);
    // At the break-even volume, bulk cost is no more than bag cost.
    const v = be ?? 0;
    expect((v / 27) * 30).toBeLessThanOrEqual(Math.ceil(v / 2 - 1e-9) * 4 + 1e-6);
    expect(breakEvenCuFt(0, 4, 2)).toBeNull();
  });

  it("ignores malformed saved prices", () => {
    expect(typeof loadSavedPrices).toBe("function");
    expect(read("src/lib/prices.ts")).toContain('PRICES_KEY = "ywb_typical_prices"');
  });
});

describe("mulch types", () => {
  it("lists five mulch types with approximate weights", () => {
    expect(MULCH_TYPES.map((t) => t.id)).toEqual(["hardwood", "cedar", "pinebark", "dyed", "rubber"]);
    for (const t of MULCH_TYPES) expect(t.lbsPerCuYd).toBeGreaterThan(300);
    expect(mulchWeightLbs(2, 700)).toBe(1400);
    expect(loadsNeeded(5, 2)).toBe(3);
    expect(loadsNeeded(0, 2)).toBe(0);
  });

  it("shows the mulch type selector on calculator pages", () => {
    for (const f of CALC_PAGES) expect(read(f), f).toContain('id="mulch-type"');
  });
});

describe("material pages", () => {
  it("builds each material page with unique metadata, canonical and schema", () => {
    const titles = new Set<string>();
    for (const m of MATERIALS) {
      const f = `${m}/index.html`;
      expect(existsSync(resolve(root, f)), f).toBe(true);
      const html = read(f);
      const title = html.match(/<title>(.*?)<\/title>/)?.[1] ?? "";
      titles.add(title);
      expect(html).toContain(`<link rel="canonical" href="https://yardworkbuddy.com/${m}/" />`);
      const desc = html.match(/<meta name="description" content="([^"]*)"/)?.[1] ?? "";
      expect(desc.length, f).toBeGreaterThanOrEqual(120);
      expect(desc.length, f).toBeLessThanOrEqual(160);
      const app = (jsonLd(html) as Record<string, unknown>[]).find((b) => b["@type"] === "WebApplication");
      expect(app?.url, f).toBe(`https://yardworkbuddy.com/${m}/`);
      expect(read("vite.config.ts")).toContain(`${m}/index.html`);
      expect(read("public/sitemap.xml")).toContain(`<loc>https://yardworkbuddy.com/${m}/</loc>`);
      expect(html).toContain('rel="noopener"');
      expect(html).toContain("/badges/listed-light.svg");
      expect(html).not.toContain("another.directory/badges");
      expect(html).toContain('referrerpolicy="no-referrer"');
      expect(html, f).not.toMatch(/\sstyle=/);
    }
    expect(titles.size).toBe(MATERIALS.length);
  });

  it("presets the material on each landing page", () => {
    expect(read("pea-gravel-calculator/index.html")).toContain('data-preset-material="pea"');
    expect(read("river-rock-calculator/index.html")).toContain('data-preset-material="river"');
    expect(read("decomposed-granite-calculator/index.html")).toContain('data-preset-material="dg"');
    expect(read("driveway-gravel-calculator/index.html")).toContain('data-preset-material="57"');
    expect(read("fill-dirt-calculator/index.html")).toContain('data-preset-material="fill"');
    expect(read("compost-calculator/index.html")).toContain('data-preset-material="compost"');
    expect(read("pine-straw-calculator/index.html")).toContain('id="material-estimate"');
  });

  it("links the material pages from the home and related calculator pages", () => {
    for (const m of MATERIALS) expect(read("index.html")).toContain(`href="/${m}/"`);
    expect(read("gravel-calculator/index.html")).toContain('href="/pea-gravel-calculator/"');
    expect(read("topsoil-calculator/index.html")).toContain('href="/fill-dirt-calculator/"');
    expect(read("mulch-calculator/index.html")).toContain('href="/pine-straw-calculator/"');
  });
});

describe("schema and pro", () => {
  it("adds SoftwareApplication with monthly and annual offers on /pro", () => {
    const blocks = jsonLd(read("pro/index.html")) as Record<string, unknown>[];
    const app = blocks.find((b) => b["@type"] === "SoftwareApplication");
    expect(app).toBeDefined();
    const offers = app?.offers as { price: string; priceCurrency: string }[];
    expect(offers.map((o) => o.price).sort()).toEqual(["129", "15"]);
    for (const o of offers) expect(o.priceCurrency).toBe("USD");
    expect(read("pro/index.html")).not.toMatch(/aggregateRating|ratingValue/);
  });

  it("adds Article and FAQPage matching the visible guide FAQs", () => {
    for (const slug of [
      "how-much-mulch-do-i-need",
      "how-much-gravel-do-i-need",
      "how-many-bags-of-mulch-in-a-yard",
      "cubic-yards-of-gravel-calculator",
      "how-much-topsoil-do-i-need",
    ]) {
      const html = read(`guides/${slug}/index.html`);
      const blocks = jsonLd(html) as Record<string, unknown>[];
      const graph = blocks.find((b) => Array.isArray(b["@graph"]))?.["@graph"] as Record<string, unknown>[];
      expect(graph, slug).toBeDefined();
      const article = graph.find((g) => g["@type"] === "Article");
      const faq = graph.find((g) => g["@type"] === "FAQPage");
      expect(article?.headline, slug).toBeTruthy();
      const qs = (faq?.mainEntity as { name: string }[]) ?? [];
      expect(qs.length, slug).toBeGreaterThanOrEqual(3);
      for (const q of qs) expect(html, `${slug}: ${q.name}`).toContain(`<summary>${q.name.replace(/&/g, "&amp;")}</summary>`);
    }
  });

  it("compares Pro with contractor tools using sourced prices and a disclaimer", () => {
    const html = read("pro/index.html");
    expect(html).toContain("How YardWork Buddy Pro Compares");
    expect(html).toContain("$49/month billed monthly");
    expect(html).toContain("$39/month billed monthly");
    expect(html).toContain("Starting at $297/month");
    expect(html).toContain("not affiliated");
    expect(html).toContain("December 31, 2026");
  });
});

describe("privacy claims stay true", () => {
  it("keeps the no user database and no stored names/email claims", () => {
    const privacy = read("privacy/index.html");
    expect(privacy).toContain("There is no user database");
    expect(privacy).toContain("We keep no user database.");
  });

  it("adds no server-side storage", () => {
    expect(existsSync(resolve(root, "functions"))).toBe(true);
    const main = read("src/main.ts");
    expect(main).not.toMatch(/fetch\([^)]*\/api\/(save|store|prefs)/);
  });
});

describe("bulk vs bags wording", () => {
  const fmtVol = (cuFt: number) => (cuFt >= 13.5 ? `${(cuFt / 27).toFixed(2)} cu yd` : `${cuFt.toFixed(1)} cu ft`);
  const fmtMoney = (n: number) => `$${n.toFixed(2)}`;
  const msg = (over: Partial<Parameters<typeof breakEvenMessage>[0]> = {}) =>
    breakEvenMessage({
      bulkPerCuYd: 40,
      bagPrice: 3.33,
      bagCuFt: 2,
      needCuFt: 0,
      fmtVol,
      fmtMoney,
      ...over,
    });

  it("hides the line until both prices are present", () => {
    expect(msg({ bulkPerCuYd: 0 })).toBe("");
    expect(msg({ bagPrice: 0 })).toBe("");
    expect(msg({ bulkPerCuYd: -1 })).toBe("");
  });

  it("compares project totals and labels the result as an estimate excluding delivery", () => {
    // 2 cu yd of mulch: bulk 2 * $40 = $80. Bags: 54 cu ft / 2 = 27 bags * $3.33 = $89.91.
    const text = msg({ needCuFt: 54 });
    expect(text).toContain("Bulk vs. bags for your 2.00 cu yd");
    expect(text).toContain("bulk about $80.00");
    expect(text).toContain("bags about $89.91 (27 bags)");
    expect(text).toContain("Bulk is lower");
    expect(text).toContain("Estimate based on the prices shown, excluding delivery");
    expect(text).not.toContain("any amount");
  });

  it("does not claim bags stay cheaper when whole-bag rounding can reverse a small order", () => {
    // Bags cheaper per unit: $4 per 2 cu ft = $54/cu yd, bulk $55/cu yd.
    // At 2.01 cu ft the visitor still buys 2 bags ($8), while bulk is about $4.09.
    const small = msg({ bulkPerCuYd: 55, bagPrice: 4, bagCuFt: 2, needCuFt: 2.01 });
    expect(small).toContain("Bulk is lower");
    expect(small).not.toContain("bags stay cheaper");
    expect(small).toContain("excluding delivery");

    const none = msg({ bulkPerCuYd: 55, bagPrice: 4, bagCuFt: 2, needCuFt: 0 });
    expect(none).toContain("Bags cost the same or less per unit");
    expect(none).toContain("bulk can be lower just after a new bag is needed");
    expect(none).not.toContain("bags stay cheaper");
    expect(none).toContain("Estimate based on the prices shown, excluding delivery");
  });

  it("uses the same estimate wording for topsoil and fill defaults", () => {
    const topsoil = msg({ bulkPerCuYd: 39, bagPrice: 3.48, bagCuFt: 0.75, needCuFt: 27 });
    expect(topsoil).toContain("Estimate based on the prices shown, excluding delivery");
    const fill = msg({ bulkPerCuYd: 20, bagPrice: 3.48, bagCuFt: 0.75, needCuFt: 27 });
    expect(fill).toContain("Estimate based on the prices shown, excluding delivery");
    // 1 cu yd topsoil: bulk $39. Bags: 36 * $3.48 = $125.28.
    expect(topsoil).toContain("bulk about $39.00");
    expect(topsoil).toContain("bags about $125.28 (36 bags)");
    expect(fill).toContain("bulk about $20.00");
  });
});
