import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  AD_ELIGIBLE_PATHS,
  PRO_HINT_COOKIE,
  hintSkipsAds,
  interpretStatus,
  isAdEligiblePage,
  proHintCookie,
  readProHint,
  runAds,
  type AdsDeps,
  type StatusResult,
} from "../src/lib/ads";

const root = join(__dirname, "..");
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

const ALL_PAGES = [
  "index.html",
  "mulch-calculator/index.html",
  "gravel-calculator/index.html",
  "topsoil-calculator/index.html",
  "sod-calculator/index.html",
  "raised-bed-soil-calculator/index.html",
  "about/index.html",
  "privacy/index.html",
  "pro/index.html",
  "terms/index.html",
  "404.html",
];
const AD_PAGES = [
  "index.html",
  "mulch-calculator/index.html",
  "gravel-calculator/index.html",
  "topsoil-calculator/index.html",
  "sod-calculator/index.html",
  "raised-bed-soil-calculator/index.html",
  "about/index.html",
];
const NO_AD_PAGES = ["pro/index.html", "terms/index.html", "privacy/index.html", "404.html"];

const STRICT_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: https://basemap.nationalmap.gov https://ibasemaps-api.arcgis.com https://api.mapbox.com; font-src 'self'; connect-src 'self'; worker-src 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests";

const ADS_TXT = "google.com, pub-8932998206979080, DIRECT, f08c47fec0942fa0\n";

describe("ads.txt", () => {
  it("contains exactly the Google publisher line", () => {
    expect(read("public/ads.txt")).toBe(ADS_TXT);
  });

  it("is copied into dist by the build", () => {
    if (!existsSync(join(root, "dist"))) return;
    const dist = join(root, "dist", "ads.txt");
    expect(existsSync(dist)).toBe(true);
    expect(readFileSync(dist, "utf8")).toBe(ADS_TXT);
  });
});

describe("AdSense verification meta tag", () => {
  it("is on every public page, including 404", () => {
    for (const page of ALL_PAGES) {
      const html = read(page);
      expect(html, page).toContain('<meta name="google-adsense-account" content="ca-pub-8932998206979080" />');
      expect(html.match(/google-adsense-account/g)?.length, page).toBe(1);
    }
  });

  it("never puts the AdSense script tag in static HTML (loaded only by the ads module)", () => {
    for (const page of ALL_PAGES) {
      expect(read(page), page).not.toMatch(/<script[^>]+adsbygoogle/);
      expect(read(page), page).not.toMatch(/<script[^>]+googlesyndication/);
    }
  });
});

