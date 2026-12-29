/**
 * Optional guided tour. Never auto-starts: it opens only when a [data-tour-start]
 * button is clicked. External module only (no inline code), no third-party library.
 *
 * - Home and calculator pages: 5 steps.
 * - /pro: 3 steps for building a quote.
 * - Completion or skip is remembered in localStorage ("ywb_tour_done"); the buttons
 *   still work on demand afterwards.
 */

export const TOUR_DONE_KEY = "ywb_tour_done";

export interface TourStep {
  title: string;
  body: string;
  /** CSS selectors tried in order; the first visible target is highlighted. */
  targets: string[];
}

export const MAIN_TOUR_STEPS: readonly TourStep[] = [
  {
    title: "Pick a calculator",
    body: "Choose mulch, gravel, topsoil, sod, or raised bed soil. Each calculator uses the same measured areas.",
    targets: [".pill-nav"],
  },
  {
    title: "Measure your area",
    body: "Trace beds or lawns on the satellite map, or switch to Enter Dimensions Manually to type sizes.",
    targets: ["#map-shell", "#satellite", ".mode-switch"],
  },
  {
    title: "Read your results",
    body: "See square footage plus cubic yards, bags, tons, rolls, or pallets for the material you picked.",
    targets: [".result-card"],
  },
  {
    title: "Print or share",
    body: "Print a shopping list or copy a share link. Your areas and settings stay in your browser.",
    targets: [".result-card .action-row", "#print-btn"],
  },
  {
    title: "Go Pro",
    body: "Contractors can make branded printable quotes with a logo, pricing, tax, and markup, ad-free, from $15/mo.",
    targets: ["#pro-card", ".pro-nav-link"],
  },
];

export const PRO_TOUR_STEPS: readonly TourStep[] = [
  {
    title: "Add your logo and company details",
    body: "Enter your company name and contact details, and upload a logo for branded quotes.",
    targets: ['[aria-labelledby="pro-company-title"]', "#pro-company-title"],
  },
  {
    title: "Set pricing, tax, and markup",
    body: "Add your material rates, labor, markup, and tax so each quote totals correctly.",
    targets: ['[aria-labelledby="pro-pricing-title"]', "#pro-pricing-title"],
  },
  {
    title: "Print the quote",
    body: "Preview the quote, then print or save it as a PDF for your customer.",
    targets: ["#pro-print-btn", "#pro-preview-title"],
  },
];

export function stepsForPath(path: string): readonly TourStep[] {
  const p = path.replace(/index\.html$/i, "").replace(/\/+$/, "") || "/";
  return p === "/pro" ? PRO_TOUR_STEPS : MAIN_TOUR_STEPS;
}

export interface TourStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function markTourDone(storage: TourStorage | null): void {
  if (!storage) return;
  try {
    storage.setItem(TOUR_DONE_KEY, "1");
  } catch {
    /* storage may be blocked */
  }
}

export function isTourDone(storage: TourStorage | null): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(TOUR_DONE_KEY) === "1";
  } catch {
    return false;
  }
}

/** Pure step navigation helpers (tested without a DOM). */
export function nextIndex(index: number, total: number): number | "done" {
  return index >= total - 1 ? "done" : index + 1;
}

export function prevIndex(index: number): number {
  return Math.max(0, index - 1);
}

function safeStorage(): TourStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function isVisible(el: Element | null): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  if (el.hidden || el.closest("[hidden]")) return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function findTarget(step: TourStep, doc: Document): HTMLElement | null {
  for (const sel of step.targets) {
    const el = doc.querySelector(sel);
    if (isVisible(el)) return el;
  }
  return null;
}

const FOCUSABLE = 'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

