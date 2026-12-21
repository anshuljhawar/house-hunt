// Daycares: a province's register is complete, so it replaces the open data's entries there;
// the older US list only adds to them.
const test = require("node:test");
const assert = require("node:assert");
const { CATEGORY_PRESETS, DEFAULT_CATEGORIES } = require("../public/categories.js");

const cat = [...DEFAULT_CATEGORIES, ...CATEGORY_PRESETS].find((c) => c.label === "Daycare");

async function daycares(home, open, registers) {
  const box = (lat, lng) => `${Math.floor(lat)}_${Math.floor(lng)}`;
  const tile = box(home.lat, home.lng);
  const files = {
    "data/places/meta.json": { cats: ["child_care_and_day_care"], maxLevel: 0, tiles: [`0_${tile}`] },
    "data/registers/meta.json": { cell: 1, tiles: [tile] },
    [`data/registers/t/${tile}.json`]: registers,
  };
  global.fetch = async (url) => {
    const path = String(url).replace(/^\//, "");
    if (/data\/places\/t\//.test(path)) return { ok: true, json: async () => open };
    return files[path] ? { ok: true, json: async () => files[path] } : { ok: false, status: 404 };
  };
  delete require.cache[require.resolve("../public/places.js")];
  const PlaceData = require("../public/places.js");
  return (await PlaceData.find({ ...cat, chains: undefined, osm: undefined }, home, 3000)).map((p) => p.name).sort();
}

const ca = { lat: 43.7, lng: -79.4 }, us = { lat: 33.02, lng: -96.7 };
const at = (h, dLat) => [Math.round((h.lat + dLat) * 1e5) / 1e5, h.lng];

test("a register's daycares replace the open data's, one per site", async () => {
  const names = await daycares(ca, [["Old Name Daycare", 0, ...at(ca, 0.001), 0.9], ["Long Gone Daycare", 0, ...at(ca, 0.01), 0.9]],
    [["BrightPath Mill", "licensed_daycare", ...at(ca, 0.001)], ["BrightPath Mill Street", "licensed_daycare", ...at(ca, 0.0012)], ["Lullaboo", "licensed_daycare", ...at(ca, -0.01)]]);
  assert.deepStrictEqual(names, ["BrightPath Mill", "Lullaboo"]);
});

test("the older list adds what the open data lacks and replaces nothing", async () => {
  const names = await daycares(us, [["Lightbridge Academy", 0, ...at(us, 0.001), 0.9], ["New Daycare", 0, ...at(us, 0.01), 0.9]],
    [["Preston Meadow Kindercare", "daycare_2022", ...at(us, 0.001)], ["La Petite", "daycare_2022", ...at(us, -0.01)]]);
  assert.deepStrictEqual(names, ["La Petite", "Lightbridge Academy", "New Daycare"]);
});

test("programs at a school stay, since the registers leave those out", async () => {
  const names = await daycares(ca, [["Upper Canada Child Care at Buttonville PS", 0, ...at(ca, 0.005), 0.9], ["Mississauga Derry West YMCA Before and After School Program", 0, ...at(ca, 0.008), 0.9], ["Long Gone Daycare", 0, ...at(ca, 0.01), 0.9]],
    [["Lullaboo", "licensed_daycare", ...at(ca, -0.01)]]);
  assert.deepStrictEqual(names, ["Lullaboo", "Mississauga Derry West YMCA Before and After School Program", "Upper Canada Child Care at Buttonville PS"]);
});
