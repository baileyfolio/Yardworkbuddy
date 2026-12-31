/**
 * Pure calculation functions for the five material calculators.
 * All inputs are sanitized: non-finite or negative values are treated as 0.
 */

export const CU_FT_PER_CU_YD = 27;

export function safe(n: unknown): number {
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : 0;
}

/** Cubic feet of material for an area at a depth in inches. */
export function volumeCuFt(areaSqFt: number, depthIn: number): number {
  return (safe(areaSqFt) * safe(depthIn)) / 12;
}

export function cuFtToCuYd(cuFt: number): number {
  return safe(cuFt) / CU_FT_PER_CU_YD;
}

/** Whole bags needed (always rounds up). */
export function bagsNeeded(cuFt: number, bagCuFt: number): number {
  const v = safe(cuFt);
  const b = safe(bagCuFt);
  if (v === 0 || b === 0) return 0;
  // Guard against floating point noise just above an integer.
  return Math.ceil(v / b - 1e-9);
}

export function roundUpTo(n: number, step: number): number {
  if (safe(step) === 0) return n;
  return Math.ceil(n / step - 1e-9) * step;
}

// ---------- 1. Mulch ----------

export interface MulchBedInput {
  name: string;
  sqft: number;
}

export interface MulchInput {
  beds: MulchBedInput[];
  depthIn: number;
  bagCuFt: number;
  bulkPricePerCuYd?: number;
  bagPrice?: number;
}

export interface MulchBedResult {
  name: string;
  sqft: number;
  cuFt: number;
  cuYd: number;
  bags: number;
}

export interface MulchResult {
  totalSqFt: number;
  cuFt: number;
  cuYd: number;
  bags: number;
  bagCuFt: number;
  beds: MulchBedResult[];
  bulkCost?: number;
  baggedCost?: number;
}

export function calcMulch(input: MulchInput): MulchResult {
  const depth = safe(input.depthIn);
  const bag = safe(input.bagCuFt);
  const beds: MulchBedResult[] = input.beds.map((b) => {
    const sqft = safe(b.sqft);
    const cuFt = volumeCuFt(sqft, depth);
    return { name: b.name, sqft, cuFt, cuYd: cuFtToCuYd(cuFt), bags: bagsNeeded(cuFt, bag) };
  });
  const totalSqFt = beds.reduce((s, b) => s + b.sqft, 0);
  const cuFt = volumeCuFt(totalSqFt, depth);
  const cuYd = cuFtToCuYd(cuFt);
  const bags = bagsNeeded(cuFt, bag);
  const out: MulchResult = { totalSqFt, cuFt, cuYd, bags, bagCuFt: bag, beds };
  if (input.bulkPricePerCuYd !== undefined && safe(input.bulkPricePerCuYd) > 0) {
    out.bulkCost = cuYd * input.bulkPricePerCuYd;
  }
  if (input.bagPrice !== undefined && safe(input.bagPrice) > 0) {
    out.baggedCost = bags * input.bagPrice;
  }
  return out;
}

// ---------- 2. Gravel & stone ----------

export interface GravelMaterial {
  id: string;
  label: string;
  tonsPerCuYd: number;
}

export const GRAVEL_MATERIALS: readonly GravelMaterial[] = [
  { id: "pea", label: "Pea Gravel", tonsPerCuYd: 1.4 },
  { id: "57", label: "Crushed #57", tonsPerCuYd: 1.35 },
  { id: "river", label: "River Rock", tonsPerCuYd: 1.45 },
  { id: "dg", label: "Decomposed Granite", tonsPerCuYd: 1.5 },
];

/** Typical capacities used for load estimates. */
export const PICKUP_LOAD_CU_YD = 2;
export const DUMP_TRUCK_LOAD_CU_YD = 10;

export interface GravelInput {
  areaSqFt: number;
  depthIn: number;
  tonsPerCuYd: number;
  pricePerTon?: number;
}

export interface GravelResult {
  cuFt: number;
  cuYd: number;
  tons: number;
  pickupLoads: number;
  dumpTruckLoads: number;
  cost?: number;
}

