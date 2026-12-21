// `osmFirst`: OpenStreetMap's places, plus the open data's only where OpenStreetMap has none close by.
const test = require("node:test");
const assert = require("node:assert");
const { CATEGORY_PRESETS } = require("../public/categories.js");

const cat = CATEGORY_PRESETS.find((c) => c.label === "Fire station");
const home = { lat: 33.02, lng: -96.7 };
const tile = `${Math.floor(home.lat)}_${Math.floor(home.lng)}`;
const north = (m) => Math.round((home.lat + m / 111320) * 1e5) / 1e5;

test("open-data fire stations fill only the gaps in OpenStreetMap's", async () => {
  const open = [["Plano Fire Station 1", 0, north(50), home.lng, 0.9], ["Plano Fire Station 3", 0, north(2000), home.lng, 0.9]];
  const osm = [["Plano Fire-Rescue Station 1", "fire_station", north(0), home.lng]];
  const files = {
    "data/places/meta.json": { cats: ["fire_station"], maxLevel: 0, tiles: [`0_${tile}`] },
    "data/osm/meta.json": { cell: 1, tiles: [tile] },
    [`data/osm/t/${tile}.json`]: osm,
  };
  global.fetch = async (url) => {
    const path = String(url).replace(/^\//, "");
    if (/data\/places\/t\//.test(path)) return { ok: true, json: async () => open };
    return files[path] ? { ok: true, json: async () => files[path] } : { ok: false, status: 404 };
  };
  delete require.cache[require.resolve("../public/places.js")];
  const PlaceData = require("../public/places.js");
  const names = (await PlaceData.find(cat, home, 5000)).map((p) => p.name).sort();
  assert.deepStrictEqual(names, ["Plano Fire Station 3", "Plano Fire-Rescue Station 1"]);
});

test("an OpenStreetMap place the category excludes doesn't hide an open-data one", async () => {
  const open = [["Plano Fire Station 2", 0, north(50), home.lng, 0.9]];
  const osm = [["Fire Safety Equipment Supply", "fire_station", north(0), home.lng]];
  const files = {
    "data/places/meta.json": { cats: ["fire_station"], maxLevel: 0, tiles: [`0_${tile}`] },
    "data/osm/meta.json": { cell: 1, tiles: [tile] },
    [`data/osm/t/${tile}.json`]: osm,
  };
  global.fetch = async (url) => {
    const path = String(url).replace(/^\//, "");
    if (/data\/places\/t\//.test(path)) return { ok: true, json: async () => open };
    return files[path] ? { ok: true, json: async () => files[path] } : { ok: false, status: 404 };
  };
  delete require.cache[require.resolve("../public/places.js")];
  const PlaceData = require("../public/places.js");
  const names = (await PlaceData.find(cat, home, 5000)).map((p) => p.name);
  assert.deepStrictEqual(names, ["Plano Fire Station 2"]);
});

test("police stations use osmFirst and drop offices and labs", () => {
  const PlaceData = require("../public/places.js");
  const police = CATEGORY_PRESETS.find((c) => c.label === "Police station");
  assert.ok(police.osmFirst && !police.osmOnly);
  const ok = (name) => PlaceData._test.matches(police, { name, cat: "police_station" }) && !new RegExp(police.exclude, "i").test(name);
  assert.ok(ok("Chicago Police Department 12th District"));
  assert.ok(ok("Collin County Constable Precinct 3"));
  assert.ok(!ok("Denver Crime Laboratory"));
  assert.ok(!ok("CK Law Firm"));
  assert.ok(!ok("Sayres And Associates"));
});

test("on one spot, a name inside another's is one place; a word fragment or another script isn't", async () => {
  const home = { lat: 43.65, lng: -79.38 };
  const rows = [
    ["barBurrito", 0, 43.6500, -79.3800, 0.9], ["BarBurrito Canada", 0, 43.6501, -79.3800, 0.9],
    ["Eat", 0, 43.6520, -79.3800, 0.9], ["Great Thai Chef", 0, 43.6521, -79.3800, 0.9],
    ["하늘둥지교회", 0, 43.6540, -79.3800, 0.9], ["Korean Church", 0, 43.6540, -79.3801, 0.9],
    ["Tasty Burger Corp.", 0, 43.6560, -79.3800, 0.9], ["Tasty Burger Corporation", 0, 43.6560, -79.3800, 0.9],
  ];
  global.fetch = async (url) => {
    const p = String(url).replace(/^\//, "");
    if (p === "data/places/meta.json") return { ok: true, json: async () => ({ cats: ["restaurant"], maxLevel: 0, tiles: ["0_43_-80"] }) };
    if (/places\/t\//.test(p)) return { ok: true, json: async () => rows };
    return { ok: false, status: 404 };
  };
  delete require.cache[require.resolve("../public/places.js")];
  const P = require("../public/places.js");
  const names = (await P.find({ label: "R", match: { cats: "^restaurant$" } }, home, 3000)).map((p) => p.name).sort();
  assert.deepStrictEqual(names.filter((n) => !n.startsWith("Tasty")), ["BarBurrito Canada", "Eat", "Great Thai Chef", "Korean Church", "하늘둥지교회"]);
  assert.strictEqual(names.filter((n) => n.startsWith("Tasty")).length, 1);
});
