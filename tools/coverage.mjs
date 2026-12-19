// Compares every category with OpenStreetMap around 40+ test cities.
//
//   python3 tools/osm_truth.py              fetch the OpenStreetMap side first (cached)
//   node tools/coverage.mjs                 one line per category, worst city noted
//   node tools/coverage.mjs library         also list that category's misses both ways
//   node tools/coverage.mjs library --city=Montreal,Laval    only those cities
//   node tools/coverage.mjs library --all   every miss, not just the first 150
//
// OpenStreetMap is independent of the place data, but neither is complete, so read the
// two numbers as signals, not truth:
//   confirmed  places we list that OpenStreetMap also has nearby under a similar name
//              (low: the category picks up wrong places, or OSM is thin there)
//   found      named OpenStreetMap places that we list too
//              (low: we're missing places; the misses list shows which)
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

const require = createRequire(import.meta.url);
const root = path.join(path.dirname(new URL(import.meta.url).pathname), "..");
globalThis.fetch = async (url) => {
  const file = path.join(root, "public", String(url));
  if (!fs.existsSync(file)) return { ok: false, status: 404, json: async () => null };
  return { ok: true, status: 200, json: async () => JSON.parse(fs.readFileSync(file, "utf8")) };
};
const PlaceData = require(path.join(root, "public/places.js"));
const { DEFAULT_CATEGORIES, CATEGORY_PRESETS } = require(path.join(root, "public/categories.js"));

const SCORED_M = 4500;   // both sides are scored inside this; matches may reach the 5 km edge
const all = [...DEFAULT_CATEGORIES, ...CATEGORY_PRESETS];
const byLabel = (re) => all.find((c) => re.test(c.label) || re.test(c.id || ""));

const rail = (t) => t.railway === "station" || ["subway", "light_rail", "train"].includes(t.station) || t.subway === "yes" || t.light_rail === "yes" || t.train === "yes";
const CHECKS = [
  { label: "Schools", cat: byLabel(/^schools$/i), osm: (t) => t.amenity === "school", within: 300 },
  { label: "Library", cat: byLabel(/^library$/i), osm: (t) => t.amenity === "library", within: 200 },
  { label: "Community centre", cat: byLabel(/^community/i), osm: (t) => t.amenity === "community_centre" || (t.leisure === "sports_centre" && /community|recreation|\brec\b|ymca|leisure|aquatic|civic/i.test(t.name || "")), within: 250 },
  { label: "Malls", cat: byLabel(/^malls$/i), osm: (t) => t.shop === "mall", within: 500 },
  { label: "Transit", cat: byLabel(/^transit$/i), osm: rail, within: 300 },
  { label: "Supermarket", cat: byLabel(/^supermarket$/i), osm: (t) => t.shop === "supermarket", within: 200 },
  { label: "Pharmacy", cat: byLabel(/^pharmacy$/i), osm: (t) => t.amenity === "pharmacy", within: 150 },
  { label: "Park", cat: byLabel(/^park$/i), osm: (t) => t.leisure === "park", within: 400 },
  { label: "Church", cat: byLabel(/^church$/i), osm: (t) => t.amenity === "place_of_worship" && t.religion === "christian", within: 200 },
  { label: "Mosque", cat: byLabel(/^mosque$/i), osm: (t) => t.amenity === "place_of_worship" && t.religion === "muslim", within: 200 },
  { label: "Gurdwara", cat: byLabel(/^gurdwara$/i), osm: (t) => t.amenity === "place_of_worship" && t.religion === "sikh", within: 200 },
  { label: "Synagogue", cat: byLabel(/^synagogue$/i), osm: (t) => t.amenity === "place_of_worship" && t.religion === "jewish", within: 200 },
  { label: "Buddhist temple", cat: byLabel(/^buddhist/i), osm: (t) => t.amenity === "place_of_worship" && t.religion === "buddhist", within: 200 },
  { label: "Bank", cat: byLabel(/^bank$/i), osm: (t) => t.amenity === "bank", within: 150 },
  { label: "Gas station", cat: byLabel(/^gas station$/i), osm: (t) => t.amenity === "fuel", within: 150 },
  { label: "Gym", cat: byLabel(/^gym$/i), osm: (t) => t.leisure === "fitness_centre", within: 150 },
  { label: "Hindu temple", cat: byLabel(/hindu|^temple$/i), osm: (t) => t.amenity === "place_of_worship" && t.religion === "hindu", within: 200 },
].filter((c) => c.cat);

const metres = (a, b) => {
  const r = Math.PI / 180, x = (b.lng - a.lng) * r * Math.cos(((a.lat + b.lat) / 2) * r), y = (b.lat - a.lat) * r;
  return Math.hypot(x, y) * 6371000;
};
const GENERIC = new Set(("the of and at de du la le des st saint school schools public elementary middle high secondary junior senior " +
  "academy library branch community centre center recreation rec sports sport complex arena pool mall shopping plaza station " +
  "pharmacy drug store market supermarket foods food park church parish mosque masjid islamic temple mandir gurdwara sahib " +
  "catholic baptist united christian ministries ministry inc ltd").split(" "));
const words = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
  .replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length >= 3 && !GENERIC.has(w));
