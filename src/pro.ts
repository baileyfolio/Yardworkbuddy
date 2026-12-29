/**
 * YardWork Buddy Pro — contractor quote builder UI (/pro only).
 *
 * - Quote math lives in lib/quote.ts.
 * - Presets (company profile, raster logo, default rates) live in localStorage only.
 * - Customer/job details, including the typed job address, stay in memory for this page view.
 *   Address lookup results and coordinates are never read or stored here.
 * - All DOM is built with textContent / validated <img> sources; no innerHTML.
 */
import {
  RATE_UNIT_LABELS,
  RATE_UNITS_BY_CALC,
  WATERMARK_TEXT,
  addDaysIso,
  alignRateUnit,
  checkLogoFileMeta,
  cleanText,
  clearPresets,
  computeQuote,
  decodeDataUrlBytes,
  fitLogoSize,
  formatIsoDate,
  formatMoney,
  isLogoDimensionSafe,
  isSafeLogoDataUrl,
  isStripeCheckoutUrl,
  isStripePortalUrl,
  loadPresets,
  looksLikeRestoreCode,
  mimeForKind,
  quoteFooter,
  quoteLines,
  savePresets,
  sniffRaster,
  toIsoDate,
  type LaborMode,
  type ProPresets,
  type QuoteTotals,
  type RateUnit,
  type StorageLike,
} from "./lib/quote";
import { subscribeSnapshot, type CalcSnapshot } from "./lib/calcSnapshot";
import { rememberProHint } from "./lib/ads";
import { el, clear } from "./lib/dom";

function $<T extends HTMLElement = HTMLElement>(sel: string): T {
  const node = document.querySelector<T>(sel);
  if (!node) throw new Error(`Missing element ${sel}`);
  return node;
}

const MATERIAL_NAMES: Record<string, string> = {
  mulch: "Mulch",
  gravel: "Gravel",
  topsoil: "Topsoil",
  sod: "Sod",
  raised: "Raised bed soil",
};

let snapshot: CalcSnapshot | null = null;
let logoDataUrl = "";
let proActive = false;
let rateUnit: RateUnit = "cuyd";
let lastTotals: QuoteTotals | null = null;

const inputs = {
  business: $<HTMLInputElement>("#pro-business"),
  phone: $<HTMLInputElement>("#pro-phone"),
  email: $<HTMLInputElement>("#pro-email"),
  license: $<HTMLInputElement>("#pro-license"),
  customer: $<HTMLInputElement>("#pro-customer"),
  jobAddress: $<HTMLInputElement>("#pro-job-address"),
  quoteDate: $<HTMLInputElement>("#pro-quote-date"),
  validUntil: $<HTMLInputElement>("#pro-valid-until"),
  notes: $<HTMLTextAreaElement>("#pro-notes"),
  rate: $<HTMLInputElement>("#pro-rate"),
  rateUnit: $<HTMLSelectElement>("#pro-rate-unit"),
  labor: $<HTMLInputElement>("#pro-labor"),
  delivery: $<HTMLInputElement>("#pro-delivery"),
  markup: $<HTMLInputElement>("#pro-markup"),
  tax: $<HTMLInputElement>("#pro-tax"),
};

function storage(): StorageLike | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function num(input: HTMLInputElement): number {
  const v = Number.parseFloat(input.value);
  return Number.isFinite(v) ? v : 0;
}

function laborMode(): LaborMode {
  return document.querySelector<HTMLInputElement>('input[name="pro-labor-mode"]:checked')?.value === "sqft" ? "sqft" : "flat";
}

// ---------- Rate units ----------

function syncRateUnits(): void {
  const calc = snapshot?.calc ?? "mulch";
  const units = RATE_UNITS_BY_CALC[calc];
  rateUnit = alignRateUnit(calc, rateUnit);
  clear(inputs.rateUnit);
  for (const u of units) {
    const opt = el("option", { text: `$ per ${RATE_UNIT_LABELS[u]}`, attrs: { value: u } }) as HTMLOptionElement;
    inputs.rateUnit.append(opt);
  }
  inputs.rateUnit.value = rateUnit;
  inputs.rateUnit.disabled = units.length <= 1;
}

