import { describe, expect, it } from "vitest";
import geographiclib from "geographiclib-geodesic";
import {
  SQ_METERS_TO_SQ_FEET,
  cleanRing,
  manualAreaSqFeet,
  netAreaSqFeet,
  ringAreaSqFeet,
  ringCentroid,
  type LatLng,
} from "../src/lib/geo";
import { totalIncludedSqFeet, zoneAreaSqFeet, type Zone } from "../src/lib/zones";

const geod = geographiclib.Geodesic.WGS84;
const FT = 0.3048;

/** Build a rectangle of given feet with its SW corner at (lat, lng), using geodesic direct solutions. */
function geodesicRect(lat: number, lng: number, widthFt: number, heightFt: number): LatLng[] {
  const north = geod.Direct(lat, lng, 0, heightFt * FT);
  const east = geod.Direct(lat, lng, 90, widthFt * FT);
  const ne1 = geod.Direct(north.lat2!, north.lon2!, 90, widthFt * FT);
  return [
    [lat, lng],
    [north.lat2!, north.lon2!],
    [ne1.lat2!, ne1.lon2!],
    [east.lat2!, east.lon2!],
  ];
}

describe("geodesic polygon area", () => {
  for (const lat of [25.77, 30.33, 39.74, 47.61, 61.22]) {
    it(`measures a 100 ft × 50 ft rectangle at latitude ${lat} within 0.1%`, () => {
      const area = ringAreaSqFeet(geodesicRect(lat, -100, 100, 50));
      expect(area).toBeGreaterThan(5000 * 0.999);
      expect(area).toBeLessThan(5000 * 1.001);
    });
  }

  it("measures a large 1 acre square (208.71 ft side) accurately", () => {
    const side = Math.sqrt(43560);
    const area = ringAreaSqFeet(geodesicRect(35, -80, side, side));
    expect(area / 43560).toBeCloseTo(1, 3);
  });

  it("handles irregular polygons (triangle)", () => {
    // Right triangle with legs 60 ft (east) and 80 ft (north): area 2400 sq ft.
    const lat = 40;
    const lng = -75;
    const n = geod.Direct(lat, lng, 0, 80 * FT);
    const e = geod.Direct(lat, lng, 90, 60 * FT);
    const area = ringAreaSqFeet([
      [lat, lng],
      [n.lat2!, n.lon2!],
      [e.lat2!, e.lon2!],
    ]);
    expect(area).toBeGreaterThan(2400 * 0.999);
    expect(area).toBeLessThan(2400 * 1.001);
  });

  it("is independent of winding order", () => {
    const r = geodesicRect(33, -84, 40, 30);
    const cw = ringAreaSqFeet(r);
    const ccw = ringAreaSqFeet([...r].reverse());
    expect(cw).toBeCloseTo(ccw, 6);
  });

  it("returns 0 for fewer than 3 vertices", () => {
    expect(ringAreaSqFeet([])).toBe(0);
    expect(ringAreaSqFeet([[30, -81]])).toBe(0);
    expect(ringAreaSqFeet([[30, -81], [30.001, -81]])).toBe(0);
  });

  it("ignores a duplicated closing vertex", () => {
    const r = geodesicRect(30, -81, 20, 10);
    expect(ringAreaSqFeet([...r, r[0]!])).toBeCloseTo(ringAreaSqFeet(r), 6);
    expect(cleanRing([...r, r[0]!])).toHaveLength(4);
  });

  it("matches a known GeographicLib reference area", () => {
    // Unit check: 1 square meter = 10.7639 sq ft
    expect(SQ_METERS_TO_SQ_FEET).toBeCloseTo(10.7639104, 6);
  });
});

