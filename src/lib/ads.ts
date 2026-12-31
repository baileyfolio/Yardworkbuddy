/**
 * Google AdSense loader for YardWork Buddy.
 *
 * The AdSense script is never in the static HTML. This same-origin module decides at
 * runtime whether to load it, so:
 * - Pro subscribers never load the AdSense script at all (ad-free Pro).
 * - /pro (including the checkout success/cancel returns), /terms, /privacy and the 404
 *   page never load ads.
 * - Google can still verify the site through the google-adsense-account meta tag and
 *   /ads.txt, which are present on every page.
 *
 * Pro hint: a non-HttpOnly cookie "ywb_pro_ads" (value "free" or "pro") remembers the last
 * /api/pro/status result. A visitor whose hint says "pro" never even requests the script.
 * The hint is only a shortcut: when it says "free", the status endpoint is still checked
 * before the script is injected. The HttpOnly ywb_pro session cookie is never read here.
 */

export const ADSENSE_CLIENT = "ca-pub-8932998206979080";
export const ADSENSE_SCRIPT_SRC =
  "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=" + ADSENSE_CLIENT;

export const PRO_HINT_COOKIE = "ywb_pro_ads";
/** Hint lifetime: 30 days. Status is re-checked on every eligible page view anyway. */
export const PRO_HINT_MAX_AGE = 60 * 60 * 24 * 30;

/** Pages that may show ads. Everything else (including /pro, /terms, /privacy, 404) never does. */
export const AD_ELIGIBLE_PATHS: readonly string[] = [
  "/",
  "/mulch-calculator",
  "/gravel-calculator",
  "/topsoil-calculator",
  "/sod-calculator",
  "/raised-bed-soil-calculator",
  "/pea-gravel-calculator",
  "/river-rock-calculator",
  "/decomposed-granite-calculator",
  "/driveway-gravel-calculator",
  "/pine-straw-calculator",
  "/compost-calculator",
  "/fill-dirt-calculator",
  "/about",
  "/guides/how-much-mulch-do-i-need",
  "/guides/how-much-gravel-do-i-need",
  "/guides/how-many-bags-of-mulch-in-a-yard",
  "/guides/cubic-yards-of-gravel-calculator",
  "/guides/how-much-topsoil-do-i-need",
];

/** Query parameters that mark a checkout return; never show ads on those views. */
const CHECKOUT_RETURN_PARAMS = ["success", "canceled", "session_id"];

export type ProHint = "free" | "pro" | null;

export interface StatusResult {
  /** HTTP status, or 0 when the request failed (offline, functions not running). */
  status: number;
  data: Record<string, unknown>;
}

/** Normalize a path: drop trailing slashes and "index.html". */
export function normalizePath(path: string): string {
  let p = path.replace(/index\.html$/i, "");
  p = p.replace(/\/+$/, "");
  return p === "" ? "/" : p;
}

export function isCheckoutReturn(search: string): boolean {
  const params = new URLSearchParams(search);
  return CHECKOUT_RETURN_PARAMS.some((k) => params.has(k));
}

/** True only on pages allowed to show ads, and never on a checkout return view. */
export function isAdEligiblePage(path: string, search = ""): boolean {
  if (isCheckoutReturn(search)) return false;
  return AD_ELIGIBLE_PATHS.includes(normalizePath(path));
}

export function readProHint(cookieString: string): ProHint {
  for (const part of cookieString.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() !== PRO_HINT_COOKIE) continue;
    const value = part.slice(idx + 1).trim();
    return value === "pro" || value === "free" ? value : null;
  }
  return null;
}

export function proHintCookie(hint: "free" | "pro", secure: boolean): string {
  return `${PRO_HINT_COOKIE}=${hint}; Path=/; Max-Age=${PRO_HINT_MAX_AGE}; SameSite=Lax${secure ? "; Secure" : ""}`;
}

/**
 * Interpret a /api/pro/status response.
 * - "pro": active subscriber.
 * - "free": definitively not an active subscriber.
 * - "unknown": could not tell (network error, 403 host check, 5xx, status_unavailable).
 *   Unknown never loads ads, so a Pro subscriber is not shown ads when status is down.
 */
