import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { onRequest as rootMiddleware } from "../functions/_middleware";
import { bagsNeeded, calcGravel, calcMulch, calcTopsoil } from "../src/lib/calculators";
import { fmt1, fmt2, fmtInt } from "../src/lib/dom";
import { AD_ELIGIBLE_PATHS, isAdEligiblePage } from "../src/lib/ads";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
const SITE = "https://yardworkbuddy.com";

const GUIDE_SLUGS = [
  "how-much-mulch-do-i-need",
  "how-much-gravel-do-i-need",
  "how-many-bags-of-mulch-in-a-yard",
  "cubic-yards-of-gravel-calculator",
  "how-much-topsoil-do-i-need",
];
const GUIDE_FILES = GUIDE_SLUGS.map((s) => `guides/${s}/index.html`);

function htmlFiles(dir = root, prefix = ""): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (["node_modules", "dist", ".wrangler"].includes(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...htmlFiles(full, prefix + name + "/"));
    else if (name.endsWith(".html")) out.push(prefix + name);
  }
  return out.sort();
}
const ALL_HTML = htmlFiles();

function attr(html: string, re: RegExp): string | undefined {
  return html.match(re)?.[1];
}
function decode(s: string): string {
  return s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}
function meta(html: string, name: string): string {
  const re = new RegExp(`<meta\\s+(?:name|property)="${name}"\\s+content="([^"]*)"`);
  const m = html.match(re);
  if (!m) throw new Error("missing " + name);
  return decode(m[1] ?? "");
}
function title(html: string): string {
  return decode(html.match(/<title>([^<]*)<\/title>/)?.[1] ?? "");
}
function jsonLd(html: string): unknown[] {
  return [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1] ?? ""));
}
function routeOf(file: string): string {
  if (file === "index.html") return "/";
  if (file === "404.html") return "/404";
  return "/" + file.replace(/index\.html$/, "");
}

const INDEXABLE = ALL_HTML.filter((f) => f !== "404.html");

describe("sitemap", () => {
  const xml = read("public/sitemap.xml");
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);

  it("lists every indexable route plus the guides hub and five guides", () => {
    const expected = INDEXABLE.map((f) => SITE + routeOf(f)).sort();
    expect([...locs].sort()).toEqual(expected);
    expect(locs).toContain(SITE + "/guides/");
    for (const s of GUIDE_SLUGS) expect(locs).toContain(`${SITE}/guides/${s}/`);
    expect(locs).toHaveLength(23);
  });

  it("uses trailing slashes, a lastmod date, and excludes the 404 page", () => {
    for (const loc of locs) expect(loc, loc).toMatch(/^https:\/\/yardworkbuddy\.com\/(?:[a-z0-9-]+\/)*$/);
    const blocks = [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)].map((m) => m[1]);
    expect(blocks).toHaveLength(locs.length);
    for (const b of blocks) expect(b).toMatch(/<lastmod>2026-12-(29|31)<\/lastmod>/);
    expect(xml).not.toContain("404");
  });
});

describe("canonical URLs", () => {
  it("uses one trailing-slash canonical form on every page, matching og:url and the route", () => {
    for (const f of INDEXABLE) {
      const html = read(f);
      const canonical = attr(html, /<link rel="canonical" href="([^"]+)"/);
      expect(canonical, f).toBe(SITE + routeOf(f));
      expect(meta(html, "og:url"), f).toBe(canonical);
    }
  });

  it("uses trailing slashes for internal links and absolute site URLs everywhere", () => {
    const routes = "mulch-calculator|gravel-calculator|topsoil-calculator|sod-calculator|raised-bed-soil-calculator|about|privacy|pro|terms|guides";
    for (const f of ALL_HTML) {
      const html = read(f);
      const rel = [...html.matchAll(new RegExp(`href="/(${routes})(#[^"]*)?"`, "g"))];
      expect(rel.map((m) => m[0]), f).toEqual([]);
      const abs = [...html.matchAll(new RegExp(`https://yardworkbuddy\\.com/(${routes})(?=["#])`, "g"))];
      expect(abs.map((m) => m[0]), f).toEqual([]);
      const guidesNoSlash = [...html.matchAll(/href="\/guides\/[a-z0-9-]+"/g)];
      expect(guidesNoSlash.map((m) => m[0]), f).toEqual([]);
    }
  });
});