export function setupTour(doc: Document = document): void {
  const triggers = Array.from(doc.querySelectorAll<HTMLElement>("[data-tour-start]"));
  if (triggers.length === 0) return;
  const steps = stepsForPath(window.location.pathname);
  const storage = safeStorage();

  let index = 0;
  let opener: HTMLElement | null = null;
  let dialog: HTMLElement | null = null;
  let ring: HTMLElement | null = null;

  const reducedMotion = (): boolean =>
    typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function build(): void {
    ring = doc.createElement("div");
    ring.className = "tour-ring";
    ring.setAttribute("aria-hidden", "true");
    ring.hidden = true;

    dialog = doc.createElement("div");
    dialog.className = "tour-dialog";
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-labelledby", "tour-title");
    dialog.setAttribute("aria-describedby", "tour-body");
    dialog.tabIndex = -1;
    dialog.hidden = true;

    const progress = doc.createElement("p");
    progress.className = "tour-progress";
    progress.id = "tour-progress";
    progress.setAttribute("aria-live", "polite");

    const title = doc.createElement("h2");
    title.className = "tour-title";
    title.id = "tour-title";

    const body = doc.createElement("p");
    body.className = "tour-body";
    body.id = "tour-body";

    const actions = doc.createElement("div");
    actions.className = "tour-actions";
    const skip = doc.createElement("button");
    skip.type = "button";
    skip.className = "btn btn-ghost btn-small tour-skip";
    skip.textContent = "Skip";
    const back = doc.createElement("button");
    back.type = "button";
    back.className = "btn btn-secondary btn-small tour-back";
    back.textContent = "Back";
    const next = doc.createElement("button");
    next.type = "button";
    next.className = "btn btn-primary btn-small tour-next";
    next.textContent = "Next";
    actions.append(skip, back, next);

    dialog.append(progress, title, body, actions);
    doc.body.append(ring, dialog);

    skip.addEventListener("click", () => close(true));
    back.addEventListener("click", () => go(prevIndex(index)));
    next.addEventListener("click", () => {
      const n = nextIndex(index, steps.length);
      if (n === "done") close(true);
      else go(n);
    });
    dialog.addEventListener("keydown", onKeydown);
    window.addEventListener("resize", () => {
      if (dialog && !dialog.hidden) position();
    });
    window.addEventListener("scroll", () => {
      if (dialog && !dialog.hidden) position();
    }, { passive: true });
  }

  function onKeydown(event: KeyboardEvent): void {
    if (!dialog) return;
    if (event.key === "Escape") {
      event.preventDefault();
      close(true);
      return;
    }
    if (event.key !== "Tab") return;
    const items = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => !el.hidden);
    if (items.length === 0) {
      event.preventDefault();
      dialog.focus();
      return;
    }
    const first = items[0]!;
    const last = items[items.length - 1]!;
    const active = doc.activeElement;
    if (event.shiftKey && (active === first || active === dialog)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function positionRing(): void {
    if (!ring) return;
    const step = steps[index]!;
    const target = findTarget(step, doc);
    if (!target) {
      ring.hidden = true;
      return;
    }
    const r = target.getBoundingClientRect();
    ring.hidden = false;
    ring.style.top = `${Math.round(r.top - 6)}px`;
    ring.style.left = `${Math.round(r.left - 6)}px`;
    ring.style.width = `${Math.round(r.width + 12)}px`;
    ring.style.height = `${Math.round(r.height + 12)}px`;
  }

  function position(): void {
    if (!dialog) return;
    positionRing();
    const mobile = window.innerWidth <= 640;
    dialog.classList.toggle("tour-dialog-sheet", mobile);
    if (mobile) {
      dialog.style.top = "";
      dialog.style.left = "";
      return;
    }
    const step = steps[index]!;
    const target = findTarget(step, doc);
    const dw = dialog.offsetWidth;
    const dh = dialog.offsetHeight;
    let top = Math.round((window.innerHeight - dh) / 2);
    let left = Math.round((window.innerWidth - dw) / 2);
    if (target) {
      const r = target.getBoundingClientRect();
      const below = r.bottom + 14;
      const above = r.top - dh - 14;
      if (below + dh <= window.innerHeight - 8) top = Math.round(below);
      else if (above >= 8) top = Math.round(above);
      left = Math.round(Math.min(Math.max(8, r.left), window.innerWidth - dw - 8));
    }
    dialog.style.top = `${Math.min(Math.max(8, top), Math.max(8, window.innerHeight - dh - 8))}px`;
    dialog.style.left = `${Math.max(8, left)}px`;
  }

  function go(i: number): void {
    if (!dialog) return;
    index = i;
    const step = steps[index]!;
    dialog.querySelector("#tour-progress")!.textContent = `Step ${index + 1} of ${steps.length}`;
    dialog.querySelector("#tour-title")!.textContent = step.title;
    dialog.querySelector("#tour-body")!.textContent = step.body;
    const back = dialog.querySelector<HTMLButtonElement>(".tour-back")!;
    back.disabled = index === 0;
    dialog.querySelector<HTMLButtonElement>(".tour-next")!.textContent = index === steps.length - 1 ? "Done" : "Next";
    const target = findTarget(step, doc);
    if (target) target.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "center" });
    // Position after scrolling settles a little.
    position();
    window.setTimeout(position, reducedMotion() ? 0 : 350);
    dialog.querySelector<HTMLButtonElement>(".tour-next")!.focus();
  }

  function open(trigger: HTMLElement): void {
    if (!dialog) build();
    if (!dialog || !ring) return;
    opener = trigger;
    dialog.hidden = false;
    doc.body.classList.add("tour-open");
    go(0);
  }

  function close(done: boolean): void {
    if (!dialog || dialog.hidden) return;
    dialog.hidden = true;
    if (ring) ring.hidden = true;
    doc.body.classList.remove("tour-open");
    if (done) markTourDone(storage);
    if (opener && doc.contains(opener) && isVisible(opener)) opener.focus();
    else doc.querySelector<HTMLElement>("[data-tour-start]")?.focus();
    opener = null;
  }

  for (const t of triggers) {
    t.addEventListener("click", () => open(t));
  }
}
