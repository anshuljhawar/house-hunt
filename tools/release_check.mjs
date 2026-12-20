// Stops a deploy whose place lists got clearly worse: a data source that went missing, or a
// category rule that drops (or lets in) far too much.
//
//   node tools/release_check.mjs            compare with tests/fixtures/category-counts.json
//   node tools/release_check.mjs --update   accept today's counts as the new baseline
//   node tools/release_check.mjs --update --rolling   same, but for categories that changed a lot
//       also keep the old count as "before", and accept either: for new data that isn't in the
//       deploy's cache yet. Run --update again once it's live.
//
// Counts what each category lists within 5 km of 12 fixed city centres, with the page's own
// code and the data files in public/data. It says nothing about whether the places are right;
// tools/accuracy.mjs --check does that for Walmart, Costco and malls.
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CITIES = { Toronto: [43.65, -79.38], Brampton: [43.68, -79.76], Montreal: [45.5, -73.57], Calgary: [51.04, -114.07],
  Vancouver: [49.28, -123.12], Houston: [29.76, -95.37], Chicago: [41.88, -87.63], Phoenix: [33.45, -112.07],
  NewYork: [40.71, -74.0], LosAngeles: [34.05, -118.24], Seattle: [47.61, -122.33], Denver: [39.74, -104.99] };
const FEWER = 0.8, MORE = 1.35;   // a data refresh moves a category a few percent
const SMALL = 10;                 // below this many, only reaching zero counts
const MORE_DUPES = 0.04;          // rise in the share listed twice

// What's wrong with `now` against `base`, both { label: { listed, dupes } }. A base entry may
// have a `before`, the counts from before a change that's still rolling out; either will do.
export function problems(base, now) {
  return Object.entries(base).flatMap(([label, b]) => {
    const bad = compare({ [label]: b }, now);
    return bad.length && b.before && !compare({ [label]: b.before }, now).length ? [] : bad;
  });
}

function compare(base, now) {
  const out = [];
  for (const [label, b] of Object.entries(base)) {
    const n = now[label];
    if (!n) { out.push(`${label}: the category is gone (if meant, run with --update)`); continue; }
    if (b.listed && !n.listed) out.push(`${label}: lists nothing, was ${b.listed}`);
    else if (b.listed >= SMALL && n.listed < b.listed * FEWER) out.push(`${label}: ${n.listed} places, was ${b.listed}`);
    else if (b.listed >= SMALL && n.listed > b.listed * MORE) out.push(`${label}: ${n.listed} places, up from ${b.listed}`);
    if (n.listed >= SMALL * 5 && n.dupes / n.listed > b.dupes / (b.listed || 1) + MORE_DUPES) out.push(`${label}: ${n.dupes} of ${n.listed} look listed twice, was ${b.dupes} of ${b.listed}`);
  }
  return out;
}

async function count(root) {
  const require = createRequire(import.meta.url);
  globalThis.fetch = async (url) => {
    const file = path.join(root, "public", String(url));
    if (!fs.existsSync(file)) return { ok: false, status: 404, json: async () => null };
    return { ok: true, status: 200, json: async () => JSON.parse(fs.readFileSync(file, "utf8")) };
  };
  const PlaceData = require(path.join(root, "public/places.js"));
  const { DEFAULT_CATEGORIES, CATEGORY_PRESETS } = require(path.join(root, "public/categories.js"));
  const key = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[^a-z0-9]/g, "");
  const now = {};
  for (const cat of [...DEFAULT_CATEGORIES, ...CATEGORY_PRESETS]) {
    const row = (now[cat.label] = { listed: 0, dupes: 0 });
    for (const [lat, lng] of Object.values(CITIES)) {
      const home = { lat, lng };
      if (cat.where && !cat.where.includes(lat > 42 && lng !== -122.33 ? "CA" : "US")) continue;
      const found = await PlaceData.find(cat, home, 5000);
      row.listed += found.length;
      // Listed twice: the same name within about 150 m.
      const byName = new Map();
      for (const p of found) {
        const k = key(p.name), same = byName.get(k) || [];
        if (k && same.some((q) => Math.hypot((q.lat - p.pos.lat) * 111320, (q.lng - p.pos.lng) * 111320 * Math.cos(lat * Math.PI / 180)) < 150)) row.dupes++;
        byName.set(k, [...same, p.pos]);
      }
    }
  }
  return now;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
  const file = path.join(root, "tests/fixtures/category-counts.json");
  const now = await count(root);
  if (process.argv.includes("--update")) {
    if (process.argv.includes("--rolling")) {
      for (const [label, { before, ...b }] of Object.entries(JSON.parse(fs.readFileSync(file, "utf8"))))
        if (now[label] && (compare({ [label]: b }, now).length || compare({ [label]: now[label] }, { [label]: b }).length)) now[label].before = b;
        else if (now[label] && before) now[label].before = before;   // still rolling out
    }
    fs.writeFileSync(file, `{\n${Object.entries(now).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(",\n")}\n}\n`);
    console.log(`Baseline written: ${Object.keys(now).length} categories.`);
  } else {
    const base = JSON.parse(fs.readFileSync(file, "utf8")), bad = problems(base, now);
    for (const [label, n] of Object.entries(now)) console.log(`${label.slice(0, 40).padEnd(40)} ${String(n.listed).padStart(6)}  was ${base[label] ? base[label].listed : "new"}`);
    if (bad.length) { console.error(`\nNot fit to release:\n  ${bad.join("\n  ")}`); process.exit(1); }
    console.log("\nNo category got clearly worse.");
  }
}
