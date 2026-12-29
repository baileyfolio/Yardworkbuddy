import "leaflet/dist/leaflet.css";
import "./styles/fonts.css";
import "./styles/main.css";
import QRCode from "qrcode";

import { DISCLAIMER, siteConfig } from "./config/siteConfig";
import type { AttributionPart } from "./config/tileProviders";
import { $, $$, clear, el, fmt1, fmt2, fmtInt, fmtMoney, readNumber } from "./lib/dom";
import { manualAreaSqFeet, type ManualShape } from "./lib/geo";
import {
  GRAVEL_MATERIALS,
  MIX_RECIPES,
  RAISED_BED_BAG_CU_FT,
  SOD_ROLL_SQ_FT,
  TOPSOIL_BAG_CU_FT,
  calcGravel,
  calcMulch,
  calcRaisedBed,
  calcSod,
  calcTopsoil,
  normalizeCustomMix,
  type MixIngredient,
} from "./lib/calculators";
import {
  DEFAULT_SETTINGS,
  ShareTooLargeError,
  buildShareUrl,
  decodeShareHash,
  sanitizeName,
  type CalcId,
  type Settings,
} from "./lib/share";
import {
  defaultZoneName,
  includedZones,
  nextColorIndex,
  totalIncludedSqFeet,
  zoneAreaSqFeet,
  zoneColor,
  type Zone,
} from "./lib/zones";
import { geocodeAddress, suggestAddresses, type AddressSuggestion } from "./lib/geocode";
import { resolveInitialCalculator } from "./lib/defaultCalculator";
import { publishSnapshot, type CalcSnapshot } from "./lib/calcSnapshot";
import { TraceMap, type DraftInfo } from "./map/traceMap";

const CALC_TITLES: Record<CalcId, string> = {
  mulch: "Mulch Settings",
  gravel: "Gravel & Stone Settings",
  topsoil: "Topsoil & Fill Dirt Settings",
  sod: "Sod Settings",
  raised: "Raised Bed Settings",
};

interface AppState {
  calc: CalcId;
  zones: Zone[];
  settings: Settings;
  selectedZoneId: string | null;
  measureMode: "map" | "manual";
}

const state: AppState = {
  calc: resolveInitialCalculator(document.body.dataset.defaultCalculator, null),
  zones: [],
  settings: structuredClone(DEFAULT_SETTINGS),
  selectedZoneId: null,
  measureMode: "map",
};

// ---------- Restore from share link ----------
let shareNotice = "";
{
  const decoded = decodeShareHash(window.location.hash);
  if (decoded) {
    if (decoded.ok) {
      state.calc = resolveInitialCalculator(document.body.dataset.defaultCalculator, decoded.state.calc);
      state.zones = decoded.state.zones;
      state.settings = decoded.state.settings;
      shareNotice = "Shared calculation loaded.";
    } else {
      shareNotice = "That share link could not be read, so a fresh calculator was opened.";
    }
  }
}

// ---------- Elements ----------
const mapMessage = $<HTMLParagraphElement>("#map-message");
const toast = $<HTMLDivElement>("#toast");

function setMapMessage(msg: string): void {
  mapMessage.textContent = msg;
}

let toastTimer = 0;
function showToast(msg: string): void {
  toast.textContent = msg;
  toast.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast.hidden = true;
  }, 2400);
}

// ---------- Map ----------
const trace = new TraceMap($("#map"), {
  onZonesChanged: () => {
    state.selectedZoneId = null;
    renderAll();
  },
  onStatus: setMapMessage,
  onDraftChanged: updateToolbar,
});
trace.setZones(state.zones);

function updateToolbar(draft: DraftInfo = trace.getDraft()): void {
  const drop = $<HTMLButtonElement>("#drop-btn");
  const label = $("#drop-label");
  const reticle = $("#reticle");
  const toggle = $<HTMLButtonElement>("#draw-mode-toggle");
  const mode = trace.getMode();
  reticle.hidden = mode !== "reticle";
  toggle.textContent = mode === "reticle" ? "Switch to free-tap" : "Switch to pin-drop";
  toggle.setAttribute("aria-pressed", String(mode === "reticle"));

  if (mode === "reticle") {
    if (draft.active && draft.vertices >= 3) {
      label.textContent = "+ Drop Corner";
    } else {
      label.textContent = "+ Drop Corner";
    }
    drop.hidden = false;
  } else {
    label.textContent = draft.active && draft.vertices >= 3 ? "Finish Shape" : "Start Tracing";
    drop.hidden = false;
  }
  // In reticle mode show a separate finish affordance by relabeling Add Area when draft can close.
  const addArea = $<HTMLButtonElement>("#add-area-btn");
  if (draft.active && draft.vertices >= 3) {
    addArea.textContent = "Finish Shape";
    addArea.dataset.action = "finish";
  } else {
    addArea.textContent = "+ Add Area";
    addArea.dataset.action = "add";
  }
}

$("#draw-mode-toggle").addEventListener("click", () => {
  trace.setMode(trace.getMode() === "reticle" ? "tap" : "reticle");
  updateToolbar();
});

$("#drop-btn").addEventListener("click", () => {
  if (trace.getMode() === "reticle") {
    trace.dropCornerAtReticle();
    return;
  }
  const d = trace.getDraft();
  if (d.active && d.vertices >= 3) trace.finishShape();
  else if (!d.active) trace.startArea();
  else setMapMessage("Click each corner on the map. Click the first corner or double-click to finish.");
});

$("#add-area-btn").addEventListener("click", (e) => {
  const btn = e.currentTarget as HTMLButtonElement;
  if (btn.dataset.action === "finish") trace.finishShape();
  else trace.startArea();
});

