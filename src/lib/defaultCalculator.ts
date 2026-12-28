import { CALC_IDS, type CalcId } from "./share";

const PAGE_DEFAULTS: Record<string, CalcId> = {
  mulch: "mulch",
  gravel: "gravel",
  topsoil: "topsoil",
  sod: "sod",
  raised: "raised",
  "raised-bed": "raised",
  "raised-bed-soil": "raised",
};

/** Page default from body[data-default-calculator]. Unknown or missing values fall back to mulch. */
export function pageDefaultCalculator(datasetValue: string | undefined): CalcId {
  const key = (datasetValue ?? "").trim().toLowerCase();
  return (Object.hasOwn(PAGE_DEFAULTS, key) ? PAGE_DEFAULTS[key] : undefined) ?? "mulch";
}

/**
 * A successfully decoded share link wins over the page default.
 * A missing or unreadable share link leaves the page default in place.
 */
export function resolveInitialCalculator(
  datasetValue: string | undefined,
  sharedCalc: CalcId | null,
): CalcId {
  if (sharedCalc && (CALC_IDS as readonly string[]).includes(sharedCalc)) return sharedCalc;
  return pageDefaultCalculator(datasetValue);
}
