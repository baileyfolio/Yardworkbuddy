import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..");
const read = (rel: string) => readFileSync(join(root, rel), "utf8");
const flat = (s: string) => s.replace(/\s+/g, " ");

const OPERATOR = "YardWork Buddy is operated by BaileyFolio (Chris Bailey), Jacksonville, Florida.";
const EMAIL_OFF =
  '<!--email_off--><a href="mailto:privacy@yardworkbuddy.com">privacy@yardworkbuddy.com</a><!--/email_off-->';
const MAP_PAGES = [
  "index.html",
  "mulch-calculator/index.html",
  "gravel-calculator/index.html",
  "topsoil-calculator/index.html",
  "sod-calculator/index.html",
  "raised-bed-soil-calculator/index.html",
  "pro/index.html",
];

describe("legal compliance updates (December 29, 2026)", () => {
  it("names Link, LLC as merchant of record and updates refund wording in Terms section 6", () => {
    const t = flat(read("terms/index.html"));
    expect(t).toContain(
      "Pro subscriptions are sold through Link, LLC, Stripe's merchant of record, which processes payment, collects applicable sales tax, sends receipts and handles billing support. Link may issue refunds under its own refund policy, including within 60 days of purchase. You can also cancel at",
    );
    expect(t).toContain('href="https://link.com"');
    expect(t).toContain("No prorated refunds are given for partial billing periods, except as required by law or under Link's refund policy.");
    expect(t).not.toContain("Payments are processed by Stripe.");
  });

  it("matches the proration sentence in the /pro pre-checkout disclosure", () => {
    const pro = flat(read("pro/index.html"));
    expect(pro).toContain("No prorated refunds for partial periods except as required by law or under Link's refund policy.");
  });

  it("uses 'fees paid for the Service' in Terms section 8", () => {
    const t = flat(read("terms/index.html"));
    expect(t).toContain("THE GREATER OF THE FEES PAID FOR THE SERVICE IN THE 12 MONTHS BEFORE THE CLAIM OR $100");
    expect(t).not.toContain("FEES YOU PAID TO YARDWORK BUDDY");
  });

  it("adds the operator line to Terms and About only as the exact approved sentence", () => {
    for (const page of ["terms/index.html", "about/index.html"]) {
      expect(read(page), page).toContain("<p>" + OPERATOR + "</p>");
    }
  });

  it("adds eligibility, price notice, suspension, and Florida governing law to Terms", () => {
    const t = flat(read("terms/index.html"));
    expect(t).toContain("YardWork Buddy Pro is intended for users who are 18 or older and for business use.");
    expect(t).toContain("advance notice 7 to 30 days before the change applies to a renewal");
    expect(t).toContain("We may suspend or end Pro access for abuse, for violation of these terms, or for nonpayment.");
    expect(t).toContain("<h2>10. Governing law</h2>");
    expect(t).toContain("governed by the laws of the State of Florida");
    expect(t).toContain("<h2>11. Contact</h2>");
  });

  it("describes Link as merchant of record and independent controller in Privacy", () => {
    const p = flat(read("privacy/index.html"));
    expect(p).toContain("sold through Link, LLC, Stripe's merchant of record");
    expect(p).toContain("Link, LLC is an independent controller of the billing data it collects, such as your name, email address, and tax location");
    expect(p).toContain('href="https://link.com/privacy"');
    expect(p).toContain("We don't store names or email addresses on our servers.");
    expect(p).not.toContain("We do not collect names, email addresses, or account details");
    expect(p).toContain("Cloudflare rate limiting may briefly keep request counts based on IP address, only to prevent abuse.");
  });

  it("updates Last updated dates on Terms and Privacy", () => {
    expect(read("terms/index.html")).toContain("Last updated: December 29, 2026");
    expect(read("privacy/index.html")).toContain("Last updated: December 30, 2026");
  });

  it("wraps the contact email so it renders without JavaScript under Cloudflare email obfuscation", () => {
    for (const page of ["terms/index.html", "privacy/index.html", "about/index.html"]) {
      const html = read(page);
      expect(html, page).toContain(EMAIL_OFF);
      // Privacy also lists the contact email in the US state privacy rights section (Legal, ads batch).
      expect(html.split("mailto:").length - 1, page).toBe(page === "privacy/index.html" ? 2 : 1);
      expect(html.split(EMAIL_OFF).length - 1, page).toBe(html.split("mailto:").length - 1);
    }
    const dist = join(root, "dist");
    if (existsSync(dist)) {
      for (const page of ["terms/index.html", "privacy/index.html", "about/index.html"]) {
        expect(readFileSync(join(dist, page), "utf8"), "dist/" + page).toContain(EMAIL_OFF);
      }
    }
  });

  it("shows a subtle Esri address-search credit on every page with the search box", () => {
    for (const page of MAP_PAGES) {
      const html = read(page);
      expect(html, page).toContain('<p class="esri-credit">Address search powered by Esri</p>');
      const form = html.slice(html.indexOf('id="address-form"'), html.indexOf("</form>", html.indexOf('id="address-form"')));
      expect(form, page).toContain("esri-credit");
    }
    const css = read("src/styles/main.css");
    expect(css).toContain(".esri-credit");
    expect(css).toContain("pointer-events: none");
  });

  it("keeps the Esri imagery attribution visible and wrapping", () => {
    const css = read("src/styles/main.css");
    const block = css.slice(css.indexOf(".leaflet-control-attribution {"), css.indexOf("}", css.indexOf(".leaflet-control-attribution {")));
    expect(block).toContain("white-space: normal");
    expect(block).not.toContain("display: none");
    expect(read("index.html")).toContain('id="map-attribution"');
  });
});