$("#cutout-btn").addEventListener("click", () => {
  const d = trace.getDraft();
  if (d.active && d.kind === "cutout" && d.vertices >= 3) {
    trace.finishShape();
    return;
  }
  trace.startCutout(state.selectedZoneId);
});

$("#undo-btn").addEventListener("click", () => trace.undo());

// Address search: submit (Enter or Search button), plus typeahead suggestions.
let pendingMagicKey: string | undefined;
let suggestionItems: AddressSuggestion[] = [];
let activeSuggestion = -1;
let suggestTimer = 0;
let suggestAbort: AbortController | null = null;
let suppressSuggest = false;

function suggestionList(): HTMLElement {
  return $("#address-suggestions");
}

function closeSuggestions(): void {
  const list = suggestionList();
  list.hidden = true;
  list.replaceChildren();
  suggestionItems = [];
  activeSuggestion = -1;
  const input = $<HTMLInputElement>("#address-input");
  input.setAttribute("aria-expanded", "false");
  input.removeAttribute("aria-activedescendant");
}

function renderSuggestions(items: AddressSuggestion[]): void {
  const list = suggestionList();
  const input = $<HTMLInputElement>("#address-input");
  list.replaceChildren();
  suggestionItems = items;
  activeSuggestion = -1;
  input.removeAttribute("aria-activedescendant");
  if (items.length === 0) {
    closeSuggestions();
    return;
  }
  items.forEach((item, index) => {
    const li = document.createElement("li");
    li.id = `address-suggestion-${index}`;
    li.className = "address-suggestion";
    li.setAttribute("role", "option");
    li.setAttribute("aria-selected", "false");
    li.textContent = item.text;
    li.addEventListener("mousedown", (ev) => {
      ev.preventDefault();
      void chooseSuggestion(index);
    });
    list.append(li);
  });
  list.hidden = false;
  input.setAttribute("aria-expanded", "true");
}

function highlightSuggestion(index: number): void {
  const list = suggestionList();
  const input = $<HTMLInputElement>("#address-input");
  const options = [...list.querySelectorAll<HTMLElement>("[role='option']")];
  options.forEach((opt, i) => opt.setAttribute("aria-selected", String(i === index)));
  activeSuggestion = index;
  if (index >= 0 && options[index]) input.setAttribute("aria-activedescendant", options[index]!.id);
  else input.removeAttribute("aria-activedescendant");
}

async function runGeocode(address: string, magicKey?: string): Promise<void> {
  setMapMessage("Looking up address…");
  const outcome = await geocodeAddress(address, magicKey);
  switch (outcome.status) {
    case "ok":
      trace.flyTo(outcome.match.lat, outcome.match.lng);
      setMapMessage(outcome.match.matchedAddress ? `Showing ${outcome.match.matchedAddress}` : "Address found.");
      break;
    case "no-match":
      setMapMessage("No match found. Try adding the city, state, or ZIP code.");
      break;
    case "invalid":
    case "error":
      setMapMessage(outcome.message);
      break;
  }
}

async function chooseSuggestion(index: number): Promise<void> {
  const item = suggestionItems[index];
  if (!item) return;
  const input = $<HTMLInputElement>("#address-input");
  // Cancel any pending debounce/in-flight suggestion request so the dropdown
  // cannot reopen after a suggestion has been picked.
  window.clearTimeout(suggestTimer);
  suggestTimer = 0;
  suggestAbort?.abort();
  suggestAbort = null;
  suppressSuggest = true;
  input.value = item.text;
  pendingMagicKey = item.magicKey || undefined;
  closeSuggestions();
  await runGeocode(item.text, pendingMagicKey);
  pendingMagicKey = undefined;
  suppressSuggest = false;
}

function scheduleSuggestions(): void {
  const input = $<HTMLInputElement>("#address-input");
  window.clearTimeout(suggestTimer);
  suggestAbort?.abort();
  const text = input.value.trim();
  if (suppressSuggest || text.length < 3) {
    closeSuggestions();
    return;
  }
  suggestTimer = window.setTimeout(() => {
    const controller = new AbortController();
    suggestAbort = controller;
    void suggestAddresses(text, controller.signal)
      .then((items) => {
        if (controller.signal.aborted) return;
        if (input.value.trim() !== text) return;
        renderSuggestions(items);
      })
      .catch(() => {
        /* aborted or unavailable: leave the current list alone */
      });
  }, 300);
}

$<HTMLInputElement>("#address-input").addEventListener("input", () => {
  pendingMagicKey = undefined;
  scheduleSuggestions();
});

$<HTMLInputElement>("#address-input").addEventListener("keydown", (e) => {
  const open = !suggestionList().hidden && suggestionItems.length > 0;
  if (e.key === "ArrowDown" && open) {
    e.preventDefault();
    highlightSuggestion(activeSuggestion < suggestionItems.length - 1 ? activeSuggestion + 1 : 0);
  } else if (e.key === "ArrowUp" && open) {
    e.preventDefault();
    highlightSuggestion(activeSuggestion > 0 ? activeSuggestion - 1 : suggestionItems.length - 1);
  } else if (e.key === "Enter" && open && activeSuggestion >= 0) {
    e.preventDefault();
    void chooseSuggestion(activeSuggestion);
  } else if (e.key === "Escape") {
    closeSuggestions();
  }
});

$<HTMLInputElement>("#address-input").addEventListener("blur", () => {
  window.setTimeout(() => closeSuggestions(), 120);
});

