/**
 * Satellite tracing map (Leaflet).
 * - Desktop: click to place corners, dashed rubber-band line, click the first
 *   corner or double-click to close, drag vertex handles to refine.
 * - Touch (default): Pin-Drop Reticle Mode. A fixed crosshair sits at the map
 *   center; the user pans the imagery and taps "+ Drop Corner".
 */
import L from "leaflet";
import { siteConfig } from "../config/siteConfig";
import { tileUrlTemplate } from "../config/tileProviders";
import { cleanRing, netAreaSqFeet, ringAreaSqFeet, ringCentroid, type LatLng } from "../lib/geo";
import { zoneColor, type Zone } from "../lib/zones";
import { fmtInt } from "../lib/dom";

function defaultFormatArea(sqft: number): string {
  return `${fmtInt(sqft)} sq ft`;
}

export type DrawMode = "reticle" | "tap";
export type ShapeKind = "area" | "cutout";

export interface TraceMapCallbacks {
  onZonesChanged: () => void;
  onStatus: (message: string) => void;
  /** Optional area formatter so labels can follow the imperial/metric setting. */
  formatArea?: (sqft: number) => string;
  onDraftChanged: (draft: DraftInfo) => void;
}

export interface DraftInfo {
  active: boolean;
  kind: ShapeKind;
  vertices: number;
}

interface Draft {
  kind: ShapeKind;
  points: LatLng[];
  targetZoneId: string | null;
}

const CLOSE_PIXEL_TOLERANCE = 14;

export class TraceMap {
  readonly map: L.Map;
  private zoneLayer = L.layerGroup();
  private draftLayer = L.layerGroup();
  private handleLayer = L.layerGroup();
  private draft: Draft | null = null;
  private mode: DrawMode;
  private cursor: L.LatLng | null = null;
  private zones: Zone[] = [];
  private selectedZoneId: string | null = null;

  constructor(
    container: HTMLElement,
    private cb: TraceMapCallbacks,
  ) {
    const t = siteConfig.tiles;
    this.map = L.map(container, {
      center: [siteConfig.map.defaultCenter.lat, siteConfig.map.defaultCenter.lng],
      zoom: siteConfig.map.defaultZoom,
      minZoom: t.minZoom,
      maxZoom: t.maxZoom,
      doubleClickZoom: false,
      zoomControl: true,
      attributionControl: true,
    });
    const url = tileUrlTemplate(t);
    L.tileLayer(url, {
      maxNativeZoom: t.maxNativeZoom,
      maxZoom: t.maxZoom,
      minZoom: t.minZoom,
      tileSize: t.tileSize,
      attribution: t.attribution,
      crossOrigin: t.crossOrigin,
      detectRetina: false,
    }).addTo(this.map);

    this.zoneLayer.addTo(this.map);
    this.draftLayer.addTo(this.map);
    this.handleLayer.addTo(this.map);

    const coarse = window.matchMedia("(pointer: coarse)").matches || window.innerWidth < 1024;
    this.mode = coarse ? "reticle" : "tap";

    this.map.on("click", (e: L.LeafletMouseEvent) => this.onMapClick(e));
    this.map.on("dblclick", () => this.onDoubleClick());
    this.map.on("mousemove", (e: L.LeafletMouseEvent) => {
      if (this.mode === "tap" && this.draft) {
        this.cursor = e.latlng;
        this.renderDraft();
      }
    });
    this.map.on("move", () => {
      if (this.mode === "reticle" && this.draft) this.renderDraft();
    });
  }

  // ---------- public API ----------

  getMode(): DrawMode {
    return this.mode;
  }

  setMode(mode: DrawMode): void {
    this.mode = mode;
    this.cursor = null;
    this.renderDraft();
    this.cb.onStatus(
      mode === "reticle"
        ? "Pin-drop mode: move the map so the crosshair is on a corner, then tap + Drop Corner."
        : "Tap mode: tap the imagery to place each corner.",
    );
  }

  private fmtArea(sqft: number): string {
    return (this.cb.formatArea ?? defaultFormatArea)(sqft);
  }