// Same place: close, and either very close or sharing a distinctive word (or one has no
// distinctive word at all, e.g. "Public Library" against "Toronto Public Library - Annette").
// For counting duplicates, words that two different places often share.
const COMMON = new Set(("iglesia eglise parc parque college prep preparatory charter magnet evangelica evangelical pentecostal " +
  "lutheran orthodox presbyterian methodist first assembly god christ jesus pool beach playground " +
  "bank banque banking financial group services royal national canada fitness gym training").split(" "));
const twinWords = (s) => words(s).filter((w) => !COMMON.has(w));
function same(a, b, within) {
  const d = metres(a, b);
  if (d > within) return false;
  if (d <= 60) return true;
  const wa = words(a.name), wb = words(b.name);
  if (!wa.length || !wb.length || wa.some((w) => wb.includes(w))) return true;
  // One name run together in the other ("NOFRILLS" and "No Frills").
  const ca = String(a.name).toLowerCase().replace(/[^a-z0-9]/g, ""), cb = String(b.name).toLowerCase().replace(/[^a-z0-9]/g, "");
  return ca.length >= 5 && cb.length >= 5 && (ca.includes(cb) || cb.includes(ca) || wa.some((w) => cb.includes(w)) || wb.some((w) => ca.includes(w)));
}

const LIMIT = process.argv.includes("--all") ? Infinity : 150;
const cityArg = process.argv.find((a) => a.startsWith("--city="));
const onlyCities = cityArg ? new Set(cityArg.slice(7).split(",")) : null;
const words2 = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const detail = words2.length ? words2.join(" ").toLowerCase() : null;
const dir = path.join(root, ".cache", "osm");
const cities = fs.readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")))
  .filter((c) => !onlyCities || onlyCities.has(c.city));

for (const check of CHECKS) {
  let ours = 0, confirmed = 0, osmN = 0, found = 0, dupes = 0;
  const perCity = [], misses = [], extras = [], dupeList = [];
  for (const city of cities) {
    const home = { lat: city.lat, lng: city.lng };
    const country = city.country || (city.lat > 42 && city.lng > -124 && !["Boston", "Seattle", "Minneapolis", "Portland", "SaltLakeCity"].includes(city.city) ? "CA" : "US");
    if (check.cat.where && !check.cat.where.some((w) => w.startsWith(country))) continue;
    const list = (await PlaceData.find(check.cat, home, city.radius)).map((p) => ({ name: p.name, lat: p.pos.lat, lng: p.pos.lng }));
    // What the category leaves out on purpose (university libraries, say) isn't a miss.
    const leftOut = check.cat.exclude ? new RegExp(check.cat.exclude, "i") : null;
    const osm = city.places.filter((p) => check.osm(p.tags) && !(leftOut && leftOut.test(p.tags.name || "")))
      .map((p) => ({ name: p.tags.name || "", lat: p.lat, lng: p.lng }));
    const inside = (p) => metres(home, p) <= SCORED_M;
    let o = 0, c = 0, n = 0, f = 0;
    // One place listed twice (from two sources, or two spellings): close, sharing a name word.
    const mine = list.filter(inside);
    mine.forEach((p, i) => {
      const twin = mine.slice(i + 1).find((q) => metres(p, q) <= 150 && twinWords(p.name).some((w) => twinWords(q.name).includes(w)));
      if (twin) { dupes++; dupeList.push(`${city.city}: ${p.name} / ${twin.name}`); }
    });
    for (const p of list.filter(inside)) {
      o++;
      if (osm.some((q) => same(p, q, check.within))) c++; else extras.push(`${city.city}: ${p.name} (${p.lat.toFixed(5)},${p.lng.toFixed(5)})`);
    }
    for (const q of osm.filter(inside).filter((q) => q.name)) {
      n++;
      if (list.some((p) => same(p, q, check.within))) f++; else misses.push(`${city.city}: ${q.name} (${q.lat.toFixed(5)},${q.lng.toFixed(5)})`);
    }
    ours += o; confirmed += c; osmN += n; found += f;
    perCity.push({ city: city.city, found: n ? f / n : 1, n });
  }
  const worst = perCity.filter((x) => x.n >= 5).sort((a, b) => a.found - b.found).slice(0, 3)
    .map((x) => `${x.city} ${Math.round(100 * x.found)}%`).join(", ");
  const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : "-").padStart(4);
  console.log(`${check.label.padEnd(17)} listed ${String(ours).padStart(5)}  confirmed ${pct(confirmed, ours)}   OSM ${String(osmN).padStart(5)}  found ${pct(found, osmN)}   dupes ${pct(dupes, ours)}   worst: ${worst}`);
  if (detail && check.label.toLowerCase().includes(detail)) {
    console.log(`\n  In OpenStreetMap, not listed (${misses.length}):`);
    for (const m of misses.slice(0, LIMIT)) console.log(`    ${m}`);
    console.log(`\n  Listed twice (${dupeList.length}):`);
    for (const m of dupeList.slice(0, LIMIT)) console.log(`    ${m}`);
    console.log(`\n  Listed, not in OpenStreetMap (${extras.length}):`);
    for (const m of extras.slice(0, LIMIT)) console.log(`    ${m}`);
    console.log();
  }
}
