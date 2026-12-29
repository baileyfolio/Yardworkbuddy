import { describe, expect, it } from "vitest";
import {
  EMPTY_PRESETS,
  PRESETS_KEY,
  QUOTE_FOOTER_TEMPLATE,
  addDaysIso,
  alignRateUnit,
  checkLogoFileMeta,
  clearPresets,
  computeQuote,
  fitLogoSize,
  isSafeLogoDataUrl,
  isIsoDate,
  loadPresets,
  looksLikeRestoreCode,
  quantityForUnit,
  quoteFooter,
  quoteLines,
  roundMoney,
  savePresets,
  sniffRaster,
  validatePresets,
  type StorageLike,
} from "../src/lib/quote";

function memStorage(initial: Record<string, string> = {}): StorageLike & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (k) => (k in data ? data[k]! : null),
    setItem: (k, v) => {
      data[k] = v;
    },
    removeItem: (k) => {
      delete data[k];
    },
  };
}

const PNG_BYTES = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13];
const JPEG_BYTES = [0xff, 0xd8, 0xff, 0xe0, 0, 0x10];
const WEBP_BYTES = [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50];
const SVG_BYTES = Array.from(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>'));

function dataUrl(mime: string, bytes: number[]): string {
  return `data:${mime};base64,${btoa(String.fromCharCode(...bytes))}`;
}

describe("quote math", () => {
  it("computes materials, flat labor, delivery, markup, tax, and grand total", () => {
    const t = computeQuote({
      materialLabel: "Mulch",
      quantity: 4.5,
      unit: "cuyd",
      rate: 40,
      laborMode: "flat",
      laborAmount: 250,
      areaSqFt: 1000,
      deliveryFee: 75,
      markupPct: 10,
      taxPct: 7,
    });
    expect(t.materials).toBe(180);
    expect(t.labor).toBe(250);
    expect(t.delivery).toBe(75);
    expect(t.markup).toBe(50.5);
    expect(t.subtotal).toBe(555.5);
    expect(t.tax).toBe(38.89);
    expect(t.total).toBe(594.39);
  });

  it("computes per-square-foot labor from measured area", () => {
    const t = computeQuote({ materialLabel: "Sod", quantity: 1100, unit: "sqft", rate: 0.85, laborMode: "sqft", laborAmount: 0.5, areaSqFt: 1000, deliveryFee: 0, markupPct: 0, taxPct: 0 });
    expect(t.materials).toBe(935);
    expect(t.labor).toBe(500);
    expect(t.total).toBe(1435);
  });

  it("prices gravel by the ton and bags by the bag", () => {
    const tons = computeQuote({ materialLabel: "Gravel", quantity: 6.75, unit: "ton", rate: 52, laborMode: "flat", laborAmount: 0, areaSqFt: 0, deliveryFee: 0, markupPct: 0, taxPct: 0 });
    expect(tons.materials).toBe(351);
    const bags = computeQuote({ materialLabel: "Mulch", quantity: 61, unit: "bag", rate: 4.25, laborMode: "flat", laborAmount: 0, areaSqFt: 0, deliveryFee: 0, markupPct: 0, taxPct: 0 });
    expect(bags.materials).toBe(259.25);
  });

  it("rounds money to cents", () => {
    expect(roundMoney(1.005)).toBe(1.01);
    expect(roundMoney(2.675)).toBe(2.68);
    expect(roundMoney(0.1 + 0.2)).toBe(0.3);
    const t = computeQuote({ materialLabel: "x", quantity: 1 / 3, unit: "cuyd", rate: 10, laborMode: "flat", laborAmount: 0, areaSqFt: 0, deliveryFee: 0, markupPct: 0, taxPct: 0 });
    expect(t.materials).toBe(3.33);
  });

  it("clamps negative, NaN, and infinite inputs to zero", () => {
    const t = computeQuote({ materialLabel: "x", quantity: -5, unit: "cuyd", rate: Number.NaN, laborMode: "flat", laborAmount: -10, areaSqFt: -1, deliveryFee: -3, markupPct: -20, taxPct: Number.POSITIVE_INFINITY });
    expect(t.materials).toBe(0);
    expect(t.labor).toBe(0);
    expect(t.delivery).toBe(0);
    expect(t.markup).toBe(0);
    expect(t.tax).toBe(0);
    expect(t.total).toBe(0);
  });

  it("caps tax at 100% and ignores unknown labor modes", () => {
    const t = computeQuote({ materialLabel: "x", quantity: 1, unit: "cuyd", rate: 100, laborMode: "weird" as never, laborAmount: 5, areaSqFt: 999, deliveryFee: 0, markupPct: 0, taxPct: 250 });
    expect(t.laborMode).toBe("flat");
    expect(t.labor).toBe(5);
    expect(t.taxPct).toBe(100);
    expect(t.tax).toBe(105);
  });

  it("shows a markup line only when markup applies", () => {
    const base = { materialLabel: "Mulch", quantity: 1, unit: "cuyd" as const, rate: 10, laborMode: "flat" as const, laborAmount: 0, areaSqFt: 0, deliveryFee: 0, taxPct: 0 };
    expect(quoteLines(computeQuote({ ...base, markupPct: 0 })).map((l) => l.label)).toEqual(["Mulch", "Labor", "Delivery"]);
    expect(quoteLines(computeQuote({ ...base, markupPct: 15 })).map((l) => l.label)).toContain("Markup");
  });
});

describe("rate units per calculator", () => {
  it("aligns units with each calculator", () => {
    expect(alignRateUnit("mulch", "bag")).toBe("bag");
    expect(alignRateUnit("mulch", "ton")).toBe("cuyd");
    expect(alignRateUnit("gravel", "ton")).toBe("ton");
    expect(alignRateUnit("gravel", "bag")).toBe("ton");
    expect(alignRateUnit("sod", "cuyd")).toBe("sqft");
    expect(alignRateUnit("topsoil", "bag")).toBe("bag");
    expect(alignRateUnit("raised", undefined)).toBe("cuyd");
  });

  it("picks the quantity matching the unit", () => {
    const q = { areaSqFt: 500, cuYd: 4.2, bags: 57, tons: 6.3, sqFt: 550 };
    expect(quantityForUnit(q, "cuyd")).toBe(4.2);
    expect(quantityForUnit(q, "bag")).toBe(57);
    expect(quantityForUnit(q, "ton")).toBe(6.3);
    expect(quantityForUnit(q, "sqft")).toBe(550);
  });
});

describe("legal quote footer", () => {
  it("uses the exact required text with the contractor name substituted", () => {
    expect(QUOTE_FOOTER_TEMPLATE).toBe(
      "Estimate prepared by [Contractor Name] using YardWork Buddy. Measurements and material quantities are approximations based on user inputs and satellite imagery; actual on-site conditions and supplier pricing may vary. YardWork Buddy is not a party to this quote or any agreement between contractor and customer and makes no warranty as to accuracy, pricing, or workmanship.",
    );
    expect(quoteFooter("Green Acres Landscaping")).toBe(QUOTE_FOOTER_TEMPLATE.replace("[Contractor Name]", "Green Acres Landscaping"));
  });

  it("defaults to Contractor when blank and treats replacement patterns literally", () => {
    expect(quoteFooter("   ")).toContain("Estimate prepared by Contractor using");
    expect(quoteFooter(undefined)).toContain("Estimate prepared by Contractor using");
    expect(quoteFooter("$& Co")).toContain("Estimate prepared by $& Co using");
  });
});

describe("logo validation", () => {
  it("accepts PNG, JPEG, and WebP by MIME and magic bytes", () => {
    expect(sniffRaster(new Uint8Array(PNG_BYTES))).toBe("png");
    expect(sniffRaster(new Uint8Array(JPEG_BYTES))).toBe("jpeg");
    expect(sniffRaster(new Uint8Array(WEBP_BYTES))).toBe("webp");
    expect(checkLogoFileMeta("image/png", 1000).ok).toBe(true);
    expect(checkLogoFileMeta("image/webp", 1000).ok).toBe(true);
    expect(isSafeLogoDataUrl(dataUrl("image/png", PNG_BYTES))).toBe(true);
    expect(isSafeLogoDataUrl(dataUrl("image/jpeg", JPEG_BYTES))).toBe(true);
    expect(isSafeLogoDataUrl(dataUrl("image/webp", WEBP_BYTES))).toBe(true);
  });

  it("rejects SVG and other non-raster types", () => {
    expect(sniffRaster(new Uint8Array(SVG_BYTES))).toBeNull();
    expect(checkLogoFileMeta("image/svg+xml", 1000).ok).toBe(false);
    expect(checkLogoFileMeta("image/gif", 1000).ok).toBe(false);
    expect(checkLogoFileMeta("text/html", 1000).ok).toBe(false);
    expect(isSafeLogoDataUrl(dataUrl("image/svg+xml", SVG_BYTES))).toBe(false);
    expect(isSafeLogoDataUrl(dataUrl("image/png", SVG_BYTES))).toBe(false);
    expect(isSafeLogoDataUrl("data:image/png;base64,<svg>")).toBe(false);
    expect(isSafeLogoDataUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeLogoDataUrl("https://example.com/logo.png")).toBe(false);
  });

  it("rejects mismatched declared type and oversized data URLs or files", () => {
    expect(isSafeLogoDataUrl(dataUrl("image/jpeg", PNG_BYTES))).toBe(false);
    const big = "data:image/png;base64," + "A".repeat(200 * 1024);
    expect(isSafeLogoDataUrl(big)).toBe(false);
    expect(checkLogoFileMeta("image/png", 6 * 1024 * 1024).ok).toBe(false);
    expect(checkLogoFileMeta("image/png", 0).ok).toBe(false);
  });

  it("fits logos within about 400x160 without upscaling", () => {
    expect(fitLogoSize(800, 320)).toEqual({ width: 400, height: 160 });
    expect(fitLogoSize(1000, 200)).toEqual({ width: 400, height: 80 });
    expect(fitLogoSize(100, 50)).toEqual({ width: 100, height: 50 });
  });
});

describe("local presets", () => {
  it("saves, loads, and clears presets", () => {
    const s = memStorage();
    const p = { ...EMPTY_PRESETS, company: { ...EMPTY_PRESETS.company, businessName: "Green Acres", logo: dataUrl("image/png", PNG_BYTES) } };
    expect(savePresets(s, p)).toBe(true);
    const loaded = loadPresets(s);
    expect(loaded?.company.businessName).toBe("Green Acres");
    expect(loaded?.company.logo).toBe(p.company.logo);
    expect(clearPresets(s)).toBe(true);
    expect(loadPresets(s)).toBeNull();
  });

  it("drops unknown fields such as addresses or coordinates and rejects bad schemas", () => {
    const raw = { v: 1, company: { businessName: "A", jobAddress: "123 Main St", lat: 30.3, lng: -81.6 }, pricing: {}, customer: "Bob" };
    const v = validatePresets(raw);
    expect(v).not.toBeNull();
    expect(JSON.stringify(v)).not.toContain("Main St");
    expect(Object.keys(v!.company)).toEqual(["businessName", "phone", "email", "license", "logo"]);
    expect(JSON.stringify(v)).not.toContain("Bob");
    expect(validatePresets({ v: 2 })).toBeNull();
    expect(validatePresets([])).toBeNull();
    expect(validatePresets("x")).toBeNull();
  });

  it("drops an unsafe stored logo", () => {
    const v = validatePresets({ v: 1, company: { logo: dataUrl("image/svg+xml", SVG_BYTES) }, pricing: {} });
    expect(v?.company.logo).toBe("");
  });

  it("survives corrupt JSON and blocked storage", () => {
    expect(loadPresets(memStorage({ [PRESETS_KEY]: "{not json" }))).toBeNull();
    const throwing: StorageLike = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    expect(loadPresets(throwing)).toBeNull();
    expect(savePresets(throwing, EMPTY_PRESETS)).toBe(false);
    expect(clearPresets(throwing)).toBe(false);
    expect(loadPresets(null)).toBeNull();
  });
});

describe("dates and restore code format", () => {
  it("adds 30 days across month boundaries", () => {
    expect(addDaysIso("2026-12-28", 30)).toBe("2027-01-27");
    expect(isIsoDate("2027-02-30")).toBe(false);
    expect(isIsoDate("2027-02-28")).toBe(true);
  });

  it("accepts only restore-code shaped values, never bare emails", () => {
    expect(looksLikeRestoreCode("ywb1.Y3VzXzEyMw.MA." + "A".repeat(43))).toBe(true);
    expect(looksLikeRestoreCode("ywb1.Y3VzXzEyMw." + "A".repeat(43))).toBe(false);
    expect(looksLikeRestoreCode("someone@example.com")).toBe(false);
    expect(looksLikeRestoreCode("cus_123")).toBe(false);
  });
});