function quantity(): number {
  if (!snapshot) return 0;
  switch (rateUnit) {
    case "cuyd":
      return snapshot.cuYd;
    case "bag":
      return snapshot.bags;
    case "ton":
      return snapshot.tons;
    case "sqft":
      return snapshot.sqFt;
  }
}

// ---------- Quote document ----------

interface JobDetails {
  business: string;
  phone: string;
  email: string;
  license: string;
  customer: string;
  jobAddress: string;
  quoteDate: string;
  validUntil: string;
  notes: string;
}

function jobDetails(): JobDetails {
  return {
    business: cleanText(inputs.business.value, 120),
    phone: cleanText(inputs.phone.value, 40),
    email: cleanText(inputs.email.value, 120),
    license: cleanText(inputs.license.value, 60),
    customer: cleanText(inputs.customer.value, 120),
    jobAddress: cleanText(inputs.jobAddress.value, 200),
    quoteDate: inputs.quoteDate.value,
    validUntil: inputs.validUntil.value,
    notes: inputs.notes.value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ").trim().slice(0, 1000),
  };
}

function logoImg(className: string): HTMLImageElement | null {
  if (!isSafeLogoDataUrl(logoDataUrl)) return null;
  const img = el("img", { className, attrs: { alt: "Company logo" } }) as HTMLImageElement;
  img.src = logoDataUrl;
  return img;
}

function buildQuoteDoc(t: QuoteTotals, d: JobDetails): HTMLElement {
  const doc = el("div", { className: "qd" });

  const head = el("div", { className: "qd-head" });
  const logo = logoImg("qd-logo");
  if (logo) head.append(logo);
  const co = el("div", { className: "qd-company" });
  co.append(el("p", { className: "qd-company-name", text: d.business || "Your Business Name" }));
  const contact = [d.phone, d.email].filter(Boolean).join(" · ");
  if (contact) co.append(el("p", { text: contact }));
  if (d.license) co.append(el("p", { text: `License #${d.license}` }));
  head.append(co);
  head.append(el("p", { className: "qd-title", text: "Quote" }));
  doc.append(head);

  const meta = el("table", { className: "qd-meta" });
  const metaBody = el("tbody");
  const rows: [string, string][] = [
    ["Prepared for", d.customer || "—"],
    ["Job address", d.jobAddress || "—"],
    ["Quote date", formatIsoDate(d.quoteDate) || "—"],
    ["Valid until", formatIsoDate(d.validUntil) || "—"],
  ];
  for (const [k, v] of rows) {
    metaBody.append(el("tr", {}, [el("th", { text: k, attrs: { scope: "row" } }), el("td", { text: v })]));
  }
  meta.append(metaBody);
  doc.append(meta);

  const table = el("table", { className: "qd-items" });
  const thead = el("thead");
  thead.append(el("tr", {}, [el("th", { text: "Item", attrs: { scope: "col" } }), el("th", { text: "Details", attrs: { scope: "col" } }), el("th", { className: "num", text: "Amount", attrs: { scope: "col" } })]));
  table.append(thead);
  const tbody = el("tbody");
  for (const line of quoteLines(t)) {
    tbody.append(el("tr", {}, [el("td", { text: line.label }), el("td", { text: line.detail }), el("td", { className: "num", text: formatMoney(line.amount) })]));
  }
  const summary: [string, number, string][] = [
    ["Subtotal", t.subtotal, ""],
    [`Tax (${t.taxPct}%)`, t.tax, ""],
    ["Grand Total", t.total, "qd-total"],
  ];
  for (const [label, amount, cls] of summary) {
    tbody.append(el("tr", { className: `qd-summary ${cls}`.trim() }, [el("td", { text: label, attrs: { colspan: "2" } }), el("td", { className: "num", text: formatMoney(amount) })]));
  }
  table.append(tbody);
  doc.append(table);

  if (d.notes) {
    const notes = el("div", { className: "qd-notes" });
    notes.append(el("p", { className: "qd-notes-title", text: "Notes" }), el("p", { className: "qd-notes-text", text: d.notes }));
    doc.append(notes);
  }

  doc.append(el("p", { className: "qd-footer", text: quoteFooter(d.business) }));
  return doc;
}