  /** Re-render labels, e.g. after the unit system changes. */
  refreshLabels(): void {
    this.setZones(this.zones);
  }

  setZones(zones: Zone[]): void {
    this.zones = zones;
    this.renderZones();
  }

  setSelectedZone(id: string | null): void {
    this.selectedZoneId = id;
    this.renderZones();
  }

  getDraft(): DraftInfo {
    return { active: this.draft !== null, kind: this.draft?.kind ?? "area", vertices: this.draft?.points.length ?? 0 };
  }

  isDrawing(): boolean {
    return this.draft !== null;
  }

  /** Begin a new outer area. */
  startArea(): void {
    if (this.draft && this.draft.points.length >= 3) this.finishShape();
    this.draft = { kind: "area", points: [], targetZoneId: null };
    this.afterDraftChange();
    this.cb.onStatus(
      this.mode === "reticle"
        ? "Move the map to place the crosshair on the first corner, then tap + Drop Corner."
        : "Click the imagery to place the first corner.",
    );
  }

  /** Begin a cutout inside the selected (or last) traced zone. */
  startCutout(targetZoneId: string | null): boolean {
    const target = this.resolveCutoutTarget(targetZoneId);
    if (!target) {
      this.cb.onStatus("Trace or select an area first, then subtract a cutout from it.");
      return false;
    }
    if (this.draft && this.draft.points.length >= 3) this.finishShape();
    this.draft = { kind: "cutout", points: [], targetZoneId: target.id };
    this.selectedZoneId = target.id;
    this.afterDraftChange();
    this.cb.onStatus(`Tracing a cutout inside "${target.name}". Close the shape to subtract it.`);
    return true;
  }

  /** Add a corner at the reticle (map center) or, in tap mode, do nothing. */
  dropCornerAtReticle(): void {
    if (!this.draft) this.startArea();
    const c = this.map.getCenter();
    this.addPoint([c.lat, c.lng]);
  }

  undo(): void {
    if (this.draft) {
      if (this.draft.points.length > 0) {
        this.draft.points.pop();
        this.afterDraftChange();
        return;
      }
      this.cancelDraft();
      return;
    }
    this.cb.onStatus("Nothing to undo.");
  }

  cancelDraft(): void {
    this.draft = null;
    this.cursor = null;
    this.afterDraftChange();
  }

