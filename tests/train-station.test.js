// The Train station preset uses the agencies' timetables, not the open data, which has
// each station several times over (a platform, a concourse, each line).
const test = require("node:test");
const assert = require("node:assert");

const files = {
  "data/transit/meta.json": { cell: 1, tiles: ["43_-80"] },
  "data/transit/t/43_-80.json": [["Union", 43.6453, -79.3806, "train", ["Lakeshore West"], ["GO Transit"]]],
  "data/places/meta.json": { maxLevel: 0, tiles: ["0_43_-80"], cats: ["train_station"] },
  "data/places/t/0_43_-80.json": [["GO Train - Lakeshore West", 0, 43.6450, -79.3800, 90], ["Via Rail - Gate 17", 0, 43.6452, -79.3810, 90]],
};
global.fetch = async (url) => ({ ok: url in files, status: url in files ? 200 : 404, json: async () => files[url] });

const PlaceData = require("../public/places.js");
const { CATEGORY_PRESETS } = require("../public/categories.js");

test("Train station lists each station once, from the timetables", async () => {
  const cat = CATEGORY_PRESETS.find((c) => c.label === "Train station");
  assert.strictEqual(cat.source, "transit");
  const found = await PlaceData.find(cat, { lat: 43.6453, lng: -79.3806 }, 2000);
  assert.deepStrictEqual(found.map((p) => p.name), ["Union"]);
});
