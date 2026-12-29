import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { USGS_ATTRIBUTION, resolveTileProvider } from "../src/config/tileProviders";

const root = join(__dirname, "..");
const read = (rel: string) => readFileSync(join(root, rel), "utf8");
const MAP_PAGES = [
  "index.html",
  "mulch-calculator/index.html",
  "gravel-calculator/index.html",
  "topsoil-calculator/index.html",
  "sod-calculator/index.html",
  "raised-bed-soil-calculator/index.html",
  "pro/index.html",
];
const NEUTRAL = "Satellite imagery attribution appears on the map.";

function checkStaticHtml(label: string, html: string): void {
  expect(html, label).not.toMatch(/USGS|Geological Survey|nationalmap/i);
  expect(html, label).not.toContain("dns-prefetch");
  expect(html, label).toContain('<link rel="preconnect" href="https://ibasemaps-api.arcgis.com" crossorigin />');
  const note = html.match(/<p class="imagery-note" id="imagery-note">([^<]*)<\/p>/)?.[1];
  expect(note, label).toBe(NEUTRAL);
}

describe("static imagery note and preconnect", () => {
  it("uses a neutral pre-JS imagery note and an ArcGIS preconnect on every map page", () => {
    for (const page of MAP_PAGES) checkStaticHtml(page, read(page));
  });

  it("keeps the built dist HTML neutral with the ArcGIS preconnect", () => {
    if (!existsSync(join(root, "dist"))) return;
    for (const page of MAP_PAGES) checkStaticHtml("dist/" + page, read("dist/" + page));
  });

  it("still writes the active provider's note at runtime", () => {
    const main = read("src/main.ts");
    expect(main).toContain('document.querySelector<HTMLElement>(".imagery-note")');
    expect(main).toContain("imageryNote.textContent = siteConfig.tiles.imageryNote");
    expect(resolveTileProvider({ VITE_ARCGIS_API_KEY: "k" }).imageryNote).toContain("Esri World Imagery");
  });

  it("keeps USGS only as the runtime fallback with its exact required attribution", () => {
    const fallback = resolveTileProvider({});
    expect(fallback.id).toBe("usgs-imagery-only");
    expect(fallback.attribution).toBe(
      "Map services and data available from U.S. Geological Survey, National Geospatial Program.",
    );
    expect(USGS_ATTRIBUTION).toBe(fallback.attribution);
    expect(fallback.imageryNote).toContain("USGS National Map");
    expect(read("src/config/siteConfig.ts")).toContain("resolveTileProvider(");
  });
});
