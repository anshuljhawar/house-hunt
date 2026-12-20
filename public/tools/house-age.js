// House age map (/tools/house-age-map/): Ontario's homes by the period they were built,
// added up in hexagons from the 2021 census (data built by tools/build_house_age.py).
//
// The top half is plain functions, also used by tools/build_tool_pages.mjs for the page's
// static figure and tables; the bottom half draws the live Leaflet map.
(function (root) {
  "use strict";

  // The census periods, as [from, to) years. The first is open-ended: 1920 is only a floor.
  const PERIODS = [[1920, 1961], [1961, 1981], [1981, 1991], [1991, 2001], [2001, 2006], [2006, 2011], [2011, 2016], [2016, 2022]];
  const PERIOD_LABELS = ["1960 or before", "1961–1980", "1981–1990", "1991–2000", "2001–2005", "2006–2010", "2011–2015", "2016–2021"];
  // Colour classes for the estimated median build year, read the usual way: red and orange for
  // older homes, yellow in the middle (around Ontario's median, 1981), green to blue for newer.
  // Muted, and blended into the base map on the page so its streets and names show through.
  // Neighbouring classes stay apart for colour-blind readers (dataviz palette validator: worst
  // adjacent ΔE 11.9, worst of any pair 7.6), and hexagons print their year as well.
  const CLASSES = [
    { max: 1960, label: "Before 1961", color: "#a3443f", dark: true },
    { max: 1980, label: "1961–1980", color: "#e6a066", dark: false },
    { max: 1990, label: "1981–1990", color: "#ecd896", dark: false },
    { max: 2000, label: "1991–2000", color: "#5a9555", dark: true },
    { max: 2010, label: "2001–2010", color: "#2b6f66", dark: true },
    { max: 9999, label: "2011–2021", color: "#33467a", dark: true },
  ];


  const THIS_YEAR = 2026;

  // Estimated median build year: homes spread evenly within each period. 1960 means "before 1961".
  function medianYear(n) {
    let total = 0;
    for (const v of n) total += v;
    if (!total) return null;
    const half = total / 2;
    let run = 0;
    for (let k = 0; k < PERIODS.length; k++) {
      if (run + n[k] >= half) {
        if (k === 0) return 1960;
        const [lo, hi] = PERIODS[k];
        return Math.round(lo + (half - run) / n[k] * (hi - lo));
      }
      run += n[k];
    }
    return null;
  }
  const classOf = (year) => CLASSES.find((c) => year <= c.max) || CLASSES[CLASSES.length - 1];
  const yearText = (year) => (year <= 1960 ? "before 1961" : String(year));
  const ageText = (year) => (year <= 1960 ? `${THIS_YEAR - 1960}+ years` : `about ${THIS_YEAR - year} years`);
  const homesText = (n) => (n >= 9950 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
  const sum = (n) => n.reduce((a, b) => a + b, 0);

  // Pointy-top hexagons on a grid in Web Mercator metres (axial q, r), as built by the data script.
  const R = 6378137;
  const hexCentre = (q, r, size) => [size * Math.sqrt(3) * (q + r / 2), size * 1.5 * r];
  const toLatLng = (x, y) => [(2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) * 180 / Math.PI, x / R * 180 / Math.PI];
  const toMercator = (lat, lng) => [R * lng * Math.PI / 180, R * Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360))];
  function hexCorners(q, r, size) {
    const [cx, cy] = hexCentre(q, r, size), out = [];
    for (let i = 0; i < 6; i++) {
      const a = (60 * i - 30) * Math.PI / 180;
      out.push([cx + size * Math.cos(a), cy + size * Math.sin(a)]);
    }
    return out;
  }

  const api = { PERIODS, PERIOD_LABELS, CLASSES, THIS_YEAR, medianYear, classOf, yearText, ageText, homesText, sum, hexCentre, hexCorners, toLatLng, toMercator };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.HouseAge = api;
  if (typeof document === "undefined") return;

  // ---------------- the live map ----------------

  const CITIES = [
    ["Toronto", 43.6532, -79.3832, 11], ["Mississauga", 43.589, -79.644, 11], ["Brampton", 43.7315, -79.7624, 11],
    ["Markham", 43.8561, -79.337, 11], ["Oakville", 43.4675, -79.6877, 11], ["Hamilton", 43.2557, -79.8711, 11],
    ["Ottawa", 45.4215, -75.6972, 11], ["Kitchener-Waterloo", 43.4643, -80.5204, 11], ["London", 42.9849, -81.2453, 11],
    ["Windsor", 42.3149, -83.0364, 11], ["Barrie", 44.3894, -79.6903, 11], ["Kingston", 44.2312, -76.486, 11],
  ];
  const SIZE_PX = 24;    // use the finest hexagons at least this big on screen (centre to corner)
  const LABEL_PX = 20;   // and print the year in them from this size (the home count too from FULL_LABEL_PX)
  const FULL_LABEL_PX = 27;

  function start() {
    const el = document.getElementById("age-map");
    if (!el || !root.L) return;
    const L = root.L;
    el.textContent = "";   // the static figure, for readers without scripts
    el.classList.add("live");
    const map = L.map(el, { minZoom: 5, maxZoom: 15, zoomControl: false, preferCanvas: true,
      maxBounds: [[40.5, -96], [57.5, -73]] }).setView([43.76, -79.58], 10);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19, className: "age-tiles",
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · 2021 Census, <a href="https://www.statcan.gc.ca/">Statistics Canada</a>',
    }).addTo(map);
    L.control.zoom({ position: "bottomright" }).addTo(map);
    const renderer = L.canvas({ padding: 0.3 });
    const hexLayer = L.layerGroup().addTo(map), labelLayer = L.layerGroup().addTo(map);
    const panel = document.getElementById("age-panel-body") || document.getElementById("age-panel");
    // On a phone the panel is a small card; tapping it shows the breakdown by period.
    const card = document.getElementById("age-panel");
    card.addEventListener("click", (e) => { if (e.target.closest(".ap-toggle")) card.classList.toggle("open"); });
    let meta = null, ontario = null, pinned = null, pinnedPoly = null;
    const levels = [];

    const load = (i) => levels[i] || (levels[i] = fetch(`/data/house-age/${meta.levels[i].file}`).then((r) => r.json()).then((d) => {
      d.cells = d.cells.map(([q, r, ...n]) => ({ q, r, n, homes: sum(n), year: medianYear(n) }));
      return d;
    }));

    function pickLevel() {
      const mPerPx = 2 * Math.PI * R / (256 * Math.pow(2, map.getZoom()));
      let best = 0;
      meta.levels.forEach((lv, i) => {
        const sizeM = lv.km * 1000 / Math.cos(44 * Math.PI / 180);
        if (sizeM / mPerPx >= SIZE_PX) best = i;
      });
      return best;
    }

    function showPanel(cell, what) {
      const n = cell ? cell.n : ontario.counts, homes = sum(n), year = medianYear(n), c = classOf(year);
      const max = Math.max(...n);
      panel.innerHTML = `<p class="ap-what">${what}</p>
        <p class="ap-year"><i style="background:${c.color}"></i><b>${yearText(year)}</b><span>median year built · ${ageText(year)} old</span></p>
        <p class="ap-homes">${homes.toLocaleString("en-CA")} homes counted <button type="button" class="ap-toggle"><span class="ap-more">By period ▾</span><span class="ap-less">Hide ▴</span></button></p>
        <table class="ap-bars"><caption class="sr">Homes by period built</caption><tbody>${n.map((v, k) => `<tr><th scope="row">${PERIOD_LABELS[k]}</th>
          <td><span class="ap-bar"><i style="width:${max ? (v / max * 100).toFixed(1) : 0}%"></i></span></td><td class="num">${homes ? Math.round(v / homes * 100) : 0}%</td></tr>`).join("")}</tbody></table>
        ${cell ? `<p class="ap-hint">${pinned ? "Click elsewhere on the map to go back to Ontario." : "Click to keep this hexagon here."}</p>` : `<p class="ap-hint">Point at or tap a hexagon to see its homes.</p>`}`;
    }
    const hexName = (lv) => `This ${meta.levels[lv].km < 2 ? "neighbourhood" : "area"} (${meta.levels[lv].km * 2} km hexagon)`;

    async function draw() {
      const lv = pickLevel();
      const data = await load(lv);
      if (lv !== pickLevel()) return;   // the zoom moved on while loading
      hexLayer.clearLayers(); labelLayer.clearLayers();
      const b = map.getBounds().pad(0.15);
      const [x0, y0] = toMercator(b.getSouth(), b.getWest()), [x1, y1] = toMercator(b.getNorth(), b.getEast());
      const mPerPx = 2 * Math.PI * R / (256 * Math.pow(2, map.getZoom()));
      const px = data.size / mPerPx, labels = px >= LABEL_PX, compact = px < FULL_LABEL_PX;
      for (const cell of data.cells) {
        const [cx, cy] = hexCentre(cell.q, cell.r, data.size);
        if (cx < x0 - data.size || cx > x1 + data.size || cy < y0 - data.size || cy > y1 + data.size) continue;
        const c = classOf(cell.year);
        const poly = L.polygon(hexCorners(cell.q, cell.r, data.size).map(([x, y]) => toLatLng(x, y)), {
          renderer, color: "#fffdf8", weight: 1.5, opacity: 0.9, fillColor: c.color, fillOpacity: 0.8,
        });
        poly.on("mouseover", () => { poly.setStyle({ color: "#16231d", weight: 2.5 }); poly.bringToFront(); if (!pinned) showPanel(cell, hexName(lv)); });
        poly.on("mouseout", () => { if (pinned !== cell) poly.setStyle({ color: "#fffdf8", weight: 1.5 }); if (!pinned) showPanel(null, "All of Ontario"); });
        poly.on("click", (e) => {
          L.DomEvent.stop(e);
          if (lv < meta.levels.length - 1) { map.setView(toLatLng(cx, cy), map.getZoom() + 2); return; }
          if (pinnedPoly && pinnedPoly !== poly) pinnedPoly.setStyle({ color: "#fffdf8", weight: 1.5 });
          pinned = cell; pinnedPoly = poly; showPanel(cell, hexName(lv));
        });
        if (cell === pinned) { poly.setStyle({ color: "#16231d", weight: 2.5 }); pinnedPoly = poly; }
        poly.addTo(hexLayer);
        if (labels) {
          L.marker(toLatLng(cx, cy), { interactive: false, keyboard: false, icon: L.divIcon({
            className: `age-label${c.dark ? " on-dark" : ""}${compact ? " compact" : ""}`, iconSize: [64, 30], iconAnchor: [32, 15],
            html: `<span aria-hidden="true"><b>${cell.year <= 1960 ? "&lt;1961" : cell.year}</b><small>${homesText(cell.homes)}</small></span>`,
          }) }).addTo(labelLayer);
        }
      }
    }

    map.on("moveend", draw);
    map.on("click", () => {
      if (!pinned) return;
      if (pinnedPoly) pinnedPoly.setStyle({ color: "#fffdf8", weight: 1.5 });
      pinned = pinnedPoly = null; showPanel(null, "All of Ontario");
    });

    const chips = document.getElementById("age-cities");
    if (chips) {
      chips.innerHTML = CITIES.map(([name], i) => `<button type="button" data-i="${i}">${name}</button>`).join("");
      chips.addEventListener("click", (e) => {
        const b = e.target.closest("button[data-i]");
        if (!b) return;
        const [, lat, lng, z] = CITIES[b.dataset.i];
        pinned = pinnedPoly = null;
        map.setView([lat, lng], z);
        if (root.Track) root.Track.send("tool_use", { tool: "house-age-map", city: CITIES[b.dataset.i][0] });
      });
    }
    const locate = document.getElementById("age-locate");
    if (locate && navigator.geolocation) {
      locate.hidden = false;
      locate.addEventListener("click", () => navigator.geolocation.getCurrentPosition(
        (p) => map.setView([p.coords.latitude, p.coords.longitude], 12),
        () => { locate.textContent = "Location not available"; }, { timeout: 10000 }));
    }

    fetch("/data/house-age/meta.json").then((r) => r.json()).then((m) => {
      meta = m; ontario = m.ontario;
      showPanel(null, "All of Ontario");
      draw();
    }).catch(() => { panel.innerHTML = `<p class="ap-what">The map data didn't load. Try again later.</p>`; });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})(typeof self !== "undefined" ? self : this);
