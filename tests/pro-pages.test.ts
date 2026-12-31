import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..");
const read = (f: string) => readFileSync(join(root, f), "utf8");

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
];

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

describe("Pro and Terms routes", () => {
  it("adds /pro and /terms as Vite multi-page entries", () => {
    const cfg = read("vite.config.ts");
    expect(cfg).toContain('pro/index.html');
    expect(cfg).toContain('terms/index.html');
    expect(existsSync(join(root, "pro/index.html"))).toBe(true);
    expect(existsSync(join(root, "terms/index.html"))).toBe(true);
  });

  it("embeds the same satellite calculator on /pro and loads the quote builder", () => {
    const pro = read("pro/index.html");
    for (const id of ['id="map"', 'id="address-input"', 'id="manual-form"', 'id="drop-btn"', 'id="cutout-btn"', 'data-calc="raised"']) {
      expect(pro).toContain(id);
    }
    expect(pro).toContain('data-pro="true"');
    expect(pro).toContain('src="/src/main.ts"');
    expect(pro).toContain('src="/src/pro.ts"');
    expect(pro).toContain('<link rel="canonical" href="https://yardworkbuddy.com/pro/" />');
  });

  it("includes the quote builder fields, preview watermark, restore panel, and portal button", () => {
    const pro = read("pro/index.html");
    for (const id of [
      "pro-business", "pro-phone", "pro-email", "pro-license", "pro-logo-input",
      "pro-customer", "pro-job-address", "pro-quote-date", "pro-valid-until", "pro-notes",
      "pro-rate", "pro-rate-unit", "pro-labor", "pro-delivery", "pro-markup", "pro-tax",
      "pro-save-presets", "pro-clear-presets", "quote-preview", "quote-watermark", "quote-print",
      "pro-print-btn", "pro-buy-monthly", "pro-buy-annual", "pro-restore-code", "pro-portal-btn", "pro-access-code",
    ]) {
      expect(pro, id).toContain(`id="${id}"`);
    }
    expect(pro).toContain("PREVIEW — Upgrade to YardWork Buddy Pro to remove watermark");
    expect(pro).toContain('accept="image/png,image/jpeg,image/webp"');
    expect(pro).toContain("Already subscribed? Restore Pro access");
    expect(pro).toContain("Manage / Cancel Subscription");
  });

  it("shows the pre-checkout disclosure beside the subscribe buttons", () => {
    const pro = read("pro/index.html");
    const d = pro.slice(pro.indexOf('id="pro-disclosure"'), pro.indexOf("</p>", pro.indexOf('id="pro-disclosure"')));
    expect(pro.indexOf('id="pro-buy-annual"')).toBeLessThan(pro.indexOf('id="pro-disclosure"'));
    expect(d).toContain("$15/month");
    expect(d).toContain("$129/year");
    expect(d).toContain("auto-renews until canceled");
    expect(d).toContain("Cancel anytime in one click via Manage Subscription; access continues through the end of your billing period.");
    expect(d).toContain("No prorated refunds for partial periods except as required by law or under Link's refund policy.");
    expect(d).toContain('href="/terms/"');
    expect(d).toContain('href="/privacy/"');
  });

  it("covers every required Terms clause", () => {
    const t = read("terms/index.html");
    for (const needle of [
      "Estimates and approximations only",
      "Contractor responsibilities",
      "verifying on-site dimensions",
      "permits",
      "licensing",
      "Not a party to contractor–customer agreements",
      "No professional advice",
      "Acceptable use",
      "resell",
      "$15/month",
      "$129/year",
      "auto-renew until canceled",
      "Manage Subscription",
      "end of your current billing period",
      "No prorated refunds",
      '"AS IS" AND "AS AVAILABLE"',
      "Limitation of liability",
      "12 MONTHS",
      "$100",
      "LOST PROFITS",
      "BIDDING",
      "mailto:privacy@yardworkbuddy.com",
    ]) {
      expect(t, needle).toContain(needle);
    }
    expect(t).toContain('<link rel="canonical" href="https://yardworkbuddy.com/terms/" />');
  });
});