function renderQuote(): void {
  const t = computeQuote({
    materialLabel: snapshot?.materialLabel ?? MATERIAL_NAMES[snapshot?.calc ?? "mulch"] ?? "Materials",
    quantity: quantity(),
    unit: rateUnit,
    rate: num(inputs.rate),
    laborMode: laborMode(),
    laborAmount: num(inputs.labor),
    areaSqFt: snapshot?.areaSqFt ?? 0,
    deliveryFee: num(inputs.delivery),
    markupPct: num(inputs.markup),
    taxPct: num(inputs.tax),
  });
  lastTotals = t;
  const d = jobDetails();
  const preview = $("#quote-doc");
  clear(preview);
  preview.append(buildQuoteDoc(t, d));
  const printRoot = $("#quote-print");
  clear(printRoot);
  if (!proActive) {
    const wm = el("div", { className: "quote-watermark quote-watermark-print", attrs: { "aria-hidden": "true" } }, [el("span", { text: WATERMARK_TEXT })]);
    printRoot.append(wm);
  }
  printRoot.append(buildQuoteDoc(t, d));

  const qtyNote = $("#pro-qty-note");
  const q = quantity();
  qtyNote.textContent = snapshot
    ? `Quantities come from the calculator above: ${new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(q)} ${RATE_UNIT_LABELS[rateUnit]}${q === 1 ? "" : "s"} · ${new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(snapshot.areaSqFt)} sq ft measured.`
    : "Quantities come from the calculator above.";
  $("#pro-labor-label").textContent = laborMode() === "sqft" ? "Labor ($ per sq ft)" : "Labor ($ flat)";
}

// ---------- Logo ----------

const logoStatus = $("#pro-logo-status");

function showLogo(): void {
  const thumb = $<HTMLImageElement>("#pro-logo-thumb");
  const remove = $("#pro-logo-remove");
  if (isSafeLogoDataUrl(logoDataUrl)) {
    thumb.src = logoDataUrl;
    thumb.hidden = false;
    remove.hidden = false;
  } else {
    logoDataUrl = "";
    thumb.removeAttribute("src");
    thumb.hidden = true;
    remove.hidden = true;
  }
}

function loadImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("decode failed"));
    };
    img.src = url;
  });
}

/** Re-encode through canvas (strips metadata and any embedded content) and shrink until ≤ 200 KB. */
function encodeLogo(img: HTMLImageElement, kind: "png" | "jpeg" | "webp"): string | null {
  let { width, height } = fitLogoSize(img.naturalWidth, img.naturalHeight);
  for (let attempt = 0; attempt < 6; attempt++) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    if (kind === "jpeg") {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, width, height);
    }
    ctx.drawImage(img, 0, 0, width, height);
    const candidates = kind === "png" ? ["image/png", "image/webp"] : [mimeForKind(kind), "image/webp"];
    for (const type of candidates) {
      for (const quality of [0.92, 0.8, 0.65]) {
        const url = canvas.toDataURL(type, quality);
        if (isSafeLogoDataUrl(url)) return url;
        if (type === "image/png") break;
      }
    }
    width = Math.max(1, Math.round(width * 0.75));
    height = Math.max(1, Math.round(height * 0.75));
  }
  return null;
}

