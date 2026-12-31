/**
 * Typical material prices used to pre-fill the optional cost estimate.
 * Values are in imperial units (USD per cubic yard, per US ton, per sq ft, per bag).
 * They are starting points only: the page labels them "typical price, edit for yours",
 * and anything the visitor types is saved in localStorage on their own device.
 *
 * Sources checked December 31, 2026 (see README "Typical prices" for details):
 * - Mulch bags: The Home Depot, Vigoro 2 cu ft Premium Shredded Bagged Mulch, $3.33.
 * - Mulch bulk: GoodGravel, "Brown Shredded Mulch" (also called shredded hardwood mulch), typical $40/cu yd
 *   from November 2026 prices published by 48 yards, material alone, before delivery.
 * - Gravel per ton: GoodGravel, "Gravel Prices by State, December 2026", national median per ton.
 * - Topsoil bags: Lowe's, Timberline 40 lb Top soil, $3.48.
 * - Topsoil bulk: GoodGravel, "Topsoil", typical $39/cu yd across 256 yards, November 2026, before delivery.
 * - Fill dirt bulk: GoodGravel, "Fill Dirt", typical $20/cu yd from 139 yards, November 2026, before delivery.
 * - Sod: The Home Depot, Harmony 500 sq ft Fescue Sod (1 pallet), $599 ($1.20/sq ft).
 * - Raised bed soil: Lowe's, Miracle-Gro 1.5 cu ft Raised Bed Soil, $9.98 per bag
 *   (about $180 per cubic yard equivalent; bagged only).
 */

export interface TypicalPrice {
  value: number;
  source: string;
}

export const PRICE_CHECKED = "December 31, 2026";

export const TYPICAL_PRICES = {
  mulchBulkPerCuYd: { value: 40, source: "GoodGravel, brown shredded (hardwood) mulch, typical $40/cu yd, November 2026, before delivery" },
  mulchBag2: { value: 3.33, source: "The Home Depot, Vigoro 2 cu ft shredded mulch" },
  // 3 cu ft mulch bags: no verified current list price, so that bag size is not pre-filled.
  gravelPerTon: {
    pea: { value: 46, source: "GoodGravel, December 2026 national median, pea gravel" },
    "57": { value: 45, source: "GoodGravel, December 2026 national median, #57 gravel" },
    river: { value: 91, source: "GoodGravel, December 2026 national median, river rock" },
    dg: { value: 51, source: "GoodGravel, December 2026 national median, decomposed granite" },
    custom: { value: 46, source: "GoodGravel, December 2026 national median, pea gravel" },
  } as Record<string, TypicalPrice>,
  topsoilBulkPerCuYd: { value: 39, source: "GoodGravel, topsoil, typical $39/cu yd, November 2026, before delivery" },
  fillBulkPerCuYd: { value: 20, source: "GoodGravel, fill dirt, typical $20/cu yd, November 2026, before delivery" },
  topsoilBag: { value: 3.48, source: "Lowe's, Timberline 40 lb top soil" },
  sodPerSqFt: { value: 1.2, source: "The Home Depot, Harmony 500 sq ft fescue sod pallet, $599" },
  raisedBedPerCuYd: { value: 179.64, source: "Lowe's, Miracle-Gro 1.5 cu ft raised bed soil, $9.98 per bag" },
} as const;

export const PRICES_KEY = "ywb_typical_prices";

/** Saved edits, keyed by price slot. Values are imperial unit prices. */
export type SavedPrices = Record<string, number>;

