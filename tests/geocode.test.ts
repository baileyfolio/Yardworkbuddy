import { describe, expect, it } from "vitest";
import { parseCensusResponse, validateAddress } from "../src/lib/geocode";
import { siteConfig, ARCGIS_ATTRIBUTION, USGS_ATTRIBUTION } from "../src/config/siteConfig";

describe("address validation", () => {
  it("accepts a normal street address", () => {
    const v = validateAddress("  1600  Pennsylvania Ave NW, Washington, DC 20500 ");
    expect(v.ok).toBe(true);
    if (v.ok) expect(v.address).toBe("1600 Pennsylvania Ave NW, Washington, DC 20500");
  });
  it("rejects too-short, too-long, and numberless input", () => {
    expect(validateAddress("abc").ok).toBe(false);
    expect(validateAddress("Main Street Springfield").ok).toBe(false);
    expect(validateAddress("1 " + "a".repeat(300)).ok).toBe(false);
  });
});

describe("census response parsing", () => {
  it("extracts the first match", () => {
    const r = parseCensusResponse({
      result: { addressMatches: [{ coordinates: { x: -77.035189, y: 38.898703 }, matchedAddress: "1600 PENNSYLVANIA AVE NW, WASHINGTON, DC, 20500" }] },
    });
    expect(r).toEqual({ status: "ok", match: { lat: 38.898703, lng: -77.035189, matchedAddress: "1600 PENNSYLVANIA AVE NW, WASHINGTON, DC, 20500" } });
  });
  it("reports no match", () => {
    expect(parseCensusResponse({ result: { addressMatches: [] } })).toEqual({ status: "no-match" });
  });
  it("rejects malformed responses", () => {
    expect(parseCensusResponse(null).status).toBe("error");
    expect(parseCensusResponse({ result: { addressMatches: [{ coordinates: { x: "a", y: 1 } }] } }).status).toBe("error");
    expect(parseCensusResponse({ result: { addressMatches: [{ coordinates: { x: 0, y: 999 } }] } }).status).toBe("error");
  });
});

describe("site config", () => {
  it("uses YardWork Buddy brand and ArcGIS sharp-zoom defaults", () => {
    expect(siteConfig.brandName).toBe("YardWork Buddy");
    expect(siteConfig.domain).toBe("yardworkbuddy.com");
    expect(siteConfig.tiles.maxNativeZoom).toBe(20);
    expect(siteConfig.tiles.attribution).toBe(ARCGIS_ATTRIBUTION);
    expect(USGS_ATTRIBUTION).toBe("Map services and data available from U.S. Geological Survey, National Geospatial Program.");
  });
});
