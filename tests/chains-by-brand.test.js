// With per-brand chain tiles (chains/b/<brand>/), a category downloads only its own brands.
const test = require("node:test");
const assert = require("node:assert");

const files = {
  "data/chains/meta.json": { cell: 2, tiles: ["42_-80"], brands: ["walmart", "tim-hortons", "chase", "no-frills"], byBrand: { walmart: ["42_-80"], "tim-hortons": ["42_-80"] } },
  "data/chains/b/walmart/42_-80.json": [["Walmart Supercentre", 43.6565, -79.4353, "walmart", "900 Dufferin St, Toronto"]],
  "data/chains/b/tim-hortons/42_-80.json": [["Tim Hortons", 43.6540, -79.3830, "tim-hortons", "65 Queen St West, Toronto"]],
  "data/chains/b/chase/40_-88.json": [["Chicago-Greektown", 41.8790, -87.6470, "chase", "400 S Halsted St, Chicago"]],
  "data/chains/b/no-frills/48_-116.json": [["Cynthia's NOFRILLS Calgary", 51.04566, -114.08695, "no-frills", "870 11st SW, Calgary"]],
  "data/places/meta.json": { maxLevel: 0, tiles: ["0_41_-88", "0_51_-115", "0_43_-80"], cats: ["bank", "grocery_store", "cafe"] },
  "data/places/t/0_43_-80.json": [["Tim Hortons", 2, 43.6600, -79.3900, 90]],   // not on the list (closed)
  "data/places/t/0_41_-88.json": [
    ["Chase Bank", 0, 41.8800, -87.6490, 95],      // the same branch, 200 m off: dropped
    ["Lakeside Bank", 0, 41.8795, -87.6480, 95],   // another bank: kept
  ],
  "data/places/t/0_51_-115.json": [
    ["No Frills", 1, 51.04549, -114.08825, 95],    // the same store: dropped
    ["Calgary Co-op", 1, 51.04356, -114.08822, 95], // shares only the city's name: kept
  ],
};
files["data/chains/meta.json"].byBrand.chase = ["40_-88"];
files["data/chains/meta.json"].byBrand["no-frills"] = ["48_-116"];
files["data/chains/meta.json"].cell = 4;
files["data/chains/meta.json"].byBrand.walmart = ["40_-80"];
files["data/chains/meta.json"].byBrand["tim-hortons"] = ["40_-80"];
files["data/chains/b/walmart/40_-80.json"] = files["data/chains/b/walmart/42_-80.json"];
files["data/chains/b/tim-hortons/40_-80.json"] = files["data/chains/b/tim-hortons/42_-80.json"];
const asked = [];
global.fetch = async (url) => { asked.push(url); return { ok: url in files, status: url in files ? 200 : 404, json: async () => files[url] }; };

const PlaceData = require("../public/places.js");

test("a chain category loads only its brands' tiles", async () => {
  const found = await PlaceData.find({ label: "Walmart", chains: ["walmart"] }, { lat: 43.6536, lng: -79.384 }, 5000);
  assert.deepStrictEqual(found.map((p) => p.name), ["Walmart Supercentre"]);
  assert.ok(!asked.some((u) => u.includes("tim-hortons")), asked.join(" "));
});

test("a list store hides the open data's copy of it, named for the brand, but not other stores", async () => {
  const banks = await PlaceData.find({ label: "Bank", chains: ["chase"], match: { cats: "^bank$" } }, { lat: 41.879, lng: -87.647 }, 2000);
  assert.deepStrictEqual(banks.map((p) => p.name).sort(), ["Chicago-Greektown", "Lakeside Bank"]);
  const groc = await PlaceData.find({ label: "Supermarket", chains: ["no-frills"], match: { cats: "^grocery_store$" } }, { lat: 51.045, lng: -114.087 }, 2000);
  assert.deepStrictEqual(groc.map((p) => p.name).sort(), ["Calgary Co-op", "Cynthia's NOFRILLS Calgary"]);
});

