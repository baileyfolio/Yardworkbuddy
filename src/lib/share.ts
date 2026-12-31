/**
 * Stateless share links. The whole calculation is encoded into the URL hash
 * (never sent to any server) as base64url JSON, and decoded with strict
 * schema validation and size limits.
 */
import { siteConfig } from "../config/siteConfig";
import { isValidLatLng, type LatLng, type ManualShape } from "./geo";
import type { Zone } from "./zones";

const MULCH_TYPE_IDS = ["hardwood", "cedar", "pinebark", "dyed", "rubber"];

export const CALC_IDS = ["mulch", "gravel", "topsoil", "sod", "raised"] as const;
export type CalcId = (typeof CALC_IDS)[number];

export interface Settings {
  mulchDepthIn: number;
  mulchBagCuFt: 2 | 3;
  gravelDepthIn: number;
  gravelMaterial: string;
  gravelCustomDensity: number;
  topsoilDepthIn: number;
  topsoilMaterial: "topsoil" | "fill";
  topsoilAllowancePct: number;
  sodWastePct: number;
  sodPalletSqFt: 450 | 500;
  raisedHeightIn: number;
  raisedRecipe: "thirds" | "sixtyforty" | "custom";
  raisedCustom: { name: string; pct: number }[];
  /** Mulch type id (see MULCH_TYPES). Optional so older share links stay valid. */
  mulchType?: string;
}

export interface ShareState {
  calc: CalcId;
  zones: Zone[];
  settings: Settings;
}

export const DEFAULT_SETTINGS: Settings = {
  mulchDepthIn: 3,
  mulchBagCuFt: 2,
  gravelDepthIn: 3,
  gravelMaterial: "pea",
  gravelCustomDensity: 1.4,
  topsoilDepthIn: 4,
  topsoilMaterial: "topsoil",
  topsoilAllowancePct: 15,
  sodWastePct: 10,
  sodPalletSqFt: 450,
  raisedHeightIn: 12,
  raisedRecipe: "thirds",
  raisedCustom: [
    { name: "Compost", pct: 40 },
    { name: "Topsoil", pct: 40 },
    { name: "Vermiculite", pct: 20 },
  ],
  mulchType: "hardwood",
};

export const SHARE_VERSION = 1;
const HASH_PREFIX = "#s=";
const MAX_NAME = 40;
const MAX_DECODED_BYTES = 24000;

// ---------- base64url (UTF-8 safe) ----------

