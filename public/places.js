// Place data for Canada and the US, served as static files built by tools/build_places.py.
//
// The map is cut into tiles that adapt to density: a tile "k_a_b" covers latitudes
// a/2^k to (a+1)/2^k and longitudes b/2^k to (b+1)/2^k, from 1° in empty country
// down to 1/64° downtown. A search loads only the tiles its circle touches (a few
// hundred KB) and filters them here, in the browser. No place API is called, so
// searches are fast and cost nothing.
//
// A category's `match` is one rule or a list of rules (a place matching any rule counts):
//   cats        regex on the Overture category, e.g. "^pharmacy$"
//   name        regex the place name must match
//   excludeCats regex on the category that rules a place out
// Category-level `exclude` (regex on the name) and `source` ("plazas" or "go") are
// handled here too. A free-text `query` matches places whose name or category
// contains every word typed.

const PlaceData = (() => {
  const BASE = "data/";
  let meta = null;            // Promise of places/meta.json
  let plazaMeta = null;       // Promise of plazas/meta.json
  const tiles = new Map();    // file path -> Promise of its JSON
  let transitMeta = null;     // Promise of transit/meta.json

  const getJson = (path) => fetch(BASE + path).then((res) => {
    if (!res.ok) throw new Error(`${path} returned ${res.status}`);
    return res.json();
  });

  const once = (cacheVar, path) => {
    const job = getJson(path);
    job.catch(() => { if (cacheVar === "meta") meta = null; else if (cacheVar === "plazaMeta") plazaMeta = null; else transitMeta = null; });
    return job;
  };
  function loadMeta() {
    if (!meta) meta = once("meta", "places/meta.json").then((m) => ({ ...m, tileSet: new Set(m.tiles) }));
    return meta;
  }
  function loadPlazaMeta() {
    if (!plazaMeta) plazaMeta = once("plazaMeta", "plazas/meta.json").then((m) => ({ ...m, tileSet: new Set(m.tiles) }));
    return plazaMeta;
  }

  const boxAround = (home, radius) => {
    const dLat = radius / 111320, dLng = radius / (111320 * Math.cos(home.lat * Math.PI / 180));
    return { south: home.lat - dLat, north: home.lat + dLat, west: home.lng - dLng, east: home.lng + dLng };
  };

  // Keys of the existing tiles that overlap the box, checking every tile size.
  function tilesFor(box, tileSet, maxLevel) {
    const keys = [];
    for (let k = 0; k <= maxLevel; k++) {
      const n = 2 ** k;
      for (let a = Math.floor(box.south * n); a <= Math.floor(box.north * n); a++) {
        for (let b = Math.floor(box.west * n); b <= Math.floor(box.east * n); b++) {
          const key = `${k}_${a}_${b}`;
          if (tileSet.has(key)) keys.push(key);
        }
      }
    }
    return keys;
  }

  function loadTile(path) {
    if (!tiles.has(path)) {
      const job = getJson(path);
      job.catch(() => tiles.delete(path));
      tiles.set(path, job);
    }
    return tiles.get(path);
  }

  async function placesNear(home, radius) {
    const m = await loadMeta();
    const keys = tilesFor(boxAround(home, radius), m.tileSet, m.maxLevel);
    const lists = await Promise.all(keys.map((k) => loadTile(`places/t/${k}.json`)));
    const out = [];
    for (const list of lists) for (const [name, ci, lat, lng, conf] of list) out.push({ name, cat: m.cats[ci], lat, lng, conf });
    return out;
  }

  // Keys of the existing fixed-size cells (meta.cell degrees, default 1) that overlap the box.
  function cellsFor(box, m) {
    const size = m.cell || 1, corner = (x) => Math.floor(x / size) * size;
    const keys = [];
    for (let a = corner(box.south); a <= corner(box.north); a += size) {
      for (let b = corner(box.west); b <= corner(box.east); b += size) if (m.tileSet.has(`${a}_${b}`)) keys.push(`${a}_${b}`);
    }
    return keys;
  }

  async function plazasNear(home, radius) {
    const m = await loadPlazaMeta();
    const keys = cellsFor(boxAround(home, radius), m);
    const lists = await Promise.all(keys.map((k) => loadTile(`plazas/t/${k}.json`)));
    return lists.flat().map(([name, lat, lng, area]) => ({ name, cat: "retail_area", lat, lng, area }));
  }

  // Subway, light rail and train stations, in fixed cells like the plazas.
  async function stationsNear(home, radius) {
    if (!transitMeta) transitMeta = once("transitMeta", "transit/meta.json").then((m) => ({ ...m, tileSet: new Set(m.tiles) }));
    const m = await transitMeta;
    const keys = cellsFor(boxAround(home, radius), m);
    const lists = await Promise.all(keys.map((k) => loadTile(`transit/t/${k}.json`)));
    return lists.flat().map(([name, lat, lng, kind, lines, agencies]) => ({ name, cat: kind, lat, lng, lines, agencies }));
  }

  // Chain stores from the chains' own store locators (tools/build_chains.py), in fixed
  // cells like the transit stations.
  let chainMeta = null;
  async function chainStoresNear(home, radius) {
    if (!chainMeta) {
      chainMeta = getJson("chains/meta.json").then((m) => ({ ...m, tileSet: new Set(m.tiles) }));
      chainMeta.catch(() => { chainMeta = null; });
    }
    const m = await chainMeta;
    const keys = cellsFor(boxAround(home, radius), m);
    const lists = await Promise.all(keys.map((k) => loadTile(`chains/t/${k}.json`)));
    return lists.flat().map(([name, lat, lng, brand, address]) => ({ name, cat: `chain:${brand}`, brand, lat, lng, address }));
  }

  const rx = (s) => (s ? new RegExp(s, "i") : null);

  // True when the place matches the category's rules (or its free-text query).
  function matches(cat, p) {
    if (cat.exclude && rx(cat.exclude).test(p.name)) return false;
    if (cat.match) {
      const rules = Array.isArray(cat.match) ? cat.match : [cat.match];
      return rules.some((r) => (!r.cats || rx(r.cats).test(p.cat))
        && (!r.name || rx(r.name).test(p.name))
        && !(r.excludeCats && rx(r.excludeCats).test(p.cat)));
    }
    if (cat.query) {
      const hay = `${p.name} ${String(p.cat).replace(/_/g, " ")}`.toLowerCase();
      return cat.query.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
    }
    return false;
  }

  // Places for one category inside the circle, as { name, pos, area, cat }.
  // A category's `chains` (brand ids) come from the store locator files; its `match`
  // rules, if any, add places from the open data (chains without a store list).
  async function find(cat, home, radius) {
    const [stores, pool] = await Promise.all([
      cat.chains ? chainStoresNear(home, radius).then((all) => all.filter((p) => cat.chains.includes(p.brand))) : [],
      cat.source === "plazas" ? plazasNear(home, radius)
        : cat.source === "transit" ? stationsNear(home, radius)
        : cat.chains && !cat.match ? []
        : placesNear(home, radius),
    ]);
    const dLat = radius / 111320, dLng = radius / (111320 * Math.cos(home.lat * Math.PI / 180));
    const inBox = (p) => Math.abs(p.lat - home.lat) <= dLat && Math.abs(p.lng - home.lng) <= dLng;
    const picked = pool.filter(inBox)
      .filter((p) => (cat.source === "plazas" ? !p.name || !cat.plazaName || rx(cat.plazaName).test(p.name) : cat.source ? true : matches(cat, p)));
    return [...stores.filter(inBox), ...picked]
      .map((p) => ({ name: p.name, pos: { lat: p.lat, lng: p.lng }, area: p.area || 0, kind: p.cat, address: p.address || "",
        ...(p.lines != null ? { lines: p.lines, agencies: p.agencies } : {}) }));
  }

  // Whether the data covers this spot (Canada and the US): true, false, or null if unknown.
  async function covers(home) {
    try {
      const m = await loadMeta();
      return tilesFor(boxAround(home, 20000), m.tileSet, m.maxLevel).length > 0;
    } catch { return null; }
  }

  // Overture release and build date, for the credits line.
  async function info() {
    try { const m = await loadMeta(); return { release: m.release, built: m.built }; } catch { return null; }
  }

  return { find, info, covers, _test: { matches, tilesFor, boxAround, cellsFor } };
})();

if (typeof module !== "undefined") module.exports = PlaceData;