test("listOnly: the open data stands in only when the chain data lacks the brand", async () => {
  const tims = { label: "Tim Hortons", chains: ["tim-hortons"], listOnly: true, match: { name: "tim hortons" } };
  const near = { lat: 43.6536, lng: -79.384 };
  // The list has its store; the open data's other "Tim Hortons" isn't added.
  assert.deepStrictEqual((await PlaceData.find(tims, near, 2000)).map((p) => p.name), ["Tim Hortons"]);
  const sobeys = { label: "Sobeys", chains: ["sobeys"], listOnly: true, match: { name: "lakeside" } };
  assert.deepStrictEqual((await PlaceData.find(sobeys, { lat: 41.879, lng: -87.647 }, 2000)).map((p) => p.name), ["Lakeside Bank"]);
});

test("nameNeeds: a pharmacist's own name isn't a pharmacy; a pharmacy's name is", async () => {
  files["data/places/t/0_41_-88.json"].push(
    ["Paquette Suzanne", 3, 41.8801, -87.6301, 90],
    ["Bay Drugs", 3, 41.8803, -87.6303, 90],
    ["Proxim", 3, 41.8805, -87.6305, 90],
    ["Holly Hills Pharmacy", 3, 41.8807, -87.6307, 90],
  );
  files["data/places/meta.json"].cats.push("pharmacy");
  const cat = { label: "Pharmacy", match: { cats: "^pharmacy$" }, nameNeeds: "pharm|drug|proxim" };
  const found = await PlaceData.find(cat, { lat: 41.88, lng: -87.63 }, 1000);
  assert.deepStrictEqual(found.map((p) => p.name).sort(), ["Bay Drugs", "Holly Hills Pharmacy", "Proxim"]);
});

test("entries stacked on one spot under one name template are placeholders, not places", async () => {
  files["data/places/meta.json"].cats.push("library");
  const lib = files["data/places/meta.json"].cats.indexOf("library");
  files["data/places/t/0_41_-88.json"].push(
    ["Ogle County Library", lib, 41.88415, -87.63241, 90],
    ["Lee County Library", lib, 41.88415, -87.63241, 90],
    ["Putnam County Library", lib, 41.88415, -87.63241, 90],
    ["Harold Washington Library Center", lib, 41.87623, -87.62836, 95],
    // A building's real tenants have names of their own and stay.
    ["Chicago Public Library - Legler", lib, 41.8810, -87.6400, 90],
    ["Legler Regional Library", lib, 41.8810, -87.6400, 90],
  );
  const found = await PlaceData.find({ label: "Library", match: { cats: "^library$" } }, { lat: 41.88, lng: -87.63 }, 2000);
  assert.deepStrictEqual(found.map((p) => p.name).sort(), ["Chicago Public Library - Legler", "Harold Washington Library Center", "Legler Regional Library"]);
});

test("osmPins: a store both have goes where OpenStreetMap puts it, once", async () => {
  files["data/osm/meta.json"] = { cell: 1, tiles: ["43_-80"] };
  files["data/osm/t/43_-80.json"] = [["FreshCo", "supermarket", 43.69924, -79.82094]];
  files["data/places/meta.json"].tiles.push("0_43_-80");
  files["data/places/t/0_43_-80.json"] = [["FreshCo", 1, 43.69692, -79.82276, 90], ["FreshCo Chinguacousy and Sandalwood", 1, 43.6970, -79.8225, 90]];
  const cat = { label: "FreshCo", match: { cats: "grocery_store", name: "fresh ?co" }, osm: ["supermarket"], osmName: "fresh ?co", osmWithin: 400, osmPins: true };
  const found = await PlaceData.find(cat, { lat: 43.71092, lng: -79.81055 }, 5000);
  assert.deepStrictEqual(found.map((p) => [p.name, p.pos.lat, p.pos.lng]), [["FreshCo Chinguacousy and Sandalwood", 43.69924, -79.82094]]);
});

test("a list store claims only its nearest copy beyond 60 m: another branch a block away stays", async () => {
  files["data/places/t/0_41_-88.json"].push(["Chase Bank", 0, 41.8820, -87.6470, 95]);   // 330 m north: its own branch
  const found = await PlaceData.find({ label: "Bank", chains: ["chase"], match: { cats: "bank" } }, { lat: 41.8790, lng: -87.6470 }, 3000);
  assert.ok(found.some((p) => p.name === "Chase Bank" && p.pos.lat === 41.8820), found.map((p) => p.name).join(", "));
});