async function handleLogoFile(file: File): Promise<void> {
  const meta = checkLogoFileMeta(file.type, file.size);
  if (!meta.ok) {
    logoStatus.textContent = meta.reason;
    return;
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = sniffRaster(bytes);
  if (!kind || mimeForKind(kind) !== file.type) {
    logoStatus.textContent = "That file is not a valid PNG, JPEG, or WebP image.";
    return;
  }
  try {
    const img = await loadImage(new Blob([bytes], { type: file.type }));
    if (!isLogoDimensionSafe(img.naturalWidth, img.naturalHeight)) {
      logoStatus.textContent = "That logo is too large. Use an image up to 8000 × 8000 pixels.";
      return;
    }
    const encoded = encodeLogo(img, kind);
    if (!encoded) {
      logoStatus.textContent = "The logo could not be reduced below 200 KB. Try a simpler image.";
      return;
    }
    logoDataUrl = encoded;
    showLogo();
    logoStatus.textContent = "Logo added.";
    renderQuote();
  } catch {
    logoStatus.textContent = "That image could not be read.";
  }
}

$<HTMLInputElement>("#pro-logo-input").addEventListener("change", (e) => {
  const input = e.currentTarget as HTMLInputElement;
  const file = input.files?.[0];
  if (file) void handleLogoFile(file);
  input.value = "";
});
$("#pro-logo-remove").addEventListener("click", () => {
  logoDataUrl = "";
  showLogo();
  logoStatus.textContent = "Logo removed.";
  renderQuote();
});

// ---------- Presets ----------

const presetStatus = $("#pro-preset-status");

function currentPresets(): ProPresets {
  const rates = { cuyd: 0, bag: 0, ton: 0, sqft: 0 };
  const saved = loadPresets(storage());
  if (saved) Object.assign(rates, saved.pricing.rates);
  rates[rateUnit] = Math.max(0, num(inputs.rate));
  return {
    v: 1,
    company: {
      businessName: cleanText(inputs.business.value, 120),
      phone: cleanText(inputs.phone.value, 40),
      email: cleanText(inputs.email.value, 120),
      license: cleanText(inputs.license.value, 60),
      logo: isSafeLogoDataUrl(logoDataUrl) ? logoDataUrl : "",
    },
    pricing: {
      rates,
      laborMode: laborMode(),
      laborAmount: Math.max(0, num(inputs.labor)),
      deliveryFee: Math.max(0, num(inputs.delivery)),
      markupPct: Math.max(0, num(inputs.markup)),
      taxPct: Math.max(0, num(inputs.tax)),
    },
  };
}

function applyPresets(p: ProPresets): void {
  inputs.business.value = p.company.businessName;
  inputs.phone.value = p.company.phone;
  inputs.email.value = p.company.email;
  inputs.license.value = p.company.license;
  logoDataUrl = p.company.logo;
  showLogo();
  inputs.labor.value = p.pricing.laborAmount ? String(p.pricing.laborAmount) : "";
  inputs.delivery.value = p.pricing.deliveryFee ? String(p.pricing.deliveryFee) : "";
  inputs.markup.value = String(p.pricing.markupPct);
  inputs.tax.value = String(p.pricing.taxPct);
  const radio = document.querySelector<HTMLInputElement>(`input[name="pro-labor-mode"][value="${p.pricing.laborMode}"]`);
  if (radio) radio.checked = true;
  applyRateForUnit(p);
}

let loadedPresets: ProPresets | null = null;

function applyRateForUnit(p: ProPresets | null): void {
  if (!p) return;
  const r = p.pricing.rates[rateUnit];
  inputs.rate.value = r ? String(r) : "";
}

$("#pro-save-presets").addEventListener("click", () => {
  const ok = savePresets(storage(), currentPresets());
  if (ok) loadedPresets = loadPresets(storage());
  presetStatus.textContent = ok ? "Presets saved in this browser." : "Presets could not be saved (browser storage unavailable).";
});
$("#pro-clear-presets").addEventListener("click", () => {
  clearPresets(storage());
  loadedPresets = null;
  presetStatus.textContent = "Saved presets cleared.";
});

// ---------- Pro status / billing ----------

async function api(path: string, body: unknown): Promise<{ status: number; data: Record<string, unknown> }> {
  try {
    const res = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      cache: "no-store",
      body: JSON.stringify(body ?? {}),
    });
    let data: Record<string, unknown> = {};
    try {
      const parsed = (await res.json()) as unknown;
      if (typeof parsed === "object" && parsed !== null) data = parsed as Record<string, unknown>;
    } catch {
      /* non-JSON (e.g. functions not running on a static preview) */
    }
    return { status: res.status, data };
  } catch {
    return { status: 0, data: {} };
  }
}

