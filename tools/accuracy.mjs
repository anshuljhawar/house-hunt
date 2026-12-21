// Scores the chain-store categories against real store locations.
//
//   node tools/accuracy.mjs            summary per area and overall
//   node tools/accuracy.mjs --wrong    also list each place shown that isn't a real store
//   node tools/accuracy.mjs --check    fail when a score is below its floor (the deploy runs this)
//
// The real locations are in tests/fixtures/chain-stores-truth.json (from Google Maps,
// see its "source"). For every area it looks at what a search there would list within
// 10 km, using the same tiles and category rules as the page:
//   precision  places listed that are within 400 m of a real store
//   recall     real stores that have a place listed within 400 m
//   nearest    the closest place listed is the closest real store (or both are none)
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

const require = createRequire(import.meta.url);
const root = path.join(path.dirname(new URL(import.meta.url).pathname), "..");
// The page's own lookup code, reading the data files from disk instead of the web.
globalThis.fetch = async (url) => {
  const file = path.join(root, "public", String(url));
  if (!fs.existsSync(file)) return { ok: false, status: 404, json: async () => null };
  return { ok: true, status: 200, json: async () => JSON.parse(fs.readFileSync(file, "utf8")) };
};
const PlaceData = require(path.join(root, "public/places.js"));
const { DEFAULT_CATEGORIES, CATEGORY_PRESETS } = require(path.join(root, "public/categories.js"));

const RADIUS_KM = 10;    // what's scored
const MATCH_M = 400;     // a listed place this close to a real store is that store

const truth = JSON.parse(fs.readFileSync(path.join(root, "tests/fixtures/chain-stores-truth.json"), "utf8"));

const metres = (a, b) => {
  const r = Math.PI / 180, x = (b.lng - a.lng) * r * Math.cos(((a.lat + b.lat) / 2) * r), y = (b.lat - a.lat) * r;
  return Math.hypot(x, y) * 6371000;
};

const BRANDS = {
  walmart: { cats: ["walmart"], name: /walmart/i },
  costco: { cats: ["grocery-chains", "grocery-chains-us"], name: /costco/i },
};

// What a search at `home` lists for one brand, within the scored radius.
async function listed(brand, home, country) {
  const b = BRANDS[brand];
  const cat = DEFAULT_CATEGORIES.find((c) => b.cats.includes(c.id) && (!c.where || c.where.includes(country)));
  const found = await PlaceData.find(cat, home, RADIUS_KM * 1000);
  return found
    .map((p) => ({ name: p.name, cat: p.kind, lat: p.pos.lat, lng: p.pos.lng, d: metres(home, p.pos) }))
    .filter((p) => b.name.test(p.name) && p.d <= RADIUS_KM * 1000)
    .sort((x, y) => x.d - y.d);
}

const country = (a) => (a.lat > 42 && a.lng > -124 && !["Seattle", "Boston"].includes(a.name) ? "CA" : "US");

const showWrong = process.argv.includes("--wrong");
const totals = {};
// Floors a little under the December 2026 scores (97-99%, malls 60%), so a store opening or
// closing doesn't block a deploy but a lost source does.
const low = [];
const check = (what, score, floor) => { if (!(score >= floor)) low.push(`${what} ${Math.round(100 * score)}%, below ${Math.round(100 * floor)}%`); };
for (const brand of Object.keys(BRANDS)) {
  let shown = 0, right = 0, real = 0, found = 0, nearestOk = 0;
  const rows = [];
  for (const area of truth.areas) {
    const home = { lat: area.lat, lng: area.lng };
    const stores = (area[brand] || []).map(([lat, lng]) => ({ lat, lng, d: metres(home, { lat, lng }) }));
    const realHere = stores.filter((s) => s.d <= RADIUS_KM * 1000).sort((a, b) => a.d - b.d);
    const list = await listed(brand, home, country(area));
    const ok = list.filter((p) => stores.some((s) => metres(s, p) <= MATCH_M));
    const hit = realHere.filter((s) => list.some((p) => metres(s, p) <= MATCH_M));
    const nearest = list[0] ? stores.some((s) => metres(s, list[0]) <= MATCH_M) && (!realHere[0] || metres(realHere[0], list[0]) <= MATCH_M || list[0].d <= realHere[0].d + MATCH_M) : !realHere.length;
    shown += list.length; right += ok.length; real += realHere.length; found += hit.length; nearestOk += nearest ? 1 : 0;
    rows.push(`  ${area.name.padEnd(13)} listed ${String(list.length).padStart(2)}  real ${String(ok.length).padStart(2)}  found ${hit.length}/${realHere.length}  nearest ${nearest ? "ok" : "WRONG"}`);
    if (showWrong) {
      for (const p of list.filter((x) => !ok.includes(x))) rows.push(`      ✗ ${p.name} [${p.cat}] ${p.lat.toFixed(4)},${p.lng.toFixed(4)} ${(p.d / 1000).toFixed(1)} km`);
      for (const s of realHere.filter((x) => !hit.includes(x))) rows.push(`      missing ${s.lat.toFixed(4)},${s.lng.toFixed(4)} ${(s.d / 1000).toFixed(1)} km`);
    }
  }
  const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : "n/a");
  totals[brand] = { precision: pct(right, shown), recall: pct(found, real), nearest: `${nearestOk}/${truth.areas.length}` };
  check(`${brand} precision`, right / shown, 0.93);
  check(`${brand} recall`, found / real, 0.92);
  check(`${brand} nearest`, nearestOk / truth.areas.length, 0.9);
  console.log(`${brand}: precision ${totals[brand].precision} (${right}/${shown})  recall ${totals[brand].recall} (${found}/${real})  nearest right ${totals[brand].nearest}`);
  console.log(rows.join("\n"));
}