document.addEventListener("pointerdown", (e) => {
  const form = $("#address-form");
  if (!form.contains(e.target as Node)) closeSuggestions();
});

$<HTMLFormElement>("#address-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = $<HTMLInputElement>("#address-input");
  closeSuggestions();
  const magicKey = pendingMagicKey;
  pendingMagicKey = undefined;
  await runGeocode(input.value, magicKey);
});

$("#locate-btn").addEventListener("click", () => {
  if (!("geolocation" in navigator)) {
    setMapMessage("Location is not available in this browser.");
    return;
  }
  setMapMessage("Finding your location…");
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      trace.flyTo(pos.coords.latitude, pos.coords.longitude);
      setMapMessage("Centered on your location.");
    },
    () => setMapMessage("Could not get your location. Search your address instead."),
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
  );
});

// ---------- Measurement mode tabs ----------
function setMeasureMode(mode: "map" | "manual"): void {
  state.measureMode = mode;
  const mapPanel = $<HTMLElement>('[data-panel="map"]');
  const manualPanel = $<HTMLElement>('[data-panel="manual"]');
  mapPanel.hidden = mode !== "map";
  manualPanel.hidden = mode !== "manual";
  $("#tab-map").setAttribute("aria-selected", String(mode === "map"));
  $("#tab-manual").setAttribute("aria-selected", String(mode === "manual"));
  if (mode === "map") window.setTimeout(() => trace.invalidate(), 50);
}

$("#tab-map").addEventListener("click", () => setMeasureMode("map"));
$("#tab-manual").addEventListener("click", () => setMeasureMode("manual"));
$(".btn-jump").addEventListener("click", () => setMeasureMode("map"));

// ---------- Manual dimensions ----------
function currentManualShape(): ManualShape {
  const kind = (document.querySelector<HTMLInputElement>('input[name="shape"]:checked')?.value ?? "rectangle") as ManualShape["kind"];
  switch (kind) {
    case "circle":
      return { kind, diameterFt: readNumber($("#circle-diameter")) };
    case "triangle":
      return { kind, baseFt: readNumber($("#tri-base")), heightFt: readNumber($("#tri-height")) };
    case "custom":
      return { kind, sqft: readNumber($("#custom-sqft")) };
    default:
      return { kind: "rectangle", lengthFt: readNumber($("#rect-length")), widthFt: readNumber($("#rect-width")) };
  }
}

function updateManualPreview(): void {
  const shape = currentManualShape();
  $$<HTMLElement>("[data-shape-fields]").forEach((row) => {
    row.hidden = row.dataset.shapeFields !== shape.kind;
  });
  $("#manual-preview").textContent = `${fmtInt(manualAreaSqFeet(shape))} sq ft`;
}

