/** Shared multi-zone model used by the map and all five calculators. */
import { manualAreaSqFeet, netAreaSqFeet, type LatLng, type ManualShape } from "./geo";

export const ZONE_COLORS = ["#1F4E3D", "#B85D3B", "#0284C7", "#D97706", "#7C3AED"] as const;

export interface Zone {
  id: string;
  name: string;
  colorIndex: number;
  included: boolean;
  /** Traced outer ring (empty for manual zones). */
  outer: LatLng[];
  cutouts: LatLng[][];
  /** Present for zones entered with the manual dimensions form. */
  manual?: ManualShape;
  /** Optional bed height in inches, used by the Raised Bed calculator. */
  heightIn?: number;
}

export function zoneColor(zone: Pick<Zone, "colorIndex">): string {
  return ZONE_COLORS[((zone.colorIndex % ZONE_COLORS.length) + ZONE_COLORS.length) % ZONE_COLORS.length]!;
}

export function zoneAreaSqFeet(zone: Zone): number {
  if (zone.manual) return manualAreaSqFeet(zone.manual);
  return netAreaSqFeet({ outer: zone.outer, cutouts: zone.cutouts });
}

export function includedZones(zones: readonly Zone[]): Zone[] {
  return zones.filter((z) => z.included);
}

/** Sum of net square feet across included zones. */
export function totalIncludedSqFeet(zones: readonly Zone[]): number {
  return includedZones(zones).reduce((sum, z) => sum + zoneAreaSqFeet(z), 0);
}

export function nextColorIndex(zones: readonly Zone[]): number {
  return zones.length % ZONE_COLORS.length;
}

let counter = 0;
export function newZoneId(): string {
  counter += 1;
  return `z${Date.now().toString(36)}${counter.toString(36)}`;
}

export function defaultZoneName(index: number): string {
  return `Area ${index + 1}`;
}
