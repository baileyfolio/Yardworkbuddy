/**
 * Satellite tile provider selection.
 *
 * Priority, unless VITE_TILE_PROVIDER names a provider explicitly:
 *   1. VITE_ARCGIS_API_KEY non-empty  -> ArcGIS Location Platform World Imagery
 *   2. VITE_MAPBOX_TOKEN non-empty    -> Mapbox Satellite
 *   3. otherwise                      -> USGS Imagery Only (no key)
 *
 * Keys are read from Vite env at build time and substituted into tile URLs only.
 * They are never logged, and they are never written into share links or print sheets.
 */

export type TileProviderId = "arcgis-world-imagery" | "mapbox-satellite" | "usgs-imagery-only";

export interface AttributionPart {
  text: string;
  /** Optional link target. Only https (or http for OpenStreetMap copyright) URLs from this file. */
  href?: string;
}

export interface TileProviderConfig {
  id: TileProviderId;
  /** Leaflet tile URL template. ArcGIS caches use {z}/{y}/{x}; Mapbox uses {z}/{x}/{y}. */
  urlTemplate: string;
  maxNativeZoom: number;
  maxZoom: number;
  minZoom: number;
  tileSize: number;
  /** Full required attribution as plain text. */
  attribution: string;
  /** Same attribution split into linkable parts, in display order. */
  attributionParts: AttributionPart[];
  /** Short note under the map describing this imagery. */
  imageryNote: string;
  /** Key or token, if the provider needs one. Substituted for {apiKey}. */
  apiKey?: string;
  crossOrigin: boolean;
}

export interface TileEnv {
  VITE_ARCGIS_API_KEY?: string;
  VITE_MAPBOX_TOKEN?: string;
  VITE_TILE_PROVIDER?: string;
}

export const USGS_ATTRIBUTION =
  "Map services and data available from U.S. Geological Survey, National Geospatial Program.";

/** Current World Imagery copyrightText is "Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community". Esri also requires "Powered by Esri". */
export const ARCGIS_ATTRIBUTION =
  "Powered by Esri — Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community";

export const MAPBOX_ATTRIBUTION = "© Mapbox © OpenStreetMap Improve this map © Maxar";

export const ARCGIS_TILE_URL =
  "https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?token={apiKey}";

export const MAPBOX_TILE_URL =
  "https://api.mapbox.com/v4/mapbox.satellite/{z}/{x}/{y}@2x.jpg90?access_token={apiKey}";

export const USGS_TILE_URL =
  "https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}";

function clean(value: string | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

export function usgsProvider(): TileProviderConfig {
  return {
    id: "usgs-imagery-only",
    urlTemplate: USGS_TILE_URL,
    // The USGS Imagery Only cache stops at level 16 (tiles at 17+ return HTTP 404).
    maxNativeZoom: 16,
    maxZoom: 20,
    minZoom: 3,
    tileSize: 256,
    attribution: USGS_ATTRIBUTION,
    attributionParts: [{ text: USGS_ATTRIBUTION }],
    imageryNote:
      "Satellite imagery is from the USGS National Map (mostly USDA NAIP, about 1 m resolution, collected 2017–2021). It may be a few years old; zooming past level 16 enlarges the same image.",
    crossOrigin: false,
  };
}

export function arcgisProvider(apiKey: string): TileProviderConfig {
  return {
    id: "arcgis-world-imagery",
    urlTemplate: ARCGIS_TILE_URL,
    // World Imagery tile cache lists levels 0–23. Native detail is kept through 20; 21 is a one-level scale-up.
    maxNativeZoom: 20,
    maxZoom: 21,
    minZoom: 3,
    tileSize: 256,
    attribution: ARCGIS_ATTRIBUTION,
    attributionParts: [
      { text: "Powered by Esri", href: "https://www.esri.com/" },
      { text: " — Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community" },
    ],
    imageryNote:
      "Satellite imagery is Esri World Imagery (ArcGIS Location Platform). It may be a few years old in some areas.",
    apiKey,
    crossOrigin: false,
  };
}

export function mapboxProvider(token: string): TileProviderConfig {
  return {
    id: "mapbox-satellite",
    urlTemplate: MAPBOX_TILE_URL,
    maxNativeZoom: 20,
    maxZoom: 21,
    minZoom: 3,
    tileSize: 256,
    attribution: MAPBOX_ATTRIBUTION,
    attributionParts: [
      { text: "© Mapbox", href: "https://www.mapbox.com/" },
      { text: " " },
      { text: "© OpenStreetMap", href: "https://www.openstreetmap.org/copyright" },
      { text: " " },
      { text: "Improve this map", href: "https://apps.mapbox.com/feedback/" },
      { text: " " },
      { text: "© Maxar", href: "https://www.maxar.com/" },
    ],
    imageryNote:
      "Satellite imagery is Mapbox Satellite. It may be a few years old in some areas.",
    apiKey: token,
    crossOrigin: false,
  };
}

function normalizeOverride(value: string): TileProviderId | "" {
  const v = value.trim().toLowerCase();
  if (v === "arcgis" || v === "arcgis-world-imagery") return "arcgis-world-imagery";
  if (v === "mapbox" || v === "mapbox-satellite") return "mapbox-satellite";
  if (v === "usgs" || v === "usgs-imagery-only") return "usgs-imagery-only";
  return "";
}

/**
 * Choose the active imagery provider.
 * An explicit VITE_TILE_PROVIDER wins when that provider can actually be used
 * (ArcGIS and Mapbox still need a non-empty key). Otherwise priority is
 * ArcGIS key, then Mapbox token, then USGS.
 */
export function resolveTileProvider(env: TileEnv): TileProviderConfig {
  const arcgisKey = clean(env.VITE_ARCGIS_API_KEY);
  const mapboxToken = clean(env.VITE_MAPBOX_TOKEN);
  const override = normalizeOverride(clean(env.VITE_TILE_PROVIDER));

  if (override === "usgs-imagery-only") return usgsProvider();
  if (override === "arcgis-world-imagery") {
    return arcgisKey ? arcgisProvider(arcgisKey) : usgsProvider();
  }
  if (override === "mapbox-satellite") {
    return mapboxToken ? mapboxProvider(mapboxToken) : usgsProvider();
  }

  if (arcgisKey) return arcgisProvider(arcgisKey);
  if (mapboxToken) return mapboxProvider(mapboxToken);
  return usgsProvider();
}

/** Build the Leaflet URL template with the key percent-encoded. Never logs the result. */
export function tileUrlTemplate(provider: TileProviderConfig): string {
  if (!provider.apiKey) return provider.urlTemplate;
  return provider.urlTemplate.replace("{apiKey}", encodeURIComponent(provider.apiKey));
}