function setProActive(active: boolean, detail = "", accessCode = ""): void {
  proActive = active;
  document.body.classList.toggle("pro-active", active);
  $("#quote-watermark").hidden = active;
  $("#pro-upgrade").hidden = active;
  $("#pro-active-panel").hidden = !active;
  $("#pro-status-text").textContent = active
    ? "Pro is active: watermark removed, clean branded quotes unlocked."
    : "Preview mode: anyone can build and preview a quote. Upgrade to remove the watermark and print a clean PDF.";
  $("#pro-active-detail").textContent = detail ? ` (${detail})` : "";
  const codeWrap = $("#pro-code-wrap");
  if (active && looksLikeRestoreCode(accessCode)) {
    $<HTMLInputElement>("#pro-access-code").value = accessCode;
    codeWrap.hidden = false;
  } else {
    codeWrap.hidden = true;
  }
  renderQuote();
}

function planDetail(data: Record<string, unknown>): string {
  const parts: string[] = [];
  if (data.plan === "monthly") parts.push("monthly plan");
  if (data.plan === "annual") parts.push("annual plan");
  if (typeof data.currentPeriodEnd === "number" && data.currentPeriodEnd > 0) {
    parts.push(`renews or ends ${new Date(data.currentPeriodEnd * 1000).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" })}`);
  }
  return parts.join(", ");
}

const billingStatus = $("#pro-billing-status");

async function refreshStatus(): Promise<Record<string, unknown>> {
  const { data } = await api("/api/pro/status", {});
  const active = data.active === true;
  // Update the ad hint only when status is definitive (not on temporary failures).
  if (active || data.error === undefined) rememberProHint(active);
  setProActive(active, active ? planDetail(data) : "", typeof data.accessCode === "string" ? data.accessCode : "");
  return data;
}

async function startCheckout(plan: "monthly" | "annual"): Promise<void> {
  billingStatus.textContent = "Opening secure checkout…";
  const { status, data } = await api("/api/pro/checkout", { plan });
  if (status === 200 && isStripeCheckoutUrl(data.url)) {
    window.location.assign(data.url);
    return;
  }
  if (status === 503 || data.error === "billing_not_configured") {
    billingStatus.textContent = "Online subscriptions are not available yet. You can still build and preview quotes.";
  } else {
    billingStatus.textContent = status === 404 ? "Online subscriptions are not available yet. You can still build and preview quotes." : "Checkout could not be started. Please try again in a moment.";
  }
}

$("#pro-buy-monthly").addEventListener("click", () => void startCheckout("monthly"));
$("#pro-buy-annual").addEventListener("click", () => void startCheckout("annual"));

$("#pro-portal-btn").addEventListener("click", async () => {
  const s = $("#pro-portal-status");
  s.textContent = "Opening subscription management…";
  const { status, data } = await api("/api/pro/portal", {});
  if (status === 200 && isStripePortalUrl(data.url)) {
    window.location.assign(data.url);
    return;
  }
  s.textContent = status === 401 ? "Your Pro session has expired. Restore Pro access with your Restore Access Code." : "Subscription management is unavailable right now. Please try again later.";
});

