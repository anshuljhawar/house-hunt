// osmPins: a place both sources have takes OpenStreetMap's position, but only when the names agree.
const test = require("node:test");
const assert = require("node:assert");

const files = {
  "data/chains/meta.json": { cell: 4, tiles: [], brands: [], byBrand: {} },
  "data/places/meta.json": { maxLevel: 0, tiles: ["0_44_-80"], cats: ["bank", "grocery_store"] },
  "data/places/t/0_44_-80.json": [
    ["Main Street Market", 1, 44.5003, -79.5003, 90],   // 40 m from Sunrise Foods: a neighbour
    ["Pat Central", 1, 44.5100, -79.5100, 90],          // the same store as "P.A.T. Central Market", 25 m off
  ],
  "data/osm/meta.json": { cell: 1, tiles: ["44_-80"] },
  "data/osm/t/44_-80.json": [
    ["Sunrise Foods", "supermarket", 44.5000, -79.5000],
    ["P.A.T. Central Market", "supermarket", 44.5102, -79.5101],
  ],
};
global.fetch = async (url) => ({ ok: url in files, status: url in files ? 200 : 404, json: async () => files[url] });
const PlaceData = require("../public/places.js");

test("a differently named place nearby is a neighbour: the pin stays", async () => {
  const cat = { label: "Grocery", match: { cats: "grocery_store" }, osm: ["supermarket"], osmWithin: 400, osmPins: true };
  const found = await PlaceData.find(cat, { lat: 44.5, lng: -79.5 }, 5000);
  const at = (name) => found.filter((p) => p.name === name).map((p) => [p.pos.lat, p.pos.lng]);
  assert.deepStrictEqual(at("Main Street Market"), [[44.5003, -79.5003]]);
  assert.deepStrictEqual(at("Pat Central"), [[44.5102, -79.5101]]);
});
