// Chain stores come from the chains' own store lists (tools/build_chains.py), not the
// open data, which also has pickup lockers, offices and closed stores under their names.
const test = require("node:test");
const assert = require("node:assert");

// Small data files, served to places.js in place of the web.
const files = {
  "data/chains/meta.json": { cell: 2, tiles: ["42_-80"], brands: ["costco", "no-frills", "walmart"] },
  "data/chains/t/42_-80.json": [
    ["Walmart Supercentre", 43.6565, -79.4353, "walmart", "900 Dufferin St, Toronto"],
    ["Costco Wholesale", 43.7074, -79.3482, "costco", "42 Overlea Blvd, Toronto"],
    ["No Frills", 43.6548, -79.3754, "no-frills", "200 Front St E, Toronto"],
  ],
  "data/places/meta.json": { maxLevel: 0, tiles: ["0_43_-80"], cats: ["grocery_store", "superstore"] },
  "data/places/t/0_43_-80.json": [
    ["Walmart Canada", 0, 43.6611, -79.3816, 83],   // a pickup locker
    ["FreshCo Parliament", 0, 43.6601, -79.3662, 90],
    ["No Frills", 0, 43.6548, -79.3754, 90],          // the same store as on the list
  ],
};
global.fetch = async (url) => ({ ok: url in files, status: url in files ? 200 : 404, json: async () => files[url] });

const PlaceData = require("../public/places.js");
const { DEFAULT_CATEGORIES, CATEGORY_PRESETS } = require("../public/categories.js");
const cat = (id) => DEFAULT_CATEGORIES.find((c) => c.id === id);
const home = { lat: 43.6536, lng: -79.384 };

test("Walmart lists only stores from Walmart's own list, with their address", async () => {
  const found = await PlaceData.find(cat("walmart"), home, 5000);
  assert.deepStrictEqual(found.map((p) => p.name), ["Walmart Supercentre"]);
  assert.strictEqual(found[0].address, "900 Dufferin St, Toronto");
});

test("Canadian grocery chains: store lists for Costco and No Frills, open data for FreshCo, no doubles", async () => {
  const names = (await PlaceData.find(cat("grocery-chains"), home, 8000)).map((p) => p.name).sort();
  assert.deepStrictEqual(names, ["Costco Wholesale", "FreshCo Parliament", "No Frills"]);
});

test("stores outside the search distance are left out", async () => {
  const names = (await PlaceData.find(cat("grocery-chains"), home, 2000)).map((p) => p.name);
  assert.ok(!names.includes("Costco Wholesale"));
});

test("the Costco preset uses the store list", async () => {
  const preset = CATEGORY_PRESETS.find((p) => p.label === "Costco");
  assert.deepStrictEqual((await PlaceData.find(preset, home, 10000)).map((p) => p.name), ["Costco Wholesale"]);
});