export function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64Url(s: string): string | null {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) return null;
  let b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  while (b64.length % 4 !== 0) b64 += "=";
  try {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

// ---------- sanitizers ----------

/** Strip control characters and angle brackets, collapse whitespace, and cap length. */
export function sanitizeName(value: unknown, fallback = ""): string {
  if (typeof value !== "string") return fallback;
  const cleaned = value
    .replace(/<[^>]*>/g, " ")
    .replace(/[\u0000-\u001f\u007f-\u009f<>]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_NAME);
  return cleaned || fallback;
}

function num(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max ? value : fallback;
}

function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

// ---------- encode ----------

type CompactRing = [number, number][];

function compactRing(ring: readonly LatLng[]): CompactRing {
  return ring.map(([lat, lng]) => [round6(lat), round6(lng)]);
}

function compactManual(m: ManualShape): unknown[] {
  switch (m.kind) {
    case "rectangle":
      return ["r", m.lengthFt, m.widthFt];
    case "circle":
      return ["c", m.diameterFt];
    case "triangle":
      return ["t", m.baseFt, m.heightFt];
    case "custom":
      return ["a", m.sqft];
    case "ring":
      return ["o", m.outerDiameterFt, m.innerDiameterFt];
    case "border":
      return ["b", m.lengthFt, m.widthFt, m.borderFt];
    case "trapezoid":
      return ["z", m.sideAFt, m.sideBFt, m.heightFt];
    case "lshape":
      return ["l", m.lengthFt, m.widthFt, m.notchLengthFt, m.notchWidthFt];
  }
}

export function encodeShareState(state: ShareState): string {
  const s = state.settings;
  const payload = {
    v: SHARE_VERSION,
    c: state.calc,
    z: state.zones.slice(0, siteConfig.limits.maxZones).map((z) => {
      const o: Record<string, unknown> = { n: sanitizeName(z.name, "Area") };
      if (!z.included) o.x = 0;
      if (z.manual) o.m = compactManual(z.manual);
      else {
        o.p = compactRing(z.outer);
        if (z.cutouts.length) o.h = z.cutouts.map(compactRing);
      }
      if (z.heightIn !== undefined) o.y = z.heightIn;
      return o;
    }),
    s: [
      s.mulchDepthIn,
      s.mulchBagCuFt,
      s.gravelDepthIn,
      s.gravelMaterial,
      s.gravelCustomDensity,
      s.topsoilDepthIn,
      s.topsoilMaterial,
      s.topsoilAllowancePct,
      s.sodWastePct,
      s.sodPalletSqFt,
      s.raisedHeightIn,
      s.raisedRecipe,
      s.raisedCustom.map((p) => [sanitizeName(p.name, "Ingredient"), p.pct]),
      s.mulchType ?? "hardwood",
    ],
  };
  const encoded = toBase64Url(JSON.stringify(payload));
  if (encoded.length > siteConfig.limits.maxShareChars) {
    throw new ShareTooLargeError(encoded.length);
  }
  return encoded;
}

/** Thrown when an encoded share link would exceed the decoder's size limit. */
export class ShareTooLargeError extends Error {
  constructor(readonly length: number) {
    super(`Share link is too large (${length} characters; limit ${siteConfig.limits.maxShareChars}).`);
    this.name = "ShareTooLargeError";
  }
}

export function buildShareUrl(baseUrl: string, state: ShareState): string {
  const url = new URL(baseUrl);
  url.search = "";
  url.hash = "";
  return `${url.origin}${url.pathname}${HASH_PREFIX}${encodeShareState(state)}`;
}

// ---------- decode ----------

function parseRing(v: unknown): LatLng[] | null {
  if (!Array.isArray(v)) return null;
  if (v.length > siteConfig.limits.maxVerticesPerRing) return null;
  const ring: LatLng[] = [];
  for (const p of v) {
    if (!isValidLatLng(p)) return null;
    ring.push([p[0], p[1]]);
  }
  return ring;
}

function parseManual(v: unknown): ManualShape | null {
  if (!Array.isArray(v) || typeof v[0] !== "string") return null;
  const ok = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1_000_000;
  switch (v[0]) {
    case "r":
      return v.length === 3 && ok(v[1]) && ok(v[2])
        ? { kind: "rectangle", lengthFt: v[1] as number, widthFt: v[2] as number }
        : null;
    case "c":
      return v.length === 2 && ok(v[1]) ? { kind: "circle", diameterFt: v[1] as number } : null;
    case "t":
      return v.length === 3 && ok(v[1]) && ok(v[2])
        ? { kind: "triangle", baseFt: v[1] as number, heightFt: v[2] as number }
        : null;
    case "a":
      return v.length === 2 && ok(v[1]) ? { kind: "custom", sqft: v[1] as number } : null;
    case "o":
      return v.length === 3 && ok(v[1]) && ok(v[2])
        ? { kind: "ring", outerDiameterFt: v[1] as number, innerDiameterFt: v[2] as number }
        : null;
    case "b":
      return v.length === 4 && ok(v[1]) && ok(v[2]) && ok(v[3])
        ? { kind: "border", lengthFt: v[1] as number, widthFt: v[2] as number, borderFt: v[3] as number }
        : null;
    case "z":
      return v.length === 4 && ok(v[1]) && ok(v[2]) && ok(v[3])
        ? { kind: "trapezoid", sideAFt: v[1] as number, sideBFt: v[2] as number, heightFt: v[3] as number }
        : null;
    case "l":
      return v.length === 5 && ok(v[1]) && ok(v[2]) && ok(v[3]) && ok(v[4])
        ? {
            kind: "lshape",
            lengthFt: v[1] as number,
            widthFt: v[2] as number,
            notchLengthFt: v[3] as number,
            notchWidthFt: v[4] as number,
          }
        : null;
    default:
      return null;
  }
}

function parseZone(v: unknown, index: number): Zone | null {
  if (!isObj(v)) return null;
  const zone: Zone = {
    id: `s${index}`,
    name: sanitizeName(v.n, `Area ${index + 1}`),
    colorIndex: index,
    included: v.x !== 0,
    outer: [],
    cutouts: [],
  };
  if (v.m !== undefined) {
    const m = parseManual(v.m);
    if (!m) return null;
    zone.manual = m;
  } else {
    const outer = parseRing(v.p);
    if (!outer || outer.length < 3) return null;
    zone.outer = outer;
    if (v.h !== undefined) {
      if (!Array.isArray(v.h) || v.h.length > siteConfig.limits.maxCutoutsPerZone) return null;
      for (const c of v.h) {
        const ring = parseRing(c);
        if (!ring) return null;
        if (ring.length >= 3) zone.cutouts.push(ring);
      }
    }
  }
  if (v.y !== undefined) {
    if (typeof v.y !== "number" || !Number.isFinite(v.y) || v.y <= 0 || v.y > 120) return null;
    zone.heightIn = v.y;
  }
  return zone;
}

function parseSettings(v: unknown): Settings {
  const d = DEFAULT_SETTINGS;
  if (!Array.isArray(v)) return { ...d, raisedCustom: d.raisedCustom.map((p) => ({ ...p })) };
  const gravelMaterials = ["pea", "57", "river", "dg", "custom"];
  const custom: { name: string; pct: number }[] = [];
  if (Array.isArray(v[12])) {
    for (const p of v[12].slice(0, 6)) {
      if (Array.isArray(p)) custom.push({ name: sanitizeName(p[0], "Ingredient"), pct: num(p[1], 0, 100, 0) });
    }
  }
  return {
    mulchDepthIn: num(v[0], 0.25, 24, d.mulchDepthIn),
    mulchBagCuFt: v[1] === 3 ? 3 : 2,
    gravelDepthIn: num(v[2], 0.25, 36, d.gravelDepthIn),
    gravelMaterial: typeof v[3] === "string" && gravelMaterials.includes(v[3]) ? v[3] : d.gravelMaterial,
    gravelCustomDensity: num(v[4], 0.1, 5, d.gravelCustomDensity),
    topsoilDepthIn: num(v[5], 0.25, 48, d.topsoilDepthIn),
    topsoilMaterial: v[6] === "fill" ? "fill" : "topsoil",
    topsoilAllowancePct: num(v[7], 0, 100, d.topsoilAllowancePct),
    sodWastePct: num(v[8], 0, 50, d.sodWastePct),
    sodPalletSqFt: v[9] === 500 ? 500 : 450,
    raisedHeightIn: num(v[10], 1, 120, d.raisedHeightIn),
    raisedRecipe: v[11] === "sixtyforty" || v[11] === "custom" ? v[11] : "thirds",
    raisedCustom: custom.length ? custom : d.raisedCustom.map((p) => ({ ...p })),
    mulchType: typeof v[13] === "string" && MULCH_TYPE_IDS.includes(v[13]) ? v[13] : "hardwood",
  };
}

export type DecodeResult = { ok: true; state: ShareState } | { ok: false; reason: string };

/** Decode and strictly validate an encoded share payload (the part after "#s="). */
export function decodeSharePayload(encoded: string): DecodeResult {
  if (typeof encoded !== "string" || encoded.length === 0) return { ok: false, reason: "empty" };
  if (encoded.length > siteConfig.limits.maxShareChars) return { ok: false, reason: "too-large" };
  const json = fromBase64Url(encoded);
  if (json === null) return { ok: false, reason: "bad-encoding" };
  if (json.length > MAX_DECODED_BYTES) return { ok: false, reason: "too-large" };
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return { ok: false, reason: "bad-json" };
  }
  if (!isObj(data)) return { ok: false, reason: "bad-shape" };
  if (data.v !== SHARE_VERSION) return { ok: false, reason: "bad-version" };
  const calc = CALC_IDS.includes(data.c as CalcId) ? (data.c as CalcId) : null;
  if (!calc) return { ok: false, reason: "bad-calculator" };
  if (!Array.isArray(data.z)) return { ok: false, reason: "bad-zones" };
  if (data.z.length > siteConfig.limits.maxZones) return { ok: false, reason: "too-many-zones" };
  const zones: Zone[] = [];
  for (let i = 0; i < data.z.length; i++) {
    const z = parseZone(data.z[i], i);
    if (!z) return { ok: false, reason: "bad-zone" };
    zones.push(z);
  }
  return { ok: true, state: { calc, zones, settings: parseSettings(data.s) } };
}

/** Extract and decode share state from a location hash. Returns null when no share data is present. */
export function decodeShareHash(hash: string): DecodeResult | null {
  if (!hash || !hash.startsWith(HASH_PREFIX)) return null;
  return decodeSharePayload(hash.slice(HASH_PREFIX.length));
}