// Malls: a listed mall is verified when Google has a place within 1.5 km sharing a
// distinctive word of its name. Google's list is incomplete, so unverified ones are
// printed for a look rather than taken as wrong; a famous name far from its real spot
// ("Yorkdale Mall" downtown) is what this catches.
const GENERIC = new Set("the mall shopping centre center shops shoppes plaza square town village place market marketplace at of and cf on in la el commons crossing park station food court".split(" "));
const words = (s) => s.toLowerCase().normalize("NFD").replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length >= 3 && !GENERIC.has(w));
let mShown = 0, mOk = 0, gN = 0, gFound = 0;
const mRows = [];
for (const area of truth.areas.filter((a) => a.malls)) {
  const home = { lat: area.lat, lng: area.lng };
  const found = await PlaceData.find(DEFAULT_CATEGORIES.find((c) => c.id === "malls"), home, 8000);
  const google = area.malls.map(([name, lat, lng]) => ({ w: new Set(words(name)), lat, lng }));
  const bad = [];
  for (const p of found) {
    const w = words(p.name);
    const ok = google.some((g) => metres(g, p.pos) <= 1500 && w.some((x) => g.w.has(x)));
    mShown++; if (ok) mOk++; else bad.push(`${p.name} ${(metres(home, p.pos) / 1000).toFixed(1)} km`);
  }
  // Google's malls within the radius that we list too.
  const inRange = area.malls.filter(([, lat, lng]) => metres(home, { lat, lng }) <= 8000);
  const got = inRange.filter(([name, lat, lng]) => found.some((p) => metres({ lat, lng }, p.pos) <= 1500 && words(p.name).some((x) => words(name).includes(x))));
  gN += inRange.length; gFound += got.length;
  mRows.push(`  ${area.name.padEnd(13)} listed ${String(found.length).padStart(2)}  verified ${found.length - bad.length}  Google's found ${got.length}/${inRange.length}`);
  if (showWrong) for (const [name] of inRange.filter((g) => !got.includes(g))) mRows.push(`      missing: ${name}`);
  if (showWrong) for (const b of bad) mRows.push(`      ? ${b}`);
}
console.log(`malls: verified ${Math.round((100 * mOk) / mShown)}% (${mOk}/${mShown}), Google's found ${Math.round((100 * gFound) / gN)}% (${gFound}/${gN})`);
console.log(mRows.join("\n"));
check("malls found", gFound / gN, 0.52);

// Other lists: how many of the places Google lists we have too, at the same spot or with a
// shared word of the name within 300 m (`near`: for large grounds,
// any name within that many metres and a shared word within three times that; `nameNear`: a
// shared word within that many metres, for big parks whose pins sit far apart). To cover another category, add a set to the file.
const googles = JSON.parse(fs.readFileSync(path.join(root, "tests/fixtures/google-lists.json"), "utf8"));
for (const set of googles.sets) {
  const cat = [...DEFAULT_CATEGORIES, ...CATEGORY_PRESETS].find((c) => c.label === set.category);
  const ignore = new Set(set.ignore.split(" "));
  const own = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f']/g, "").replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length >= 3 && !ignore.has(w));
  let n = 0, have = 0;
  const lines = [];
  for (const area of set.areas) {
    const found = await PlaceData.find(cat, { lat: area.lat, lng: area.lng }, 13000);
    const missing = area.places.filter(([name, lat, lng]) => !found.some((p) => {
      const d = metres({ lat, lng }, p.pos);
      return d < (set.near || 60) || (d < Math.max(300, 3 * (set.near || 0), set.nameNear || 0) && own(p.name).some((w) => own(name).includes(w)));
    }));
    n += area.places.length; have += area.places.length - missing.length;
    lines.push(`  ${area.name.padEnd(13)} listed ${String(found.length).padStart(4)}  Google's found ${area.places.length - missing.length}/${area.places.length}`);
    if (showWrong) for (const [name, lat, lng] of missing) lines.push(`      missing: ${name} ${lat},${lng}`);
  }
  console.log(`${set.category}: Google's found ${Math.round((100 * have) / n)}% (${have}/${n})`);
  console.log(lines.join("\n"));
  check(`${set.category}: found`, have / n, set.floor);
}
if (process.argv.includes("--check") && low.length) { console.error(`\nNot fit to release:\n  ${low.join("\n  ")}`); process.exit(1); }