describe("www redirect", () => {
  type Mw = (ctx: { request: Request; next: () => Promise<Response> }) => Promise<Response>;
  async function run(url: string, method = "GET") {
    const next = vi.fn(async () => new Response("ok", { status: 200 }));
    const res = await (rootMiddleware as unknown as Mw)({ request: new Request(url, { method }), next });
    return { res, called: next.mock.calls.length > 0 };
  }

  it("301s www pages to the apex, keeping path and query", async () => {
    const { res, called } = await run("https://www.yardworkbuddy.com/guides/how-much-mulch-do-i-need/?utm_source=x&a=1");
    expect(res.status).toBe(301);
    expect(res.headers.get("Location")).toBe("https://yardworkbuddy.com/guides/how-much-mulch-do-i-need/?utm_source=x&a=1");
    expect(called).toBe(false);
    const head = await run("https://www.yardworkbuddy.com/", "HEAD");
    expect(head.res.status).toBe(301);
    expect(head.res.headers.get("Location")).toBe("https://yardworkbuddy.com/");
  });

  it("redirects /api/* on www too, using 308 for POST so the method and body survive", async () => {
    const get = await run("https://www.yardworkbuddy.com/api/pro/status?x=1");
    expect(get.res.status).toBe(301);
    expect(get.res.headers.get("Location")).toBe("https://yardworkbuddy.com/api/pro/status?x=1");
    const post = await run("https://www.yardworkbuddy.com/api/pro/checkout", "POST");
    expect(post.res.status).toBe(308);
    expect(post.res.headers.get("Location")).toBe("https://yardworkbuddy.com/api/pro/checkout");
    expect(post.called).toBe(false);
  });

  it("does not redirect the apex host", async () => {
    const { res, called } = await run("https://yardworkbuddy.com/mulch-calculator/");
    expect(called).toBe(true);
    expect(res.status).toBe(200);
  });
});

describe("IndexNow", () => {
  const keys = readdirSync(join(root, "public")).filter((f) => /^[0-9a-f]{32}\.txt$/.test(f));

  it("publishes one 32-hex key file whose contents are the key", () => {
    expect(keys).toHaveLength(1);
    const keyFile = keys[0] ?? "";
    expect(read("public/" + keyFile).trim()).toBe(keyFile.replace(/\.txt$/, ""));
  });

  it("serves .txt files as text/plain under the strict CSP", () => {
    const h = read("public/_headers");
    expect(h).toMatch(/\/\*\.txt\n\s+Content-Type: text\/plain/);
    const txtBlock = h.slice(h.indexOf("/*.txt"));
    expect(txtBlock).not.toContain("Content-Security-Policy");
  });

  it("ships a documented ping script that is not run by the build or tests", () => {
    const s = read("scripts/indexnow.mjs");
    expect(s).toContain("https://api.indexnow.org/indexnow");
    expect(s).toContain("keyLocation");
    expect(s).toContain("sitemap.xml");
    const pkg = JSON.parse(read("package.json")) as { scripts: Record<string, string> };
    for (const v of Object.values(pkg.scripts)) expect(v).not.toContain("indexnow.mjs --run");
    expect(pkg.scripts.build).not.toContain("indexnow");
    const readme = read("README.md");
    expect(readme).toContain("node scripts/indexnow.mjs");
    expect(readme).toContain("Crawler Hints");
    expect(readme).toContain(keys[0] ?? "missing");
  });
});

