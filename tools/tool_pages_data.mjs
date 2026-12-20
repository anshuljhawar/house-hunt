// Real data for the /tools/ pages' figures and tables, taken from the built map data
// (public/data, which is not committed) and saved as a small committed snapshot,
// tools/tool-pages-data.json, so the pages build anywhere, CI included.
//
// Refresh it after a data rebuild:   node tools/build_tool_pages.mjs --refresh
//
// It runs the map's own code (places.js, categories.js, zones.js, schools.js) with
// fetch() reading files, so the counts match what the map shows.

import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";

// Sample places: public landmarks and neighbourhood centres, never a private house.
export const SAMPLES = {
  union: { name: "Union Station, Toronto", short: "Downtown Toronto", lat: 43.6453, lng: -79.3806, address: "Union Station, 65 Front Street West, Toronto, Ontario, M5J 1E6, Canada" },
  springdale: { name: "Springdale, Brampton", short: "Springdale, Brampton", lat: 43.746, lng: -79.744, address: "Springdale, Brampton, Ontario, Canada" },
  square1: { name: "Square One, Mississauga", short: "Mississauga City Centre", lat: 43.5933, lng: -79.6424, address: "Square One, Mississauga, Ontario, Canada" },
  brampton: { name: "Downtown Brampton", short: "Brampton, ON", lat: 43.685, lng: -79.76, address: "Downtown Brampton, Brampton, Ontario, Canada" },
  willowdale: { name: "Willowdale, Toronto", short: "Willowdale, Toronto", lat: 43.77, lng: -79.41, address: "Willowdale, North York, Toronto, Ontario, Canada" },
  oakville: { name: "Downtown Oakville", short: "Oakville, ON", lat: 43.447, lng: -79.667, address: "Downtown Oakville, Oakville, Ontario, Canada" },
  kits: { name: "Kitsilano, Vancouver", short: "Kitsilano, BC", lat: 49.268, lng: -123.168, address: "Kitsilano, Vancouver, British Columbia, Canada" },
  calgary: { name: "Beltline, Calgary", short: "Calgary, AB", lat: 51.04, lng: -114.07, address: "Beltline, Calgary, Alberta, Canada" },
  newton: { name: "Newton, Surrey", short: "Newton, Surrey, BC", lat: 49.132, lng: -122.843, address: "Newton, Surrey, British Columbia, Canada" },
  plano: { name: "Downtown Plano, Texas", short: "Plano, TX", lat: 33.0198, lng: -96.6989, address: "Downtown Plano, Plano, Texas, United States" },
  naperville: { name: "Downtown Naperville, Illinois", short: "Naperville, IL", lat: 41.773, lng: -88.148, address: "Downtown Naperville, Naperville, Illinois, United States" },
};