$<HTMLFormElement>("#manual-form").addEventListener("input", updateManualPreview);
$<HTMLFormElement>("#manual-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const shape = currentManualShape();
  const area = manualAreaSqFeet(shape);
  const msg = $("#manual-message");
  if (area <= 0) {
    msg.textContent = "Enter dimensions greater than zero.";
    return;
  }
  if (state.zones.length >= siteConfig.limits.maxZones) {
    msg.textContent = `You can add up to ${siteConfig.limits.maxZones} areas.`;
    return;
  }
  const nameInput = $<HTMLInputElement>("#manual-name");
  state.zones.push({
    id: `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    name: sanitizeName(nameInput.value, defaultZoneName(state.zones.length)),
    colorIndex: nextColorIndex(state.zones),
    included: true,
    outer: [],
    cutouts: [],
    manual: shape,
  });
  nameInput.value = "";
  msg.textContent = `Added ${fmtInt(area)} sq ft.`;
  trace.setZones(state.zones);
  renderAll();
});

// ---------- Zone list ----------
function manualLabel(z: Zone): string {
  const m = z.manual;
  if (!m) return z.cutouts.length ? `Traced · ${z.cutouts.length} cutout${z.cutouts.length === 1 ? "" : "s"}` : "Traced";
  switch (m.kind) {
    case "rectangle":
      return `Rectangle ${fmt1(m.lengthFt)} × ${fmt1(m.widthFt)} ft`;
    case "circle":
      return `Circle ⌀ ${fmt1(m.diameterFt)} ft`;
    case "triangle":
      return `Triangle ${fmt1(m.baseFt)} × ${fmt1(m.heightFt)} ft`;
    case "custom":
      return "Custom area";
  }
}

function renderZones(): void {
  const list = $<HTMLUListElement>("#zone-list");
  clear(list);
  $("#empty-zones").hidden = state.zones.length > 0;
  $<HTMLButtonElement>("#clear-zones-btn").hidden = state.zones.length === 0;

  state.zones.forEach((z) => {
    const li = el("li", { className: "zone-item" + (z.included ? "" : " zone-item--excluded") });
    li.style.setProperty("--zone-color", zoneColor(z));

    const include = el("input", {
      attrs: { type: "checkbox", "aria-label": `Include ${z.name} in totals` },
    }) as HTMLInputElement;
    include.checked = z.included;
    include.className = "zone-include";
    include.addEventListener("change", () => {
      z.included = include.checked;
      trace.setZones(state.zones);
      renderAll();
    });

    const dot = el("span", { className: "zone-dot", attrs: { "aria-hidden": "true" } });

    const name = el("input", {
      className: "zone-name",
      attrs: { type: "text", maxlength: "40", "aria-label": "Area name" },
    }) as HTMLInputElement;
    name.value = z.name;
    name.addEventListener("change", () => {
      z.name = sanitizeName(name.value, defaultZoneName(state.zones.indexOf(z)));
      name.value = z.name;
      trace.setZones(state.zones);
      renderResults();
    });
    name.addEventListener("focus", () => {
      state.selectedZoneId = z.id;
      trace.setSelectedZone(z.id);
    });

    const meta = el("span", { className: "zone-meta", text: manualLabel(z) });
    const area = el("span", { className: "zone-area", text: `${fmtInt(zoneAreaSqFeet(z))} sq ft` });

    const actions = el("div", { className: "zone-actions" });
    if (!z.manual) {
      const zoom = el("button", { className: "icon-btn icon-btn--small", text: "◎", attrs: { type: "button", "aria-label": `Show ${z.name} on map`, title: "Show on map" } });
      zoom.addEventListener("click", () => {
        setMeasureMode("map");
        trace.fitZone(z);
        trace.setSelectedZone(z.id);
        state.selectedZoneId = z.id;
      });
      actions.append(zoom);
    }
    const del = el("button", {
      className: "icon-btn icon-btn--small zone-delete",
      attrs: { type: "button", "aria-label": `Delete ${z.name}`, title: "Delete" },
    });
    del.innerHTML =
      '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>';
    del.addEventListener("click", () => {
      state.zones = state.zones.filter((x) => x.id !== z.id);
      if (state.selectedZoneId === z.id) state.selectedZoneId = null;
      trace.setZones(state.zones);
      renderAll();
    });
    actions.append(del);

    const main = el("div", { className: "zone-main" }, [name, meta]);
    li.append(include, dot, main, area, actions);

    if (state.calc === "raised") {
      const hWrap = el("label", { className: "zone-height" });
      hWrap.append(el("span", { text: "Height (in)" }));
      const h = el("input", { attrs: { type: "number", min: "1", max: "120", step: "1", inputmode: "decimal" } }) as HTMLInputElement;
      h.value = String(z.heightIn ?? state.settings.raisedHeightIn);
      h.addEventListener("input", () => {
        const v = Number.parseFloat(h.value);
        if (Number.isFinite(v) && v > 0) z.heightIn = Math.min(v, 120);
        else delete z.heightIn;
        renderResults();
      });
      hWrap.append(h);
      li.append(hWrap);
    }
    list.append(li);
  });

  const included = includedZones(state.zones);
  const total = totalIncludedSqFeet(state.zones);
  $("#summary-text").textContent = `${included.length} area${included.length === 1 ? "" : "s"} · ${fmtInt(total)} sq ft total`;
}

$("#clear-zones-btn").addEventListener("click", () => {
  state.zones = [];
  state.selectedZoneId = null;
  trace.setZones(state.zones);
  renderAll();
});

// ---------- Calculator selection ----------
function setCalc(calc: CalcId, scroll = false): void {
  state.calc = calc;
  $$<HTMLButtonElement>(".pill[data-calc]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.calc === calc)));
  $$<HTMLElement>("[data-inputs]").forEach((p) => (p.hidden = p.dataset.inputs !== calc));
  $("#inputs-title").textContent = CALC_TITLES[calc];
  $<HTMLSelectElement>("#send-to-calc").value = calc;
  renderZones();
  renderResults();
  if (scroll) $("#inputs-title").scrollIntoView({ behavior: "smooth", block: "start" });
}

$$<HTMLButtonElement>(".pill[data-calc]").forEach((b) =>
  b.addEventListener("click", () => setCalc(b.dataset.calc as CalcId)),
);
$<HTMLSelectElement>("#send-to-calc").addEventListener("change", (e) => {
  setCalc((e.currentTarget as HTMLSelectElement).value as CalcId, true);
});

// ---------- Settings inputs ----------
function radioValue(name: string): string {
  return document.querySelector<HTMLInputElement>(`input[name="${name}"]:checked`)?.value ?? "";
}
function setRadio(name: string, value: string): void {
  const r = document.querySelector<HTMLInputElement>(`input[name="${name}"][value="${value}"]`);
  if (r) r.checked = true;
}

function syncSettingsToInputs(): void {
  const s = state.settings;
  if ([2, 3, 4].includes(s.mulchDepthIn)) setRadio("mulch-depth", String(s.mulchDepthIn));
  else {
    setRadio("mulch-depth", "custom");
    $<HTMLInputElement>("#mulch-custom-depth").value = String(s.mulchDepthIn);
  }
  $("#mulch-custom-wrap").hidden = radioValue("mulch-depth") !== "custom";
  setRadio("mulch-bag", String(s.mulchBagCuFt));
  $<HTMLInputElement>("#gravel-depth").value = String(s.gravelDepthIn);
  $<HTMLSelectElement>("#gravel-material").value = s.gravelMaterial;
  $<HTMLInputElement>("#gravel-custom-density").value = String(s.gravelCustomDensity);
  $("#gravel-custom-wrap").hidden = s.gravelMaterial !== "custom";
  setRadio("topsoil-material", s.topsoilMaterial);
  $<HTMLInputElement>("#topsoil-depth").value = String(s.topsoilDepthIn);
  $<HTMLInputElement>("#topsoil-allowance").value = String(s.topsoilAllowancePct);
  $<HTMLInputElement>("#sod-waste").value = String(Math.min(15, Math.max(5, s.sodWastePct)));
  setRadio("sod-pallet", String(s.sodPalletSqFt));
  $<HTMLInputElement>("#raised-height").value = String(s.raisedHeightIn);
  setRadio("raised-recipe", s.raisedRecipe);
  const ids = ["#mix-compost", "#mix-topsoil", "#mix-vermiculite"];
  s.raisedCustom.slice(0, 3).forEach((p, i) => {
    $<HTMLInputElement>(ids[i]!).value = String(p.pct);
  });
  $("#raised-custom").hidden = s.raisedRecipe !== "custom";
}

function readSettingsFromInputs(): void {
  const s = state.settings;
  const md = radioValue("mulch-depth");
  s.mulchDepthIn = md === "custom" ? Math.max(0, readNumber($("#mulch-custom-depth"), 3)) : Number(md) || 3;
  $("#mulch-custom-wrap").hidden = md !== "custom";
  s.mulchBagCuFt = radioValue("mulch-bag") === "3" ? 3 : 2;
  s.gravelDepthIn = Math.max(0, readNumber($("#gravel-depth"), 3));
  s.gravelMaterial = $<HTMLSelectElement>("#gravel-material").value;
  s.gravelCustomDensity = Math.max(0, readNumber($("#gravel-custom-density"), 1.4));
  $("#gravel-custom-wrap").hidden = s.gravelMaterial !== "custom";
  s.topsoilMaterial = radioValue("topsoil-material") === "fill" ? "fill" : "topsoil";
  s.topsoilDepthIn = Math.max(0, readNumber($("#topsoil-depth"), 4));
  s.topsoilAllowancePct = Math.max(0, readNumber($("#topsoil-allowance"), 0));
  s.sodWastePct = readNumber($("#sod-waste"), 10);
  $("#sod-waste-out").textContent = `${s.sodWastePct}%`;
  s.sodPalletSqFt = radioValue("sod-pallet") === "500" ? 500 : 450;
  s.raisedHeightIn = Math.max(0, readNumber($("#raised-height"), 12));
  const recipe = radioValue("raised-recipe");
  s.raisedRecipe = recipe === "sixtyforty" || recipe === "custom" ? recipe : "thirds";
  $("#raised-custom").hidden = s.raisedRecipe !== "custom";
  s.raisedCustom = [
    { name: "Compost", pct: Math.max(0, readNumber($("#mix-compost"), 0)) },
    { name: "Topsoil", pct: Math.max(0, readNumber($("#mix-topsoil"), 0)) },
    { name: "Vermiculite", pct: Math.max(0, readNumber($("#mix-vermiculite"), 0)) },
  ];
  const totalPct = s.raisedCustom.reduce((a, p) => a + p.pct, 0);
  $("#mix-total-note").textContent =
    Math.abs(totalPct - 100) < 0.01 ? "Mix totals 100%." : `Mix totals ${fmt1(totalPct)}%. Amounts are scaled proportionally to 100%.`;
}

$(".inputs-card").addEventListener("input", () => {
  readSettingsFromInputs();
  renderResults();
});
$$<HTMLButtonElement>("#gravel-depth-chips .chip-btn").forEach((b) =>
  b.addEventListener("click", () => {
    $<HTMLInputElement>("#gravel-depth").value = b.dataset.depth ?? "3";
    readSettingsFromInputs();
    renderResults();
  }),
);
$("#cost-bulk").addEventListener("input", () => renderResults());
$("#cost-bag").addEventListener("input", () => renderResults());

// Topsoil material default allowance switch
$$<HTMLInputElement>('input[name="topsoil-material"]').forEach((r) =>
  r.addEventListener("change", () => {
    $<HTMLInputElement>("#topsoil-allowance").value = r.value === "fill" ? "20" : "15";
    readSettingsFromInputs();
    renderResults();
  }),
);

// ---------- Results ----------
interface ResultView {
  eyebrow: string;
  primary: string;
  unit: string;
  secondary: string;
  lines: { label: string; value: string; check?: boolean }[];
  costBulkLabel: string;
  costBagLabel: string;
  bulkCost?: number;
  baggedCost?: number;
  baggedWord: string;
}

function price(id: string): number | undefined {
  const v = Number.parseFloat($<HTMLInputElement>(id).value);
  return Number.isFinite(v) && v > 0 ? v : undefined;
}

function activeZones(): { zone: Zone; sqft: number }[] {
  return includedZones(state.zones).map((zone) => ({ zone, sqft: zoneAreaSqFeet(zone) }));
}

function computeView(): ResultView {
  const s = state.settings;
  const zones = activeZones();
  const totalSqFt = zones.reduce((a, z) => a + z.sqft, 0);
  const bulkPrice = price("#cost-bulk");
  const bagPrice = price("#cost-bag");

  switch (state.calc) {
    case "mulch": {
      const r = calcMulch({
        beds: zones.map((z) => ({ name: z.zone.name, sqft: z.sqft })),
        depthIn: s.mulchDepthIn,
        bagCuFt: s.mulchBagCuFt,
        bulkPricePerCuYd: bulkPrice,
        bagPrice,
      });
      return {
        eyebrow: "Mulch needed",
        primary: fmt1(r.cuYd),
        unit: "cu yds",
        secondary: `${fmtInt(r.bags)} bags (${s.mulchBagCuFt} cu ft) · ${fmt1(r.cuFt)} cu ft at ${fmt1(s.mulchDepthIn)}" deep`,
        lines: r.beds.map((b) => ({
          label: b.name,
          value: `${fmtInt(b.sqft)} sq ft → ${fmt2(b.cuYd)} cu yd · ${b.bags} bags`,
          check: true,
        })),
        costBulkLabel: "Bulk price ($/cu yd)",
        costBagLabel: "Bag price ($/bag)",
        bulkCost: r.bulkCost,
        baggedCost: r.baggedCost,
        baggedWord: "Bagged",
      };
    }
    case "gravel": {
      const mat = GRAVEL_MATERIALS.find((m) => m.id === s.gravelMaterial);
      const density = mat ? mat.tonsPerCuYd : s.gravelCustomDensity;
      const r = calcGravel({ areaSqFt: totalSqFt, depthIn: s.gravelDepthIn, tonsPerCuYd: density, pricePerTon: bulkPrice });
      return {
        eyebrow: `${mat ? mat.label : "Gravel"} needed`,
        primary: fmt1(r.tons),
        unit: "tons",
        secondary: `${fmt1(r.cuYd)} cu yds · ${r.pickupLoads} pickup load${r.pickupLoads === 1 ? "" : "s"} · ${r.dumpTruckLoads} dump truck load${r.dumpTruckLoads === 1 ? "" : "s"}`,
        lines: [
          { label: "Volume", value: `${fmt2(r.cuYd)} cu yd (${fmt1(r.cuFt)} cu ft)`, check: true },
          { label: "Weight", value: `${fmt2(r.tons)} tons at ${density} tons/yd³`, check: true },
          { label: "Pickup loads (~2 cu yd)", value: String(r.pickupLoads) },
          { label: "Dump truck loads (~10 cu yd)", value: String(r.dumpTruckLoads) },
        ],
        costBulkLabel: "Price ($/ton)",
        costBagLabel: "—",
        bulkCost: r.cost,
        baggedWord: "Bagged",
      };
    }
    case "topsoil": {
      const r = calcTopsoil({
        areaSqFt: totalSqFt,
        depthIn: s.topsoilDepthIn,
        allowancePct: s.topsoilAllowancePct,
        bulkPricePerCuYd: bulkPrice,
        bagPrice,
      });
      return {
        eyebrow: s.topsoilMaterial === "fill" ? "Fill dirt needed" : "Topsoil needed",
        primary: fmt1(r.adjustedCuYd),
        unit: "cu yds",
        secondary: `${fmtInt(r.bags)} bags (40 lb / ${TOPSOIL_BAG_CU_FT} cu ft) · includes ${fmt1(r.allowancePct)}% settling allowance`,
        lines: [
          { label: "Before allowance", value: `${fmt2(r.baseCuYd)} cu yd`, check: true },
          { label: `With +${fmt1(r.allowancePct)}% allowance`, value: `${fmt2(r.adjustedCuYd)} cu yd`, check: true },
          { label: "Bagged (0.75 cu ft)", value: `${fmtInt(r.bags)} bags`, check: true },
        ],
        costBulkLabel: "Bulk price ($/cu yd)",
        costBagLabel: "Bag price ($/bag)",
        bulkCost: r.bulkCost,
        baggedCost: r.baggedCost,
        baggedWord: "Bagged",
      };
    }
    case "sod": {
      const r = calcSod({ areaSqFt: totalSqFt, wastePct: s.sodWastePct, palletSqFt: s.sodPalletSqFt, pricePerSqFt: bulkPrice });
      return {
        eyebrow: "Sod needed",
        primary: fmtInt(r.pallets),
        unit: r.pallets === 1 ? "pallet" : "pallets",
        secondary: `${fmtInt(r.rolls)} rolls (${SOD_ROLL_SQ_FT} sq ft) · ${fmtInt(r.sqFtWithWaste)} sq ft with ${r.wastePct}% waste`,
        lines: [
          { label: "Measured area", value: `${fmtInt(r.areaSqFt)} sq ft`, check: true },
          { label: `With ${r.wastePct}% waste`, value: `${fmtInt(r.sqFtWithWaste)} sq ft`, check: true },
          { label: `Pallets (${r.palletSqFt} sq ft)`, value: `${r.pallets} (${fmt2(r.palletsExact)} exact)`, check: true },
          { label: "Rolls (10 sq ft)", value: String(r.rolls), check: true },
        ],
        costBulkLabel: "Price ($/sq ft)",
        costBagLabel: "—",
        bulkCost: r.cost,
        baggedWord: "Bagged",
      };
    }
    case "raised": {
      const recipe: MixIngredient[] =
        s.raisedRecipe === "custom" ? normalizeCustomMix(s.raisedCustom) : MIX_RECIPES[s.raisedRecipe];
      const r = calcRaisedBed(
        zones.map((z) => ({ name: z.zone.name, sqft: z.sqft, heightIn: z.zone.heightIn ?? s.raisedHeightIn })),
        recipe,
      );
      return {
        eyebrow: "Raised bed soil needed",
        primary: fmt1(r.totalCuYd),
        unit: "cu yds",
        secondary: `${fmt1(r.totalCuFt)} cu ft across ${r.beds.length} bed${r.beds.length === 1 ? "" : "s"}`,
        lines: [
          ...r.beds.map((b) => ({ label: `${b.name} (${fmt1(b.heightIn)}" high)`, value: `${fmtInt(b.sqft)} sq ft → ${fmt2(b.cuYd)} cu yd` })),
          ...r.ingredients.map((i) => ({
            label: `${i.name} (${fmtInt(i.fraction * 100)}%)`,
            value: `${fmt2(i.cuYd)} cu yd · ${i.bags} bags (${RAISED_BED_BAG_CU_FT} cu ft)`,
            check: true,
          })),
        ],
        costBulkLabel: "Bulk price ($/cu yd)",
        costBagLabel: "—",
        baggedWord: "Bagged",
      };
    }
  }
}


