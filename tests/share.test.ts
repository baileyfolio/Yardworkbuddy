import { describe, expect, it } from "vitest";
import {
  DEFAULT_SETTINGS,
  buildShareUrl,
  decodeShareHash,
  decodeSharePayload,
  encodeShareState,
  fromBase64Url,
  sanitizeName,
  toBase64Url,
  type ShareState,
} from "../src/lib/share";
import { siteConfig } from "../src/config/siteConfig";
import type { Zone } from "../src/lib/zones";

function sampleState(): ShareState {
  const zones: Zone[] = [
    {
      id: "a",
      name: "Front Flower Bed",
      colorIndex: 0,
      included: true,
      outer: [
        [38.8976001, -77.0365001],
        [38.8977001, -77.0365001],
        [38.8977001, -77.0364001],
        [38.8976001, -77.0364001],
      ],
      cutouts: [
        [
          [38.89763, -77.03648],
          [38.89765, -77.03648],
          [38.89765, -77.03646],
        ],
      ],
    },
    {
      id: "b",
      name: "Side Walkway",
      colorIndex: 1,
      included: false,
      outer: [],
      cutouts: [],
      manual: { kind: "rectangle", lengthFt: 20, widthFt: 3 },
    },
    {
      id: "c",
      name: "Raised Bed",
      colorIndex: 2,
      included: true,
      outer: [],
      cutouts: [],
      manual: { kind: "circle", diameterFt: 6 },
      heightIn: 18,
    },
  ];
  return {
    calc: "gravel",
    zones,
    settings: { ...structuredClone(DEFAULT_SETTINGS), gravelDepthIn: 4, gravelMaterial: "river", sodWastePct: 12 },
  };
}

describe("base64url", () => {
  it("round-trips UTF-8 text", () => {
    const s = "Béds & Yards — 花壇 🌱";
    expect(fromBase64Url(toBase64Url(s))).toBe(s);
  });
  it("rejects non-base64url characters", () => {
    expect(fromBase64Url("<script>")).toBeNull();
    expect(fromBase64Url("abc$")).toBeNull();
  });
});

describe("share link round-trip", () => {
  it("encodes and decodes zones and settings", () => {
    const state = sampleState();
    const encoded = encodeShareState(state);
    const decoded = decodeSharePayload(encoded);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.state.calc).toBe("gravel");
    expect(decoded.state.zones).toHaveLength(3);
    expect(decoded.state.zones[0]!.name).toBe("Front Flower Bed");
    expect(decoded.state.zones[0]!.outer).toHaveLength(4);
    expect(decoded.state.zones[0]!.cutouts).toHaveLength(1);
    expect(decoded.state.zones[0]!.outer[0]![0]).toBeCloseTo(38.897600, 6);
    expect(decoded.state.zones[1]!.included).toBe(false);
    expect(decoded.state.zones[1]!.manual).toEqual({ kind: "rectangle", lengthFt: 20, widthFt: 3 });
    expect(decoded.state.zones[2]!.heightIn).toBe(18);
    expect(decoded.state.settings.gravelDepthIn).toBe(4);
    expect(decoded.state.settings.gravelMaterial).toBe("river");
    expect(decoded.state.settings.sodWastePct).toBe(12);
  });

  it("builds a URL with the payload in the hash and reads it back", () => {
    const url = buildShareUrl("https://yardworkbuddy.com/?utm=1#old", sampleState());
    expect(url.startsWith("https://yardworkbuddy.com/#s=")).toBe(true);
    const hash = new URL(url).hash;
    const decoded = decodeShareHash(hash);
    expect(decoded?.ok).toBe(true);
  });

  it("returns null when there is no share hash", () => {
    expect(decodeShareHash("")).toBeNull();
    expect(decodeShareHash("#satellite")).toBeNull();
  });

  it("round-trips an empty calculation", () => {
    const encoded = encodeShareState({ calc: "mulch", zones: [], settings: structuredClone(DEFAULT_SETTINGS) });
    const d = decodeSharePayload(encoded);
    expect(d.ok && d.state.zones.length === 0).toBe(true);
  });
});

