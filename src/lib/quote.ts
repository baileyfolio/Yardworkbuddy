/**
 * YardWork Buddy Pro — contractor quote math, legal footer text, logo validation,
 * and locally saved presets. Pure functions (no DOM), fully unit tested.
 *
 * Privacy: presets hold only the company profile, logo, and default rates.
 * Customer names, job addresses, and any geocoding results or coordinates are
 * never written to presets.
 */
import type { CalcId } from "./share";

export type RateUnit = "cuyd" | "bag" | "ton" | "sqft";
export type LaborMode = "flat" | "sqft";

export const RATE_UNIT_LABELS: Record<RateUnit, string> = {
  cuyd: "cubic yard",
  bag: "bag",
  ton: "ton",
  sqft: "sq ft",
};

export const RATE_UNIT_SHORT: Record<RateUnit, string> = {
  cuyd: "cu yd",
  bag: "bag",
  ton: "ton",
  sqft: "sq ft",
};

/** Rate units offered for each calculator, aligned with that calculator's output units. */
export const RATE_UNITS_BY_CALC: Record<CalcId, readonly RateUnit[]> = {
  mulch: ["cuyd", "bag"],
  gravel: ["ton", "cuyd"],
  topsoil: ["cuyd", "bag"],
  sod: ["sqft"],
  raised: ["cuyd", "bag"],
};

export function isRateUnit(v: unknown): v is RateUnit {
  return v === "cuyd" || v === "bag" || v === "ton" || v === "sqft";
}

export function defaultRateUnit(calc: CalcId): RateUnit {
  return RATE_UNITS_BY_CALC[calc][0] ?? "cuyd";
}

/** Keep a chosen unit if the calculator supports it, otherwise use its default. */
export function alignRateUnit(calc: CalcId, unit: unknown): RateUnit {
  const allowed = RATE_UNITS_BY_CALC[calc];
  return isRateUnit(unit) && allowed.includes(unit) ? unit : defaultRateUnit(calc);
}

export interface MaterialQuantities {
  /** Included measured area in square feet. */
  areaSqFt: number;
  cuYd: number;
  bags: number;
  tons: number;
  /** Order quantity in square feet (sod, including waste). */
  sqFt: number;
}

export function quantityForUnit(q: MaterialQuantities, unit: RateUnit): number {
  switch (unit) {
    case "cuyd":
      return nonNegative(q.cuYd);
    case "bag":
      return nonNegative(q.bags);
    case "ton":
      return nonNegative(q.tons);
    case "sqft":
      return nonNegative(q.sqFt);
  }
}

export function nonNegative(n: unknown): number {
  const v = typeof n === "number" ? n : typeof n === "string" && n.trim() !== "" ? Number(n) : NaN;
  return Number.isFinite(v) && v > 0 ? v : 0;
}

/** Round a money amount to cents (half away from zero, tolerant of float noise). */
export function roundMoney(n: number): number {
  if (!Number.isFinite(n)) return 0;
  const scaled = n * 100;
  const rounded = Math.round(scaled + (scaled >= 0 ? 1e-7 : -1e-7));
  return rounded / 100;
}

export const MAX_PERCENT = 100;
export const MAX_MARKUP_PERCENT = 1000;

export interface QuoteInput {
  materialLabel: string;
  quantity: number;
  unit: RateUnit;
  rate: number;
  laborMode: LaborMode;
  laborAmount: number;
  areaSqFt: number;
  deliveryFee: number;
  markupPct: number;
  taxPct: number;
}

export interface QuoteLine {
  label: string;
  detail: string;
  amount: number;
}

export interface QuoteTotals {
  materialLabel: string;
  quantity: number;
  unit: RateUnit;
  rate: number;
  materials: number;
  labor: number;
  laborMode: LaborMode;
  laborAmount: number;
  areaSqFt: number;
  delivery: number;
  markupPct: number;
  markup: number;
  subtotal: number;
  taxPct: number;
  tax: number;
  total: number;
}

function clampPct(n: unknown, max: number): number {
  return Math.min(max, nonNegative(n));
}

export function computeQuote(input: QuoteInput): QuoteTotals {
  const quantity = nonNegative(input.quantity);
  const rate = nonNegative(input.rate);
  const areaSqFt = nonNegative(input.areaSqFt);
  const laborAmount = nonNegative(input.laborAmount);
  const laborMode: LaborMode = input.laborMode === "sqft" ? "sqft" : "flat";
  const delivery = nonNegative(input.deliveryFee);
  const markupPct = clampPct(input.markupPct, MAX_MARKUP_PERCENT);
  const taxPct = clampPct(input.taxPct, MAX_PERCENT);

  const materials = roundMoney(quantity * rate);
  const labor = roundMoney(laborMode === "sqft" ? laborAmount * areaSqFt : laborAmount);
  const beforeMarkup = materials + labor + delivery;
  const markup = roundMoney((beforeMarkup * markupPct) / 100);
  const subtotal = roundMoney(beforeMarkup + markup);
  const tax = roundMoney((subtotal * taxPct) / 100);
  const total = roundMoney(subtotal + tax);

  return {
    materialLabel: input.materialLabel,
    quantity,
    unit: input.unit,
    rate,
    materials,
    labor,
    laborMode,
    laborAmount,
    areaSqFt,
    delivery: roundMoney(delivery),
    markupPct,
    markup,
    subtotal,
    taxPct,
    tax,
    total,
  };
}

const qtyFmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const moneyFmt = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export function formatMoney(n: number): string {
  return moneyFmt.format(Number.isFinite(n) ? n : 0);
}

export function quoteLines(t: QuoteTotals): QuoteLine[] {
  const lines: QuoteLine[] = [
    {
      label: t.materialLabel || "Materials",
      detail: `${qtyFmt.format(t.quantity)} ${RATE_UNIT_SHORT[t.unit]} × ${formatMoney(t.rate)}/${RATE_UNIT_SHORT[t.unit]}`,
      amount: t.materials,
    },
    {
      label: "Labor",
      detail:
        t.laborMode === "sqft"
          ? `${qtyFmt.format(t.areaSqFt)} sq ft × ${formatMoney(t.laborAmount)}/sq ft`
          : "Flat fee",
      amount: t.labor,
    },
    { label: "Delivery", detail: "", amount: t.delivery },
  ];
  if (t.markup > 0 || t.markupPct > 0) {
    lines.push({ label: "Markup", detail: `${qtyFmt.format(t.markupPct)}%`, amount: t.markup });
  }
  return lines;
}

// ---------- Legal footer ----------

export const QUOTE_FOOTER_TEMPLATE =
  "Estimate prepared by [Contractor Name] using YardWork Buddy. Measurements and material quantities are approximations based on user inputs and satellite imagery; actual on-site conditions and supplier pricing may vary. YardWork Buddy is not a party to this quote or any agreement between contractor and customer and makes no warranty as to accuracy, pricing, or workmanship.";

export function cleanText(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  return v
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

export function quoteFooter(contractorName: unknown): string {
  const name = cleanText(contractorName, 120) || "Contractor";
  return QUOTE_FOOTER_TEMPLATE.replace("[Contractor Name]", () => name);
}

// ---------- Dates ----------

export function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function addDaysIso(iso: string, days: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return "";
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  d.setDate(d.getDate() + days);
  return toIsoDate(d);
}

export function isIsoDate(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [y, m, d] = v.split("-").map(Number) as [number, number, number];
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

export function formatIsoDate(iso: string): string {
  if (!isIsoDate(iso)) return "";
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, d).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
}

// ---------- Logo validation ----------

export const LOGO_ALLOWED_MIME = ["image/png", "image/jpeg", "image/webp"] as const;
export const MAX_LOGO_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_LOGO_DATA_URL_CHARS = 200 * 1024;
export const LOGO_MAX_WIDTH = 400;
export const LOGO_MAX_HEIGHT = 160;
export const LOGO_DATA_URL_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

export type RasterKind = "png" | "jpeg" | "webp";

/** Identify a raster image from its magic bytes. SVG and everything else return null. */
export function sniffRaster(bytes: Uint8Array): RasterKind | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
    return "png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return "webp";
  }
  return null;
}

export function mimeForKind(kind: RasterKind): string {
  return kind === "jpeg" ? "image/jpeg" : `image/${kind}`;
}

/** Pre-decode check on the chosen file: declared MIME must be an allowed raster type and size bounded. */
export function checkLogoFileMeta(type: string, size: number): { ok: true } | { ok: false; reason: string } {
  if (!(LOGO_ALLOWED_MIME as readonly string[]).includes(type)) {
    return { ok: false, reason: "Logo must be a PNG, JPEG, or WebP image. SVG files are not allowed." };
  }
  if (!Number.isFinite(size) || size <= 0) return { ok: false, reason: "That file is empty." };
  if (size > MAX_LOGO_FILE_BYTES) return { ok: false, reason: "Logo file is too large (max 5 MB)." };
  return { ok: true };
}