  /** Close the current draft and commit it. Returns the committed zone id, if any. */
  finishShape(): string | null {
    const d = this.draft;
    if (!d) return null;
    const pts = cleanRing(d.points);
    if (pts.length < 3) {
      this.cb.onStatus("Add at least 3 corners before finishing the shape.");
      return null;
    }
    this.draft = null;
    this.cursor = null;
    if (d.kind === "area") {
      const zone: Zone = {
        id: `z${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
        name: `Area ${this.zones.length + 1}`,
        colorIndex: this.zones.length,
        included: true,
        outer: pts,
        cutouts: [],
      };
      this.zones.push(zone);
      this.selectedZoneId = zone.id;
      this.renderZones();
      this.afterDraftChange();
      this.cb.onZonesChanged();
      this.cb.onStatus(`${zone.name} added: ${this.fmtArea(netAreaSqFeet(zone))}.`);
      return zone.id;
    }
    const target = this.zones.find((z) => z.id === d.targetZoneId);
    if (target && !target.manual) {
      target.cutouts.push(pts);
      this.renderZones();
      this.afterDraftChange();
      this.cb.onZonesChanged();
      this.cb.onStatus(`Cutout subtracted from "${target.name}". Net ${this.fmtArea(netAreaSqFeet(target))}.`);
      return target.id;
    }
    this.afterDraftChange();
    return null;
  }

  flyTo(lat: number, lng: number, zoom = siteConfig.map.locateZoom): void {
    this.map.flyTo([lat, lng], Math.min(zoom, siteConfig.tiles.maxZoom), { duration: 1.2 });
  }

  fitZone(zone: Zone): void {
    if (zone.manual || zone.outer.length < 3) return;
    this.map.fitBounds(L.latLngBounds(zone.outer.map(([lat, lng]) => L.latLng(lat, lng))), {
      padding: [40, 40],
      maxZoom: siteConfig.tiles.maxZoom,
    });
  }

  invalidate(): void {
    this.map.invalidateSize();
  }

  // ---------- internals ----------

  private resolveCutoutTarget(id: string | null): Zone | null {
    const traced = this.zones.filter((z) => !z.manual && z.outer.length >= 3);
    if (id) {
      const z = traced.find((x) => x.id === id);
      if (z) return z;
    }
    if (this.selectedZoneId) {
      const z = traced.find((x) => x.id === this.selectedZoneId);
      if (z) return z;
    }
    return traced[traced.length - 1] ?? null;
  }

  private onMapClick(e: L.LeafletMouseEvent): void {
    if (this.mode !== "tap") return;
    if (!this.draft) this.startArea();
    const d = this.draft!;
    if (d.points.length >= 3) {
      const first = this.map.latLngToContainerPoint(L.latLng(d.points[0]![0], d.points[0]![1]));
      const here = this.map.latLngToContainerPoint(e.latlng);
      if (first.distanceTo(here) <= CLOSE_PIXEL_TOLERANCE) {
        this.finishShape();
        return;
      }
    }
    this.addPoint([e.latlng.lat, e.latlng.lng]);
  }

  private onDoubleClick(): void {
    if (this.mode !== "tap" || !this.draft) return;
    // The double-click's second click already added a near-duplicate point; drop it.
    const pts = this.draft.points;
    if (pts.length >= 2) {
      const a = pts[pts.length - 1]!;
      const b = pts[pts.length - 2]!;
      const pa = this.map.latLngToContainerPoint(L.latLng(a[0], a[1]));
      const pb = this.map.latLngToContainerPoint(L.latLng(b[0], b[1]));
      if (pa.distanceTo(pb) <= 6) pts.pop();
    }
    this.finishShape();
  }

  private addPoint(p: LatLng): void {
    if (!this.draft) return;
    if (this.draft.points.length >= siteConfig.limits.maxVerticesPerRing) {
      this.cb.onStatus("This shape has reached the maximum number of corners.");
      return;
    }
    this.draft.points.push(p);
    this.afterDraftChange();
  }

  private afterDraftChange(): void {
    this.renderDraft();
    this.cb.onDraftChanged(this.getDraft());
  }

  private renderDraft(): void {
    this.draftLayer.clearLayers();
    const d = this.draft;
    if (!d) return;
    const color = d.kind === "cutout" ? "#B91C1C" : "#1F4E3D";
    const latlngs = d.points.map(([lat, lng]) => L.latLng(lat, lng));

    let preview: L.LatLng | null = null;
    if (this.mode === "reticle") preview = this.map.getCenter();
    else if (this.cursor) preview = this.cursor;

    if (latlngs.length >= 2) {
      L.polygon(latlngs, { color, weight: 2, fillColor: color, fillOpacity: 0.18, interactive: false }).addTo(
        this.draftLayer,
      );
    } else if (latlngs.length === 1) {
      L.polyline(latlngs, { color, weight: 2, interactive: false }).addTo(this.draftLayer);
    }
    if (preview && latlngs.length >= 1) {
      const rubber = [latlngs[latlngs.length - 1]!, preview];
      if (latlngs.length >= 2) rubber.push(latlngs[0]!);
      L.polyline(rubber, { color, weight: 2, dashArray: "6 6", interactive: false }).addTo(this.draftLayer);
    }

    d.points.forEach((p, i) => {
      const isFirst = i === 0;
      L.circleMarker([p[0], p[1]], {
        radius: isFirst ? 8 : 5,
        color: "#ffffff",
        weight: 2,
        fillColor: color,
        fillOpacity: 1,
        interactive: false,
      }).addTo(this.draftLayer);
    });

    const previewPts = preview && d.points.length >= 1 ? [...d.points, [preview.lat, preview.lng] as LatLng] : d.points;
    if (previewPts.length >= 3) {
      const area = ringAreaSqFeet(previewPts);
      const c = ringCentroid(previewPts);
      if (c) {
        const label = L.divIcon({
          className: "area-pill",
          html: "",
          iconSize: undefined,
        });
        const marker = L.marker([c[0], c[1]], { icon: label, interactive: false, keyboard: false }).addTo(
          this.draftLayer,
        );
        const node = marker.getElement();
        if (node) node.textContent = `${this.fmtArea(area)}`;
      }
    }
  }

  private renderZones(): void {
    this.zoneLayer.clearLayers();
    this.handleLayer.clearLayers();
    for (const z of this.zones) {
      if (z.manual || z.outer.length < 3) continue;
      const color = zoneColor(z);
      const rings: L.LatLngExpression[][] = [
        z.outer.map(([lat, lng]) => [lat, lng] as [number, number]),
        ...z.cutouts.map((c) => c.map(([lat, lng]) => [lat, lng] as [number, number])),
      ];
      const selected = z.id === this.selectedZoneId;
      const poly = L.polygon(rings, {
        color,
        weight: selected ? 4 : 2.5,
        fillColor: color,
        fillOpacity: z.included ? 0.32 : 0.1,
        dashArray: z.included ? undefined : "5 5",
      }).addTo(this.zoneLayer);
      poly.on("click", (e: L.LeafletMouseEvent) => {
        if (this.draft) return;
        L.DomEvent.stopPropagation(e);
        this.selectedZoneId = z.id;
        this.renderZones();
      });
      const c = ringCentroid(z.outer);
      if (c) {
        const m = L.marker([c[0], c[1]], {
          icon: L.divIcon({ className: "area-pill area-pill--saved", html: "" }),
          interactive: false,
          keyboard: false,
        }).addTo(this.zoneLayer);
        const node = m.getElement();
        if (node) node.textContent = `${z.name} · ${this.fmtArea(netAreaSqFeet(z))}`;
      }
      if (!this.draft) this.addHandles(z, color);
    }
  }

  private addHandles(z: Zone, color: string): void {
    const rings: LatLng[][] = [z.outer, ...z.cutouts];
    rings.forEach((ring, ringIdx) => {
      ring.forEach((p, i) => {
        const icon = L.divIcon({
          className: "vertex-handle",
          html: "",
          iconSize: [18, 18],
          iconAnchor: [9, 9],
        });
        const marker = L.marker([p[0], p[1]], { icon, draggable: true, keyboard: false }).addTo(this.handleLayer);
        const node = marker.getElement();
        if (node) node.style.borderColor = ringIdx === 0 ? color : "#B91C1C";
        marker.on("drag", () => {
          const ll = marker.getLatLng();
          ring[i] = [ll.lat, ll.lng];
          this.renderZonesLive(z);
        });
        marker.on("dragend", () => {
          this.renderZones();
          this.cb.onZonesChanged();
        });
      });
    });
  }

  /** Update saved polygon geometry while dragging without rebuilding handles. */
  private renderZonesLive(changed: Zone): void {
    this.zoneLayer.clearLayers();
    for (const z of this.zones) {
      if (z.manual || z.outer.length < 3) continue;
      const color = zoneColor(z);
      const rings: L.LatLngExpression[][] = [
        z.outer.map(([lat, lng]) => [lat, lng] as [number, number]),
        ...z.cutouts.map((c) => c.map(([lat, lng]) => [lat, lng] as [number, number])),
      ];
      L.polygon(rings, {
        color,
        weight: z.id === this.selectedZoneId ? 4 : 2.5,
        fillColor: color,
        fillOpacity: z.included ? 0.32 : 0.1,
        interactive: false,
      }).addTo(this.zoneLayer);
      if (z === changed) {
        const c = ringCentroid(z.outer);
        if (c) {
          const m = L.marker([c[0], c[1]], {
            icon: L.divIcon({ className: "area-pill area-pill--saved", html: "" }),
            interactive: false,
            keyboard: false,
          }).addTo(this.zoneLayer);
          const node = m.getElement();
          if (node) node.textContent = `${z.name} · ${this.fmtArea(netAreaSqFeet(z))}`;
        }
      }
    }
  }
}