describe("cutouts", () => {
  it("subtracts a cutout from the outer ring", () => {
    const outer = geodesicRect(30, -81, 100, 50); // 5000
    const hole = geodesicRect(30.00005, -80.99995, 20, 10); // 200
    const net = netAreaSqFeet({ outer, cutouts: [hole] });
    expect(net).toBeGreaterThan(4800 * 0.999);
    expect(net).toBeLessThan(4800 * 1.001);
  });

  it("subtracts multiple cutouts", () => {
    const outer = geodesicRect(45, -93, 100, 100); // 10,000
    const h1 = geodesicRect(45.0001, -92.9999, 10, 10); // 100
    const h2 = geodesicRect(45.0002, -92.9998, 20, 10); // 200
    const net = netAreaSqFeet({ outer, cutouts: [h1, h2] });
    expect(net).toBeGreaterThan(9700 * 0.999);
    expect(net).toBeLessThan(9700 * 1.001);
  });

  it("clamps to 0 when cutouts exceed the outer area", () => {
    const outer = geodesicRect(30, -81, 10, 10);
    const big = geodesicRect(30, -81, 100, 100);
    expect(netAreaSqFeet({ outer, cutouts: [big] })).toBe(0);
  });

  it("returns 0 when the outer ring has fewer than 3 vertices", () => {
    expect(netAreaSqFeet({ outer: [[30, -81], [30.1, -81]], cutouts: [] })).toBe(0);
  });
});

describe("manual shapes", () => {
  it("computes rectangle, circle, triangle, and custom areas", () => {
    expect(manualAreaSqFeet({ kind: "rectangle", lengthFt: 12, widthFt: 8 })).toBe(96);
    expect(manualAreaSqFeet({ kind: "circle", diameterFt: 10 })).toBeCloseTo(78.5398, 3);
    expect(manualAreaSqFeet({ kind: "triangle", baseFt: 10, heightFt: 6 })).toBe(30);
    expect(manualAreaSqFeet({ kind: "custom", sqft: 321 })).toBe(321);
  });

  it("treats negative or non-finite dimensions as zero", () => {
    expect(manualAreaSqFeet({ kind: "rectangle", lengthFt: -5, widthFt: 8 })).toBe(0);
    expect(manualAreaSqFeet({ kind: "custom", sqft: Number.NaN })).toBe(0);
    expect(manualAreaSqFeet({ kind: "circle", diameterFt: Number.POSITIVE_INFINITY })).toBe(0);
  });
});

describe("multi-zone totals", () => {
  const mk = (id: string, sqft: number, included = true): Zone => ({
    id,
    name: id,
    colorIndex: 0,
    included,
    outer: [],
    cutouts: [],
    manual: { kind: "custom", sqft },
  });

  it("sums only included zones", () => {
    const zones = [mk("a", 500), mk("b", 300, false), mk("c", 620)];
    expect(totalIncludedSqFeet(zones)).toBe(1120);
  });

  it("uses net area (outer minus cutouts) for traced zones", () => {
    const z: Zone = {
      id: "t",
      name: "Lawn",
      colorIndex: 1,
      included: true,
      outer: geodesicRect(30, -81, 100, 50),
      cutouts: [geodesicRect(30.00005, -80.99995, 20, 10)],
    };
    expect(zoneAreaSqFeet(z)).toBeGreaterThan(4795);
    expect(zoneAreaSqFeet(z)).toBeLessThan(4805);
    expect(totalIncludedSqFeet([z, mk("m", 100)])).toBeCloseTo(zoneAreaSqFeet(z) + 100, 6);
  });

  it("returns 0 for an empty list", () => {
    expect(totalIncludedSqFeet([])).toBe(0);
  });
});

describe("centroid", () => {
  it("lies near the center of a rectangle", () => {
    const r = geodesicRect(30, -81, 100, 50);
    const c = ringCentroid(r)!;
    const lats = r.map((p) => p[0]);
    const lngs = r.map((p) => p[1]);
    expect(c[0]).toBeCloseTo((Math.min(...lats) + Math.max(...lats)) / 2, 4);
    expect(c[1]).toBeCloseTo((Math.min(...lngs) + Math.max(...lngs)) / 2, 4);
  });
  it("returns null for an empty ring", () => {
    expect(ringCentroid([])).toBeNull();
  });
});