// ---------- Snapshot for the Pro quote builder (only used on /pro) ----------
const PRO_PAGE = document.body.dataset.pro === "true";

function quoteSnapshot(): CalcSnapshot {
  const s = state.settings;
  const zones = activeZones();
  const totalSqFt = zones.reduce((a, z) => a + z.sqft, 0);
  const base = { calc: state.calc, areaSqFt: totalSqFt, cuYd: 0, bags: 0, tons: 0, sqFt: 0 };
  switch (state.calc) {
    case "mulch": {
      const r = calcMulch({ beds: zones.map((z) => ({ name: z.zone.name, sqft: z.sqft })), depthIn: s.mulchDepthIn, bagCuFt: s.mulchBagCuFt });
      return { ...base, materialLabel: "Mulch", cuYd: r.cuYd, bags: r.bags };
    }
    case "gravel": {
      const mat = GRAVEL_MATERIALS.find((g) => g.id === s.gravelMaterial);
      const r = calcGravel({ areaSqFt: totalSqFt, depthIn: s.gravelDepthIn, tonsPerCuYd: mat ? mat.tonsPerCuYd : s.gravelCustomDensity });
      return { ...base, materialLabel: mat ? mat.label : "Gravel", cuYd: r.cuYd, tons: r.tons };
    }
    case "topsoil": {
      const r = calcTopsoil({ areaSqFt: totalSqFt, depthIn: s.topsoilDepthIn, allowancePct: s.topsoilAllowancePct });
      return { ...base, materialLabel: s.topsoilMaterial === "fill" ? "Fill dirt" : "Topsoil", cuYd: r.adjustedCuYd, bags: r.bags };
    }
    case "sod": {
      const r = calcSod({ areaSqFt: totalSqFt, wastePct: s.sodWastePct, palletSqFt: s.sodPalletSqFt });
      return { ...base, materialLabel: "Sod", sqFt: r.sqFtWithWaste };
    }
    case "raised": {
      const recipe: MixIngredient[] =
        s.raisedRecipe === "custom" ? normalizeCustomMix(s.raisedCustom) : MIX_RECIPES[s.raisedRecipe];
      const r = calcRaisedBed(
        zones.map((z) => ({ name: z.zone.name, sqft: z.sqft, heightIn: z.zone.heightIn ?? s.raisedHeightIn })),
        recipe,
      );
      return { ...base, materialLabel: "Raised bed soil", cuYd: r.totalCuYd, bags: r.ingredients.reduce((a, i) => a + i.bags, 0) };
    }
  }
}

