// A category's `inside` chains add the counter in each store ("Walmart" -> "Walmart Pharmacy")
// where nothing listed is within 120 m, and only for the store names it names.
const test = require("node:test");
const assert = require("node:assert");

test("a pharmacy inside each big store, unless one is listed at it", async () => {
  const home = { lat: 33.75, lng: -84.39 };
  const stores = [
    ["Walmart Supercenter", 33.7500, -84.3900, "walmart", ""],          // a pharmacy is listed 50 m away
    ["Walmart Neighborhood Market", 33.7600, -84.3900, "walmart", ""],  // none near: added
    ["Walmart Pickup Point", 33.7400, -84.3900, "walmart", ""],         // not a store with one
  ];
  const open = [["CVS Pharmacy", 0, 33.75045, -84.3900, 0.9]];
  global.fetch = async (url) => {
    const p = String(url).replace(/^\//, "");
    if (p === "data/chains/meta.json") return { ok: true, json: async () => ({ cell: 4, tiles: [], brands: ["walmart"], byBrand: { walmart: ["32_-88"] } }) };
    if (p.startsWith("data/chains/b/walmart/")) return { ok: true, json: async () => stores };
    if (p === "data/places/meta.json") return { ok: true, json: async () => ({ cats: ["pharmacy"], maxLevel: 0, tiles: ["0_33_-85"] }) };
    if (/places\/t\//.test(p)) return { ok: true, json: async () => open };
    return { ok: false, status: 404 };
  };
  delete require.cache[require.resolve("../public/places.js")];
  const P = require("../public/places.js");
  const cat = { label: "P", match: { cats: "^pharmacy$" }, inside: [{ brand: "walmart", name: "Walmart Pharmacy", only: "supercent|neighborhood market" }] };
  const names = (await P.find(cat, home, 3000)).map((p) => p.name).sort();
  assert.deepStrictEqual(names, ["CVS Pharmacy", "Walmart Pharmacy"]);
});