$("#pro-copy-code").addEventListener("click", async () => {
  const field = $<HTMLInputElement>("#pro-access-code");
  try {
    await navigator.clipboard.writeText(field.value);
    $("#pro-portal-status").textContent = "Restore Access Code copied.";
  } catch {
    field.select();
  }
});

$("#pro-restore-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const s = $("#pro-restore-status");
  const code = $<HTMLInputElement>("#pro-restore-code").value.trim();
  if (!looksLikeRestoreCode(code)) {
    s.textContent = "Enter a valid Restore Access Code (it starts with ywb1.). Email addresses cannot be used to restore.";
    return;
  }
  s.textContent = "Checking your subscription…";
  const { status, data } = await api("/api/pro/restore", { accessCode: code });
  if (status === 200 && data.active === true) {
    s.textContent = "Pro restored on this device.";
    await refreshStatus();
    return;
  }
  if (status === 503) s.textContent = "Online subscriptions are not available yet.";
  else if (data.error === "no_active_subscription") s.textContent = "No active Pro subscription was found for that code.";
  else if (status === 400) s.textContent = "That Restore Access Code is not valid.";
  else s.textContent = "Restore is unavailable right now. Please try again later.";
});

async function handleCheckoutReturn(): Promise<void> {
  const params = new URLSearchParams(window.location.search);
  const sessionId = params.get("session_id");
  const canceled = params.get("canceled");
  if (sessionId || canceled) {
    window.history.replaceState(null, "", window.location.pathname + window.location.hash);
  }
  if (canceled) {
    billingStatus.textContent = "Checkout was canceled. You have not been charged.";
    return;
  }
  if (!sessionId) return;
  billingStatus.textContent = "Confirming your subscription…";
  const { status, data } = await api("/api/pro/activate", { sessionId });
  if (status === 200 && data.active === true) {
    setProActive(true, planDetail(data), typeof data.accessCode === "string" ? data.accessCode : "");
    rememberProHint(true);
    billingStatus.textContent = "";
    $("#pro-portal-status").textContent = "Thank you for subscribing. Save your Restore Access Code to use Pro on another device.";
  } else if (status === 503) {
    billingStatus.textContent = "Online subscriptions are not available yet.";
  } else {
    billingStatus.textContent = "We could not confirm this checkout yet. If you completed payment, reload this page in a moment or use your Restore Access Code.";
  }
}

// ---------- Print ----------

$("#pro-print-btn").addEventListener("click", () => {
  renderQuote();
  window.print();
});

// ---------- Wiring ----------

for (const input of Object.values(inputs)) {
  input.addEventListener("input", () => renderQuote());
}
inputs.rateUnit.addEventListener("change", () => {
  rateUnit = alignRateUnit(snapshot?.calc ?? "mulch", inputs.rateUnit.value);
  if (loadedPresets) applyRateForUnit(loadedPresets);
  renderQuote();
});
document.querySelectorAll<HTMLInputElement>('input[name="pro-labor-mode"]').forEach((r) => r.addEventListener("change", () => renderQuote()));

subscribeSnapshot((s) => {
  const calcChanged = !snapshot || snapshot.calc !== s.calc;
  snapshot = s;
  if (calcChanged) {
    syncRateUnits();
    if (loadedPresets) applyRateForUnit(loadedPresets);
  }
  renderQuote();
});

// Init
{
  const today = toIsoDate(new Date());
  if (!inputs.quoteDate.value) inputs.quoteDate.value = today;
  if (!inputs.validUntil.value) inputs.validUntil.value = addDaysIso(today, 30);
  loadedPresets = loadPresets(storage());
  if (loadedPresets) applyPresets(loadedPresets);
  syncRateUnits();
  if (loadedPresets) applyRateForUnit(loadedPresets);
  setProActive(false);
}
void (async () => {
  await refreshStatus();
  await handleCheckoutReturn();
})();

export { lastTotals, decodeDataUrlBytes };