let lastView: ResultView | null = null;

function renderResults(): void {
  const v = computeView();
  lastView = v;
  if (PRO_PAGE) publishSnapshot(quoteSnapshot());
  $("#result-title").textContent = v.eyebrow;
  $("#result-primary").textContent = v.primary;
  $("#result-primary-unit").textContent = v.unit;
  $("#result-secondary").textContent = v.secondary;
  const zones = activeZones();
  const totalSqFt = zones.reduce((a, z) => a + z.sqft, 0);
  $("#result-area").textContent = `${fmtInt(totalSqFt)} sq ft from ${zones.length} area${zones.length === 1 ? "" : "s"}`;

  const bd = $("#breakdown");
  clear(bd);
  if (v.lines.length) {
    const ul = el("ul", { className: "breakdown-list" });
    for (const line of v.lines) {
      ul.append(el("li", {}, [el("span", { text: line.label }), el("span", { className: "num", text: line.value })]));
    }
    bd.append(ul);
  }

  $("#cost-bulk-label").textContent = v.costBulkLabel;
  $("#cost-bag-label").textContent = v.costBagLabel;
  const bagField = $<HTMLInputElement>("#cost-bag");
  bagField.disabled = v.costBagLabel === "—";
  const compare = $("#cost-compare");
  const parts: string[] = [];
  if (v.bulkCost !== undefined) parts.push(`Bulk: ${fmtMoney(v.bulkCost)}`);
  if (v.baggedCost !== undefined) parts.push(`${v.baggedWord}: ${fmtMoney(v.baggedCost)}`);
  if (v.bulkCost !== undefined && v.baggedCost !== undefined) {
    const diff = Math.abs(v.bulkCost - v.baggedCost);
    parts.push(v.bulkCost < v.baggedCost ? `Bulk saves ${fmtMoney(diff)}` : `Bagged saves ${fmtMoney(diff)}`);
  }
  compare.textContent = parts.join(" · ");
  renderPrintSheet();
}

