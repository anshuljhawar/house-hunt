// The map itself, behind one small interface so the rest of the app doesn't care
// which map library is drawing. Two versions:
//   - Google Maps, used when a browser map key is configured (see README)
//   - Leaflet + OpenStreetMap tiles, the free default and the fallback
//
// Both return the same object:
//   marker({ pos, icon, color, home, title, popup, onOpen })
//       setLabel also lifts the pin above others, so a route never ends under another category's pin.
//       -> { show(on), remove(), openPopup(), isPopupOpen(), refreshPopup(), setLabel(text) }
//   circle(center, radiusMetres) -> { fit(), remove() }
//   line(path, { color, weight, opacity, dashed, onClick }) -> { show(on), fit(), remove() }
//   panTo(pos), closePopup(), kind

const MapKit = (() => {
  const NO_GOOGLE_FLAG = "hh.noGoogleMap";   // set for the browser session when Google refuses to load

  // Smaller pins on phones, where a full-size pin covers too much of the map.
  const compact = window.matchMedia("(max-width: 760px)").matches;
  const pinSize = (home) => (compact ? (home ? 36 : 24) : (home ? 44 : 32));

  function pinElement(icon, color, home) {
    const pin = document.createElement("div");
    pin.className = (home ? "pin home" : "pin") + (compact ? " compact" : "");
    pin.textContent = icon;
    if (color) pin.style.background = color;
    return pin;
  }

  // A pin drawn once into a small image and reused. One image per pin is far lighter
  // than a vector shape plus a separate text label, which made zooming stutter.
  const pinImages = new Map();
  function pinImage(icon, color, home) {
    const key = `${icon}|${color}|${home}`;
    if (!pinImages.has(key)) {
      const size = pinSize(home), pad = 4, scale = 2;       // drawn at 2x for sharp screens
      const full = size + pad * 2;
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = full * scale;
      const ctx = canvas.getContext("2d");
      ctx.scale(scale, scale);
      ctx.beginPath();
      ctx.arc(full / 2, full / 2, size / 2 - 1, 0, Math.PI * 2);
      ctx.shadowColor = "rgba(0,0,0,.4)"; ctx.shadowBlur = 3; ctx.shadowOffsetY = 1;
      ctx.fillStyle = home ? "#111111" : color || "#5f6368";
      ctx.fill();
      ctx.shadowColor = "transparent";
      ctx.lineWidth = 2; ctx.strokeStyle = "#ffffff";
      ctx.stroke();
      ctx.font = `${Math.round(size * 0.53)}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(icon, full / 2, full / 2 + 1);
      pinImages.set(key, { url: canvas.toDataURL("image/png"), full });
    }
    return pinImages.get(key);
  }

  // ---------- Leaflet + OpenStreetMap ----------

  function leaflet(el) {
    const map = L.map(el).setView([20, 0], 2);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);

    return {
      kind: "leaflet",

      marker({ pos, icon, color, home = false, title, popup, onOpen }) {
        const size = pinSize(home);
        const m = L.marker(pos, {
          icon: L.divIcon({ html: pinElement(icon, color, home), className: "pin-wrap", iconSize: [size, size], iconAnchor: [size / 2, size / 2], popupAnchor: [0, -size / 2] }),
          title, zIndexOffset: home ? 1000 : 0,
        });
        if (popup) m.bindPopup(() => popup());
        if (onOpen) m.on("popupopen", onOpen);
        return {
          show: (on) => (on ? m.addTo(map) : m.remove()),
          remove: () => m.remove(),
          openPopup: () => m.openPopup(),
          isPopupOpen: () => m.isPopupOpen(),
          refreshPopup: () => m.setPopupContent(popup()),
          setLabel: (text) => { m.setZIndexOffset(500); m.bindTooltip(text, { permanent: true, direction: "top", offset: [0, -16], className: "route-label" }); },
        };
      },

      circle(center, radius) {
        const c = L.circle(center, { radius, color: "#1a73e8", weight: 1, fillOpacity: 0.05, interactive: false }).addTo(map);
        return { fit: () => map.fitBounds(c.getBounds()), remove: () => c.remove() };
      },

      line(path, { color, weight = 5, opacity = 0.85, dashed = false, onClick } = {}) {
        const l = L.polyline(path, { color, weight, opacity, dashArray: dashed ? "6 8" : null });
        if (onClick) l.on("click", onClick);
        return {
          show: (on) => (on ? l.addTo(map) : l.remove()),
          fit: () => map.fitBounds(l.getBounds().pad(0.3)),
          remove: () => l.remove(),
        };
      },

      panTo: (pos) => map.panTo(pos),
      closePopup: () => map.closePopup(),
    };
  }

  // ---------- Google Maps ----------

  function loadGoogle(key) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Google Maps took too long to load")), 10000);
      window.__hhGoogleReady = () => { clearTimeout(timer); resolve(); };
      // Google calls this when the key is rejected, which can happen after the map is drawn.
      // Remember it for this browser session and reload onto the free map.
      window.gm_authFailure = () => {
        try { sessionStorage.setItem(NO_GOOGLE_FLAG, "1"); } catch { /* ignore */ }
        location.reload();
      };
      const s = document.createElement("script");
      s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=weekly&loading=async&callback=__hhGoogleReady`;
      s.onerror = () => { clearTimeout(timer); reject(new Error("Google Maps could not be loaded")); };
      document.head.append(s);
    });
  }

  function google_(el) {
    const g = google.maps;
    const map = new g.Map(el, {
      center: { lat: 20, lng: 0 }, zoom: 2,
      mapTypeControl: false, streetViewControl: false, fullscreenControl: false,
      clickableIcons: false, gestureHandling: "greedy",
    });
    const info = new g.InfoWindow();
    let openHandle = null;
    const closePopup = () => { info.close(); openHandle = null; };
    info.addListener("closeclick", () => { openHandle = null; });
    map.addListener("click", closePopup);

    // A small text label that sits above a marker and stays visible (driving distance).
    class Label extends g.OverlayView {
      constructor(pos, text) { super(); this.pos = new g.LatLng(pos); this.text = text; }
      onAdd() {
        this.div = document.createElement("div");
        this.div.className = "route-label gm-label";
        this.div.textContent = this.text;
        this.getPanes().overlayMouseTarget.append(this.div);   // above pins, below the pop-up
      }
      draw() {
        const p = this.getProjection().fromLatLngToDivPixel(this.pos);
        this.div.style.left = `${p.x}px`;
        this.div.style.top = `${p.y - 20}px`;
      }
      onRemove() { this.div.remove(); this.div = null; }
    }

    return {
      kind: "google",
      raw: map,   // the underlying google.maps.Map, for debugging

      marker({ pos, icon, color, home = false, title, popup, onOpen }) {
        const image = pinImage(icon, color, home);
        const m = new g.Marker({
          position: pos, title,
          icon: { url: image.url, scaledSize: new g.Size(image.full, image.full), anchor: new g.Point(image.full / 2, image.full / 2) },
          // Not "optimized": Google's bulk-drawn pins are wiped and redrawn at every zoom
          // step, which makes them flash. Plain image pins stay put while the map zooms.
          optimized: false,
          zIndex: home ? 1000 : undefined,
        });
        let label = null, visible = false;
        const handle = {
          show(on) { visible = on; m.setMap(on ? map : null); if (label) label.setMap(on ? map : null); },
          remove() { if (openHandle === handle) closePopup(); m.setMap(null); if (label) label.setMap(null); },
          openPopup() {
            if (!popup || !visible) return;
            info.setContent(popup());
            info.open({ map, anchor: m });
            openHandle = handle;
            if (onOpen) onOpen();
          },
          isPopupOpen: () => openHandle === handle,
          refreshPopup() { if (openHandle === handle) info.setContent(popup()); },
          setLabel(text) {
            m.setZIndex(500);
            if (label) label.setMap(null);
            label = new Label(pos, text);
            if (visible) label.setMap(map);
          },
        };
        m.addListener("click", () => handle.openPopup());
        return handle;
      },

      circle(center, radius) {
        const c = new g.Circle({ map, center, radius, strokeColor: "#1a73e8", strokeOpacity: 0.8, strokeWeight: 1, fillColor: "#1a73e8", fillOpacity: 0.05, clickable: false });
        return { fit: () => map.fitBounds(c.getBounds()), remove: () => c.setMap(null) };
      },

      line(path, { color, weight = 5, opacity = 0.85, dashed = false, onClick } = {}) {
        const points = path.map(([lat, lng]) => ({ lat, lng }));
        const l = new g.Polyline({
          path: points, strokeColor: color, strokeWeight: weight,
          strokeOpacity: dashed ? 0 : opacity,
          icons: dashed ? [{ icon: { path: "M 0,-1 0,1", strokeOpacity: opacity, scale: weight }, offset: "0", repeat: "14px" }] : undefined,
        });
        if (onClick) l.addListener("click", onClick);
        return {
          show: (on) => l.setMap(on ? map : null),
          fit() {
            const bounds = new g.LatLngBounds();
            points.forEach((p) => bounds.extend(p));
            map.fitBounds(bounds, 80);
          },
          remove: () => l.setMap(null),
        };
      },

      panTo: (pos) => map.panTo(pos),
      closePopup,
    };
  }

  // Google Maps when a key is configured and loads; otherwise the free map.
  async function create(el, googleKey) {
    let blocked = false;
    try { blocked = sessionStorage.getItem(NO_GOOGLE_FLAG) === "1"; } catch { /* ignore */ }
    if (googleKey && !blocked) {
      try {
        await loadGoogle(googleKey);
        return google_(el);
      } catch (err) {
        console.warn(`${err.message}; using the OpenStreetMap map instead`);
      }
    }
    return leaflet(el);
  }

  return { create };
})();
