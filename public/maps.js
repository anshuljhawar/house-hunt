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
//   line(path, { color, weight, opacity, dashed, onClick }) -> { show(on), fit(), remove(), setPath(path) }
//   bubble({ pos, icon, color, count, title, onClick }) -> { show(on), remove() }
//       several pins of one category drawn as one, with the count
//       pins and bubbles also have glide(from, to, done): slide from one place to another,
//       and show(on, instant): instant skips the fade (for something that slides in or out)
//   toPixel(pos) -> { x, y } on screen, or null before the map is ready
//   onView(fn)   calls fn after every zoom or pan;  zoom() -> current zoom level
//   onZoom(fn)   calls fn as soon as the zoom level changes (Google's onView waits for its tiles)
//   fitPoints(positions), zoomTo(pos, zoom), showStart() (back to Canada and the US)
//   zoomIn(positions)  like fitPoints, but at most ZOOM_IN_MAX levels closer, so the map glides
//   panTo(pos), closePopup(), kind

const MapKit = (() => {
  const NO_GOOGLE_FLAG = "hh.noGoogleMap";   // set for the browser session when Google refuses to load

  // Smaller pins on phones, where a full-size pin covers too much of the map.
  const compact = window.matchMedia("(max-width: 760px)").matches;
  const pinSize = (home) => (compact ? (home ? 36 : 24) : (home ? 44 : 32));
  // Before a house is chosen the map shows Canada and the US.
  const START = { lat: 47, lng: -97, zoom: compact ? 2 : 3 };

  function pinElement(icon, color, home) {
    const pin = document.createElement("div");
    pin.className = (home ? "pin home" : "pin") + (compact ? " compact" : "");
    pin.textContent = icon;
    // Same look as the category badge in the list: a pale wash of the colour with a ring
    // in the full colour. The wash is mixed with white so the map doesn't show through.
    if (color && !home) {
      pin.style.background = `color-mix(in srgb, ${color} 15%, #fff)`;
      pin.style.borderColor = color;
    } else if (color) pin.style.background = color;
    return pin;
  }

  // Several pins of one category: the same round pin, with the count as a small badge
  // on its corner, so splitting and merging never changes the size of what you see.
  // Pins and bubbles are plain HTML on both maps (quick to make).
  function bubbleElement(icon, color, count) {
    const el = pinElement(icon, color, false);
    el.classList.add("bubble");
    const badge = document.createElement("b");
    badge.textContent = count;
    el.append(badge);
    return el;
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

  // Clicking a bubble zooms in on its pins. Two pins can be almost on the same spot, and
  // fitting the map to them would jump five or more levels at once, which looks like
  // a jolt. So one click goes at most this many levels closer, and never past FIT_MAX.
  const ZOOM_IN_MAX = 3;
  const FIT_MAX = 18;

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
    const map = L.map(el).setView([START.lat, START.lng], START.zoom);
    // The map area changes size on phones as the panel is dragged up and down.
    if (window.ResizeObserver) new ResizeObserver(() => map.invalidateSize()).observe(el);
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
          setPath: (p) => l.setLatLngs(p),
        };
      },

      bubble({ pos, icon, color, count, title, onClick }) {
        const m = L.marker(pos, {
          icon: L.divIcon({ html: bubbleElement(icon, color, count), className: "pin-wrap", iconSize: [pinSize(false), pinSize(false)], iconAnchor: [pinSize(false) / 2, pinSize(false) / 2] }),
          title, zIndexOffset: 200,
        });
        if (onClick) m.on("click", onClick);
        return { show: leafletFader(m, map), remove: () => m.remove(), glide: glider((p) => m.setLatLng(p)) };
      },

      toPixel: (pos) => map.latLngToContainerPoint(pos),
      onView: (fn) => map.on("zoomend moveend", fn),
      onZoom: (fn) => map.on("zoomend", fn),
      zoom: () => map.getZoom(),
      fitPoints: (points) => map.fitBounds(L.latLngBounds(points).pad(0.25), { maxZoom: FIT_MAX }),
      zoomIn: (points) => map.fitBounds(L.latLngBounds(points).pad(0.25), { maxZoom: Math.min(FIT_MAX, map.getZoom() + ZOOM_IN_MAX) }),
      zoomTo: (pos, zoom) => map.setView(pos, Math.max(zoom, map.getZoom())),
      showStart: () => map.setView([START.lat, START.lng], START.zoom),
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
      center: { lat: START.lat, lng: START.lng }, zoom: START.zoom,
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

    // All pins and bubbles live in one overlay, as plain HTML. Google moves the whole
    // layer while it zooms, and the browser runs the slides and fades on the graphics
    // card. (Separate Google markers, a few hundred of them, dropped frames on every zoom.)
    class PinLayer extends g.OverlayView {
      constructor() { super(); this.items = new Set(); this.box = document.createElement("div"); }
      onAdd() { this.getPanes().overlayMouseTarget.append(this.box); }
      draw() { for (const it of this.items) place(it, true); }
      onRemove() { this.box.remove(); }
    }
    const layer = new PinLayer();
    layer.setMap(map);
    g.OverlayView.preventMapHitsFrom(layer.box);   // a click on a pin is not a click on the map
    function place(it, snap = false) {
      const proj = layer.getProjection();
      if (!proj) return;
      if (snap && it.el.style.transition) it.el.style.transition = "";   // a zoom cuts a slide short
      const p = proj.fromLatLngToDivPixel(new g.LatLng(it.pos));
      it.el.style.transform = `translate(${p.x}px, ${p.y}px)`;
    }
    const EASE = "cubic-bezier(.65,0,.35,1)";   // ease in and out, as in glider()
    // Slides start together on the next turn: one layout pass for all of them, then every
    // move. (Measuring each pin's start on its own meant hundreds of layout passes.)
    const starting = [];
    let startTimer = null;
    function startSoon(fn) {
      starting.push(fn);
      if (!startTimer) startTimer = setTimeout(() => {
        startTimer = null;
        layer.box.getBoundingClientRect();   // settle every start position at once
        starting.splice(0).forEach((f) => f());
      }, 0);
    }

    function layerItem({ pos, look, z, title, onClick }) {
      const el = document.createElement("div");
      el.className = "gm-pin";
      if (z) el.style.zIndex = z;
      el.append(look);   // the pin or bubble itself: fades act on it, slides on el
      if (title) el.title = title;
      if (onClick) {
        el.style.cursor = "pointer";
        el.addEventListener("click", (e) => { e.stopPropagation(); onClick(); });
      }
      const it = { pos: { ...pos }, el };
      let shown = false, leaving = null, job = 0;
      const drop = () => { layer.items.delete(it); el.remove(); look.classList.remove("pin-in", "pin-out"); };
      return {
        it,
        setZ: (zi) => { el.style.zIndex = zi; },
        show(on, instant) {
          if (on === shown) return;
          shown = on;
          clearTimeout(leaving); leaving = null;
          if (on) {
            layer.items.add(it); layer.box.append(el); place(it);
            look.classList.remove("pin-out");
            look.classList.toggle("pin-in", !instant);
          } else if (instant) drop();
          else {
            look.classList.remove("pin-in"); look.classList.add("pin-out");
            leaving = setTimeout(() => { leaving = null; drop(); }, FADE_MS);
          }
        },
        // Slide from one place to another. The move starts on the next turn, once a pin
        // shown in the same moment is on the page, so the browser sees where it starts.
        glide(from, to, done) {
          const id = ++job;
          it.pos = { ...from };
          el.style.transition = "";
          place(it);
          const moves = from.lat !== to.lat || from.lng !== to.lng;
          startSoon(() => {
            if (id !== job) return;
            it.pos = { ...to };
            if (moves && el.isConnected) el.style.transition = `transform ${GLIDE_MS}ms ${EASE}`;
            place(it);
            setTimeout(() => { if (id !== job) return; el.style.transition = ""; if (done) done(); }, moves ? GLIDE_MS + 30 : 0);
          });
        },
        remove() { shown = false; clearTimeout(leaving); job++; drop(); },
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
        const size = pinSize(home);
        let label = null, visible = false;
        const handle = {
          show(on, instant) {
            if (on === visible) return;
            visible = on;
            item.show(on, home || instant);
            if (label) label.setMap(on ? map : null);
          },
          remove() { if (openHandle === handle) closePopup(); visible = false; item.remove(); if (label) label.setMap(null); },
          glide: (from, to, done) => item.glide(from, to, done),
          openPopup() {
            if (!popup || !visible) return;
            info.setContent(popup());
            info.setOptions({ pixelOffset: new g.Size(0, -size / 2) });
            info.setPosition(pos);
            info.open({ map });
            openHandle = handle;
            if (onOpen) onOpen();
          },
          isPopupOpen: () => openHandle === handle,
          refreshPopup() { if (openHandle === handle) info.setContent(popup()); },
          setLabel(text) {
            item.setZ(500);
            if (label) label.setMap(null);
            label = new Label(pos, text);
            if (visible) label.setMap(map);
          },
        };
        const item = layerItem({ pos, look: pinElement(icon, color, home), z: home ? 1000 : 100, title, onClick: () => handle.openPopup() });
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
          setPath: (p) => l.setPath(p.map(([lat, lng]) => ({ lat, lng }))),
        };
      },

      bubble({ pos, icon, color, count, title, onClick }) {
        const item = layerItem({ pos, look: bubbleElement(icon, color, count), z: 200, title, onClick });
        return { show: item.show, remove: item.remove, glide: item.glide };
      },

      toPixel(pos) {
        const proj = probe.getProjection();
        return proj ? proj.fromLatLngToContainerPixel(new g.LatLng(pos)) : null;
      },
      onView: (fn) => map.addListener("idle", fn),
      onZoom: (fn) => map.addListener("zoom_changed", fn),
      zoom: () => map.getZoom(),
      fitPoints(points) {
        const bounds = new g.LatLngBounds();
        points.forEach((p) => bounds.extend(p));
        map.fitBounds(bounds, 80);
        g.event.addListenerOnce(map, "idle", () => { if (map.getZoom() > FIT_MAX) map.setZoom(FIT_MAX); });
      },
      // fitBounds has no zoom limit here, so the limit is set by the area: never smaller
      // than what the map would show (inside the padding) at the closest zoom allowed.
      zoomIn(points) {
        const PAD = 80;
        const bounds = new g.LatLngBounds();
        points.forEach((p) => bounds.extend(p));
        const view = map.getBounds();
        if (view) {
          const levels = Math.max(0, Math.min(ZOOM_IN_MAX, FIT_MAX - map.getZoom()));
          const share = 0.98 / 2 ** levels;   // a little under, so rounding doesn't cost a level
          const span = view.toSpan(), c = bounds.getCenter();
          const lat = span.lat() * share * Math.max(0.1, 1 - 2 * PAD / el.clientHeight) / 2;
          const lng = span.lng() * share * Math.max(0.1, 1 - 2 * PAD / el.clientWidth) / 2;
          bounds.extend({ lat: c.lat() - lat, lng: c.lng() - lng });
          bounds.extend({ lat: c.lat() + lat, lng: c.lng() + lng });
        }
        map.fitBounds(bounds, PAD);
      },
      zoomTo(pos, zoom) { map.setCenter(pos); if (map.getZoom() < zoom) map.setZoom(zoom); },
      showStart() { map.setCenter({ lat: START.lat, lng: START.lng }); map.setZoom(START.zoom); },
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