const r5 = (x) => Math.round(x * 1e5) / 1e5;
const km = (a, b) => {
  const R = 6371, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

export async function extract(root) {
  const pub = join(root, "public");
  if (!existsSync(join(pub, "data/places/meta.json"))) {
    throw new Error("public/data is missing: build the map data first (see README, Run locally)");
  }
  const readJson = (rel) => JSON.parse(readFileSync(join(pub, rel), "utf8"));
  globalThis.fetch = async (url) => {
    const file = join(pub, String(url));
    if (!existsSync(file)) return { ok: false, status: 404 };
    return { ok: true, json: async () => JSON.parse(readFileSync(file, "utf8")) };
  };
  const require = createRequire(import.meta.url);
  globalThis.SchoolRatings = require(join(pub, "schools.js"));
  const PlaceData = require(join(pub, "places.js"));
  const SchoolZones = require(join(pub, "zones.js"));
  const { DEFAULT_CATEGORIES, CATEGORY_PRESETS, regionOf, appliesHere } = require(join(pub, "categories.js"));

  // ----- schools with scores, straight from the ministry/state files -----
  const sMeta = readJson("data/schools/meta.json");
  const sTiles = new Set(sMeta.tiles);
  function schoolsNear(home, radiusKm) {
    const size = sMeta.cell || 1, corner = (x) => Math.floor(x / size) * size;
    const d = radiusKm / 111.32, dLng = d / Math.cos(home.lat * Math.PI / 180);
    const out = [];
    for (let a = corner(home.lat - d); a <= corner(home.lat + d); a += size) {
      for (let b = corner(home.lng - dLng); b <= corner(home.lng + dLng); b += size) {
        if (!sTiles.has(`${a}_${b}`)) continue;
        for (const row of readJson(`data/schools/t/${a}_${b}.json`)) {
          const s = Object.fromEntries(sMeta.fields.map((f, i) => [f, row[i]]));
          const dist = km(home, s);
          if (dist <= radiusKm) out.push({ ...s, dist });
        }
      }
    }
    return out;
  }
  const schoolRow = (s) => ({
    name: s.name, level: String(s.level || "").replace(/ schools?$/i, ""), grades: s.grades || "",
    score: s.score ?? null, pct: s.pct ?? null, where: (sMeta.sources[s.source] || {}).label || s.source,
    lat: r5(s.lat), lng: r5(s.lng), km: Math.round(s.dist * 10) / 10,
  });

  const schools = {};
  for (const key of ["willowdale", "kits", "calgary", "plano"]) {
    const list = schoolsNear(SAMPLES[key], 3).sort((a, b) => a.dist - b.dist);
    schools[key] = list.map(schoolRow);
  }

  // ----- Ontario: the top-scoring schools in the biggest boards -----
  const byBoard = {};
  for (const t of sMeta.tiles) {
    for (const row of readJson(`data/schools/t/${t}.json`)) {
      if (row[0] !== "ON") continue;
      const s = Object.fromEntries(sMeta.fields.map((f, i) => [f, row[i]]));
      const board = String(s.info || "").split(" · ")[0];
      if (ON_BOARDS.includes(board)) (byBoard[board] ||= []).push(s);
    }
  }
  const top = (list, level) => list.filter((s) => s.level === level && s.score != null)
    .sort((a, b) => b.score - a.score || (b.pct ?? 0) - (a.pct ?? 0) || a.name.localeCompare(b.name)).slice(0, 5)
    .map((s) => ({ name: s.name, grades: s.grades || "", score: s.score, pct: s.pct ?? null, students: (/([\d,]+) students/.exec(s.info || "") || [])[1] || "", lat: r5(s.lat), lng: r5(s.lng) }));
  const boards = ON_BOARDS.map((board) => {
    const list = byBoard[board] || [];
    return { board, schools: list.length, scored: list.filter((s) => s.score != null).length, elementary: top(list, "Elementary"), secondary: top(list, "Secondary") };
  });

  // ----- school zones: the polygons a house sits in -----
  const zMeta = readJson("data/zones/meta.json");
  const zTiles = new Set(zMeta.tiles);
  const tileFor = (lat, lng) => {
    for (let k = 0; k <= zMeta.maxLevel; k++) {
      const size = 2 / (1 << k);
      const key = `${k}_${Math.floor(lat / size)}_${Math.floor(lng / size)}`;
      if (zTiles.has(key)) return key;
    }
    return null;
  };
  const decodeRing = (ring) => {
    const pts = [];
    let x = 0, y = 0;
    for (let i = 0; i < ring.length; i += 2) { x += ring[i]; y += ring[i + 1]; pts.push([y / zMeta.scale, x / zMeta.scale]); }
    const step = Math.max(1, Math.ceil(pts.length / 160));   // keep figures light
    return pts.filter((_, i) => i % step === 0).map(([la, ln]) => [r5(la), r5(ln)]);
  };
  const { contains } = SchoolZones._test;
  const zones = {};
  for (const key of ["plano", "naperville", "newton"]) {
    const home = SAMPLES[key];
    const found = await SchoolZones.lookup(home);
    const tile = tileFor(home.lat, home.lng);
    const rows = tile ? readJson(`data/zones/t/${tile}.json`) : [];
    const x = Math.round(home.lng * zMeta.scale), y = Math.round(home.lat * zMeta.scale);
    const hits = rows.filter((r) => contains(r[8], x, y));
    zones[key] = found.map((z) => {
      const row = hits.find((r) => r[4] === z.level);
      return {
        level: z.level, name: z.name, grades: z.grades || "", lat: r5(z.lat), lng: r5(z.lng),
        score: z.rating ? z.rating.score ?? null : null, pct: z.rating ? z.rating.pct ?? null : null,
        km: Math.round(km(home, z) * 10) / 10,
        outline: row ? decodeRing(row[8][0][0]) : [],
        source: z.source.label || "",
      };
    });
  }

  // ----- what's nearby: every category the map shows by default, plus a few presets -----
  const extra = CATEGORY_PRESETS.filter((p) => /^(Indian grocery store|Hindu temple|Park)$/i.test(p.label));
  const nearby = {};
  for (const key of ["union", "springdale", "newton", "naperville"]) {
    const home = SAMPLES[key];
    const region = regionOf(home.address);
    const cats = [...DEFAULT_CATEGORIES, ...extra].filter((c) => appliesHere(c, region));
    const rows = [];
    for (const c of cats) {
      const found = await PlaceData.find(c, home, 2000);
      const inCircle = found.filter((p) => km(home, p.pos) <= 2);
      rows.push({
        id: c.id || c.label.toLowerCase().replace(/\W+/g, "-"), label: c.label, icon: c.icon || "📍", color: c.color || "#6b7280",
        count: inCircle.length,
        points: inCircle.filter((p) => km(home, p.pos) <= 1.5).slice(0, 80).map((p) => [r5(p.pos.lat), r5(p.pos.lng), p.name || ""]),
      });
    }
    nearby[key] = rows;
  }

  // ----- transit around commuter suburbs -----
  const transitCat = DEFAULT_CATEGORIES.find((c) => c.id === "transit");
  const commute = {};
  for (const key of ["square1", "brampton", "oakville"]) {
    const home = SAMPLES[key];
    const found = await PlaceData.find(transitCat, home, 6000);
    commute[key] = {
      toUnionKm: Math.round(km(home, SAMPLES.union) * 10) / 10,
      stations: found.map((s) => ({ name: s.name, kind: s.kind, lines: s.lines || "", lat: r5(s.pos.lat), lng: r5(s.pos.lng), km: Math.round(km(home, s.pos) * 10) / 10 }))
        .filter((s) => s.km <= 6).sort((a, b) => a.km - b.km),
    };
  }

  // ----- the GO network, with each station's lines -----
  const tMeta = readJson("data/transit/meta.json");
  const go = [];
  for (const t of tMeta.tiles) {
    const [a, b] = t.split("_").map(Number);
    if (a < 42 || a > 45 || b < -82 || b > -78) continue;
    for (const [name, lat, lng, kind, lines, agencies] of readJson(`data/transit/t/${t}.json`)) {
      if (!/GO Transit|UP Express|Union Pearson/.test(agencies)) continue;
      const own = String(lines).split(" · ").filter((l) => GO_LINES.includes(l));
      if (own.length) go.push({ name: name.replace(/ GO$/, ""), lat: r5(lat), lng: r5(lng), lines: own });
    }
  }
  go.sort((a, b) => a.name.localeCompare(b.name));

  const built = readJson("data/places/meta.json").built || null;
  const onYear = (sMeta.sources.ON || {}).year || "";
  return { dataBuilt: built, onYear, schools, boards, zones, nearby, commute, go, houseAge: extractHouseAge(root) };
}

// Cities for the house age page: homes within 5 km of each downtown, from the finest hexagons.
export const AGE_CITIES = [
  ["Toronto", 43.6532, -79.3832], ["Mississauga", 43.589, -79.644], ["Brampton", 43.7315, -79.7624], ["Markham", 43.8561, -79.337],
  ["Vaughan", 43.8372, -79.5083], ["Oakville", 43.4675, -79.6877], ["Milton", 43.5183, -79.8774], ["Hamilton", 43.2557, -79.8711],
  ["Ottawa", 45.4215, -75.6972], ["Kitchener", 43.4516, -80.4925], ["London", 42.9849, -81.2453], ["Windsor", 42.3149, -83.0364],
  ["Barrie", 44.3894, -79.6903], ["Oshawa", 43.8971, -78.8658], ["Guelph", 43.5448, -80.2482], ["Kingston", 44.2312, -76.486],
];
// The static figure: the Toronto area in the middle-sized hexagons.
const AGE_FIG_BOX = { south: 43.36, north: 44.02, west: -80.08, east: -78.98 };

export function extractHouseAge(root) {
  const dir = join(root, "public/data/house-age");
  if (!existsSync(join(dir, "meta.json"))) throw new Error("public/data/house-age is missing: run python3 tools/build_house_age.py");
  const require = createRequire(import.meta.url);
  const H = require(join(root, "public/tools/house-age.js"));
  const meta = JSON.parse(readFileSync(join(dir, "meta.json"), "utf8"));
  const level = (i) => JSON.parse(readFileSync(join(dir, meta.levels[i].file), "utf8"));
  const fine = level(meta.levels.length - 1);
  const cells = fine.cells.map(([q, r, ...n]) => {
    const [lat, lng] = H.toLatLng(...H.hexCentre(q, r, fine.size));
    return { lat, lng, n };
  });
  const cities = AGE_CITIES.map(([name, lat, lng]) => {
    const n = new Array(H.PERIODS.length).fill(0);
    for (const c of cells) if (km({ lat, lng }, c) <= 5) c.n.forEach((v, k) => { n[k] += v; });
    return { name, lat, lng, counts: n };
  });
  const mid = level(1);
  const figCells = [];
  for (const [q, r, ...n] of mid.cells) {
    const [lat, lng] = H.toLatLng(...H.hexCentre(q, r, mid.size));
    if (lat >= AGE_FIG_BOX.south && lat <= AGE_FIG_BOX.north && lng >= AGE_FIG_BOX.west && lng <= AGE_FIG_BOX.east) figCells.push([q, r, H.medianYear(n)]);
  }
  return { census: meta.census, levels: meta.levels.map((l) => l.km), ontario: meta.ontario, cities, fig: { size: mid.size, box: AGE_FIG_BOX, cells: figCells } };
}

// Ontario's biggest school boards, as the ministry file names them.
export const ON_BOARDS = ["Toronto DSB", "Toronto CDSB", "Peel DSB", "Dufferin-Peel CDSB", "York Region DSB", "York CDSB",
  "Halton DSB", "Durham DSB", "Ottawa-Carleton DSB", "Hamilton-Wentworth DSB", "Waterloo Region DSB", "Thames Valley DSB"];

export const GO_LINES = ["Lakeshore West", "Lakeshore East", "Kitchener", "Milton", "Barrie", "Richmond Hill", "Stouffville", "Union Pearson Express"];