export function calcGravel(input: GravelInput): GravelResult {
  const cuFt = volumeCuFt(input.areaSqFt, input.depthIn);
  const cuYd = cuFtToCuYd(cuFt);
  const tons = cuYd * safe(input.tonsPerCuYd);
  const out: GravelResult = {
    cuFt,
    cuYd,
    tons,
    pickupLoads: cuYd === 0 ? 0 : Math.ceil(cuYd / PICKUP_LOAD_CU_YD - 1e-9),
    dumpTruckLoads: cuYd === 0 ? 0 : Math.ceil(cuYd / DUMP_TRUCK_LOAD_CU_YD - 1e-9),
  };
  if (input.pricePerTon !== undefined && safe(input.pricePerTon) > 0) out.cost = tons * input.pricePerTon;
  return out;
}

// ---------- 3. Topsoil & fill dirt ----------

export const TOPSOIL_BAG_CU_FT = 0.75;
export const DEFAULT_TOPSOIL_ALLOWANCE_PCT = 15;
export const DEFAULT_FILL_ALLOWANCE_PCT = 20;

export interface TopsoilInput {
  areaSqFt: number;
  depthIn: number;
  /** Settling/compaction allowance in percent. */
  allowancePct: number;
  bulkPricePerCuYd?: number;
  bagPrice?: number;
}

export interface TopsoilResult {
  baseCuFt: number;
  baseCuYd: number;
  allowancePct: number;
  adjustedCuFt: number;
  adjustedCuYd: number;
  bags: number;
  bulkCost?: number;
  baggedCost?: number;
}

export function calcTopsoil(input: TopsoilInput): TopsoilResult {
  const baseCuFt = volumeCuFt(input.areaSqFt, input.depthIn);
  const allowance = Math.min(safe(input.allowancePct), 100);
  const adjustedCuFt = baseCuFt * (1 + allowance / 100);
  const adjustedCuYd = cuFtToCuYd(adjustedCuFt);
  const bags = bagsNeeded(adjustedCuFt, TOPSOIL_BAG_CU_FT);
  const out: TopsoilResult = {
    baseCuFt,
    baseCuYd: cuFtToCuYd(baseCuFt),
    allowancePct: allowance,
    adjustedCuFt,
    adjustedCuYd,
    bags,
  };
  if (input.bulkPricePerCuYd !== undefined && safe(input.bulkPricePerCuYd) > 0) {
    out.bulkCost = adjustedCuYd * input.bulkPricePerCuYd;
  }
  if (input.bagPrice !== undefined && safe(input.bagPrice) > 0) out.baggedCost = bags * input.bagPrice;
  return out;
}

// ---------- 4. Sod ----------

export const SOD_ROLL_SQ_FT = 10;
export const SOD_PALLET_SIZES = [450, 500] as const;

export interface SodInput {
  areaSqFt: number;
  wastePct: number;
  palletSqFt: number;
  pricePerSqFt?: number;
}

export interface SodResult {
  areaSqFt: number;
  wastePct: number;
  sqFtWithWaste: number;
  palletsExact: number;
  pallets: number;
  rolls: number;
  palletSqFt: number;
  cost?: number;
}

export function calcSod(input: SodInput): SodResult {
  const area = safe(input.areaSqFt);
  const waste = Math.min(Math.max(Number.isFinite(input.wastePct) ? input.wastePct : 0, 0), 50);
  const pallet = safe(input.palletSqFt);
  const sqFtWithWaste = area * (1 + waste / 100);
  const palletsExact = pallet > 0 ? sqFtWithWaste / pallet : 0;
  const out: SodResult = {
    areaSqFt: area,
    wastePct: waste,
    sqFtWithWaste,
    palletsExact,
    pallets: palletsExact === 0 ? 0 : Math.ceil(palletsExact - 1e-9),
    rolls: sqFtWithWaste === 0 ? 0 : Math.ceil(sqFtWithWaste / SOD_ROLL_SQ_FT - 1e-9),
    palletSqFt: pallet,
  };
  if (input.pricePerSqFt !== undefined && safe(input.pricePerSqFt) > 0) {
    out.cost = sqFtWithWaste * input.pricePerSqFt;
  }
  return out;
}

// ---------- 5. Raised bed soil mix ----------

export interface MixIngredient {
  name: string;
  /** Fraction of total volume, 0..1. */
  fraction: number;
}

