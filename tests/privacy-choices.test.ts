import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  applyGpcPreference,
  openPrivacyChoicesDialog,
  preparePrivacyChoicesHook,
  type AdsByGoogleQueue,
} from "../src/lib/ads";

const root = join(__dirname, "..");
const read = (rel: string) => readFileSync(join(root, rel), "utf8");
const flat = (rel: string) => read(rel).replace(/\s+/g, " ");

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

describe("Global Privacy Control", () => {
  it("requests non-personalized ads when GPC is true", () => {
    const win: { adsbygoogle?: AdsByGoogleQueue } = {};
    expect(applyGpcPreference({ globalPrivacyControl: true }, win)).toBe(true);
    expect(win.adsbygoogle?.requestNonPersonalizedAds).toBe(1);
  });

  it("keeps an existing adsbygoogle queue when setting the flag", () => {
    const queue: AdsByGoogleQueue = [];
    const win = { adsbygoogle: queue };
    applyGpcPreference({ globalPrivacyControl: true }, win);
    expect(win.adsbygoogle).toBe(queue);
    expect(queue.requestNonPersonalizedAds).toBe(1);
  });

  it("does nothing when GPC is false", () => {
    const win: { adsbygoogle?: AdsByGoogleQueue } = {};
    expect(applyGpcPreference({ globalPrivacyControl: false }, win)).toBe(false);
    expect(win.adsbygoogle).toBeUndefined();
  });

  it("does nothing when GPC is undefined or navigator is missing", () => {
    const win: { adsbygoogle?: AdsByGoogleQueue } = {};
    expect(applyGpcPreference({}, win)).toBe(false);
    expect(applyGpcPreference(undefined, win)).toBe(false);
    expect(win.adsbygoogle).toBeUndefined();
  });

  it("applies GPC before the AdSense script is injected, with no inline code", () => {
    const src = read("src/lib/ads.ts");
    const gpc = src.indexOf("applyGpcPreference(navigator, window)");
    const inject = src.indexOf("await injectAdSenseScript(doc)");
    expect(gpc).toBeGreaterThan(-1);
    expect(inject).toBeGreaterThan(gpc);
    expect(src).toContain("queue.requestNonPersonalizedAds = 1");
  });
});

describe("Your Privacy Choices", () => {
  it("adds the footer link right after Privacy Policy on all 11 pages", () => {
    for (const page of ALL_PAGES) {
      const html = read(page);
      const footer = html.slice(html.indexOf("<footer"));
      expect(footer, page).toContain(
        '<a href="/privacy/">Privacy Policy</a>\n          <a href="/privacy/#your-privacy-choices" data-privacy-choices>Your Privacy Choices</a>',
      );
      expect(html.match(/data-privacy-choices/g)?.length, page).toBe(1);
    }
  });

  it("has the #your-privacy-choices anchor on the privacy page", () => {
    const p = read("privacy/index.html");
    expect(p).toContain('<h2 id="your-privacy-choices">Your Privacy Choices</h2>');
    expect(p).toContain("Global Privacy Control");
  });

  it("overrides Google's default Do Not Sell link so a custom link can open the dialog", () => {
    const win: { googlefc?: { usstatesoptout?: { overrideDnsLink?: boolean } } } = {};
    preparePrivacyChoicesHook(win);
    expect(win.googlefc?.usstatesoptout?.overrideDnsLink).toBe(true);
  });

  it("opens Google's US state opt-out dialog when the API is present", () => {
    let opened = 0;
    const queue: unknown[] = [];
    const win = {
      googlefc: {
        callbackQueue: queue,
        usstatesoptout: {
          overrideDnsLink: true,
          openConfirmationDialog: () => {
            opened++;
          },
        },
      },
    };
    expect(openPrivacyChoicesDialog(win)).toBe(true);
    expect(queue.length).toBe(1);
    (queue[0] as () => void)();
    expect(opened).toBe(1);
  });

  it("falls back to the plain anchor when Google's script is not present", () => {
    expect(openPrivacyChoicesDialog({})).toBe(false);
    expect(openPrivacyChoicesDialog({ googlefc: {} })).toBe(false);
    expect(openPrivacyChoicesDialog({ googlefc: { usstatesoptout: { overrideDnsLink: true } } })).toBe(false);
  });

  it("wires the link from the external module on every page type", () => {
    expect(read("src/lib/ads.ts")).toContain("setupPrivacyChoices(doc)");
    expect(read("src/main.ts")).toContain("setupAds");
    expect(read("src/privacy.ts")).toContain("setupAds");
  });
});

describe("Legal privacy edits", () => {
  const p = flat("privacy/index.html");

  it("uses the exact Legal strings", () => {
    for (const s of [
      "<h2>Your US state privacy rights (California and other states)</h2>",
      "Residents of other states with consumer privacy laws (such as Colorado, Connecticut, Virginia, Texas, Oregon and others) have similar rights to access, delete, correct and opt out of targeted advertising.",
      "To opt out of sharing for cross-context behavioral advertising, use the Your Privacy Choices link in the footer, or turn on Global Privacy Control in your browser. When your browser sends Global Privacy Control, we ask Google to show only non-personalized ads, and Google applies restricted data processing in the states that require it.",
      'To make a request, email <!--email_off--><a href="mailto:privacy@yardworkbuddy.com">privacy@yardworkbuddy.com</a><!--/email_off-->. We may need to verify your request. If we deny it, you can appeal by replying to our response.',
      "We keep no user database. Cloudflare technical and rate-limit logs are kept only briefly, under Cloudflare's policies.",
    ]) {
      expect(p, s).toContain(s);
    }
    expect(p).not.toContain("You can opt out using the advertising controls listed above");
    expect(p).not.toContain("Your California privacy rights (CCPA/CPRA)");
  });

  it("orders the state privacy sentences as Legal asked", () => {
    const first = p.indexOf("for cross-context behavioral advertising. Residents of other states");
    const request = p.indexOf("To make a request, email");
    const nodisc = p.indexOf("We will not discriminate");
    const nodb = p.indexOf("We keep no user database.");
    expect(first).toBeGreaterThan(-1);
    expect(request).toBeGreaterThan(first);
    expect(nodisc).toBeGreaterThan(request);
    expect(nodb).toBeGreaterThan(nodisc);
  });

  it("names Esri ArcGIS World Imagery as the primary map imagery provider", () => {
    expect(p).toContain("primarily from Esri ArcGIS World Imagery (ArcGIS Location Platform)");
    expect(p).toContain("USGS) National Map is used only as a fallback");
    expect(p).not.toContain("from the imagery provider configured for this site");
  });
});