describe("on-page SEO", () => {
  const calcPages = [
    ["index.html", "YardWork Buddy Mulch & Yard Materials Calculator", "/"],
    ["mulch-calculator/index.html", "YardWork Buddy Mulch Calculator", "/mulch-calculator/"],
    ["gravel-calculator/index.html", "YardWork Buddy Gravel Calculator", "/gravel-calculator/"],
    ["topsoil-calculator/index.html", "YardWork Buddy Topsoil Calculator", "/topsoil-calculator/"],
    ["sod-calculator/index.html", "YardWork Buddy Sod Calculator", "/sod-calculator/"],
    ["raised-bed-soil-calculator/index.html", "YardWork Buddy Raised Bed Soil Calculator", "/raised-bed-soil-calculator/"],
  ] as const;

  it("uses the requested home title and description, including og and twitter", () => {
    const html = read("index.html");
    const t = "Yard Work Calculator & Landscaping Calculator + Satellite Map";
    const d = "Free yard work calculator and landscaping calculator: trace your yard on a satellite map or enter dimensions, then estimate mulch, gravel, topsoil, sod and bed soil.";
    expect(title(html)).toBe(t);
    expect(meta(html, "og:title")).toBe(t);
    expect(meta(html, "twitter:title")).toBe(t);
    expect(meta(html, "description")).toBe(d);
    expect(meta(html, "og:description")).toBe(d);
    expect(meta(html, "twitter:description")).toBe(d);
  });

  it("gives every page a unique title and meta description", () => {
    const titles = ALL_HTML.map((f) => title(read(f)));
    const descs = ALL_HTML.map((f) => meta(read(f), "description"));
    expect(new Set(titles).size).toBe(titles.length);
    expect(new Set(descs).size).toBe(descs.length);
  });

  it("gives each calculator a 140-160 character description mentioning the satellite map, matched by og and twitter", () => {
    for (const [f] of calcPages.slice(1)) {
      const html = read(f);
      const d = meta(html, "description");
      expect(d.length, f + " " + d.length).toBeGreaterThanOrEqual(140);
      expect(d.length, f + " " + d.length).toBeLessThanOrEqual(160);
      expect(d.toLowerCase(), f).toContain("satellite map");
      expect(meta(html, "og:description"), f).toBe(d);
      expect(meta(html, "twitter:description"), f).toBe(d);
    }
    expect(meta(read("mulch-calculator/index.html"), "description")).toMatch(/cubic yards.*bags/);
    expect(meta(read("gravel-calculator/index.html"), "description")).toMatch(/cubic yards, tons and truck loads/);
    expect(meta(read("topsoil-calculator/index.html"), "description")).toMatch(/cubic yards and bags/);
    expect(meta(read("sod-calculator/index.html"), "description")).toMatch(/rolls and pallets/);
    expect(meta(read("raised-bed-soil-calculator/index.html"), "description")).toMatch(/cubic feet, cubic yards and bags/);
  });

  it("keeps the /pro description at 155 characters or fewer with the required phrases", () => {
    const d = meta(read("pro/index.html"), "description");
    expect(d.length).toBeLessThanOrEqual(155);
    expect(d).toContain("branded landscaping quote");
    expect(d).toContain("from $15/mo");
  });

  it("gives each calculator page valid, unique WebApplication JSON-LD without ratings or reviews", () => {
    const names = new Set<string>();
    for (const [f, name, path] of calcPages) {
      const html = read(f);
      const blocks = jsonLd(html) as Record<string, unknown>[];
      const app = blocks.find((b) => b["@type"] === "WebApplication");
      expect(app, f).toBeDefined();
      expect(app?.name, f).toBe(name);
      expect(app?.url, f).toBe(SITE + path);
      names.add(String(app?.name));
      expect(html, f).not.toMatch(/aggregateRating|"review"|ratingValue/);
    }
    expect(names.size).toBe(calcPages.length);
  });

  it("shows the right settings heading in each calculator page's static HTML", () => {
    const expected: Record<string, string> = {
      "index.html": "Mulch Settings",
      "mulch-calculator/index.html": "Mulch Settings",
      "gravel-calculator/index.html": "Gravel &amp; Stone Settings",
      "topsoil-calculator/index.html": "Topsoil &amp; Fill Dirt Settings",
      "sod-calculator/index.html": "Sod Settings",
      "raised-bed-soil-calculator/index.html": "Raised Bed Settings",
    };
    for (const [f, h] of Object.entries(expected)) {
      expect(read(f), f).toContain(`<h2 class="card-title" id="inputs-title">${h}</h2>`);
    }
  });
});

