/**
 * Header "Pro" link support and the dismissible Pro benefits strip.
 *
 * The strip is hidden in the HTML and revealed here only when it is allowed, so it
 * never flashes and never stacks with the welcome banner.
 */

export const PRO_STRIP_DISMISSED_KEY = "ywb-pro-strip-dismissed";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface ProStripState {
  /** location.pathname */
  path: string;
  /** True when the welcome banner exists and is currently shown. */
  welcomeVisible: boolean;
  /** True when the visitor dismissed the Pro strip before. */
  dismissed: boolean;
  /** True when the page shows the "For contractors" Pro card, which replaces the strip. */
  hasProCard?: boolean;
}

/** Normalize a path: drop trailing slashes and "index.html". */
export function normalizePath(path: string): string {
  let p = path.replace(/index\.html$/i, "");
  p = p.replace(/\/+$/, "");
  return p === "" ? "/" : p;
}

export function isProPage(path: string): boolean {
  return normalizePath(path) === "/pro";
}

/** Show the strip only off /pro, when not dismissed, and when the welcome banner is not visible. */
export function shouldShowProStrip(state: ProStripState): boolean {
  if (isProPage(state.path)) return false;
  if (state.dismissed) return false;
  if (state.welcomeVisible) return false;
  if (state.hasProCard) return false;
  return true;
}

export function readDismissed(storage: StorageLike | null): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(PRO_STRIP_DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeDismissed(storage: StorageLike | null): void {
  if (!storage) return;
  try {
    storage.setItem(PRO_STRIP_DISMISSED_KEY, "1");
  } catch {
    /* storage may be blocked; dismissal still hides the strip for this page view */
  }
}

function safeLocalStorage(): StorageLike | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function setupProStrip(doc: Document = document): void {
  const strip = doc.querySelector<HTMLElement>("#pro-strip");
  if (!strip) return;
  const dismiss = strip.querySelector<HTMLButtonElement>("#pro-strip-dismiss");
  const welcome = doc.querySelector<HTMLElement>("#welcome-banner");
  const storage = safeLocalStorage();

  const refresh = (): void => {
    strip.hidden = !shouldShowProStrip({
      path: window.location.pathname,
      welcomeVisible: welcome !== null && !welcome.hidden,
      dismissed: readDismissed(storage),
      // Pages with the Pro card (home and calculator pages) never show the strip too.
      hasProCard: doc.querySelector("#pro-card") !== null,
    });
  };

  refresh();

  // When the welcome banner is dismissed, the Pro strip may take its place.
  doc.querySelector<HTMLButtonElement>("#welcome-dismiss")?.addEventListener("click", () => {
    // The welcome handler runs first and sets hidden; refresh on the next microtask as well.
    refresh();
    queueMicrotask(refresh);
  });

  dismiss?.addEventListener("click", () => {
    writeDismissed(storage);
    strip.hidden = true;
  });
}