function renderAll(): void {
  renderZones();
  renderResults();
}

// ---------- Share ----------
$("#share-btn").addEventListener("click", async () => {
  const status = $("#share-status");
  let url: string;
  try {
    url = buildShareUrl(window.location.href, { calc: state.calc, zones: state.zones, settings: state.settings });
  } catch (err) {
    if (err instanceof ShareTooLargeError) {
      status.textContent = "This layout is too large to share as a link. Remove some areas or corners and try again.";
      return;
    }
    throw err;
  }
  try {
    await navigator.clipboard.writeText(url);
    status.textContent = "Link copied";
    showToast("Link copied");
  } catch {
    // Clipboard may be blocked; show the link so it can be copied manually.
    status.textContent = "";
    const field = el("input", { className: "share-fallback", attrs: { type: "text", readonly: "readonly", "aria-label": "Share link" } }) as HTMLInputElement;
    field.value = url;
    status.append(field);
    field.select();
  }
  window.history.replaceState(null, "", url);
});

// ---------- Print ----------
function renderPrintSheet(): void {
  const sheet = $("#print-sheet");
  clear(sheet);
  const v = lastView;
  if (!v) return;
  const calcNames: Record<CalcId, string> = {
    mulch: "Mulch",
    gravel: "Gravel & Stone",
    topsoil: state.settings.topsoilMaterial === "fill" ? "Fill Dirt" : "Topsoil",
    sod: "Sod",
    raised: "Raised Bed Soil",
  };
  const head = el("div", { className: "print-head" });
  const titleWrap = el("div");
  titleWrap.append(
    el("p", { className: "print-brand", text: siteConfig.brandName }),
    el("h1", { text: `${calcNames[state.calc]} Shopping List` }),
    el("p", { text: new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" }) }),
  );
  const qrWrap = el("div", { className: "print-qr" });
  head.append(titleWrap, qrWrap);
  sheet.append(head);

  sheet.append(el("h2", { text: "Areas" }));
  const table = el("table", { className: "print-table" });
  const thead = el("thead");
  thead.append(el("tr", {}, [el("th", { text: "Area" }), el("th", { text: "Source" }), el("th", { text: "Included" }), el("th", { text: "Net sq ft" })]));
  table.append(thead);
  const tbody = el("tbody");
  for (const z of state.zones) {
    tbody.append(
      el("tr", {}, [
        el("td", { text: z.name }),
        el("td", { text: manualLabel(z) }),
        el("td", { text: z.included ? "Yes" : "No" }),
        el("td", { className: "num", text: fmtInt(zoneAreaSqFeet(z)) }),
      ]),
    );
  }
  const total = totalIncludedSqFeet(state.zones);
  tbody.append(el("tr", { className: "print-total" }, [el("td", { text: "Total (included)" }), el("td"), el("td"), el("td", { className: "num", text: fmtInt(total) })]));
  table.append(tbody);
  sheet.append(table);

  sheet.append(el("h2", { text: "Shopping List" }));
  const ul = el("ul", { className: "print-list" });
  ul.append(el("li", { text: `${v.eyebrow}: ${v.primary} ${v.unit}` }));
  ul.append(el("li", { text: v.secondary }));
  for (const line of v.lines) {
    if (line.check) ul.append(el("li", { text: `${line.label}: ${line.value}` }));
  }
  sheet.append(ul);

  let url = "";
  try {
    url = buildShareUrl(window.location.href, { calc: state.calc, zones: state.zones, settings: state.settings });
  } catch {
    url = `${window.location.origin}/`;
  }
  const link = el("p", { className: "print-url" });
  link.append(el("span", { text: "Reopen this calculation: " }), el("span", { className: "print-url-text", text: url }));
  sheet.append(link, el("p", { className: "print-disclaimer", text: DISCLAIMER }));

  QRCode.toDataURL(url, { margin: 1, width: 160, errorCorrectionLevel: "L" })
    .then((dataUrl) => {
      const img = el("img", { attrs: { alt: "QR code linking to this calculation", width: "96", height: "96" } }) as HTMLImageElement;
      img.src = dataUrl;
      qrWrap.append(img);
    })
    .catch(() => {
      /* QR is optional; the URL text is always printed. */
    });
}

$("#print-btn").addEventListener("click", () => {
  renderPrintSheet();
  window.setTimeout(() => window.print(), 150);
});


function renderMapAttribution(target: HTMLElement, parts: AttributionPart[]): void {
  target.replaceChildren();
  for (const part of parts) {
    if (part.href && /^https:\/\//.test(part.href)) {
      const a = document.createElement("a");
      a.href = part.href;
      a.textContent = part.text;
      a.rel = "noopener noreferrer";
      a.target = "_blank";
      target.append(a);
    } else {
      target.append(document.createTextNode(part.text));
    }
  }
}

// ---------- Static copy ----------
renderMapAttribution($("#map-attribution"), siteConfig.tiles.attributionParts);
const imageryNote = document.querySelector<HTMLElement>(".imagery-note");
if (imageryNote) imageryNote.textContent = siteConfig.tiles.imageryNote;
$("#disclaimer-near").textContent = DISCLAIMER;
$("#disclaimer-footer").textContent = DISCLAIMER;
$("#footer-brand").textContent = `© ${new Date().getFullYear()} ${siteConfig.brandName}`;
document.querySelectorAll<HTMLElement>("[data-brand]").forEach((n) => (n.textContent = siteConfig.brandName));

// Ad slots: reserve space; real ads load only when enabled and configured.
if (siteConfig.ads.enabled && siteConfig.ads.adsenseClient) {
  // Intentionally left for launch: insert the AdSense script and <ins> units here,
  // and update the Content-Security-Policy in public/_headers accordingly.
}

// ---------- Init ----------
syncSettingsToInputs();
readSettingsFromInputs();
updateManualPreview();
setCalc(state.calc);
updateToolbar();
trace.setZones(state.zones);
if (shareNotice) {
  showToast(shareNotice);
  const traced = state.zones.find((z) => !z.manual && z.outer.length >= 3);
  if (traced) window.setTimeout(() => trace.fitZone(traced), 300);
}

const WELCOME_KEY = "ywb-welcome-dismissed";
function setupWelcomeBanner(): void {
  const banner = document.querySelector<HTMLElement>("#welcome-banner");
  const dismiss = document.querySelector<HTMLButtonElement>("#welcome-dismiss");
  if (!banner || !dismiss) return;
  try {
    if (sessionStorage.getItem(WELCOME_KEY) === "1") banner.hidden = true;
  } catch {
    /* storage may be blocked */
  }
  dismiss.addEventListener("click", () => {
    banner.hidden = true;
    try {
      sessionStorage.setItem(WELCOME_KEY, "1");
    } catch {
      /* storage may be blocked */
    }
  });
}
setupWelcomeBanner();

import { setupProStrip } from "./lib/proStrip";

setupProStrip();
