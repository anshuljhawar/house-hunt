// School attendance zones: which schools a house is zoned for (see
// tools/build_school_zones.py). Zones come in tiles that split where they are dense; a
// house needs only the one tile it sits in. Each zone points at its school in the
// ratings data, so the school's rating can be shown next to it.

const SchoolZones = (() => {
  const BASE = "data/zones/";
  const LEVEL_ORDER = { Elementary: 0, Middle: 1, High: 2, Secondary: 2 };
  let metaJob = null;
  const tiles = new Map();

  const getJson = (path) => fetch(BASE + path).then((res) => {
    if (!res.ok) throw new Error(`school zones ${path} returned ${res.status}`);
    return res.json();
  });

  function loadMeta() {
    if (!metaJob) {
      metaJob = getJson("meta.json").then((m) => ({ ...m, tileSet: new Set(m.tiles) }));
      metaJob.catch(() => { metaJob = null; });
    }
    return metaJob;
  }

  // The one tile holding this point: tiles are 2/2^k degrees, only the leaves exist.
  function tileFor(meta, lat, lng) {
    for (let k = 0; k <= meta.maxLevel; k++) {
      const size = 2 / (1 << k);
      const key = `${k}_${Math.floor(lat / size)}_${Math.floor(lng / size)}`;
      if (meta.tileSet.has(key)) return key;
    }
    return null;
  }

  // Ring: flat integers, first point then differences, in 1/scale degrees.
  function insideRing(ring, x, y) {
    // Start from the ring's last point, so the closing edge is tested too.
    let px = 0, py = 0;
    for (let i = 0; i < ring.length; i += 2) { px += ring[i]; py += ring[i + 1]; }
    let inside = false, cx = 0, cy = 0;
    for (let i = 0; i < ring.length; i += 2) {
      cx += ring[i]; cy += ring[i + 1];
      if ((cy > y) !== (py > y) && x < ((px - cx) * (y - cy)) / (py - cy) + cx) inside = !inside;
      px = cx; py = cy;
    }
    return inside;
  }

  // Polygons: [[outer, hole, …], …]. Inside an outer ring and not in its holes.
  const contains = (polygons, x, y) => polygons.some((rings) => insideRing(rings[0], x, y) && !rings.slice(1).some((h) => insideRing(h, x, y)));

  // Zones holding `home`, one per level (elementary, middle, high), closest school first
  // when two overlap. Each: { name, level, grades, source (meta), lat, lng, rating }.
  async function lookup(home) {
    let meta, rows;
    try {
      meta = await loadMeta();
      const key = tileFor(meta, home.lat, home.lng);
      if (!key) return [];
      if (!tiles.has(key)) {
        const job = getJson(`t/${key}.json`);
        job.catch(() => tiles.delete(key));
        tiles.set(key, job);
      }
      rows = await tiles.get(key);
    } catch (err) {
      console.warn(err.message);
      return [];
    }
    const x = Math.round(home.lng * meta.scale), y = Math.round(home.lat * meta.scale);
    const hits = rows.filter((r) => contains(r[8], x, y));
    const byLevel = new Map();
    for (const [src, schoolSource, id, name, level, grades, lat, lng] of hits) {
      if (!byLevel.has(level)) byLevel.set(level, { src, schoolSource, id, name, level, grades, lat, lng });
    }
    const zones = [...byLevel.values()].sort((a, b) => (LEVEL_ORDER[a.level] ?? 3) - (LEVEL_ORDER[b.level] ?? 3));
    return Promise.all(zones.map(async (z) => {
      const school = await SchoolRatings.byId(z.schoolSource, z.id, z.lat, z.lng);
      return {
        name: school ? school.name : z.name, level: z.level, grades: z.grades,
        lat: z.lat, lng: z.lng, rating: school ? school.rating : null, source: meta.sources[z.src] || {},
      };
    }));
  }

  return { lookup, _test: { insideRing, contains, tileFor } };
})();

if (typeof module !== "undefined") module.exports = SchoolZones;
