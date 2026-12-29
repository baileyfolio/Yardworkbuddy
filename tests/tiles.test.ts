import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ARCGIS_ATTRIBUTION,
  ARCGIS_TILE_URL,
  MAPBOX_ATTRIBUTION,
  MAPBOX_TILE_URL,
  USGS_TILE_URL,
  resolveTileProvider,
  tileUrlTemplate,
} from "../src/config/tileProviders";

const root = join(__dirname, "..");

describe("tile provider resolution", () => {
  it("uses ArcGIS when VITE_ARCGIS_API_KEY is set, even if a Mapbox token is also set", () => {
    const p = resolveTileProvider({ VITE_ARCGIS_API_KEY: "arc-key", VITE_MAPBOX_TOKEN: "mb-token" });
    expect(p.id).toBe("arcgis-world-imagery");
    expect(p.maxNativeZoom).toBe(20);
    expect(p.maxZoom).toBe(21);
  });

  it("uses Mapbox when only VITE_MAPBOX_TOKEN is set", () => {
    const p = resolveTileProvider({ VITE_MAPBOX_TOKEN: "mb-token" });
    expect(p.id).toBe("mapbox-satellite");
    expect(p.maxNativeZoom).toBe(20);
    expect(p.maxZoom).toBe(21);
  });

  it("falls back to USGS when neither key is set", () => {
    const p = resolveTileProvider({});
    expect(p.id).toBe("usgs-imagery-only");
    expect(p.maxNativeZoom).toBe(16);
    expect(p.maxZoom).toBe(20);
    expect(p.urlTemplate).toBe(USGS_TILE_URL);
  });

  it("ignores whitespace-only keys", () => {
    expect(resolveTileProvider({ VITE_ARCGIS_API_KEY: "   ", VITE_MAPBOX_TOKEN: "\t" }).id).toBe("usgs-imagery-only");
    expect(resolveTileProvider({ VITE_ARCGIS_API_KEY: "  ", VITE_MAPBOX_TOKEN: "mb" }).id).toBe("mapbox-satellite");
  });

  it("honors an explicit VITE_TILE_PROVIDER override", () => {
    expect(resolveTileProvider({ VITE_TILE_PROVIDER: "usgs", VITE_ARCGIS_API_KEY: "arc" }).id).toBe("usgs-imagery-only");
    expect(resolveTileProvider({ VITE_TILE_PROVIDER: "mapbox", VITE_ARCGIS_API_KEY: "arc", VITE_MAPBOX_TOKEN: "mb" }).id).toBe("mapbox-satellite");
    expect(resolveTileProvider({ VITE_TILE_PROVIDER: "arcgis", VITE_ARCGIS_API_KEY: "arc" }).id).toBe("arcgis-world-imagery");
  });
});

describe("tile URLs and attribution", () => {
  it("formats the ArcGIS URL with an encoded token", () => {
    const p = resolveTileProvider({ VITE_ARCGIS_API_KEY: "a b+c/=" });
    expect(p.urlTemplate).toBe(ARCGIS_TILE_URL);
    expect(tileUrlTemplate(p)).toBe(
      "https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?token=" +
        encodeURIComponent("a b+c/="),
    );
    expect(p.attribution).toBe(ARCGIS_ATTRIBUTION);
    expect(p.attribution.length).toBeGreaterThan(0);
    expect(p.attribution).toContain("Powered by Esri");
  });

  it("formats the Mapbox URL with an encoded token", () => {
    const p = resolveTileProvider({ VITE_MAPBOX_TOKEN: "pk.a+b/c=" });
    expect(p.urlTemplate).toBe(MAPBOX_TILE_URL);
    expect(tileUrlTemplate(p)).toBe(
      "https://api.mapbox.com/v4/mapbox.satellite/{z}/{x}/{y}@2x.jpg90?access_token=" +
        encodeURIComponent("pk.a+b/c="),
    );
    expect(p.attribution).toBe(MAPBOX_ATTRIBUTION);
    expect(p.attribution).toContain("© Mapbox");
    expect(p.attribution).toContain("© Maxar");
  });

  it("keeps the USGS URL and required attribution", () => {
    const p = resolveTileProvider({});
    expect(tileUrlTemplate(p)).toBe(USGS_TILE_URL);
    expect(p.attribution).toBe(
      "Map services and data available from U.S. Geological Survey, National Geospatial Program.",
    );
  });
});

describe("public/_headers imagery CSP", () => {
  const h = readFileSync(join(root, "public/_headers"), "utf8");

  it("keeps script, style, and connect sources strict", () => {
    // The site-wide /* rule stays strict. Only the ad-eligible page rules that follow it
    // add the Google AdSense hosts (see tests/adsense.test.ts).
    const strict = h.slice(0, h.indexOf("/assets/*"));
    expect(strict.startsWith("/*\n")).toBe(true);
    expect(strict).toContain("script-src 'self'");
    expect(strict).toContain("style-src 'self'");
    expect(strict).toContain("connect-src 'self'");
    expect(strict).not.toMatch(/script-src[^;]*https:/);
    expect(strict).not.toMatch(/style-src[^;]*https:/);
    expect(strict).not.toMatch(/connect-src[^;]*https:/);
    expect(h).not.toMatch(/style-src[^;]*https:/);
  });

  it("allows USGS, ArcGIS, and Mapbox tile images", () => {
    const img = h.match(/img-src[^;]*/)?.[0] ?? "";
    expect(img).toContain("https://basemap.nationalmap.gov");
    expect(img).toContain("https://ibasemaps-api.arcgis.com");
    expect(img).toContain("https://api.mapbox.com");
  });

  it("sends the origin referrer so a referrer-locked ArcGIS key works", () => {
    expect(h).toMatch(/Referrer-Policy:\s*strict-origin-when-cross-origin/);
    expect(h).not.toMatch(/Referrer-Policy:\s*no-referrer/);
  });
});