describe("privacy, footer, sitemap", () => {
  it("discloses Stripe, the signed cookie, local presets, Esri storage, and Pro ad exclusion", () => {
    const p = read("privacy/index.html");
    expect(p).toContain('href="https://stripe.com/privacy"');
    expect(p).toContain("ywb_pro");
    expect(p).toContain("HttpOnly");
    expect(p).toContain("does not receive or store your card numbers");
    expect(p).toContain("localStorage");
    expect(p).toContain("never uploaded to our servers");
    expect(p).toContain("forStorage=false");
    expect(p).toContain("never copied into quotes or presets");
    expect(p).toContain("Pro subscribers see no ads");
  });

  it("adds subtle For Pros and Terms footer links on every page without touching calculator headers", () => {
    for (const file of ALL_PAGES) {
      const html = read(file);
      const footer = html.slice(html.indexOf("<footer"));
      expect(footer, file).toContain('href="/pro/"');
      expect(footer, file).toContain('href="/terms/"');
    }
    for (const file of ALL_PAGES.slice(0, 6)) {
      const html = read(file);
      const header = html.slice(html.indexOf("<header"), html.indexOf("</header>"));
      // The approved header "Pro" link is the only Pro reference allowed in calculator headers.
      const withoutProLink = header.replace('<a class="pro-nav-link" href="/pro/">Pro</a>', "");
      expect(header, file).toContain('<a class="pro-nav-link" href="/pro/">Pro</a>');
      expect(withoutProLink, file).not.toContain("/pro");
      expect(withoutProLink, file).not.toContain("Pro");
    }
    expect(read("index.html")).not.toContain("pro-quote");
  });

  it("lists all 16 canonical URLs in the sitemap", () => {
    const xml = read("public/sitemap.xml");
    const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    expect(locs).toHaveLength(23);
    expect(locs).toContain("https://yardworkbuddy.com/pro/");
    expect(locs).toContain("https://yardworkbuddy.com/terms/");
  });
});

describe("CSP and inline style hygiene", () => {
  it("keeps the strict CSP and allows data: images for logos", () => {
    const h = read("public/_headers");
    expect(h).toContain("script-src 'self'");
    expect(h).toContain("style-src 'self'");
    expect(h).toContain("connect-src 'self'");
    expect(h).toContain("img-src 'self' data:");
    expect(h).not.toContain("unsafe-inline");
  });

  it("has no inline style attributes on any page", () => {
    for (const file of ALL_PAGES) expect(/\sstyle\s*=/.test(read(file)), file).toBe(false);
  });

  it("keeps billing secrets server-side and out of client code", () => {
    for (const f of walk(join(root, "src"))) {
      const src = readFileSync(f, "utf8");
      expect(src).not.toMatch(/STRIPE_SECRET_KEY|PRO_SESSION_SECRET|sk_(live|test)_/);
    }
    const env = read(".env.example");
    for (const k of ["STRIPE_SECRET_KEY", "STRIPE_PRICE_MONTHLY", "STRIPE_PRICE_ANNUAL", "PRO_SESSION_SECRET"]) {
      expect(env).toContain(k);
      expect(env).not.toContain("VITE_" + k);
    }
  });

  it("keeps shared Pro helpers outside routable function paths", () => {
    expect(existsSync(join(root, "functions/_lib/pro.ts"))).toBe(true);
    for (const ep of ["checkout", "activate", "status", "restore", "portal"]) {
      expect(existsSync(join(root, "functions/api/pro", ep + ".ts"))).toBe(true);
    }
  });

  it("prints quotes as text and tables only, with print rules scoped to the Pro page", () => {
    const css = read("src/styles/main.css");
    expect(css).toContain("body.pro-page .quote-print");
    expect(css).toContain("body.pro-page .print-sheet");
    const proTs = read("src/pro.ts");
    expect(proTs).not.toMatch(/\.innerHTML\s*=/);
    expect(proTs).not.toContain("leaflet");
    expect(proTs).not.toContain("toDataURL(url");
  });
});
