// Place data for Ontario, served as static files built by tools/build_places.py.
//
// The province is cut into 0.1° tiles; a search loads only the few tiles its circle
// touches (a few hundred KB) and filters them here, in the browser. No place API is
// called, so searches are fast and cost nothing.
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
  const tiles = new Map();    // tile key -> Promise of [[name, catIndex, lat, lng, confidence], ...]
  let plazas = null, stations = null;

  const getJson = (path) => fetch(BASE + path).then((res) => {
    if (!res.ok) throw new Error(`${path} returned ${res.status}`);
    return res.json();
  });

  function loadMeta() {
    if (!meta) {
      meta = getJson("places/meta.json").then((m) => ({ ...m, tileSet: new Set(m.tiles) }));
      meta.catch(() => { meta = null; });
    }
    return meta;
  }

  const tileKey = (lat, lng, size) => `${Math.floor(lat / size)}_${Math.floor(lng / size)}`;

  // Tile keys whose squares overlap the circle's bounding box.
  function tilesFor(home, radius, size) {
    const dLat = radius / 111320, dLng = radius / (111320 * Math.cos(home.lat * Math.PI / 180));
    const keys = [];
    for (let a = Math.floor((home.lat - dLat) / size); a <= Math.floor((home.lat + dLat) / size); a++) {
      for (let b = Math.floor((home.lng - dLng) / size); b <= Math.floor((home.lng + dLng) / size); b++) keys.push(`${a}_${b}`);
    }
    return keys;
  }

  async function placesNear(home, radius) {
    const m = await loadMeta();
    const keys = tilesFor(home, radius, m.tile).filter((k) => m.tileSet.has(k));
    const lists = await Promise.all(keys.map((k) => {
      if (!tiles.has(k)) {
        const job = getJson(`places/t/${k}.json`);
        job.catch(() => tiles.delete(k));
        tiles.set(k, job);
      }
      return tiles.get(k);
    }));
    const out = [];
    for (const list of lists) for (const [name, ci, lat, lng, conf] of list) out.push({ name, cat: m.cats[ci], lat, lng, conf });
    return out;
  }

  async function plazasNear() {
    if (!plazas) { plazas = getJson("plazas-odbl.json"); plazas.catch(() => { plazas = null; }); }
    return (await plazas).plazas.map(([name, lat, lng, area]) => ({ name, cat: "retail_area", lat, lng, area }));
  }

  async function stationsNear() {
    if (!stations) { stations = getJson("go-stations.json"); stations.catch(() => { stations = null; }); }
    return (await stations).stations.map(([name, lat, lng]) => ({ name, cat: "go_train_station", lat, lng }));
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
  async function find(cat, home, radius) {
    const pool = cat.source === "plazas" ? await plazasNear()
      : cat.source === "go" ? await stationsNear()
      : await placesNear(home, radius);
    const dLat = radius / 111320, dLng = radius / (111320 * Math.cos(home.lat * Math.PI / 180));
    return pool
      .filter((p) => Math.abs(p.lat - home.lat) <= dLat && Math.abs(p.lng - home.lng) <= dLng)
      .filter((p) => (cat.source ? true : matches(cat, p)))
      .map((p) => ({ name: p.name, pos: { lat: p.lat, lng: p.lng }, area: p.area || 0, kind: p.cat, address: "" }));
  }

  // Overture release and build date, for the credits line.
  async function info() {
    try { const m = await loadMeta(); return { release: m.release, built: m.built }; } catch { return null; }
  }

  return { find, info, _test: { matches, tilesFor, tileKey } };
})();

if (typeof module !== "undefined") module.exports = PlaceData;