export function interpretStatus(result: StatusResult): "pro" | "free" | "unknown" {
  if (result.status !== 200) return "unknown";
  if (result.data.active === true) return "pro";
  if (result.data.active === false && result.data.error === undefined) return "free";
  return "unknown";
}

export interface AdsDeps {
  path: string;
  search: string;
  cookie: string;
  fetchStatus: () => Promise<StatusResult>;
  writeCookie: (cookie: string) => void;
  secureCookies: boolean;
  /** Reveal reserved containers and inject the AdSense script, then request each unit. */
  loadAds: () => void;
  /** Hide every ad container (Pro visitor or ads not loaded). */
  hideAds: () => void;
}

export type AdsOutcome = "ineligible" | "pro" | "free" | "unknown";

export async function runAds(deps: AdsDeps): Promise<AdsOutcome> {
  if (!isAdEligiblePage(deps.path, deps.search)) {
    deps.hideAds();
    return "ineligible";
  }

  let status: "pro" | "free" | "unknown";
  try {
    status = interpretStatus(await deps.fetchStatus());
  } catch {
    status = "unknown";
  }

  if (status === "pro") {
    deps.writeCookie(proHintCookie("pro", deps.secureCookies));
    deps.hideAds();
    return "pro";
  }
  if (status === "free") {
    deps.writeCookie(proHintCookie("free", deps.secureCookies));
    // A stale "pro" hint is corrected above; load ads for free visitors.
    deps.loadAds();
    return "free";
  }
  // Unknown (status unavailable): never load ads this view, so a Pro subscriber is not shown ads.
  deps.hideAds();
  return "unknown";
}

/**
 * Fast path used before the status request resolves: if the hint says Pro, make sure
 * containers stay hidden. Containers are hidden by default in CSS anyway.
 */
export function hintSkipsAds(cookieString: string): boolean {
  return readProHint(cookieString) === "pro";
}

// ---------- Browser wiring ----------

async function fetchStatus(): Promise<StatusResult> {
  try {
    const res = await fetch("/api/pro/status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      cache: "no-store",
      body: "{}",
    });
    let data: Record<string, unknown> = {};
    try {
      const parsed = (await res.json()) as unknown;
      if (typeof parsed === "object" && parsed !== null) data = parsed as Record<string, unknown>;
    } catch {
      /* non-JSON response */
    }
    return { status: res.status, data };
  } catch {
    return { status: 0, data: {} };
  }
}

/** adsbygoogle queue; also carries AdSense privacy flags such as requestNonPersonalizedAds. */
export type AdsByGoogleQueue = Record<string, unknown>[] & { requestNonPersonalizedAds?: number };

interface GoogleFc {
  callbackQueue?: unknown[];
  usstatesoptout?: {
    overrideDnsLink?: boolean;
    openConfirmationDialog?: (callback: (userOptedOut: boolean) => void) => void;
  };
}

declare global {
  interface Window {
    adsbygoogle?: AdsByGoogleQueue;
    googlefc?: GoogleFc;
  }
  interface Navigator {
    globalPrivacyControl?: boolean;
  }
}

/**
 * Global Privacy Control: when the browser sends GPC (navigator.globalPrivacyControl === true),
 * ask AdSense for non-personalized ads only. Must run before the AdSense script is injected.
 * Returns true when the flag was set.
 */
export function applyGpcPreference(
  nav: { globalPrivacyControl?: boolean } | undefined,
  win: { adsbygoogle?: AdsByGoogleQueue },
): boolean {
  if (!nav || nav.globalPrivacyControl !== true) return false;
  const queue: AdsByGoogleQueue = win.adsbygoogle || [];
  queue.requestNonPersonalizedAds = 1;
  win.adsbygoogle = queue;
  return true;
}

/**
 * "Your Privacy Choices" footer link.
 *
 * The link is a plain anchor to /privacy/#your-privacy-choices, so it works for Pro visitors,
 * on pages without ads, and with JavaScript off. When Google's Privacy & messaging script is
 * on the page (free visitors on ad pages, once the US state regulations message is published),
 * a click opens Google's US state opt-out confirmation dialog instead, via
 * googlefc.usstatesoptout.openConfirmationDialog(). That dialog is only available when the
 * default Do Not Sell or Share link is overridden, so overrideDnsLink is set up front.
 */
