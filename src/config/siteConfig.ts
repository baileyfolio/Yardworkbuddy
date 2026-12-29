/**
 * Central site configuration.
 * Brand, domain, map tiles, geocoder, and ad slots live here so they can be
 * swapped in one place (for example, a different domain or a sharper tile provider).
 */

export type { TileProviderConfig, TileProviderId, AttributionPart } from "./tileProviders";
import { resolveTileProvider, type TileProviderConfig } from "./tileProviders";

export interface GeocoderConfig {
  /**
   * "jsonp": browser loads the Census JSONP endpoint directly (works on any static host).
   * "proxy": browser calls the same-origin Cloudflare Pages Function at proxyPath.
   */
  mode: "jsonp" | "proxy";
  endpoint: string;
  benchmark: string;
  proxyPath: string;
  timeoutMs: number;
  maxAddressLength: number;
}

export interface AdSlotConfig {
  id: string;
  /** Reserved height in px (kept constant to avoid layout shift). */
  minHeightPx: number;
  /** AdSense slot id. Empty until an AdSense account is connected. */
  adsenseSlot: string;
}

export interface SiteConfig {
  brandName: string;
  brandShort: string;
  domain: string;
  siteUrl: string;
  tagline: string;
  tiles: TileProviderConfig;
  geocoder: GeocoderConfig;
  ads: {
    enabled: boolean;
    adsenseClient: string;
    slots: {
      belowResult: AdSlotConfig;
      rightRail: AdSlotConfig;
      guide: AdSlotConfig;
    };
  };
  map: {
    defaultCenter: { lat: number; lng: number };
    defaultZoom: number;
    /** Zoom used after an address search or "Locate Me". */
    locateZoom: number;
  };
  limits: {
    maxZones: number;
    maxVerticesPerRing: number;
    maxCutoutsPerZone: number;
    maxShareChars: number;
  };
}

export { USGS_ATTRIBUTION, ARCGIS_ATTRIBUTION, MAPBOX_ATTRIBUTION } from "./tileProviders";

export const siteConfig: SiteConfig = {
  brandName: "YardWork Buddy",
  brandShort: "YardWork Buddy",
  domain: "yardworkbuddy.com",
  siteUrl: "https://yardworkbuddy.com",
  tagline: "Mulch & Yard Materials Calculator",

  tiles: resolveTileProvider({
    VITE_ARCGIS_API_KEY: import.meta.env.VITE_ARCGIS_API_KEY ?? "AAPTa-OWc_WepEq1Ly94c4KDVjA..6F9K3PlD8kzvOR1T6OLbQuVPKTuIpcvkWGwG9r9y6Ao-NhUPNmeS5iCrI-Wg8Yx1bDQFViJxepNW-q2qQQ--CobysEcKIHK5pDSvLfTyv6A0AbqRYgCG4XprqwGoLxBeSVx9s6JdtiOkXjMc80t3Sh7ny_qe2x49WlzTBNByvDR1wczA-466twLIVhqjA17ONiZtMp6YsvN2nCSewiGQqSQb7ljnUm2NBYiFHbDK922mDhGvJW10j25zXgq4TkE.AT1_MFyLrCfz",
    VITE_MAPBOX_TOKEN: import.meta.env.VITE_MAPBOX_TOKEN,
    VITE_TILE_PROVIDER: import.meta.env.VITE_TILE_PROVIDER,
  }),

  geocoder: {
    mode: "proxy",
    endpoint: "https://geocoding.geo.census.gov/geocoder/locations/onelineaddress",
    benchmark: "Public_AR_Current",
    proxyPath: "/api/geocode",
    timeoutMs: 12000,
    maxAddressLength: 200,
  },

  ads: {
    enabled: true,
    adsenseClient: "ca-pub-8932998206979080",
    slots: {
      belowResult: { id: "slot-below-result", minHeightPx: 90, adsenseSlot: "" },
      rightRail: { id: "slot-right-rail", minHeightPx: 250, adsenseSlot: "" },
      guide: { id: "slot-guide", minHeightPx: 90, adsenseSlot: "" },
    },
  },

  map: {
    defaultCenter: { lat: 39.5, lng: -98.35 },
    defaultZoom: 4,
    locateZoom: 19,
  },

  limits: {
    maxZones: 20,
    maxVerticesPerRing: 300,
    maxCutoutsPerZone: 20,
    maxShareChars: 12000,
  },
};

export const DISCLAIMER =
  "Estimates only — not professional landscaping, surveying, or engineering advice. " +
  "Satellite imagery and map tracing provide approximate area measurements and may not reflect recent yard changes, slopes, or tree cover. " +
  "Always verify measurements on-site and confirm coverage and delivery minimums with your supplier before ordering.";
