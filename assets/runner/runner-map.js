/* Dependency-free slippy map for Jetro Runner.
   OpenStreetMap raster tiles + SVG route/marker overlay, pan, zoom, click.
   Falls back to a readable grid when tiles are unavailable (offline). */
(function (root, factory) {
  const Core = root && root.JetroRunnerCore
    ? root.JetroRunnerCore
    : (typeof require === "function" ? require("./runner-core.js") : null);
  const api = factory(Core);
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.RunnerMap = api;
})(typeof window !== "undefined" ? window : globalThis, function (Core) {
  "use strict";

  const TILE_SIZE = 256;
  const TILE_PROVIDERS = [
    {
      id: "esri",
      url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}",
      attribution: "Tiles © Esri · HERE, Garmin, OpenStreetMap contributors",
    },
    {
      id: "osm",
      url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
      attribution: "© OpenStreetMap contributors",
    },
  ];
  const TILE_URL = TILE_PROVIDERS[0].url;
  const DEFAULT_CENTER = { lat: -6.2, lng: 106.8166 };
  const SVG_NS = "http://www.w3.org/2000/svg";

  function clampLat(lat) {
    return Math.max(-85.05112878, Math.min(85.05112878, Number(lat) || 0));
  }

  function project(lat, lng, zoom) {
    const scale = TILE_SIZE * 2 ** zoom;
    const sinLat = Math.sin((clampLat(lat) * Math.PI) / 180);
    return {
      x: ((Number(lng) + 180) / 360) * scale,
      y: (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale,
    };
  }

  function unproject(x, y, zoom) {
    const scale = TILE_SIZE * 2 ** zoom;
    const lng = (x / scale) * 360 - 180;
    const n = Math.PI - (2 * Math.PI * y) / scale;
    const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
    return { lat, lng };
  }

  function toPointArray(input) {
    if (!Array.isArray(input)) return [];
    return input
      .map((p) => {
        if (!p) return null;
        if (Array.isArray(p)) return { lat: Number(p[1]), lng: Number(p[0]) };
        const lat = Number(p.lat ?? p.latitude);
        const lng = Number(p.lng ?? p.lon ?? p.longitude);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
        return { lat, lng };
      })
      .filter(Boolean);
  }

  function el(tag, className, attrs = {}) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    for (const [key, value] of Object.entries(attrs)) {
      if (value != null) node.setAttribute(key, String(value));
    }
    return node;
  }

  function svgEl(tag, attrs = {}) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attrs)) {
      if (value != null) node.setAttribute(key, String(value));
    }
    return node;
  }

  class RunnerMap {
    constructor(container, options = {}) {
      if (!container) throw new Error("RunnerMap membutuhkan container.");
      this.container = container;
      this.options = {
        center: options.center || DEFAULT_CENTER,
        zoom: options.zoom || 15,
        minZoom: options.minZoom || 3,
        maxZoom: options.maxZoom || 18,
        interactive: options.interactive !== false,
        showAttribution: options.showAttribution !== false,
        showLocate: options.showLocate !== false,
        className: options.className || "",
      };
      this.center = { ...this.options.center };
      this.zoom = this.options.zoom;
      this.route = [];
      this.markers = [];
      this.replayMarker = null;
      this.searchMarker = null;
      this.locationMarker = null;
      this.liveMarkers = [];
      this._clickHandler = null;
      this._tiles = new Map();
      this._drag = null;
      this._pointers = new Map();
      this._pinch = null;
      this._searchAbort = null;
      this._locateTimer = null;
      this._moved = false;
      this._rendered = false;
      this._tileErrors = 0;
      this._tileLoaded = 0;
      this._providerIndex = 0;
      this._providerSwitches = 0;
      this._destroyed = false;
      this._build();
      this._bind();
      this._resizeObserver = typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => this.invalidate())
        : null;
      if (this._resizeObserver) this._resizeObserver.observe(this.root);
      requestAnimationFrame(() => this.invalidate());
    }

    _build() {
      this.container.innerHTML = "";
      this.root = el("div", `rn-map ${this.options.className}`.trim());
      this.root.setAttribute("role", "application");
      this.root.setAttribute("aria-label", "Peta rute");
      this.root.setAttribute("tabindex", "0");
      this.root.innerHTML = `
        <div class="rn-map-grid" aria-hidden="true"></div>
        <div class="rn-map-tiles" aria-hidden="true"></div>
        <svg class="rn-map-overlay" aria-hidden="true"></svg>
        <div class="rn-map-search">
          <button type="button" class="rn-map-search-toggle" data-map-search-toggle aria-label="Cari tempat">⌕</button>
          <form class="rn-map-search-form" data-map-search-form hidden>
            <input type="search" data-map-search-input placeholder="Cari tempat, alamat, kota…" autocomplete="off" aria-label="Cari tempat di peta">
            <button type="submit" data-map-search-submit aria-label="Cari">Cari</button>
          </form>
          <div class="rn-map-search-results" data-map-search-results hidden></div>
        </div>
        <div class="rn-map-controls">
          <button type="button" data-map-action="locate" aria-label="Lihat lokasi saya" title="Lihat lokasi saya">◎</button>
          <button type="button" data-map-action="zoom-in" aria-label="Perbesar peta">+</button>
          <button type="button" data-map-action="zoom-out" aria-label="Perkecil peta">−</button>
          <button type="button" data-map-action="fit" aria-label="Sesuaikan rute">⤢</button>
        </div>
        <div class="rn-map-note" data-map-note hidden></div>
        <div class="rn-map-scale" aria-hidden="true"><span></span><b></b></div>
        <div class="rn-map-attribution">Tiles © Esri · OpenStreetMap contributors</div>
        <div class="rn-map-offline" hidden>Peta offline — rute tetap ditampilkan</div>
      `;
      this.container.appendChild(this.root);
      this.tiles = this.root.querySelector(".rn-map-tiles");
      this.overlay = this.root.querySelector(".rn-map-overlay");
      this.controls = this.root.querySelector(".rn-map-controls");
      this.scale = this.root.querySelector(".rn-map-scale");
      this.offline = this.root.querySelector(".rn-map-offline");
      this.search = this.root.querySelector(".rn-map-search");
      this.note = this.root.querySelector("[data-map-note]");
      if (!this.options.interactive) {
        this.root.classList.add("is-static");
        this.controls.hidden = true;
        if (this.search) this.search.hidden = true;
      } else if (!this.options.showLocate) {
        const locate = this.controls.querySelector('[data-map-action="locate"]');
        if (locate) locate.hidden = true;
      }
      if (!this.options.showAttribution) {
        const attr = this.root.querySelector(".rn-map-attribution");
        if (attr) attr.hidden = true;
      }
    }

    _bind() {
      this.root.addEventListener("pointerdown", (event) => this._onPointerDown(event));
      this.root.addEventListener("pointermove", (event) => this._onPointerMove(event));
      this.root.addEventListener("pointerup", (event) => this._onPointerUp(event));
      this.root.addEventListener("pointercancel", (event) => this._onPointerCancel(event));
      this.root.addEventListener("wheel", (event) => this._onWheel(event), { passive: false });
      this.root.addEventListener("dblclick", (event) => {
        if (!this.options.interactive) return;
        if (event.target.closest(".rn-map-search, .rn-map-controls")) return;
        event.preventDefault();
        const point = this._eventLatLng(event);
        if (point) {
          this.center = point;
          this.setZoom(this.zoom + 1);
        }
      });
      this.controls.addEventListener("click", (event) => {
        const button = event.target.closest("[data-map-action]");
        if (!button) return;
        event.preventDefault();
        event.stopPropagation();
        const action = button.dataset.mapAction;
        if (action === "zoom-in") this.setZoom(this.zoom + 1);
        if (action === "zoom-out") this.setZoom(this.zoom - 1);
        if (action === "fit") this.fit(this.route.length ? this.route : this.markers.map((m) => m), 50);
        if (action === "locate") this.locate();
      });
      this._bindSearch();
      this.root.addEventListener("keydown", (event) => {
        if (!this.options.interactive) return;
        if (event.target.closest(".rn-map-search")) return;
        if (event.key === "+" || event.key === "=") this.setZoom(this.zoom + 1);
        if (event.key === "-") this.setZoom(this.zoom - 1);
        if (event.key === "ArrowLeft") this.panBy(-80, 0);
        if (event.key === "ArrowRight") this.panBy(80, 0);
        if (event.key === "ArrowUp") this.panBy(0, -80);
        if (event.key === "ArrowDown") this.panBy(0, 80);
      });
    }

    _bindSearch() {
      if (!this.search || !this.options.interactive) return;
      const toggle = this.search.querySelector("[data-map-search-toggle]");
      const form = this.search.querySelector("[data-map-search-form]");
      const input = this.search.querySelector("[data-map-search-input]");
      const results = this.search.querySelector("[data-map-search-results]");
      if (!toggle || !form || !input || !results) return;
      toggle.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        form.hidden = !form.hidden;
        if (!form.hidden) {
          setTimeout(() => input.focus({ preventScroll: true }), 20);
        } else {
          results.hidden = true;
        }
      });
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        event.stopPropagation();
        this._searchPlaces(input.value.trim(), results);
      });
      form.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
          form.hidden = true;
          results.hidden = true;
          event.stopPropagation();
        }
      });
      this.search.addEventListener("pointerdown", (event) => event.stopPropagation());
      this.search.addEventListener("click", (event) => event.stopPropagation());
    }

    async _searchPlaces(query, results) {
      if (!query) return;
      if (this._searchAbort) {
        try { this._searchAbort.abort(); } catch (e) { /* noop */ }
      }
      const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
      this._searchAbort = controller;
      results.hidden = false;
      results.innerHTML = `<div class="rn-map-search-note">Mencari “${Core.esc(query)}”…</div>`;
      try {
        const url = "https://photon.komoot.io/api/?q=" +
          encodeURIComponent(query) +
          "&limit=6&lang=en";
        const response = await fetch(url, {
          signal: controller ? controller.signal : undefined,
        });
        if (!response.ok) throw new Error("Pencarian gagal.");
        const data = await response.json();
        const features = Array.isArray(data.features) ? data.features : [];
        if (!features.length) {
          results.innerHTML = `<div class="rn-map-search-note">Tempat tidak ditemukan.</div>
            <div class="rn-map-search-credit">Data © OpenStreetMap · Photon</div>`;
          return;
        }
        const rows = features.map((feature, index) => {
          const props = feature.properties || {};
          const coords = feature.geometry && feature.geometry.coordinates;
          if (!Array.isArray(coords) || coords.length < 2) return "";
          const name = props.name || props.street || props.city || props.state || "Lokasi";
          const detail = [props.street, props.district, props.city, props.state, props.country]
            .filter(Boolean)
            .filter((value, i, arr) => arr.indexOf(value) === i && value !== name)
            .join(" · ");
          return `<button type="button" class="rn-map-search-result" data-map-search-result="${index}">
            <b>${Core.esc(name)}</b>
            <small>${Core.esc(detail || props.osm_value || "Lokasi")}</small>
          </button>`;
        }).join("");
        results.innerHTML = `${rows}
          <div class="rn-map-search-credit">Data © OpenStreetMap · Photon</div>`;
        results.querySelectorAll("[data-map-search-result]").forEach((button) => {
          button.addEventListener("click", (event) => {
            event.preventDefault();
            event.stopPropagation();
            const feature = features[Number(button.dataset.mapSearchResult)];
            if (feature) this._selectSearchResult(feature, results);
          });
        });
      } catch (error) {
        if (error && error.name === "AbortError") return;
        results.innerHTML = `<div class="rn-map-search-note">Pencarian tidak tersedia${navigator.onLine === false ? " saat offline" : ""}. Coba lagi.</div>`;
      }
    }

    _selectSearchResult(feature, results) {
      const coords = feature.geometry && feature.geometry.coordinates;
      if (!Array.isArray(coords) || coords.length < 2) return;
      const lng = Number(coords[0]);
      const lat = Number(coords[1]);
      const props = feature.properties || {};
      const name = props.name || props.street || props.city || "Lokasi";
      const extent = Array.isArray(props.extent) && props.extent.length === 4
        ? props.extent.map(Number)
        : null;
      if (extent && extent.every((v) => Number.isFinite(v))) {
        this.fit([
          { lat: extent[1], lng: extent[0] },
          { lat: extent[3], lng: extent[2] },
        ], 60);
      } else {
        this.setView({ lat, lng }, Math.max(this.zoom, 15));
      }
      this.setSearchMarker({ lat, lng, label: name });
      if (results) results.hidden = true;
      this.emit("search", { lat, lng, name });
    }

    _onPointerDown(event) {
      if (!this.options.interactive) return;
      if (event.target.closest(".rn-map-controls, .rn-map-search")) return;
      if (event.button !== undefined && event.button !== 0 && event.pointerType === "mouse") return;
      event.preventDefault();
      this._pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      try { this.root.setPointerCapture(event.pointerId); } catch (e) { /* noop */ }
      if (this._pointers.size === 1) {
        this._drag = {
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          center: { ...this.center },
        };
        this._moved = false;
        this.root.classList.add("is-dragging");
      } else if (this._pointers.size === 2) {
        const points = [...this._pointers.values()];
        const distance = Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
        if (distance < 8) return;
        const rect = this.root.getBoundingClientRect();
        const midX = (points[0].x + points[1].x) / 2 - rect.left;
        const midY = (points[0].y + points[1].y) / 2 - rect.top;
        const anchor = this._screenToLatLng(midX, midY);
        this._drag = null;
        this._moved = true;
        this._pinch = {
          distance,
          zoom: this.zoom,
          anchor,
        };
        this.root.classList.remove("is-dragging");
        this.root.classList.add("is-pinching");
      }
    }

    _onPointerMove(event) {
      if (!this._pointers.has(event.pointerId)) return;
      this._pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (this._pinch && this._pointers.size >= 2) {
        const points = [...this._pointers.values()].slice(0, 2);
        const distance = Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
        if (distance < 8 || this._pinch.distance < 8) return;
        const rect = this.root.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const midX = (points[0].x + points[1].x) / 2 - rect.left;
        const midY = (points[0].y + points[1].y) / 2 - rect.top;
        const targetZoom = Math.max(
          this.options.minZoom,
          Math.min(this.options.maxZoom, this._pinch.zoom + Math.log2(distance / this._pinch.distance))
        );
        const anchorPx = project(this._pinch.anchor.lat, this._pinch.anchor.lng, targetZoom);
        const next = unproject(
          anchorPx.x - (midX - rect.width / 2),
          anchorPx.y - (midY - rect.height / 2),
          targetZoom
        );
        this.zoom = targetZoom;
        this.center = {
          lat: Math.max(-85, Math.min(85, next.lat)),
          lng: ((next.lng + 540) % 360) - 180,
        };
        this._render(true);
        this.emit("zoom", { zoom: this.zoom });
        return;
      }
      if (!this._drag || this._drag.pointerId !== event.pointerId) return;
      const dx = event.clientX - this._drag.startX;
      const dy = event.clientY - this._drag.startY;
      if (Math.abs(dx) + Math.abs(dy) > 4) this._moved = true;
      if (!this._moved) return;
      const rect = this.root.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const centerPx = project(this._drag.center.lat, this._drag.center.lng, this.zoom);
      const next = unproject(centerPx.x - dx, centerPx.y - dy, this.zoom);
      this.center = {
        lat: Math.max(-85, Math.min(85, next.lat)),
        lng: ((next.lng + 540) % 360) - 180,
      };
      this._setPanTransform(dx, dy);
      this.emit("move", { center: { ...this.center }, zoom: this.zoom });
    }

    _setPanTransform(dx = 0, dy = 0) {
      const transform = dx || dy ? `translate3d(${dx}px, ${dy}px, 0)` : "";
      if (this.tiles) this.tiles.style.transform = transform;
      if (this.overlay) this.overlay.style.transform = transform;
    }

    _onPointerUp(event) {
      const hadPinch = !!this._pinch;
      this._pointers.delete(event.pointerId);
      try { this.root.releasePointerCapture(event.pointerId); } catch (e) { /* noop */ }
      if (hadPinch) {
        if (this._pointers.size < 2) {
          this._pinch = null;
          this.root.classList.remove("is-pinching");
        }
        this._drag = null;
        return;
      }
      if (!this._drag || this._drag.pointerId !== event.pointerId) return;
      const moved = this._moved;
      this._drag = null;
      this._moved = false;
      this.root.classList.remove("is-dragging");
      if (moved) {
        this._setPanTransform(0, 0);
        this._render(true);
      }
      if (!moved && this._clickHandler) {
        if (event.target.closest(".rn-map-search, .rn-map-controls")) return;
        const point = this._eventLatLng(event);
        if (point) this._clickHandler(point, event);
      }
    }

    _onPointerCancel(event) {
      const moved = this._moved;
      this._pointers.delete(event.pointerId);
      this._pinch = null;
      this._drag = null;
      this._moved = false;
      this._setPanTransform(0, 0);
      this.root.classList.remove("is-pinching", "is-dragging");
      if (moved) this._render(true);
    }

    _screenToLatLng(x, y) {
      const centerPx = project(this.center.lat, this.center.lng, this.zoom);
      return unproject(centerPx.x + x - this._width / 2, centerPx.y + y - this._height / 2, this.zoom);
    }

    _onWheel(event) {
      if (!this.options.interactive) return;
      if (event.target.closest(".rn-map-search")) return;
      event.preventDefault();
      const delta = event.deltaY > 0 ? -1 : 1;
      this.setZoom(this.zoom + delta, event);
    }

    _eventLatLng(event) {
      const rect = this.root.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      const centerPx = project(this.center.lat, this.center.lng, this.zoom);
      return unproject(centerPx.x + x - rect.width / 2, centerPx.y + y - rect.height / 2, this.zoom);
    }

    setClickHandler(handler) {
      this._clickHandler = typeof handler === "function" ? handler : null;
      this.root.classList.toggle("is-clickable", !!this._clickHandler);
      return this;
    }

    setView(center, zoom = this.zoom) {
      if (center) this.center = { lat: Number(center.lat), lng: Number(center.lng) };
      this.zoom = Math.max(this.options.minZoom, Math.min(this.options.maxZoom, zoom));
      this._render(true);
      return this;
    }

    setZoom(zoom, anchorEvent = null) {
      const next = Math.max(this.options.minZoom, Math.min(this.options.maxZoom, zoom));
      if (next === this.zoom) return this;
      if (anchorEvent && this.options.interactive) {
        const rect = this.root.getBoundingClientRect();
        const before = this._eventLatLng(anchorEvent);
        const x = anchorEvent.clientX - rect.left;
        const y = anchorEvent.clientY - rect.top;
        this.zoom = next;
        const anchorPx = project(before.lat, before.lng, this.zoom);
        this.center = unproject(
          anchorPx.x - (x - rect.width / 2),
          anchorPx.y - (y - rect.height / 2),
          this.zoom
        );
      } else {
        this.zoom = next;
      }
      this._render(true);
      this.emit("zoom", { zoom: this.zoom });
      return this;
    }

    panBy(dx, dy) {
      const rect = this.root.getBoundingClientRect();
      const centerPx = project(this.center.lat, this.center.lng, this.zoom);
      const next = unproject(centerPx.x + dx, centerPx.y + dy, this.zoom);
      this.center = { lat: next.lat, lng: next.lng };
      this._render(false);
      return this;
    }

    setRoute(points, options = {}) {
      this.route = toPointArray(points);
      this.replayMarker = null;
      this.markers = [];
      if (options.markers) this.setMarkers(options.markers);
      else if (this.route.length) {
        this.markers = [
          { ...this.route[0], kind: "start", label: "Start" },
          ...(this.route.length > 2 ? [{ ...this.route[this.route.length - 1], kind: "finish", label: "Finish" }] : []),
        ];
      }
      if (options.fit !== false) this.fit(this.route, options.padding || 36);
      else this._render(true);
      return this;
    }

    setRouteGeoJSON(geojson, options = {}) {
      return this.setRoute(Core.geoJSONToPoints(geojson), options);
    }

    setMarkers(markers) {
      this.markers = (Array.isArray(markers) ? markers : [])
        .map((m) => ({
          lat: Number(m.lat),
          lng: Number(m.lng),
          label: m.label || "",
          kind: m.kind || "waypoint",
          number: m.number || null,
        }))
        .filter((m) => Number.isFinite(m.lat) && Number.isFinite(m.lng));
      this._renderOverlay();
      return this;
    }

    setReplayMarker(marker) {
      if (!marker) {
        this.replayMarker = null;
        this._renderOverlay();
        return this;
      }
      const lat = Number(marker.lat);
      const lng = Number(marker.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return this;
      this.replayMarker = { lat, lng, kind: "me", label: marker.label || "Replay" };
      if (this._replayEls && this._left != null) {
        const px = project(lat, lng, this.zoom);
        const x = px.x - this._left;
        const y = px.y - this._top;
        for (const node of this._replayEls) {
          node.setAttribute("cx", x);
          node.setAttribute("cy", y);
        }
      } else {
        this._renderOverlay();
      }
      return this;
    }

    setSearchMarker(marker) {
      if (!marker) {
        this.searchMarker = null;
        this._renderOverlay();
        return this;
      }
      const lat = Number(marker.lat);
      const lng = Number(marker.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return this;
      this.searchMarker = { lat, lng, label: marker.label || "Lokasi" };
      this._renderOverlay();
      return this;
    }

    setLiveMarkers(markers) {
      this.liveMarkers = (Array.isArray(markers) ? markers : [])
        .map((m) => ({
          lat: Number(m.lat),
          lng: Number(m.lng),
          name: m.name || "Peserta",
          initials: m.initials || Core.initials(m.name || "Peserta"),
          isMe: !!m.isMe,
          updatedAt: m.updatedAt || null,
        }))
        .filter((m) => Number.isFinite(m.lat) && Number.isFinite(m.lng));
      this._renderOverlay();
      return this;
    }

    setLocationMarker(marker) {      if (!marker) {
        this.locationMarker = null;
        this._renderOverlay();
        return this;
      }
      const lat = Number(marker.lat);
      const lng = Number(marker.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return this;
      this.locationMarker = {
        lat,
        lng,
        accuracyM: Number.isFinite(Number(marker.accuracyM)) ? Number(marker.accuracyM) : null,
        label: marker.label || "Kamu",
      };
      this._renderOverlay();
      return this;
    }

    locate() {
      if (!this.options.interactive) return this;
      const geolocation = typeof navigator !== "undefined" ? navigator.geolocation : null;
      if (!geolocation) {
        this.showNote("GPS browser tidak tersedia.", true);
        return this;
      }
      const button = this.root.querySelector('[data-map-action="locate"]');
      if (button) {
        button.disabled = true;
        button.textContent = "…";
        button.setAttribute("aria-busy", "true");
      }
      geolocation.getCurrentPosition(
        (position) => {
          const coords = position.coords;
          this.setLocationMarker({
            lat: coords.latitude,
            lng: coords.longitude,
            accuracyM: coords.accuracy,
            label: "Kamu",
          });
          this.setView({ lat: coords.latitude, lng: coords.longitude }, Math.max(this.zoom, 16));
          this.showNote("Lokasi saat ini ditemukan.");
          if (button) {
            button.disabled = false;
            button.textContent = "◎";
            button.removeAttribute("aria-busy");
          }
        },
        (error) => {
          const message = error && Number(error.code) === 1
            ? "Izin lokasi ditolak. Aktifkan lewat pengaturan situs."
            : error && Number(error.code) === 2
              ? "Lokasi tidak tersedia di perangkat ini."
              : "Lokasi belum bisa diambil. Coba lagi.";
          this.showNote(message, true);
          if (button) {
            button.disabled = false;
            button.textContent = "◎";
            button.removeAttribute("aria-busy");
          }
          this.emit("locate-error", { code: error && error.code, message });
        },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 }
      );
      return this;
    }

    showNote(message, isError = false) {
      if (!this.note) return;
      this.note.textContent = message;
      this.note.className = `rn-map-note${isError ? " is-error" : ""}`;
      this.note.hidden = false;
      if (this._locateTimer) clearTimeout(this._locateTimer);
      this._locateTimer = setTimeout(() => {
        this.note.hidden = true;
      }, 3200);
    }

    fit(points, padding = 48) {
      const list = toPointArray(points);
      const rect = this.root.getBoundingClientRect();
      if (!list.length || !rect.width || !rect.height) return this;
      if (list.length === 1) {
        this.center = { lat: list[0].lat, lng: list[0].lng };
        this.zoom = Math.min(this.options.maxZoom, 16);
        this._render(true);
        return this;
      }
      let minLat = Infinity;
      let maxLat = -Infinity;
      let minLng = Infinity;
      let maxLng = -Infinity;
      for (const p of list) {
        minLat = Math.min(minLat, p.lat);
        maxLat = Math.max(maxLat, p.lat);
        minLng = Math.min(minLng, p.lng);
        maxLng = Math.max(maxLng, p.lng);
      }
      this.center = { lat: (minLat + maxLat) / 2, lng: (minLng + maxLng) / 2 };
      let zoom = this.options.maxZoom;
      for (let z = this.options.maxZoom; z >= this.options.minZoom; z -= 1) {
        const a = project(minLat, minLng, z);
        const b = project(maxLat, maxLng, z);
        const w = Math.abs(b.x - a.x);
        const h = Math.abs(b.y - a.y);
        if (w <= rect.width - padding * 2 && h <= rect.height - padding * 2) {
          zoom = z;
          break;
        }
      }
      this.zoom = zoom;
      this._render(true);
      return this;
    }

    invalidate() {
      if (this._destroyed) return;
      this._render(true);
    }

    _render(rebuildTiles = true) {
      if (this._destroyed) return;
      this._setPanTransform(0, 0);
      const rect = this.root.getBoundingClientRect();
      const width = Math.round(rect.width);
      const height = Math.round(rect.height);
      if (width < 20 || height < 20) return;
      this._width = width;
      this._height = height;
      this._centerPx = project(this.center.lat, this.center.lng, this.zoom);
      this._left = this._centerPx.x - width / 2;
      this._top = this._centerPx.y - height / 2;
      if (rebuildTiles) this._renderTiles();
      this._renderOverlay();
      this._renderScale();
      this._rendered = true;
    }

    _renderTiles() {
      const width = this._width;
      const height = this._height;
      const tileZoom = Math.max(
        this.options.minZoom,
        Math.min(this.options.maxZoom, Math.round(this.zoom))
      );
      const tileScale = 2 ** (this.zoom - tileZoom);
      const tileSize = TILE_SIZE * tileScale;
      if (!tileSize || !Number.isFinite(tileSize)) return;
      const worldTiles = 2 ** tileZoom;
      const minX = Math.floor(this._left / tileSize) - 1;
      const maxX = Math.floor((this._left + width) / tileSize) + 1;
      const minY = Math.floor(this._top / tileSize) - 1;
      const maxY = Math.floor((this._top + height) / tileSize) + 1;
      const needed = new Set();
      for (let y = minY; y <= maxY; y += 1) {
        if (y < 0 || y >= worldTiles) continue;
        for (let x = minX; x <= maxX; x += 1) {
          const wrappedX = ((x % worldTiles) + worldTiles) % worldTiles;
          needed.add(`${tileZoom}/${wrappedX}/${y}/${x}`);
        }
      }
      for (const [key, tile] of this._tiles.entries()) {
        if (!needed.has(key)) {
          tile.remove();
          this._tiles.delete(key);
        }
      }
      for (let y = minY; y <= maxY; y += 1) {
        if (y < 0 || y >= worldTiles) continue;
        for (let x = minX; x <= maxX; x += 1) {
          const wrappedX = ((x % worldTiles) + worldTiles) % worldTiles;
          const key = `${tileZoom}/${wrappedX}/${y}/${x}`;
          let tile = this._tiles.get(key);
          if (!tile) {
            tile = el("img", "rn-map-tile", {
              alt: "",
              draggable: "false",
              loading: "lazy",
              decoding: "async",
            });
            tile.addEventListener("load", () => {
              tile.classList.add("is-loaded");
              this._tileLoaded += 1;
              this._updateOfflineBadge();
            });
            tile.addEventListener("error", () => {
              this._tileErrors += 1;
              tile.classList.add("is-error");
              this._updateOfflineBadge();
              if (this._tileErrors >= 3 && this._tileLoaded === 0 && this._providerSwitches < 1) {
                this._switchTileProvider();
              }
            });
            tile.src = this._tileUrl(tileZoom, wrappedX, y);
            this._tiles.set(key, tile);
            this.tiles.appendChild(tile);
          }
          tile.style.width = `${tileSize}px`;
          tile.style.height = `${tileSize}px`;
          tile.style.transform = `translate3d(${Math.round(x * tileSize - this._left)}px, ${Math.round(y * tileSize - this._top)}px, 0)`;
        }
      }
      this._updateOfflineBadge();
    }

    _updateOfflineBadge() {
      if (!this.offline) return;
      const errors = this._tileErrors;
      const loaded = this._tileLoaded;
      const offline = typeof navigator !== "undefined" && navigator.onLine === false;
      this.offline.hidden = !(errors > 3 && loaded === 0) && !(offline && loaded === 0);
    }

    _tileUrl(z, x, y) {
      const provider = TILE_PROVIDERS[this._providerIndex] || TILE_PROVIDERS[0];
      return provider.url
        .replace("{z}", z)
        .replace("{x}", x)
        .replace("{y}", y);
    }

    _switchTileProvider() {
      if (this._providerSwitches >= 1) return;
      if (this._providerIndex >= TILE_PROVIDERS.length - 1) return;
      this._providerIndex += 1;
      this._providerSwitches += 1;
      this._tileErrors = 0;
      this._tileLoaded = 0;
      for (const tile of this._tiles.values()) tile.remove();
      this._tiles.clear();
      const provider = TILE_PROVIDERS[this._providerIndex];
      const attribution = this.root.querySelector(".rn-map-attribution");
      if (attribution) attribution.textContent = provider.attribution;
      this._renderTiles();
    }

    _renderOverlay() {
      this.overlay.setAttribute("width", this._width);
      this.overlay.setAttribute("height", this._height);
      this.overlay.setAttribute("viewBox", `0 0 ${this._width} ${this._height}`);
      this.overlay.innerHTML = "";
      this._replayEls = null;
      const convert = (point) => {
        const px = project(point.lat, point.lng, this.zoom);
        return { x: px.x - this._left, y: px.y - this._top };
      };
      if (this.route.length >= 2) {
        const coords = this.route.map((p) => {
          const q = convert(p);
          return `${q.x.toFixed(1)},${q.y.toFixed(1)}`;
        }).join(" ");
        const glow = svgEl("polyline", {
          points: coords,
          fill: "none",
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
          class: "rn-map-route-glow",
        });
        const line = svgEl("polyline", {
          points: coords,
          fill: "none",
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
          class: "rn-map-route-line",
        });
        this.overlay.appendChild(glow);
        this.overlay.appendChild(line);
      }
      for (const marker of this.markers) {
        const q = convert(marker);
        const group = svgEl("g", { class: `rn-map-marker ${marker.kind || "waypoint"}` });
        if (marker.kind === "start" || marker.kind === "finish" || marker.kind === "me") {
          group.appendChild(svgEl("circle", { cx: q.x, cy: q.y, r: 9, class: "rn-map-marker-dot" }));
          group.appendChild(svgEl("circle", { cx: q.x, cy: q.y, r: 4, class: "rn-map-marker-core" }));
        } else {
          group.appendChild(svgEl("circle", { cx: q.x, cy: q.y, r: 11, class: "rn-map-marker-dot" }));
          const text = svgEl("text", {
            x: q.x,
            y: q.y + 3.5,
            "text-anchor": "middle",
            class: "rn-map-marker-label",
          });
          text.textContent = marker.number != null ? String(marker.number) : "•";
          group.appendChild(text);
        }
        if (marker.label && (marker.kind === "start" || marker.kind === "finish" || marker.kind === "me")) {
          const label = svgEl("text", {
            x: q.x,
            y: q.y - 16,
            "text-anchor": "middle",
            class: "rn-map-marker-caption",
          });
          label.textContent = marker.label;
          group.appendChild(label);
        }
        this.overlay.appendChild(group);
      }
      if (this.replayMarker) {
        const q = convert(this.replayMarker);
        const group = svgEl("g", { class: "rn-map-marker me is-replay" });
        const ring = svgEl("circle", { cx: q.x, cy: q.y, r: 17, class: "rn-map-replay-ring" });
        const dot = svgEl("circle", { cx: q.x, cy: q.y, r: 10, class: "rn-map-marker-dot" });
        const core = svgEl("circle", { cx: q.x, cy: q.y, r: 4, class: "rn-map-marker-core" });
        group.appendChild(ring);
        group.appendChild(dot);
        group.appendChild(core);
        this.overlay.appendChild(group);
        this._replayEls = [ring, dot, core];
      }
      if (this.searchMarker) {
        const q = convert(this.searchMarker);
        const group = svgEl("g", { class: "rn-map-marker search" });
        group.appendChild(svgEl("circle", { cx: q.x, cy: q.y, r: 13, class: "rn-map-search-pin" }));
        group.appendChild(svgEl("circle", { cx: q.x, cy: q.y, r: 4, class: "rn-map-marker-core" }));
        if (this.searchMarker.label) {
          const label = svgEl("text", {
            x: q.x,
            y: q.y - 20,
            "text-anchor": "middle",
            class: "rn-map-marker-caption",
          });
          label.textContent = this.searchMarker.label;
          group.appendChild(label);
        }
        this.overlay.appendChild(group);
      }
      if (this.liveMarkers && this.liveMarkers.length) {
        for (const marker of this.liveMarkers) {
          const q = convert(marker);
          const group = svgEl("g", { class: `rn-map-marker live${marker.isMe ? " is-me" : ""}` });
          group.appendChild(svgEl("circle", { cx: q.x, cy: q.y, r: 14, class: "rn-map-live-pin" }));
          const initials = svgEl("text", {
            x: q.x,
            y: q.y + 3.5,
            "text-anchor": "middle",
            class: "rn-map-live-initials",
          });
          initials.textContent = marker.initials || "•";
          group.appendChild(initials);
          if (marker.name) {
            const label = svgEl("text", {
              x: q.x,
              y: q.y - 20,
              "text-anchor": "middle",
              class: "rn-map-marker-caption",
            });
            label.textContent = marker.isMe ? `${marker.name} (kamu)` : marker.name;
            group.appendChild(label);
          }
          this.overlay.appendChild(group);
        }
      }
      if (this.locationMarker) {
        const q = convert(this.locationMarker);
        const group = svgEl("g", { class: "rn-map-marker location" });        if (this.locationMarker.accuracyM) {
          const mpp = (156543.03392 * Math.cos((this.locationMarker.lat * Math.PI) / 180)) / 2 ** this.zoom;
          const radius = Math.max(10, Math.min(160, this.locationMarker.accuracyM / Math.max(0.01, mpp)));
          group.appendChild(svgEl("circle", {
            cx: q.x,
            cy: q.y,
            r: radius,
            class: "rn-map-location-accuracy",
          }));
        }
        group.appendChild(svgEl("circle", { cx: q.x, cy: q.y, r: 9, class: "rn-map-location-dot" }));
        group.appendChild(svgEl("circle", { cx: q.x, cy: q.y, r: 3.5, class: "rn-map-marker-core" }));
        const label = svgEl("text", {
          x: q.x,
          y: q.y - 18,
          "text-anchor": "middle",
          class: "rn-map-marker-caption",
        });
        label.textContent = this.locationMarker.label || "Kamu";
        group.appendChild(label);
        this.overlay.appendChild(group);
      }
    }

    _renderScale() {
      if (!this.scale) return;
      const lat = this.center.lat;
      const metersPerPixel = (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** this.zoom;
      const targetPx = 90;
      const raw = metersPerPixel * targetPx;
      const steps = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000];
      let chosen = steps[steps.length - 1];
      for (const step of steps) {
        if (step >= raw * 0.55) { chosen = step; break; }
      }
      const px = Math.max(30, Math.min(160, chosen / metersPerPixel));
      const bar = this.scale.querySelector("span");
      const text = this.scale.querySelector("b");
      if (bar) bar.style.width = `${px}px`;
      if (text) text.textContent = chosen >= 1000 ? `${chosen / 1000} km` : `${chosen} m`;
      this.scale.hidden = false;
    }

    emit(name, payload) {
      if (typeof this.options.onEvent === "function") {
        try { this.options.onEvent(name, payload); } catch (e) { /* noop */ }
      }
    }

    getCenter() {
      return { ...this.center };
    }

    destroy() {
      this._destroyed = true;
      if (this._resizeObserver) this._resizeObserver.disconnect();
      if (this._locateTimer) clearTimeout(this._locateTimer);
      if (this._searchAbort) {
        try { this._searchAbort.abort(); } catch (e) { /* noop */ }
      }
      this._tiles.clear();
      if (this.root && this.root.parentNode) this.root.parentNode.removeChild(this.root);
      this.container.innerHTML = "";
    }
  }

  // Static SVG route preview (no tiles/network) for cards and lists.
  function routeThumbSVG(geojson, options = {}) {
    const points = Core.geoJSONToPoints(geojson);
    if (points.length < 2) {
      return `<div class="rn-thumb-empty">${Core.esc(options.empty || "Belum ada rute")}</div>`;
    }
    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLng = Infinity;
    let maxLng = -Infinity;
    for (const p of points) {
      minLat = Math.min(minLat, p.lat);
      maxLat = Math.max(maxLat, p.lat);
      minLng = Math.min(minLng, p.lng);
      maxLng = Math.max(maxLng, p.lng);
    }
    const w = 320;
    const h = 148;
    const pad = 14;
    const spanX = Math.max(0.00001, maxLng - minLng);
    const spanY = Math.max(0.00001, maxLat - minLat);
    const scale = Math.min((w - pad * 2) / spanX, (h - pad * 2) / spanY);
    const offsetX = (w - spanX * scale) / 2;
    const offsetY = (h - spanY * scale) / 2;
    const coords = points.map((p) => {
      const x = offsetX + (p.lng - minLng) * scale;
      const y = h - offsetY - (p.lat - minLat) * scale;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(" ");
    const first = coords.split(" ")[0].split(",");
    const last = coords.split(" ").slice(-1)[0].split(",");
    return `<svg class="rn-thumb" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      <rect width="${w}" height="${h}" class="rn-thumb-bg"></rect>
      <polyline points="${coords}" class="rn-thumb-glow"></polyline>
      <polyline points="${coords}" class="rn-thumb-line"></polyline>
      <circle cx="${first[0]}" cy="${first[1]}" r="5" class="rn-thumb-start"></circle>
      <circle cx="${last[0]}" cy="${last[1]}" r="5" class="rn-thumb-end"></circle>
    </svg>`;
  }

  return {
    RunnerMap,
    routeThumbSVG,
    project,
    unproject,
    toPointArray,
    TILE_URL,
    TILE_PROVIDERS,
  };
});