export function preparePrivacyChoicesHook(win: { googlefc?: GoogleFc }): void {
  const fc: GoogleFc = win.googlefc || {};
  fc.usstatesoptout = fc.usstatesoptout || {};
  fc.usstatesoptout.overrideDnsLink = true;
  win.googlefc = fc;
}

export function openPrivacyChoicesDialog(win: { googlefc?: GoogleFc }): boolean {
  const fc = win.googlefc;
  const us = fc?.usstatesoptout;
  if (!fc || !us || us.overrideDnsLink !== true || typeof us.openConfirmationDialog !== "function") return false;
  const open = us.openConfirmationDialog.bind(us);
  const queue = fc.callbackQueue || [];
  fc.callbackQueue = queue;
  queue.push(() => open(() => undefined));
  return true;
}

export function setupPrivacyChoices(doc: Document = document, win: Window = window): void {
  preparePrivacyChoicesHook(win);
  for (const link of Array.from(doc.querySelectorAll<HTMLAnchorElement>("a[data-privacy-choices]"))) {
    link.addEventListener("click", (event) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (openPrivacyChoicesDialog(win)) event.preventDefault();
    });
  }
}

function adContainers(doc: Document): HTMLElement[] {
  return Array.from(doc.querySelectorAll<HTMLElement>(".ad-slot[data-ad-unit]"));
}

function hideAllAds(doc: Document): void {
  doc.body.classList.remove("ads-enabled");
  for (const c of adContainers(doc)) c.hidden = true;
}

function injectAdSenseScript(doc: Document): Promise<void> {
  return new Promise((resolve) => {
    if (doc.querySelector(`script[src^="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"]`)) {
      resolve();
      return;
    }
    const script = doc.createElement("script");
    script.async = true;
    script.src = ADSENSE_SCRIPT_SRC;
    script.crossOrigin = "anonymous";
    script.addEventListener("load", () => resolve());
    script.addEventListener("error", () => resolve());
    doc.head.appendChild(script);
  });
}

/** Collapse containers whose unit AdSense reports as unfilled, so no empty boxes remain. */
function watchUnfilled(container: HTMLElement, ins: HTMLElement): void {
  const check = (): void => {
    if (ins.getAttribute("data-ad-status") === "unfilled") container.classList.add("ad-unfilled");
  };
  check();
  if (typeof MutationObserver !== "undefined") {
    new MutationObserver(check).observe(ins, { attributes: true, attributeFilter: ["data-ad-status"] });
  }
}

async function loadAdsInBrowser(doc: Document): Promise<void> {
  const containers = adContainers(doc);
  if (containers.length === 0) return;
  doc.body.classList.add("ads-enabled");
  for (const c of containers) c.hidden = false;
  // Honor Global Privacy Control before any AdSense code runs.
  applyGpcPreference(navigator, window);
  await injectAdSenseScript(doc);
  for (const c of containers) {
    const ins = c.querySelector<HTMLElement>("ins.adsbygoogle");
    if (!ins || ins.getAttribute("data-adsbygoogle-status")) continue;
    try {
      (window.adsbygoogle = window.adsbygoogle || []).push({});
      watchUnfilled(c, ins);
    } catch {
      c.classList.add("ad-unfilled");
    }
  }
}

export function setupAds(doc: Document = document): Promise<AdsOutcome> {
  setupPrivacyChoices(doc);
  if (adContainers(doc).length === 0 && !isAdEligiblePage(window.location.pathname, window.location.search)) {
    return Promise.resolve("ineligible");
  }
  return runAds({
    path: window.location.pathname,
    search: window.location.search,
    cookie: doc.cookie,
    fetchStatus,
    writeCookie: (cookie) => {
      doc.cookie = cookie;
    },
    secureCookies: window.location.protocol === "https:",
    loadAds: () => void loadAdsInBrowser(doc),
    hideAds: () => hideAllAds(doc),
  });
}

/** Record the Pro hint from the Pro page after activate / restore / status. */
export function rememberProHint(active: boolean, doc: Document = document): void {
  try {
    doc.cookie = proHintCookie(active ? "pro" : "free", window.location.protocol === "https:");
  } catch {
    /* cookies may be blocked; the ads module still checks /api/pro/status */
  }
}