export type MixRecipeId = "thirds" | "sixtyforty" | "custom";

export const MIX_RECIPES: Record<Exclude<MixRecipeId, "custom">, MixIngredient[]> = {
  thirds: [
    { name: "Compost", fraction: 1 / 3 },
    { name: "Peat / Coir", fraction: 1 / 3 },
    { name: "Vermiculite", fraction: 1 / 3 },
  ],
  sixtyforty: [
    { name: "Topsoil", fraction: 0.6 },
    { name: "Compost", fraction: 0.4 },
  ],
};

export const RAISED_BED_BAG_CU_FT = 1.5;

export interface RaisedBedInput {
  name: string;
  /** Footprint area in square feet. */
  sqft: number;
  heightIn: number;
}

export interface RaisedBedResult {
  beds: { name: string; sqft: number; heightIn: number; cuFt: number; cuYd: number }[];
  totalCuFt: number;
  totalCuYd: number;
  ingredients: { name: string; fraction: number; cuFt: number; cuYd: number; bags: number }[];
  /** Sum of custom percentages (for validation messaging). */
  customTotalPct?: number;
}

/** Normalize custom percentages; if they do not add to 100, scale them proportionally. */
export function normalizeCustomMix(parts: { name: string; pct: number }[]): MixIngredient[] {
  const cleaned = parts
    .map((p) => ({ name: p.name, pct: safe(p.pct) }))
    .filter((p) => p.pct > 0);
  const total = cleaned.reduce((s, p) => s + p.pct, 0);
  if (total <= 0) return [];
  return cleaned.map((p) => ({ name: p.name, fraction: p.pct / total }));
}

export function calcRaisedBed(
  beds: RaisedBedInput[],
  recipe: MixIngredient[],
  bagCuFt: number = RAISED_BED_BAG_CU_FT,
): RaisedBedResult {
  const bedResults = beds.map((b) => {
    const sqft = safe(b.sqft);
    const h = safe(b.heightIn);
    const cuFt = (sqft * h) / 12;
    return { name: b.name, sqft, heightIn: h, cuFt, cuYd: cuFtToCuYd(cuFt) };
  });
  const totalCuFt = bedResults.reduce((s, b) => s + b.cuFt, 0);
  const ingredients = recipe
    .filter((r) => safe(r.fraction) > 0)
    .map((r) => {
      const cuFt = totalCuFt * r.fraction;
      return {
        name: r.name,
        fraction: r.fraction,
        cuFt,
        cuYd: cuFtToCuYd(cuFt),
        bags: bagsNeeded(cuFt, bagCuFt),
      };
    });
  return { beds: bedResults, totalCuFt, totalCuYd: cuFtToCuYd(totalCuFt), ingredients };
}

// ---------- Mulch types (approximate weights) ----------

export interface MulchType {
  id: string;
  label: string;
  /** Approximate pounds per loose cubic yard, as delivered. */
  lbsPerCuYd: number;
}

/**
 * Approximate weights per cubic yard. Moisture changes mulch weight a lot, so these are
 * planning figures only. Sources: Hello Gravel product pages (pine bark ~600 lb,
 * shredded hardwood, cedar and dyed ~700 lb per cu yd) and rubber mulch maker data
 * (about 22 lb per cu ft, ~600 lb per cu yd).
 */
export const MULCH_TYPES: readonly MulchType[] = [
  { id: "hardwood", label: "Shredded hardwood", lbsPerCuYd: 700 },
  { id: "cedar", label: "Cedar", lbsPerCuYd: 700 },
  { id: "pinebark", label: "Pine bark", lbsPerCuYd: 600 },
  { id: "dyed", label: "Dyed (black, red or brown)", lbsPerCuYd: 700 },
  { id: "rubber", label: "Rubber", lbsPerCuYd: 600 },
];

export function mulchWeightLbs(cuYd: number, lbsPerCuYd: number): number {
  return safe(cuYd) * safe(lbsPerCuYd);
}

/** Whole loads needed at a typical load size in cubic yards. */
export function loadsNeeded(cuYd: number, loadCuYd: number): number {
  const v = safe(cuYd);
  const l = safe(loadCuYd);
  if (v === 0 || l === 0) return 0;
  return Math.ceil(v / l - 1e-9);
}
