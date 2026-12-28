
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DISCLAIMER, siteConfig } from "../src/config/siteConfig";
import { DEFAULT_SETTINGS, ShareTooLargeError, decodeSharePayload, encodeShareState } from "../src/lib/share";
import type { Zone } from "../src/lib/zones";

const root = join(__dirname, "..");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules") continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

describe("brand lock-in", () => {
  it("uses YardWork Buddy and yardworkbuddy.com", () => {
    expect(siteConfig.brandName).toBe("YardWork Buddy");
    expect(siteConfig.domain).toBe("yardworkbuddy.com");
    expect(siteConfig.siteUrl).toBe("https://yardworkbuddy.com");
  });

  it("has no leftover previous brand or domain anywhere in site/ (including dist)", () => {
    const old = ["beds" + " & yards", "beds" + " &amp; yards", "beds" + "andyards", "beds" + "-and-yards"];
    const files = walk(root).filter((f) => !/\.(png|jpg|ico|woff2?)$/.test(f) && !f.endsWith("package-lock.json"));
    for (const f of files) {
      const src = readFileSync(f, "utf8").toLowerCase();
      for (const o of old) expect(src.includes(o), f + " contains old brand").toBe(false);
    }
  });
});

describe("legal disclaimer", () => {
  const exact =
    "Estimates only — not professional landscaping, surveying, or engineering advice. Satellite imagery and map tracing provide approximate area measurements and may not reflect recent yard changes, slopes, or tree cover. Always verify measurements on-site and confirm coverage and delivery minimums with your supplier before ordering.";

  it("matches the exact Legal wording", () => {
    expect(DISCLAIMER).toBe(exact);
  });

  it("is rendered near the calculator and in both footers from the central constant", () => {
    const index = readFileSync(join(root, "index.html"), "utf8");
    expect(index).toContain('id="disclaimer-near"');
    expect(index).toContain('id="disclaimer-footer"');
    expect(readFileSync(join(root, "src/main.ts"), "utf8")).toContain('"#disclaimer-near").textContent = DISCLAIMER');
    expect(readFileSync(join(root, "src/main.ts"), "utf8")).toContain('"#disclaimer-footer").textContent = DISCLAIMER');
    expect(readFileSync(join(root, "src/privacy.ts"), "utf8")).toContain("DISCLAIMER");
  });
});

describe("tightened CSP", () => {
  it("uses script-src 'self', connect-src 'self', no unsafe-inline, and no Census host", () => {
    const h = readFileSync(join(root, "public/_headers"), "utf8");
    const csp = h.split("\n").find((l) => l.includes("Content-Security-Policy:")) ?? "";
    expect(csp).toContain("script-src 'self';");
    expect(csp).toContain("connect-src 'self';");
    expect(csp).toContain("style-src 'self';");
    expect(csp).not.toContain("unsafe-inline");
    expect(csp).not.toContain("census.gov");
    expect(csp).toContain("https://basemap.nationalmap.gov");
  });

  it("defaults the geocoder to the proxy", () => {
    expect(siteConfig.geocoder.mode).toBe("proxy");
  });

  it("has no inline style attributes in HTML", () => {
    for (const f of ["index.html", "privacy/index.html"]) {
      expect(/\sstyle\s*=/.test(readFileSync(join(root, f), "utf8")), f).toBe(false);
    }
  });
});

describe("share-link encode cap", () => {
  function bigState(zones: number, vertices: number) {
    const zs: Zone[] = [];
    for (let z = 0; z < zones; z++) {
      const outer: [number, number][] = [];
      for (let i = 0; i < vertices; i++) {
        const a = (i / vertices) * Math.PI * 2;
        outer.push([38.8976 + Math.sin(a) * 0.0003 + z * 1e-7, -77.0365 + Math.cos(a) * 0.0004]);
      }
      zs.push({ id: "z" + z, name: "Area " + z, colorIndex: z, included: true, outer, cutouts: [] });
    }
    return { calc: "mulch" as const, zones: zs, settings: structuredClone(DEFAULT_SETTINGS) };
  }

  it("encodes normal layouts within the cap and they decode", () => {
    const encoded = encodeShareState(bigState(2, 10));
    expect(encoded.length).toBeLessThanOrEqual(siteConfig.limits.maxShareChars);
    expect(decodeSharePayload(encoded).ok).toBe(true);
  });

  it("throws ShareTooLargeError instead of producing a link that cannot be reopened", () => {
    expect(() => encodeShareState(bigState(20, 300))).toThrow(ShareTooLargeError);
  });

  it("every successfully encoded link is accepted by the decoder's size check", () => {
    for (const [z, v] of [[5, 50], [10, 100], [15, 150]] as const) {
      let encoded: string | null = null;
      try {
        encoded = encodeShareState(bigState(z, v));
      } catch (e) {
        expect(e).toBeInstanceOf(ShareTooLargeError);
      }
      if (encoded !== null) {
        expect(encoded.length).toBeLessThanOrEqual(siteConfig.limits.maxShareChars);
        expect(decodeSharePayload(encoded).ok).toBe(true);
      }
    }
  });
});

describe("privacy notice", () => {
  it("describes POST lookups through the Cloudflare host", () => {
    const p = readFileSync(join(root, "privacy/index.html"), "utf8");
    expect(p).toContain("POST");
    expect(p).toContain("Cloudflare");
    expect(p).toContain("not placed in a URL query string");
    expect(p).toContain("yardworkbuddy.com");
  });
});