export function loadSavedPrices(): SavedPrices {
  try {
    const raw = window.localStorage.getItem(PRICES_KEY);
    if (!raw) return {};
    const data: unknown = JSON.parse(raw);
    if (typeof data !== "object" || data === null || Array.isArray(data)) return {};
    const out: SavedPrices = {};
    for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
      if (/^[a-z0-9_-]{1,32}$/i.test(k) && typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 100000) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

export function savePrices(prices: SavedPrices): void {
  try {
    window.localStorage.setItem(PRICES_KEY, JSON.stringify(prices));
  } catch {
    /* storage may be blocked */
  }
}

/**
 * Bulk vs. bags break-even. Bags are bought whole, so the bagged cost is a step function.
 * Returns the smallest material volume (cubic feet) at which buying bulk costs no more than
 * buying bags, ignoring delivery fees. Returns null when bulk never catches up in a
 * reasonable range (bulk price per unit at or above the bagged price per unit).
 */
export function breakEvenCuFt(bulkPerCuYd: number, bagPrice: number, bagCuFt: number): number | null {
  if (!(bulkPerCuYd > 0) || !(bagPrice > 0) || !(bagCuFt > 0)) return null;
  const bulkPerCuFt = bulkPerCuYd / 27;
  const bagPerCuFt = bagPrice / bagCuFt;
  if (bulkPerCuFt >= bagPerCuFt) return null;
  // Step through bag boundaries: just after k bags are needed, bags cost (k+1) * bagPrice.
  for (let k = 0; k < 2000; k++) {
    const start = k * bagCuFt + 1e-9;
    const bagCost = (k + 1) * bagPrice;
    const bulkAtStart = start * bulkPerCuFt;
    if (bulkAtStart <= bagCost) return k * bagCuFt;
    const cross = bagCost / bulkPerCuFt;
    if (cross <= (k + 1) * bagCuFt + 1e-9) return cross;
  }
  return null;
}

export interface BreakEvenInput {
  /** Bulk price per cubic yard (imperial dollars). */
  bulkPerCuYd: number;
  bagPrice: number;
  bagCuFt: number;
  /** Material needed for the current project, cubic feet (0 if no areas yet). */
  needCuFt: number;
  /** Formatted volumes for the message. */
  fmtVol: (cuFt: number) => string;
  fmtMoney: (n: number) => string;
}

/**
 * Bulk vs. bags line. Always worded as an estimate from the prices shown, excluding delivery
 * (and any bulk minimum). Returns "" when either price is missing, so the line stays hidden
 * until the visitor has both prices.
 *
 * Because bags are sold whole, the cheaper option can change more than once at small volumes.
 * So the line compares the actual totals for the visitor's project when there is one, and
 * otherwise compares the price per cubic yard.
 */
export function breakEvenMessage(i: BreakEvenInput): string {
  if (!(i.bulkPerCuYd > 0) || !(i.bagPrice > 0) || !(i.bagCuFt > 0)) return "";
  const tail = " Estimate based on the prices shown, excluding delivery and any bulk minimum.";
  const perYardBags = (27 / i.bagCuFt) * i.bagPrice;
  if (i.needCuFt > 0) {
    const bags = Math.ceil(i.needCuFt / i.bagCuFt - 1e-9);
    const bagCost = bags * i.bagPrice;
    const bulkCost = (i.needCuFt / 27) * i.bulkPerCuYd;
    const head = `Bulk vs. bags for your ${i.fmtVol(i.needCuFt)}: bulk about ${i.fmtMoney(bulkCost)}, bags about ${i.fmtMoney(bagCost)} (${bags} bag${bags === 1 ? "" : "s"}).`;
    let verdict: string;
    if (Math.abs(bulkCost - bagCost) < 0.005) verdict = " About the same.";
    else if (bulkCost < bagCost) verdict = ` Bulk is lower by about ${i.fmtMoney(bagCost - bulkCost)}.`;
    else verdict = ` Bags are lower by about ${i.fmtMoney(bulkCost - bagCost)}.`;
    return head + verdict + tail;
  }
  const head = `Bulk vs. bags: bulk ${i.fmtMoney(i.bulkPerCuYd)} per cu yd; bags about ${i.fmtMoney(perYardBags)} per cu yd before rounding up to whole bags.`;
  let verdict: string;
  if (i.bulkPerCuYd < perYardBags) {
    const be = breakEvenCuFt(i.bulkPerCuYd, i.bagPrice, i.bagCuFt);
    verdict = be !== null && be > 1e-9
      ? ` Bulk costs less per unit; from about ${i.fmtVol(be)} up, bulk is usually the lower total.`
      : " Bulk costs less per unit than bags.";
  } else {
    verdict = " Bags cost the same or less per unit, so bags are usually the lower total, though bulk can be lower just after a new bag is needed.";
  }
  return head + verdict + tail + " Add your areas to compare totals for your project.";
}