describe("share link rejection", () => {
  const enc = (obj: unknown) => toBase64Url(JSON.stringify(obj));

  it("rejects malformed encodings and JSON", () => {
    expect(decodeSharePayload("!!!").ok).toBe(false);
    expect(decodeSharePayload(toBase64Url("{not json")).ok).toBe(false);
    expect(decodeSharePayload(toBase64Url("[1,2]")).ok).toBe(false);
    expect(decodeSharePayload("").ok).toBe(false);
  });

  it("rejects oversized payloads", () => {
    const big = "A".repeat(siteConfig.limits.maxShareChars + 1);
    const d = decodeSharePayload(big);
    expect(d.ok).toBe(false);
    if (!d.ok) expect(d.reason).toBe("too-large");
  });

  it("rejects unknown versions and calculators", () => {
    expect(decodeSharePayload(enc({ v: 99, c: "mulch", z: [] })).ok).toBe(false);
    expect(decodeSharePayload(enc({ v: 1, c: "admin", z: [] })).ok).toBe(false);
  });

  it("rejects invalid coordinates and too many vertices", () => {
    expect(decodeSharePayload(enc({ v: 1, c: "mulch", z: [{ p: [[30, -81], [200, 0], [30, -80]] }] })).ok).toBe(false);
    expect(decodeSharePayload(enc({ v: 1, c: "mulch", z: [{ p: [[30, -81], ["x", 0], [30, -80]] }] })).ok).toBe(false);
    const many = Array.from({ length: siteConfig.limits.maxVerticesPerRing + 1 }, (_, i) => [30 + i * 1e-6, -81]);
    expect(decodeSharePayload(enc({ v: 1, c: "mulch", z: [{ p: many }] })).ok).toBe(false);
  });

  it("rejects too many zones", () => {
    const z = Array.from({ length: siteConfig.limits.maxZones + 1 }, () => ({ m: ["a", 10] }));
    expect(decodeSharePayload(enc({ v: 1, c: "sod", z })).ok).toBe(false);
  });

  it("rejects polygons with fewer than 3 vertices", () => {
    expect(decodeSharePayload(enc({ v: 1, c: "mulch", z: [{ p: [[30, -81], [31, -81]] }] })).ok).toBe(false);
  });

  it("neutralizes XSS payloads in names", () => {
    const payload = '<img src=x onerror="alert(1)">';
    const d = decodeSharePayload(enc({ v: 1, c: "mulch", z: [{ n: payload, m: ["a", 50] }] }));
    expect(d.ok).toBe(true);
    if (!d.ok) return;
    const name = d.state.zones[0]!.name;
    expect(name).not.toContain("<");
    expect(name).not.toContain(">");
  });

  it("neutralizes script-like calculator values by rejecting them", () => {
    const d = decodeSharePayload(enc({ v: 1, c: "<script>alert(1)</script>", z: [] }));
    expect(d.ok).toBe(false);
  });

  it("ignores prototype pollution keys", () => {
    const d = decodeSharePayload(toBase64Url('{"v":1,"c":"mulch","z":[],"__proto__":{"polluted":true}}'));
    expect(d.ok).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("falls back to defaults for out-of-range settings", () => {
    const d = decodeSharePayload(enc({ v: 1, c: "mulch", z: [], s: [-5, 7, 999, "evil", -1] }));
    expect(d.ok).toBe(true);
    if (!d.ok) return;
    expect(d.state.settings.mulchDepthIn).toBe(DEFAULT_SETTINGS.mulchDepthIn);
    expect(d.state.settings.mulchBagCuFt).toBe(2);
    expect(d.state.settings.gravelMaterial).toBe(DEFAULT_SETTINGS.gravelMaterial);
  });
});

describe("sanitizeName", () => {
  it("removes control characters and angle brackets and caps length", () => {
    expect(sanitizeName("  Front\u0000 Bed  ".replace("\\u0000", "\u0000"))).toBe("Front Bed");
    expect(sanitizeName("<b>Bed</b>")).toBe("Bed");
    expect(sanitizeName("x".repeat(100))).toHaveLength(40);
    expect(sanitizeName(42, "Area 1")).toBe("Area 1");
  });
});
