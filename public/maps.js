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
//   bubble({ pos, icon, color, count, title, onClick }) -> { show(on), remove() }
//       several pins of one category drawn as one, with the count
//       pins and bubbles also have glide(from, to, done): slide from one place to another,
//       and show(on, instant): instant skips the fade (for something that slides in or out)
//   toPixel(pos) -> { x, y } on screen, or null before the map is ready
//   onView(fn)   calls fn after every zoom or pan;  zoom() -> current zoom level
//   fitPoints(positions), zoomTo(pos, zoom)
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

  // A pill with the category icon and a count, e.g. "🏫 12", drawn into an image (Google)
  // or built as HTML (Leaflet). Same look either way.
  function bubbleElement(icon, color, count) {
    const el = document.createElement("div");
    el.className = "bubble" + (compact ? " compact" : "");
    el.style.background = color || "#5f6368";
    el.append(icon, document.createElement("b"));
    el.lastChild.textContent = count;
    return el;
  }

  const bubbleImages = new Map();
  function bubbleImage(icon, color, count) {
    const key = `${icon}|${color}|${count}`;
    if (!bubbleImages.has(key)) {
      const h = compact ? 26 : 32, pad = 4, scale = 2;
      const font = `${Math.round(h * 0.5)}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
      const bold = `700 ${Math.round(h * 0.47)}px system-ui,-apple-system,"Segoe UI",sans-serif`;
      const probe = document.createElement("canvas").getContext("2d");
      probe.font = font; const iw = probe.measureText(icon).width;
      probe.font = bold; const cw = probe.measureText(String(count)).width;
      const w = Math.ceil(h * 0.35 + iw + h * 0.18 + cw + h * 0.4);
      const canvas = document.createElement("canvas");
      canvas.width = (w + pad * 2) * scale; canvas.height = (h + pad * 2) * scale;
      const ctx = canvas.getContext("2d");
      ctx.scale(scale, scale);
      const r = h / 2 - 1;
      ctx.beginPath();
      ctx.moveTo(pad + r, pad + 1); ctx.lineTo(pad + w - r, pad + 1);
      ctx.arc(pad + w - r, pad + h / 2, r, -Math.PI / 2, Math.PI / 2);
      ctx.lineTo(pad + r, pad + h - 1);
      ctx.arc(pad + r, pad + h / 2, r, Math.PI / 2, Math.PI * 1.5);
      ctx.closePath();
      ctx.shadowColor = "rgba(0,0,0,.4)"; ctx.shadowBlur = 3; ctx.shadowOffsetY = 1;
      ctx.fillStyle = color || "#5f6368"; ctx.fill();
      ctx.shadowColor = "transparent"; ctx.lineWidth = 2; ctx.strokeStyle = "#ffffff"; ctx.stroke();
      ctx.textBaseline = "middle";
      ctx.font = font; ctx.fillText(icon, pad + h * 0.35, pad + h / 2 + 1);
      ctx.font = bold; ctx.fillStyle = "#ffffff"; ctx.fillText(String(count), pad + h * 0.35 + iw + h * 0.18, pad + h / 2 + 1);
      bubbleImages.set(key, { url: canvas.toDataURL("image/png"), w: w + pad * 2, h: h + pad * 2 });
    }
    return bubbleImages.get(key);
  }

  // Pins and bubbles fade and grow in, and fade out, instead of popping. FADE_MS is
  // short so zooming still feels quick.
  const FADE_MS = 180;

  // Slide a pin or bubble from one place to another, easing out, so a bubble visibly
  // splits into its pins and pins visibly gather into a bubble. A new glide cancels the
  // one running; a timer makes sure it lands even without animation frames.
  const GLIDE_MS = 450;   // keep in step with GLIDE_MS in app.js
  function glider(setPos) {
    let job = 0;
    return (from, to, done) => {
      const id = ++job, start = performance.now();
      const ease = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);   // ease in and out
      setPos(from);
      const step = () => {
        if (id !== job) return;
        const t = Math.min(1, (performance.now() - start) / GLIDE_MS), k = ease(t);
        setPos({ lat: from.lat + (to.lat - from.lat) * k, lng: from.lng + (to.lng - from.lng) * k });
        if (t < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
      setTimeout(() => { if (id !== job) return; job++; setPos(to); if (done) done(); }, GLIDE_MS + 30);
    };
  }

  // Leaflet: CSS on the pin's own element. Returns show(on) for a Leaflet layer.
  function leafletFader(layer, map) {
    let leaving = null;
    return (on, instant) => {
      const el = () => layer.getElement() && layer.getElement().firstElementChild;
      if (instant) {
        if (leaving) { clearTimeout(leaving); leaving = null; }
        if (on) { layer.addTo(map); const e = el(); if (e) e.classList.remove("pin-in", "pin-out"); }
        else layer.remove();
        return;
      }
      if (on) {
        if (leaving) { clearTimeout(leaving); leaving = null; }
        if (!map.hasLayer(layer)) {
          layer.addTo(map);
          const e = el();
          if (e) { e.classList.remove("pin-out"); e.classList.add("pin-in"); }
        } else if (el()) el().classList.remove("pin-out");
      } else if (map.hasLayer(layer) && !leaving) {
        const e = el();
        if (!e) { layer.remove(); return; }
        e.classList.remove("pin-in"); e.classList.add("pin-out");
        leaving = setTimeout(() => { leaving = null; layer.remove(); }, FADE_MS);
      }
    };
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
        const fade = leafletFader(m, map);
        return {
          show: (on, instant) => (home ? (on ? m.addTo(map) : m.remove()) : fade(on, instant)),
          glide: glider((p) => m.setLatLng(p)),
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

      bubble({ pos, icon, color, count, title, onClick }) {
        const m = L.marker(pos, {
          icon: L.divIcon({ html: bubbleElement(icon, color, count), className: "pin-wrap", iconSize: null }),
          title, zIndexOffset: 200,
        });
        if (onClick) m.on("click", onClick);
        return { show: leafletFader(m, map), remove: () => m.remove(), glide: glider((p) => m.setLatLng(p)) };
      },

      toPixel: (pos) => map.latLngToContainerPoint(pos),
      onView: (fn) => map.on("zoomend moveend", fn),
      zoom: () => map.getZoom(),
      fitPoints: (points) => map.fitBounds(L.latLngBounds(points).pad(0.25), { maxZoom: 18 }),
      zoomTo: (pos, zoom) => map.setView(pos, Math.max(zoom, map.getZoom())),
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

    // Google: markers fade through setOpacity. A timer finishes the fade even when the
    // tab is in the background (no animation frames there).
    function googleFader(m, onShown) {
      let job = 0, shown = false;
      return (on, instant) => {
        if (on === shown) return;
        shown = on;
        const id = ++job, start = performance.now();
        if (instant) {
          m.setOpacity(1);
          m.setMap(on ? map : null);
          if (onShown) onShown(on);
          return;
        }
        if (on) { m.setOpacity(0); m.setMap(map); if (onShown) onShown(true); }
        const step = () => {
          if (id !== job) return;
          const t = Math.min(1, (performance.now() - start) / FADE_MS);
          m.setOpacity(on ? t : 1 - t);
          if (t < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
        setTimeout(() => {
          if (id !== job) return;
          job++;
          m.setOpacity(1);
          if (!on) { m.setMap(null); if (onShown) onShown(false); }
        }, FADE_MS + 40);
      };
    }

    // An empty overlay, only for its projection (map position -> screen pixel).
    const probe = new g.OverlayView();
    probe.onAdd = () => {}; probe.draw = () => {}; probe.onRemove = () => {};
    probe.setMap(map);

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
        const fade = googleFader(m);
        const handle = {
          show(on, instant) {
            if (on === visible) return;
            visible = on;
            if (home) m.setMap(on ? map : null); else fade(on, instant);
            if (label) label.setMap(on ? map : null);
          },
          remove() { if (openHandle === handle) closePopup(); visible = false; m.setMap(null); if (label) label.setMap(null); },
          glide: glider((p) => m.setPosition(p)),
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

      bubble({ pos, icon, color, count, title, onClick }) {
        const image = bubbleImage(icon, color, count);
        const m = new g.Marker({
          position: pos, title, optimized: false, zIndex: 200,
          icon: { url: image.url, scaledSize: new g.Size(image.w, image.h), anchor: new g.Point(image.w / 2, image.h / 2) },
        });
        if (onClick) m.addListener("click", onClick);
        return { show: googleFader(m), remove: () => m.setMap(null), glide: glider((p) => m.setPosition(p)) };
      },

      toPixel(pos) {
        const proj = probe.getProjection();
        return proj ? proj.fromLatLngToContainerPixel(new g.LatLng(pos)) : null;
      },
      onView: (fn) => map.addListener("idle", fn),
      zoom: () => map.getZoom(),
      fitPoints(points) {
        const bounds = new g.LatLngBounds();
        points.forEach((p) => bounds.extend(p));
        map.fitBounds(bounds, 80);
        g.event.addListenerOnce(map, "idle", () => { if (map.getZoom() > 18) map.setZoom(18); });
      },
      zoomTo(pos, zoom) { map.setCenter(pos); if (map.getZoom() < zoom) map.setZoom(zoom); },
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