export function decodeDataUrlBytes(dataUrl: string): Uint8Array | null {
  const comma = dataUrl.indexOf(",");
  if (comma < 0) return null;
  try {
    const bin = atob(dataUrl.slice(comma + 1));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/** Strict check for a logo data URL: allowed prefix, base64 charset, size cap, and matching magic bytes. */
export function isSafeLogoDataUrl(v: unknown): v is string {
  if (typeof v !== "string") return false;
  if (v.length > MAX_LOGO_DATA_URL_CHARS) return false;
  if (!LOGO_DATA_URL_RE.test(v)) return false;
  const declared = /^data:image\/(png|jpeg|webp);/.exec(v)?.[1] as RasterKind | undefined;
  const bytes = decodeDataUrlBytes(v);
  if (!bytes || !declared) return false;
  return sniffRaster(bytes) === declared;
}

export const LOGO_MAX_SOURCE_DIMENSION = 8000;

/** Reject decoded logos with zero/invalid dimensions or either side larger than 8000 px before any canvas draw. */
export function isLogoDimensionSafe(width: number, height: number): boolean {
  return Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0 && width <= LOGO_MAX_SOURCE_DIMENSION && height <= LOGO_MAX_SOURCE_DIMENSION;
}

export function fitLogoSize(width: number, height: number, maxW = LOGO_MAX_WIDTH, maxH = LOGO_MAX_HEIGHT): { width: number; height: number } {
  if (!(width > 0) || !(height > 0)) return { width: 1, height: 1 };
  const scale = Math.min(1, maxW / width, maxH / height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

// ---------- Local presets ----------

export const PRESETS_KEY = "ywb-pro-presets-v1";
export const PRESETS_VERSION = 1;

export interface ProPresets {
  v: 1;
  company: { businessName: string; phone: string; email: string; license: string; logo: string };
  pricing: {
    rates: Record<RateUnit, number>;
    laborMode: LaborMode;
    laborAmount: number;
    deliveryFee: number;
    markupPct: number;
    taxPct: number;
  };
}

export const EMPTY_PRESETS: ProPresets = {
  v: 1,
  company: { businessName: "", phone: "", email: "", license: "", logo: "" },
  pricing: { rates: { cuyd: 0, bag: 0, ton: 0, sqft: 0 }, laborMode: "flat", laborAmount: 0, deliveryFee: 0, markupPct: 0, taxPct: 0 },
};

function num(v: unknown, max: number): number {
  const n = nonNegative(v);
  return Math.min(max, n);
}

/**
 * Strict schema validation for stored presets. Unknown keys (including any
 * address, customer, or coordinate fields) are dropped.
 */
export function validatePresets(raw: unknown): ProPresets | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (o.v !== PRESETS_VERSION) return null;
  const c = typeof o.company === "object" && o.company !== null ? (o.company as Record<string, unknown>) : {};
  const p = typeof o.pricing === "object" && o.pricing !== null ? (o.pricing as Record<string, unknown>) : {};
  const r = typeof p.rates === "object" && p.rates !== null ? (p.rates as Record<string, unknown>) : {};
  const logo = typeof c.logo === "string" && c.logo !== "" && isSafeLogoDataUrl(c.logo) ? c.logo : "";
  return {
    v: 1,
    company: {
      businessName: cleanText(c.businessName, 120),
      phone: cleanText(c.phone, 40),
      email: cleanText(c.email, 120),
      license: cleanText(c.license, 60),
      logo,
    },
    pricing: {
      rates: { cuyd: num(r.cuyd, 1e6), bag: num(r.bag, 1e6), ton: num(r.ton, 1e6), sqft: num(r.sqft, 1e6) },
      laborMode: p.laborMode === "sqft" ? "sqft" : "flat",
      laborAmount: num(p.laborAmount, 1e7),
      deliveryFee: num(p.deliveryFee, 1e7),
      markupPct: num(p.markupPct, MAX_MARKUP_PERCENT),
      taxPct: num(p.taxPct, MAX_PERCENT),
    },
  };
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function loadPresets(storage: StorageLike | null): ProPresets | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(PRESETS_KEY);
    if (!raw || raw.length > MAX_LOGO_DATA_URL_CHARS + 4096) return null;
    return validatePresets(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function savePresets(storage: StorageLike | null, presets: ProPresets): boolean {
  if (!storage) return false;
  const clean = validatePresets(presets);
  if (!clean) return false;
  try {
    storage.setItem(PRESETS_KEY, JSON.stringify(clean));
    return true;
  } catch {
    return false;
  }
}

export function clearPresets(storage: StorageLike | null): boolean {
  if (!storage) return false;
  try {
    storage.removeItem(PRESETS_KEY);
    return true;
  } catch {
    return false;
  }
}

// ---------- Pro state helpers ----------

export const WATERMARK_TEXT = "PREVIEW — Upgrade to YardWork Buddy Pro to remove watermark";

/** Client-side check that a billing redirect URL belongs to Stripe. */
export function isStripeCheckoutUrl(v: unknown): v is string {
  return typeof v === "string" && v.startsWith("https://checkout.stripe.com/") && v.length < 2048;
}
export function isStripePortalUrl(v: unknown): v is string {
  return typeof v === "string" && v.startsWith("https://billing.stripe.com/") && v.length < 2048;
}

export const RESTORE_CODE_RE = /^ywb1\.[A-Za-z0-9_-]{4,120}\.[A-Za-z0-9_-]{1,43}\.[A-Za-z0-9_-]{43}$/;

export function looksLikeRestoreCode(v: unknown): boolean {
  return typeof v === "string" && RESTORE_CODE_RE.test(v.trim());
}
