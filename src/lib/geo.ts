/**
 * Geodesic area math on the WGS84 ellipsoid (GeographicLib polygon algorithm).
 * Coordinates are [lat, lng] in decimal degrees.
 */
import geographiclib from "geographiclib-geodesic";

export type LatLng = [lat: number, lng: number];

export const SQ_METERS_TO_SQ_FEET = 10.763910416709722;
const SQ_METERS_TO_SQ_YARDS = 1.19599004630108;

const geod = geographiclib.Geodesic.WGS84;

export function isValidLatLng(p: unknown): p is LatLng {
  return (
    Array.isArray(p) &&
    p.length === 2 &&
    typeof p[0] === "number" &&
    typeof p[1] === "number" &&
    Number.isFinite(p[0]) &&
    Number.isFinite(p[1]) &&
    p[0] >= -90 &&
    p[0] <= 90 &&
    p[1] >= -180 &&
    p[1] <= 180
  );
}

/** Remove consecutive duplicate vertices and a closing vertex equal to the first. */
export function cleanRing(ring: readonly LatLng[]): LatLng[] {
  const out: LatLng[] = [];
  for (const p of ring) {
    const prev = out[out.length - 1];
    if (prev && prev[0] === p[0] && prev[1] === p[1]) continue;
    out.push([p[0], p[1]]);
  }
  while (out.length > 1) {
    const first = out[0]!;
    const last = out[out.length - 1]!;
    if (first[0] === last[0] && first[1] === last[1]) out.pop();
    else break;
  }
  return out;
}

/** Absolute geodesic area of a ring in square meters. Rings with fewer than 3 distinct vertices have area 0. */
export function ringAreaSqMeters(ring: readonly LatLng[]): number {
  const pts = cleanRing(ring);
  if (pts.length < 3) return 0;
  const poly = geod.Polygon(false);
  for (const [lat, lng] of pts) poly.AddPoint(lat, lng);
  const result = poly.Compute(false, true) as { area: number };
  const area = Math.abs(result.area);
  return Number.isFinite(area) ? area : 0;
}

export function ringAreaSqFeet(ring: readonly LatLng[]): number {
  return ringAreaSqMeters(ring) * SQ_METERS_TO_SQ_FEET;
}

export interface AreaShape {
  outer: readonly LatLng[];
  cutouts?: readonly (readonly LatLng[])[];
}

/**
 * Net area of an outer ring minus its cutouts, in square feet.
 * Never negative: cutouts larger than the outer ring clamp the result to 0.
 */
export function netAreaSqFeet(shape: AreaShape): number {
  const outer = ringAreaSqFeet(shape.outer);
  if (outer <= 0) return 0;
  let holes = 0;
  for (const c of shape.cutouts ?? []) holes += ringAreaSqFeet(c);
  return Math.max(0, outer - holes);
}

export function sqFeetToSqYards(sqft: number): number {
  return (sqft / SQ_METERS_TO_SQ_FEET) * SQ_METERS_TO_SQ_YARDS;
}

/** Area-weighted centroid approximation in lat/lng (planar, fine for yard-sized shapes). */
export function ringCentroid(ring: readonly LatLng[]): LatLng | null {
  const pts = cleanRing(ring);
  if (pts.length === 0) return null;
  if (pts.length < 3) {
    const lat = pts.reduce((s, p) => s + p[0], 0) / pts.length;
    const lng = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    return [lat, lng];
  }
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < pts.length; i++) {
    const [y0, x0] = pts[i]!;
    const [y1, x1] = pts[(i + 1) % pts.length]!;
    const cross = x0 * y1 - x1 * y0;
    a += cross;
    cx += (x0 + x1) * cross;
    cy += (y0 + y1) * cross;
  }
  if (Math.abs(a) < 1e-18) {
    const lat = pts.reduce((s, p) => s + p[0], 0) / pts.length;
    const lng = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    return [lat, lng];
  }
  return [cy / (3 * a), cx / (3 * a)];
}

// ---------- Manual shapes ----------

export type ManualShape =
  | { kind: "rectangle"; lengthFt: number; widthFt: number }
  | { kind: "circle"; diameterFt: number }
  | { kind: "triangle"; baseFt: number; heightFt: number }
  | { kind: "custom"; sqft: number }
  /** Circular ring: area between an outer and an inner circle (e.g. a tree ring border). */
  | { kind: "ring"; outerDiameterFt: number; innerDiameterFt: number }
  /** Rectangular border strip of uniform width inside a length x width outline. */
  | { kind: "border"; lengthFt: number; widthFt: number; borderFt: number }
  | { kind: "trapezoid"; sideAFt: number; sideBFt: number; heightFt: number }
  /** L-shape: outer length x width minus a rectangular notch. */
  | { kind: "lshape"; lengthFt: number; widthFt: number; notchLengthFt: number; notchWidthFt: number };

function nonNeg(n: number): number {
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function manualAreaSqFeet(shape: ManualShape): number {
  switch (shape.kind) {
    case "rectangle":
      return nonNeg(shape.lengthFt) * nonNeg(shape.widthFt);
    case "circle": {
      const r = nonNeg(shape.diameterFt) / 2;
      return Math.PI * r * r;
    }
    case "triangle":
      return (nonNeg(shape.baseFt) * nonNeg(shape.heightFt)) / 2;
    case "custom":
      return nonNeg(shape.sqft);
    case "ring": {
      const outer = nonNeg(shape.outerDiameterFt) / 2;
      const inner = Math.min(nonNeg(shape.innerDiameterFt) / 2, outer);
      return Math.PI * (outer * outer - inner * inner);
    }
    case "border": {
      const l = nonNeg(shape.lengthFt);
      const w = nonNeg(shape.widthFt);
      const b = nonNeg(shape.borderFt);
      if (l === 0 || w === 0 || b === 0) return 0;
      const innerL = Math.max(0, l - 2 * b);
      const innerW = Math.max(0, w - 2 * b);
      return l * w - innerL * innerW;
    }
    case "trapezoid":
      return ((nonNeg(shape.sideAFt) + nonNeg(shape.sideBFt)) / 2) * nonNeg(shape.heightFt);
    case "lshape": {
      const outer = nonNeg(shape.lengthFt) * nonNeg(shape.widthFt);
      const notch = Math.min(nonNeg(shape.notchLengthFt), nonNeg(shape.lengthFt)) * Math.min(nonNeg(shape.notchWidthFt), nonNeg(shape.widthFt));
      return Math.max(0, outer - notch);
    }
  }
}
