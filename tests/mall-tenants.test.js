// A mall whose name has no mall word is listed when nearby shops are named after it.
const test = require("node:test");
const assert = require("node:assert");

const lat = 43.65, lng = -79.38;
const MALL = 0, SHOP = 1;
const rows = [
  ["Arundel Mills", MALL, lat, lng, 90],
  ["Sephora Arundel Mills", SHOP, lat + 0.001, lng, 90],
  ["Code Ninjas - Arundel Mills", SHOP, lat, lng + 0.001, 90],
  // A shop filed as a mall, with nothing named after it.
  ["Janice Hardy", MALL, lat + 0.004, lng, 90],
  // A town's name: on two neighbours, and on businesses kilometres around.
  ["Falcon", MALL, lat, lng + 0.02, 90],
  ["Dental Falcon", SHOP, lat, lng + 0.0205, 90],
  ["Subs Falcon", SHOP, lat, lng + 0.021, 90],
  ["Vet Falcon", SHOP, lat + 0.02, lng + 0.02, 90],
  ["Tires of Falcon", SHOP, lat - 0.02, lng + 0.02, 90],
  ["Shoppes at Bel Air", MALL, lat - 0.004, lng, 90],
];
const files = {
  "data/places/meta.json": { maxLevel: 0, tiles: ["0_43_-80"], cats: ["shopping_mall", "clothing_store"] },
  "data/places/t/0_43_-80.json": rows,
};
global.fetch = async (url) => ({ ok: url in files, status: url in files ? 200 : 404, json: async () => files[url] });

const PlaceData = require("../public/places.js");
const { DEFAULT_CATEGORIES } = require("../public/categories.js");

test("malls named by their shops are listed; stray shops and town names are not", async () => {
  const cat = DEFAULT_CATEGORIES.find((c) => c.id === "malls");
  const found = await PlaceData.find(cat, { lat, lng }, 5000);
  assert.deepStrictEqual(found.map((p) => p.name).sort(), ["Arundel Mills", "Shoppes at Bel Air"]);
});
