// A chain's list holding one store twice on one spot shows it once, and an open-data entry
// under the store's own full name is that store even past a closer copy.
const test = require("node:test");
const assert = require("node:assert");

test("one store per spot, and a full-name copy is the store", async () => {
  const home = { lat: 51.05, lng: -114.07 };
  const stores = [
    ["Hector & Alicja's NOFRILLS Calgary", 51.0500, -114.0700, "no-frills", ""],
    ["NOFRILLS Calgary", 51.0500, -114.0701, "no-frills", ""],                   // same spot: one store
    ["Cynthia's NOFRILLS Calgary", 51.0600, -114.0700, "no-frills", ""],
  ];
  const open = [
    ["No Frills", 0, 51.0602, -114.0700, 0.9],                                    // 22 m: the store's copy
    ["Cynthia's NOFRILLS Calgary", 0, 51.0611, -114.0700, 0.9],                   // 122 m, its full name: a copy too
    ["Sunterra Market", 0, 51.0550, -114.0700, 0.9],
  ];
  global.fetch = async (url) => {
    const p = String(url).replace(/^\//, "");
    if (p === "data/chains/meta.json") return { ok: true, json: async () => ({ cell: 4, tiles: [], brands: ["no-frills"], byBrand: { "no-frills": ["48_-116"] } }) };
    if (p.startsWith("data/chains/b/no-frills/")) return { ok: true, json: async () => stores };
    if (p === "data/places/meta.json") return { ok: true, json: async () => ({ cats: ["grocery_store"], maxLevel: 0, tiles: ["0_51_-115"] }) };
    if (/places\/t\//.test(p)) return { ok: true, json: async () => open };
    return { ok: false, status: 404 };
  };
  delete require.cache[require.resolve("../public/places.js")];
  const P = require("../public/places.js");
  const names = (await P.find({ label: "S", chains: ["no-frills"], match: { cats: "^grocery_store$" } }, home, 3000)).map((p) => p.name).sort();
  assert.deepStrictEqual(names, ["Cynthia's NOFRILLS Calgary", "Hector & Alicja's NOFRILLS Calgary", "Sunterra Market"]);
});

test("a bare banner (I.D.A.) beside a named store is left out; alone it stays", async () => {
  const home = { lat: 43.59, lng: -79.64 };
  const open = [
    ["I.D.A.", 0, 43.5900, -79.6400, 0.9],
    ["Parkside Pharmacy", 0, 43.5905, -79.6400, 0.9],   // 56 m
    ["I.D.A.", 0, 43.6000, -79.6400, 0.9],              // alone
  ];
  global.fetch = async (url) => {
    const p = String(url).replace(/^\//, "");
    if (p === "data/places/meta.json") return { ok: true, json: async () => ({ cats: ["pharmacy"], maxLevel: 0, tiles: ["0_43_-80"] }) };
    if (/places\/t\//.test(p)) return { ok: true, json: async () => open };
    return { ok: false, status: 404 };
  };
  delete require.cache[require.resolve("../public/places.js")];
  const P = require("../public/places.js");
  const got = (await P.find({ label: "P", match: { cats: "^pharmacy$" } }, home, 3000)).map((p) => `${p.name}@${p.pos.lat}`).sort();
  assert.deepStrictEqual(got, ["I.D.A.@43.6", "Parkside Pharmacy@43.5905"]);
});