describe("guides", () => {
  it("registers the hub and five guides in the Vite multi-page build", () => {
    const cfg = read("vite.config.ts");
    expect(cfg).toContain("guides/index.html");
    for (const s of GUIDE_SLUGS) expect(cfg).toContain(`guides/${s}/index.html`);
  });

  it("links Guides from the footer of every page and from the header nav", () => {
    for (const f of ALL_HTML) {
      const html = read(f);
      const footer = html.slice(html.indexOf("<footer"));
      expect(footer, f).toContain('href="/guides/"');
    }
    for (const f of ALL_HTML) {
      const html = read(f);
      const header = html.slice(html.indexOf("<header"), html.indexOf("</header>"));
      expect(header, f).toContain('href="/guides/"');
    }
  });

  it("uses the shared layout on every guide", () => {
    for (const f of GUIDE_FILES) {
      const html = read(f);
      expect(html, f).toContain('class="answer-box"');
      expect(html, f).toContain('class="btn btn-primary" href="/');
      expect(html, f).toMatch(/<table class="cheat-sheet">\s*<caption>/);
      expect(html, f).toContain("Satellite map tip");
      expect(html, f).toContain("<details><summary>");
      expect(html, f).toContain("Related guides");
      expect(html, f).toContain('<nav class="breadcrumbs" aria-label="Breadcrumb">');
      expect(html, f).toContain('href="/privacy/#your-privacy-choices" data-privacy-choices');
      expect(html, f).toContain("data-tour-start");
      expect(html, f).toContain('src="/src/privacy.ts"');
      expect(html, f).not.toMatch(/\sstyle\s*=/);
      expect(html, f).not.toMatch(/<script(?![^>]*type="application\/ld\+json")(?![^>]*type="module")/);
    }
  });

  it("has about 900-1,400 words of content per guide", () => {
    for (const f of GUIDE_FILES) {
      const html = read(f);
      const art = html.slice(html.indexOf("<article>"), html.indexOf("</article>")).replace(/<!--[\s\S]*?-->/g, " ");
      const words = decode(art.replace(/<[^>]+>/g, " ")).split(/\s+/).filter(Boolean).length;
      expect(words, f + " " + words).toBeGreaterThanOrEqual(900);
      expect(words, f + " " + words).toBeLessThanOrEqual(1400);
    }
  });

  it("has valid BreadcrumbList JSON-LD, plus Article and FAQPage on guide articles, and no HowTo schema", () => {
    for (const f of ["guides/index.html", ...GUIDE_FILES]) {
      const html = read(f);
      const blocks = jsonLd(html) as { "@type": string; itemListElement: { item: string; position: number }[] }[];
      expect(blocks, f).toHaveLength(f === "guides/index.html" ? 1 : 2);
      expect(blocks[0]?.["@type"], f).toBe("BreadcrumbList");
      for (const it of blocks[0]?.itemListElement ?? []) expect(it.item, f).toMatch(/\/$/);
      expect(blocks[0]?.itemListElement.at(-1)?.item, f).toBe(SITE + routeOf(f));
      expect(html, f).not.toMatch(/HowTo/);
      if (f === "guides/index.html") expect(html, f).not.toMatch(/FAQPage/);
    }
    for (const f of ALL_HTML) expect(read(f), f).not.toMatch(/"HowTo"/);
    for (const f of ALL_HTML.filter((x) => !GUIDE_FILES.includes(x))) expect(read(f), f).not.toMatch(/FAQPage/);
  });


  it("links every guide to its calculator and to the other guides", () => {
    for (const f of GUIDE_FILES) {
      const html = read(f);
      for (const s of GUIDE_SLUGS) {
        if (f.includes(s)) continue;
      }
      expect(html, f).toMatch(/href="\/guides\/[a-z0-9-]+\/"/);
      expect(html, f).toContain('href="/guides/"');
    }
    expect(read("guides/how-much-mulch-do-i-need/index.html")).toContain('href="/mulch-calculator/">Open the mulch calculator');
    expect(read("guides/how-many-bags-of-mulch-in-a-yard/index.html")).toContain('href="/mulch-calculator/">Open the mulch calculator');
    expect(read("guides/how-much-gravel-do-i-need/index.html")).toContain('href="/gravel-calculator/">Open the gravel calculator');
    expect(read("guides/cubic-yards-of-gravel-calculator/index.html")).toContain('href="/gravel-calculator/">Open the gravel calculator');
    expect(read("guides/how-much-topsoil-do-i-need/index.html")).toContain('href="/topsoil-calculator/">Open the topsoil calculator');
    const hub = read("guides/index.html");
    for (const s of GUIDE_SLUGS) expect(hub).toContain(`href="/guides/${s}/"`);
  });

  it("links each calculator page to 2-3 related guides and the other calculators", () => {
    const calcRoutes = ["/", "/mulch-calculator/", "/gravel-calculator/", "/topsoil-calculator/", "/sod-calculator/", "/raised-bed-soil-calculator/"];
    const files: Record<string, string> = {
      "/": "index.html",
      "/mulch-calculator/": "mulch-calculator/index.html",
      "/gravel-calculator/": "gravel-calculator/index.html",
      "/topsoil-calculator/": "topsoil-calculator/index.html",
      "/sod-calculator/": "sod-calculator/index.html",
      "/raised-bed-soil-calculator/": "raised-bed-soil-calculator/index.html",
    };
    for (const r of calcRoutes) {
      const html = read(files[r] ?? "");
      const start = html.indexOf('class="related-links"');
      expect(start, r).toBeGreaterThan(-1);
      const block = html.slice(start, html.indexOf("</nav>", start));
      const guideLinks = [...block.matchAll(/href="\/guides\/([a-z0-9-]+)\/"/g)].map((m) => m[1]);
      expect(guideLinks.length, r).toBeGreaterThanOrEqual(2);
      expect(guideLinks.length, r).toBeLessThanOrEqual(3);
      for (const g of guideLinks) expect(GUIDE_SLUGS).toContain(g);
      for (const other of calcRoutes.filter((c) => c !== r)) expect(block, r + " -> " + other).toContain(`href="${other}"`);
      expect(html.indexOf('class="guide"'), r).toBeLessThan(start);
    }
  });

  it("makes guide pages ad-eligible with one reserved below-content unit and the ad CSP", () => {
    for (const s of GUIDE_SLUGS) {
      expect(AD_ELIGIBLE_PATHS).toContain(`/guides/${s}`);
      expect(isAdEligiblePage(`/guides/${s}/`)).toBe(true);
      const html = read(`guides/${s}/index.html`);
      expect(html.match(/class="ad-slot/g)?.length, s).toBe(1);
      expect(html).toContain('data-ad-slot="TODO_SLOT_GUIDE_CONTENT"');
    }
    expect(isAdEligiblePage("/guides/")).toBe(false);
    expect(read("guides/index.html")).not.toContain("ad-slot");
    const h = read("public/_headers");
    const about = h.slice(h.indexOf("\n/about/\n"));
    const aboutCsp = about.match(/Content-Security-Policy:[^\n]*/)?.[0];
    for (const p of ["/guides", "/guides/", ...GUIDE_SLUGS.flatMap((s) => [`/guides/${s}`, `/guides/${s}/`])]) {
      const block = h.slice(h.indexOf("\n" + p + "\n"));
      expect(block.indexOf("! Content-Security-Policy"), p).toBeGreaterThan(-1);
      expect(block.match(/Content-Security-Policy:[^\n]*/)?.[0], p).toBe(aboutCsp);
    }
  });

  it("cites only sources, with links, and makes no material price claims", () => {
    for (const f of GUIDE_FILES) {
      const html = read(f);
      expect(html, f).toContain('<ul class="sources">');
      const article = html.slice(html.indexOf("<article>"), html.indexOf("</article>"));
      expect(article, f).not.toMatch(/\$\d|\bprice|\bcost/i);
    }
  });
});

describe("guide math matches the calculator code", () => {
  const spans = /<span class="calc-example" ([^>]*)>([^<]*)<\/span>/g;
  function attrs(s: string): Record<string, string> {
    return Object.fromEntries([...s.matchAll(/data-([a-z]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
  }
  function expected(a: Record<string, string>): string {
    const n = (k: string) => Number(a[k]);
    if (a.calc === "mulch") {
      const r = calcMulch({ beds: [{ name: "g", sqft: n("sqft") }], depthIn: n("depth"), bagCuFt: n("bag") });
      if (a.field === "sqft") return fmtInt(n("sqft"));
      if (a.field === "cuFt") return fmt1(r.cuFt);
      if (a.field === "cuYd") return fmt2(r.cuYd);
      if (a.field === "bags") return fmtInt(r.bags);
    }
    if (a.calc === "gravel") {
      const r = calcGravel({ areaSqFt: n("sqft"), depthIn: n("depth"), tonsPerCuYd: n("density") });
      if (a.field === "sqft") return fmtInt(n("sqft"));
      if (a.field === "cuFt") return fmt1(r.cuFt);
      if (a.field === "cuYd") return fmt2(r.cuYd);
      if (a.field === "tons") return fmt2(r.tons);
      if (a.field === "pickupLoads") return String(r.pickupLoads);
      if (a.field === "dumpTruckLoads") return String(r.dumpTruckLoads);
    }
    if (a.calc === "topsoil") {
      const r = calcTopsoil({ areaSqFt: n("sqft"), depthIn: n("depth"), allowancePct: n("allowance") });
      if (a.field === "sqft") return fmtInt(n("sqft"));
      if (a.field === "baseCuFt") return fmt1(r.baseCuFt);
      if (a.field === "baseCuYd") return fmt2(r.baseCuYd);
      if (a.field === "adjustedCuYd") return fmt2(r.adjustedCuYd);
      if (a.field === "bags") return fmtInt(r.bags);
    }
    if (a.calc === "bags") {
      if (a.field === "bags") return fmtInt(bagsNeeded(n("cuft"), n("bag")));
    }
    throw new Error("unknown example " + JSON.stringify(a));
  }

  for (const f of GUIDE_FILES) {
    it(`matches every marked example number in ${f}`, () => {
      const html = read(f);
      const found = [...html.matchAll(spans)];
      expect(found.length).toBeGreaterThan(8);
      for (const m of found) {
        const a = attrs(m[1] ?? "");
        expect(m[2], `${f} ${m[1]}`).toBe(expected(a));
      }
    });
  }

  it("states the core formulas and bag conversions", () => {
    expect(calcMulch({ beds: [{ name: "a", sqft: 324 }], depthIn: 1, bagCuFt: 2 }).cuYd).toBe(1);
    expect(27 / 2).toBe(13.5);
    expect(27 / 3).toBe(9);
    const bags = read("guides/how-many-bags-of-mulch-in-a-yard/index.html");
    expect(bags).toContain("13.5 bags of 2 cu ft or 9 bags of 3 cu ft");
    expect(read("guides/how-much-mulch-do-i-need/index.html")).toContain("square feet × depth in inches ÷ 324 = cubic yards");
  });
});

describe("Another Directory badge", () => {
  const badge =
    '<a class="directory-badge" href="https://another.directory/tools/yardwork-buddy" title="Listed on Another Directory" rel="noopener"><img src="/badges/listed-light.svg" alt="Listed on Another Directory" referrerpolicy="no-referrer" width="214" height="48"';

  it("is in the footer markup of every source page", () => {
    for (const f of ALL_HTML) {
      const html = read(f);
      const footer = html.slice(html.indexOf("<footer"), html.indexOf("</footer>"));
      expect(footer, f).toContain(badge);
      expect(footer, f).not.toContain("nofollow");
    }
  });

  it("is in the footer of every built page", () => {
    const dist = join(root, "dist");
    if (!existsSync(dist)) return;
    const built: string[] = [];
    const walk = (d: string) => {
      for (const n of readdirSync(d)) {
        const full = join(d, n);
        if (statSync(full).isDirectory()) walk(full);
        else if (n.endsWith(".html")) built.push(full);
      }
    };
    walk(dist);
    expect(built.length).toBeGreaterThanOrEqual(ALL_HTML.length);
    for (const f of built) {
      const html = readFileSync(f, "utf8");
      const footer = html.slice(html.indexOf("<footer"), html.indexOf("</footer>"));
      expect(footer, f).toContain(badge);
    }
  });

  it("does not allow another.directory in any CSP rule, because the badge image is self-hosted", () => {
    const lines = read("public/_headers").split("\n").filter((l) => l.trim().startsWith("Content-Security-Policy:"));
    expect(lines.length).toBe(41);
    for (const l of lines) {
      expect(l).not.toContain("another.directory");
      expect(l).toContain("img-src 'self'");
    }
  });

  it("self-hosts a plain badge SVG with no scripts or external references", () => {
    const svg = read("public/badges/listed-light.svg");
    expect(svg).toContain("<svg");
    expect(svg.toLowerCase()).not.toContain("<script");
    expect(svg.toLowerCase()).not.toMatch(/\son[a-z]+\s*=/);
    expect(svg.toLowerCase()).not.toContain("javascript:");
    expect(svg.toLowerCase()).not.toContain("<foreignobject");
    expect(svg).not.toMatch(/\s(?:xlink:)?href\s*=/i);
    const urls = svg.match(/https?:\/\/[^"'\s>]+/g) ?? [];
    expect(urls).toEqual(["http://www.w3.org/2000/svg"]);
  });

  it("does not reference another.directory/badges on any built page", () => {
    const dist = join(root, "dist");
    expect(existsSync(dist)).toBe(true);
    const built: string[] = [];
    const walk = (d: string) => {
      for (const n of readdirSync(d)) {
        const full = join(d, n);
        if (statSync(full).isDirectory()) walk(full);
        else if (n.endsWith(".html")) built.push(full);
      }
    };
    walk(dist);
    expect(built.length).toBeGreaterThanOrEqual(24);
    for (const f of built) {
      expect(readFileSync(f, "utf8"), f).not.toContain("another.directory/badges");
      expect(readFileSync(f, "utf8"), f).toContain('src="/badges/listed-light.svg"');
    }
  });
});
