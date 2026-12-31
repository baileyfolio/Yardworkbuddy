/**
 * Imperial / metric display helpers. All calculation state stays in imperial units
 * (feet, inches, square feet, cubic yards, US tons); these helpers only convert
 * values on the way into and out of the page. The preference lives in localStorage.
 */

export type UnitSystem = "imperial" | "metric";

export const UNITS_KEY = "ywb_units";

export const M_PER_FT = 0.3048;
export const SQM_PER_SQFT = 0.09290304;
export const M3_PER_CUFT = 0.028316846592;
export const M3_PER_CUYD = 0.764554857984;
export const KG_PER_TON = 907.18474;
export const TONNES_PER_TON = 0.90718474;
export const CM_PER_IN = 2.54;

export function isUnitSystem(v: unknown): v is UnitSystem {
  return v === "imperial" || v === "metric";
}

export function loadUnits(): UnitSystem {
  try {
    const v = window.localStorage.getItem(UNITS_KEY);
    return isUnitSystem(v) ? v : "imperial";
  } catch {
    return "imperial";
  }
}

export function saveUnits(units: UnitSystem): void {
  try {
    window.localStorage.setItem(UNITS_KEY, units);
  } catch {
    /* storage may be blocked; the choice still applies for this visit */
  }
}

function trim(n: number, digits: number): string {
  if (!Number.isFinite(n)) return "0";
  return n.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: 0 });
}

/** Round to a fixed number of decimals without thousands separators (for input values). */
export function plain(n: number, digits: number): string {
  if (!Number.isFinite(n)) return "";
  const f = 10 ** digits;
  return String(Math.round(n * f) / f);
}

// ---- lengths (stored in feet) ----
export const ftToDisplay = (ft: number, u: UnitSystem): number => (u === "metric" ? ft * M_PER_FT : ft);
export const displayToFt = (v: number, u: UnitSystem): number => (u === "metric" ? v / M_PER_FT : v);
export const lenUnit = (u: UnitSystem): string => (u === "metric" ? "m" : "ft");

// ---- small lengths / depths (stored in inches) ----
export const inToDisplay = (inches: number, u: UnitSystem): number => (u === "metric" ? inches * CM_PER_IN : inches);
export const displayToIn = (v: number, u: UnitSystem): number => (u === "metric" ? v / CM_PER_IN : v);
export const depthUnit = (u: UnitSystem): string => (u === "metric" ? "cm" : "in");

// ---- areas (stored in sq ft) ----
export const sqftToDisplay = (sqft: number, u: UnitSystem): number => (u === "metric" ? sqft * SQM_PER_SQFT : sqft);
export const displayToSqft = (v: number, u: UnitSystem): number => (u === "metric" ? v / SQM_PER_SQFT : v);
export const areaUnit = (u: UnitSystem): string => (u === "metric" ? "m²" : "sq ft");

export function fmtArea(sqft: number, u: UnitSystem): string {
  return trim(sqftToDisplay(sqft, u), u === "metric" ? 1 : 0) + " " + areaUnit(u);
}

export function fmtLen(ft: number, u: UnitSystem): string {
  return trim(ftToDisplay(ft, u), u === "metric" ? 2 : 1);
}

export function fmtDepth(inches: number, u: UnitSystem): string {
  return trim(inToDisplay(inches, u), 1) + (u === "metric" ? " cm" : '"');
}

// ---- volumes ----
export function fmtCuYd(cuYd: number, u: UnitSystem, digits = 1): string {
  return u === "metric" ? trim(cuYd * M3_PER_CUYD, digits + 1) + " m³" : trim(cuYd, digits) + " cu yd";
}

export function fmtCuFt(cuFt: number, u: UnitSystem, digits = 1): string {
  return u === "metric" ? trim(cuFt * M3_PER_CUFT, digits + 1) + " m³" : trim(cuFt, digits) + " cu ft";
}

/** Numeric primary volume for the big result (cubic yards or cubic meters). */
export function primaryVolume(cuYd: number, u: UnitSystem): string {
  return u === "metric" ? trim(cuYd * M3_PER_CUYD, 2) : trim(cuYd, 1);
}

// ---- weights (stored in US tons) ----
export function fmtTons(tons: number, u: UnitSystem, digits = 1): string {
  if (u === "metric") {
    const t = tons * TONNES_PER_TON;
    return t < 1 && t > 0 ? trim(tons * KG_PER_TON, 0) + " kg" : trim(t, digits + 1) + " t";
  }
  return trim(tons, digits) + " tons";
}

export function primaryWeight(tons: number, u: UnitSystem): string {
  if (u === "metric") {
    const t = tons * TONNES_PER_TON;
    return t < 1 && t > 0 ? trim(tons * KG_PER_TON, 0) : trim(t, 2);
  }
  return trim(tons, 1);
}

export function primaryWeightUnit(tons: number, u: UnitSystem): string {
  if (u === "metric") return tons * TONNES_PER_TON < 1 && tons > 0 ? "kg" : "tonnes";
  return "tons";
}

export function fmtLbs(lbs: number, u: UnitSystem): string {
  return u === "metric" ? trim(lbs * 0.45359237, 0) + " kg" : trim(lbs, 0) + " lb";
}

// ---- prices ----
// Bulk price per cubic yard <-> per cubic meter; per US ton <-> per metric tonne; per sq ft <-> per sq m.
export type PriceKind = "perCuYd" | "perTon" | "perSqFt" | "perBag";

export function priceToDisplay(p: number, kind: PriceKind, u: UnitSystem): number {
  if (u === "imperial" || kind === "perBag") return p;
  if (kind === "perCuYd") return p / M3_PER_CUYD;
  if (kind === "perTon") return p / TONNES_PER_TON;
  return p / SQM_PER_SQFT;
}

export function priceFromDisplay(p: number, kind: PriceKind, u: UnitSystem): number {
  if (u === "imperial" || kind === "perBag") return p;
  if (kind === "perCuYd") return p * M3_PER_CUYD;
  if (kind === "perTon") return p * TONNES_PER_TON;
  return p * SQM_PER_SQFT;
}