describe("ad units", () => {
  it("places a below-results unit and a content unit on the home and calculator pages", () => {
    for (const page of AD_PAGES.filter((p) => p !== "about/index.html")) {
      const html = read(page);
      expect(html.match(/<ins class="adsbygoogle"/g)?.length, page).toBe(2);
      expect(html, page).toContain('data-ad-unit="below-results"');
      expect(html, page).toContain('data-ad-unit="content"');
      expect(html, page).toContain("TODO_SLOT_");
    }
  });

  it("places one content unit on /about", () => {
    const html = read("about/index.html");
    expect(html.match(/<ins class="adsbygoogle"/g)?.length).toBe(1);
    expect(html).toContain("TODO_SLOT_ABOUT_CONTENT");
  });

  it("has no ad markup on /pro, /terms, /privacy, or 404", () => {
    for (const page of NO_AD_PAGES) {
      const html = read(page);
      expect(html, page).not.toContain("adsbygoogle");
      expect(html, page).not.toContain("ad-slot");
      expect(html, page).not.toContain("googlesyndication");
    }
  });

  it("never places ad markup inside the map container or header", () => {
    for (const page of AD_PAGES) {
      const html = read(page);
      const header = html.slice(html.indexOf("<header"), html.indexOf("</header>"));
      expect(header, page).not.toContain("ad-slot");
      const start = html.indexOf('id="map-shell"');
      if (start === -1) continue;
      const end = html.indexOf('id="panel-manual"', start);
      const mapArea = html.slice(start, end === -1 ? undefined : end);
      expect(mapArea, page).not.toContain("ad-slot");
      expect(mapArea, page).not.toContain("adsbygoogle");
    }
  });

  it("keeps units hidden until the ads module enables them, and reserves height", () => {
    for (const page of AD_PAGES) {
      const html = read(page);
      const tags = [...html.matchAll(/<div class="ad-slot[^"]*"[^>]*>/g)];
      expect(tags.length, page).toBeGreaterThan(0);
      for (const m of tags) {
        expect(m[0], page).toContain(" hidden");
        expect(m[0], page).toContain("no-print");
      }
    }
    const css = read("src/styles/main.css");
    expect(css).toMatch(/\.ad-slot-below \{\s*min-height: 100px;/);
    expect(css).toMatch(/\.ad-slot-guide \{\s*min-height: 90px;/);
    expect(css).toContain(".ad-slot[hidden]");
    expect(css).toContain(".ad-slot.ad-unfilled");
  });

  it("shows at most one unit on mobile: content units are desktop only", () => {
    for (const page of AD_PAGES.filter((p) => p !== "about/index.html")) {
      expect(read(page), page).toContain('class="ad-slot ad-slot-guide ad-desktop-only no-print"');
    }
    const css = read("src/styles/main.css");
    expect(css).toMatch(/@media \(max-width: 1023px\) \{\s*\.ad-slot\.ad-desktop-only \{\s*display: none !important;/);
  });

  it("does not use sticky rail, anchor, or interstitial units", () => {
    for (const page of ALL_PAGES) expect(read(page), page).not.toContain("ad-slot-rail");
    expect(read("src/lib/ads.ts")).not.toMatch(/vignette|interstitial|anchor ad/i);
  });

  it("has no inline style attributes on ad pages", () => {
    for (const page of AD_PAGES) expect(/\sstyle\s*=/.test(read(page)), page).toBe(false);
  });
});

describe("ads module gating", () => {
  it("treats only the calculator pages, home, and about as ad-eligible", () => {
    expect([...AD_ELIGIBLE_PATHS].sort()).toEqual(
      ["/", "/about", "/gravel-calculator", "/mulch-calculator", "/raised-bed-soil-calculator", "/sod-calculator", "/topsoil-calculator", "/pea-gravel-calculator", "/river-rock-calculator", "/decomposed-granite-calculator", "/driveway-gravel-calculator", "/pine-straw-calculator", "/compost-calculator", "/fill-dirt-calculator", "/guides/how-much-mulch-do-i-need", "/guides/how-much-gravel-do-i-need", "/guides/how-many-bags-of-mulch-in-a-yard", "/guides/cubic-yards-of-gravel-calculator", "/guides/how-much-topsoil-do-i-need"].sort(),
    );
    for (const p of ["/", "/mulch-calculator/", "/about/", "/index.html"]) expect(isAdEligiblePage(p), p).toBe(true);
    for (const p of ["/pro", "/pro/", "/terms", "/privacy", "/404.html", "/nope"]) expect(isAdEligiblePage(p), p).toBe(false);
  });

  it("never shows ads on checkout return views", () => {
    expect(isAdEligiblePage("/pro", "?success=1")).toBe(false);
    expect(isAdEligiblePage("/pro", "?canceled=1")).toBe(false);
    expect(isAdEligiblePage("/", "?success=1")).toBe(false);
    expect(isAdEligiblePage("/about", "?canceled=true")).toBe(false);
    expect(isAdEligiblePage("/mulch-calculator", "?session_id=cs_test")).toBe(false);
  });

  it("reads and writes the non-HttpOnly Pro hint cookie", () => {
    expect(readProHint("")).toBe(null);
    expect(readProHint("a=1; ywb_pro_ads=pro")).toBe("pro");
    expect(readProHint("ywb_pro_ads=free; b=2")).toBe("free");
    expect(readProHint("ywb_pro_ads=other")).toBe(null);
    expect(hintSkipsAds("ywb_pro_ads=pro")).toBe(true);
    expect(hintSkipsAds("ywb_pro_ads=free")).toBe(false);
    const c = proHintCookie("pro", true);
    expect(c).toContain(PRO_HINT_COOKIE + "=pro");
    expect(c).toContain("Secure");
    expect(c).not.toContain("HttpOnly");
  });

  it("interprets status responses conservatively", () => {
    expect(interpretStatus({ status: 200, data: { active: true } })).toBe("pro");
    expect(interpretStatus({ status: 200, data: { active: false } })).toBe("free");
    expect(interpretStatus({ status: 200, data: { active: false, error: "status_unavailable" } })).toBe("unknown");
    expect(interpretStatus({ status: 403, data: { error: "forbidden" } })).toBe("unknown");
    expect(interpretStatus({ status: 0, data: {} })).toBe("unknown");
  });

  function deps(path: string, search: string, cookie: string, status: StatusResult) {
    const calls = { loaded: 0, hidden: 0, written: [] as string[], fetched: 0 };
    const d: AdsDeps = {
      path,
      search,
      cookie,
      fetchStatus: async () => {
        calls.fetched++;
        return status;
      },
      writeCookie: (c) => calls.written.push(c),
      secureCookies: true,
      loadAds: () => calls.loaded++,
      hideAds: () => calls.hidden++,
    };
    return { d, calls };
  }

  it("does not load ads for an active Pro subscriber and records the pro hint", async () => {
    const { d, calls } = deps("/", "", "", { status: 200, data: { active: true } });
    expect(await runAds(d)).toBe("pro");
    expect(calls.loaded).toBe(0);
    expect(calls.hidden).toBe(1);
    expect(calls.written.some((c) => c.startsWith("ywb_pro_ads=pro"))).toBe(true);
  });

  it("does not load ads for a known Pro visitor even if status is unavailable", async () => {
    const { d, calls } = deps("/mulch-calculator", "", "ywb_pro_ads=pro", { status: 0, data: {} });
    expect(await runAds(d)).toBe("unknown");
    expect(calls.loaded).toBe(0);
  });

  it("loads ads for a free visitor and records the free hint", async () => {
    const { d, calls } = deps("/gravel-calculator/", "", "", { status: 200, data: { active: false } });
    expect(await runAds(d)).toBe("free");
    expect(calls.loaded).toBe(1);
    expect(calls.written.some((c) => c.startsWith("ywb_pro_ads=free"))).toBe(true);
  });

  it("replaces a stale pro hint when status says the subscription is no longer active", async () => {
    const { d, calls } = deps("/about", "", "ywb_pro_ads=pro", { status: 200, data: { active: false } });
    expect(await runAds(d)).toBe("free");
    expect(calls.written.some((c) => c.startsWith("ywb_pro_ads=free"))).toBe(true);
  });

  it("does not load ads when status cannot be determined", async () => {
    const { d, calls } = deps("/", "", "", { status: 200, data: { active: false, error: "status_unavailable" } });
    expect(await runAds(d)).toBe("unknown");
    expect(calls.loaded).toBe(0);
  });

  it("does nothing on /pro, /terms, /privacy, 404, and checkout returns", async () => {
    for (const [path, search] of [["/pro", ""], ["/pro", "?canceled=1"], ["/terms", ""], ["/privacy", ""], ["/missing", ""], ["/", "?success=1"]] as const) {
      const { d, calls } = deps(path, search, "", { status: 200, data: { active: false } });
      expect(await runAds(d), path + search).toBe("ineligible");
      expect(calls.loaded).toBe(0);
      expect(calls.fetched).toBe(0);
    }
  });

  it("injects the AdSense script from the external module with async and crossorigin", () => {
    const ads = read("src/lib/ads.ts");
    expect(ads).toContain("https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=");
    expect(ads).toContain("script.async = true");
    expect(ads).toContain('script.crossOrigin = "anonymous"');
    expect(ads).toContain("window.adsbygoogle || []");
    expect(read("src/main.ts")).toContain("setupAds");
    expect(read("src/pro.ts")).toContain("rememberProHint");
  });
});

describe("CSP for AdSense", () => {
  const h = read("public/_headers");

  function rules(): { path: string; lines: string[] }[] {
    const out: { path: string; lines: string[] }[] = [];
    let current: { path: string; lines: string[] } | null = null;
    for (const raw of h.split("\n")) {
      if (!raw.trim() || raw.trim().startsWith("#")) continue;
      if (!/^\s/.test(raw)) {
        current = { path: raw.trim(), lines: [] };
        out.push(current);
      } else current?.lines.push(raw.trim());
    }
    return out;
  }

  it("keeps the site-wide rule exactly as strict as before", () => {
    const star = rules().find((r) => r.path === "/*");
    expect(star?.lines).toContain("Content-Security-Policy: " + STRICT_CSP);
  });

  it("adds AdSense hosts only on ad-eligible pages, detaching the strict policy first", () => {
    const adPaths = [
      "/", "/index.html",
      "/mulch-calculator", "/mulch-calculator/",
      "/gravel-calculator", "/gravel-calculator/",
      "/topsoil-calculator", "/topsoil-calculator/",
      "/sod-calculator", "/sod-calculator/",
      "/raised-bed-soil-calculator", "/raised-bed-soil-calculator/",
      "/pea-gravel-calculator", "/pea-gravel-calculator/",
      "/river-rock-calculator", "/river-rock-calculator/",
      "/decomposed-granite-calculator", "/decomposed-granite-calculator/",
      "/driveway-gravel-calculator", "/driveway-gravel-calculator/",
      "/pine-straw-calculator", "/pine-straw-calculator/",
      "/compost-calculator", "/compost-calculator/",
      "/fill-dirt-calculator", "/fill-dirt-calculator/",
      "/about", "/about/",
      "/guides", "/guides/",
      "/guides/how-much-mulch-do-i-need", "/guides/how-much-mulch-do-i-need/",
      "/guides/how-much-gravel-do-i-need", "/guides/how-much-gravel-do-i-need/",
      "/guides/how-many-bags-of-mulch-in-a-yard", "/guides/how-many-bags-of-mulch-in-a-yard/",
      "/guides/cubic-yards-of-gravel-calculator", "/guides/cubic-yards-of-gravel-calculator/",
      "/guides/how-much-topsoil-do-i-need", "/guides/how-much-topsoil-do-i-need/",
    ];
    const withAds = rules().filter((r) => r.lines.some((l) => l.includes("googlesyndication")));
    expect(withAds.map((r) => r.path).sort()).toEqual([...adPaths].sort());
    for (const r of withAds) {
      const detach = r.lines.indexOf("! Content-Security-Policy");
      const set = r.lines.findIndex((l) => l.startsWith("Content-Security-Policy:"));
      expect(detach, r.path).toBeGreaterThan(-1);
      expect(set, r.path).toBeGreaterThan(detach);
      const csp = r.lines[set] ?? "";
      for (const host of [
        "https://pagead2.googlesyndication.com",
        "https://*.googlesyndication.com",
        "https://*.doubleclick.net",
        "https://*.google.com",
        "https://*.adtrafficquality.google",
        "https://*.gstatic.com",
        "frame-src ",
      ]) {
        expect(csp, r.path + " " + host).toContain(host);
      }
      expect(csp, r.path).toContain("style-src 'self';");
      expect(csp, r.path).toContain("object-src 'none'");
      expect(csp, r.path).toContain("base-uri 'self'");
      expect(csp, r.path).toContain("form-action 'self'");
      expect(csp, r.path).toContain("default-src 'self'");
      expect(csp, r.path).toContain("frame-ancestors 'none'");
    }
  });

  it("never allows unsafe-inline or unsafe-eval", () => {
    expect(h).not.toContain("unsafe-inline");
    expect(h).not.toContain("unsafe-eval");
  });

  it("leaves the API JSON CSP unchanged", () => {
    expect(read("functions/_lib/pro.ts")).toContain('"Content-Security-Policy": "default-src \'none\'; frame-ancestors \'none\'"');
  });
});

describe("privacy and Pro copy for ads", () => {
  const p = read("privacy/index.html").replace(/\s+/g, " ");

  it("includes Google's required advertising disclosures and opt-out links", () => {
    for (const needle of [
      "Third-party vendors, including Google, use cookies to serve ads based on your prior visits to this and other websites.",
      "Google's use of advertising cookies enables it and its partners to serve ads to you based on your visits to this site and/or other sites on the Internet.",
      "https://policies.google.com/technologies/partner-sites",
      "https://adssettings.google.com",
      "https://myadcenter.google.com",
      "https://www.aboutads.info/choices/",
      "https://www.youronlinechoices.eu/",
      "Google's certified consent management platform",
      "European Economic Area, the United Kingdom, and Switzerland",
      "Pro subscribers see no ads",
      "Last updated: December 30, 2026",
    ]) {
      expect(p, needle).toContain(needle);
    }
  });

  it("notes possible CCPA sharing by advertising partners", () => {
    expect(p).toContain('could be considered "sharing" of personal');
    expect(p).not.toContain("If advertising is enabled");
  });

  it("lists Ad-free on /pro and leaves the strip copy unchanged so it stays one line on desktop", () => {
    expect(read("pro/index.html")).toContain("<li>Ad-free: no ads anywhere on the site while Pro is active</li>");
    expect(read("index.html")).toContain("tax and markup, from $15/mo.");
    expect(read("index.html")).not.toContain("ad-free, from");
  });
});
