// With per-brand chain tiles (chains/b/<brand>/), a category downloads only its own brands.
const test = require("node:test");
const assert = require("node:assert");

const files = {
  "data/chains/meta.json": { cell: 2, tiles: ["42_-80"], byBrand: { walmart: ["42_-80"], "tim-hortons": ["42_-80"] } },
  "data/chains/b/walmart/42_-80.json": [["Walmart Supercentre", 43.6565, -79.4353, "walmart", "900 Dufferin St, Toronto"]],
  "data/chains/b/tim-hortons/42_-80.json": [["Tim Hortons", 43.6540, -79.3830, "tim-hortons", "65 Queen St West, Toronto"]],
};
const asked = [];
global.fetch = async (url) => { asked.push(url); return { ok: url in files, status: url in files ? 200 : 404, json: async () => files[url] }; };

const PlaceData = require("../public/places.js");

test("a chain category loads only its brands' tiles", async () => {
  const found = await PlaceData.find({ label: "Walmart", chains: ["walmart"] }, { lat: 43.6536, lng: -79.384 }, 5000);
  assert.deepStrictEqual(found.map((p) => p.name), ["Walmart Supercentre"]);
  assert.ok(!asked.some((u) => u.includes("tim-hortons")), asked.join(" "));
});
