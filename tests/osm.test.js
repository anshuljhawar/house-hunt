// OpenStreetMap places (tools/build_osm_places.py) fill gaps in the Overture data: a
// category with `osm` kinds gets the OpenStreetMap places that Overture doesn't have.
const test = require("node:test");
const assert = require("node:assert");

const files = {
  "data/places/meta.json": { maxLevel: 0, tiles: ["0_43_-80"], cats: ["library", "school", "park"] },
  "data/places/t/0_43_-80.json": [
    ["Toronto Public Library - Lillian H. Smith", 0, 43.6577, -79.3999, 95],
    ["Stude Park", 2, 43.6600, -79.3900, 90],
    // Far from the other test's home: one branch under two names, and its neighbour.
    ["Ajax Public Library", 0, 43.9500, -79.0500, 90],
    ["Ajax Public Library - Main Branch", 0, 43.9505, -79.0504, 90],
    ["Ajax Public Library - Pickering Village Branch", 0, 43.9510, -79.0490, 90],
    ["Josiah Quincy Upper School", 1, 43.8000, -79.2000, 90],
    ["Josiah Quincy Elementary School", 1, 43.8004, -79.2004, 90],
    ["North High School", 1, 43.8100, -79.2100, 90],
    ["Denver North High School", 1, 43.8104, -79.2104, 90],
  ],
  "data/osm/meta.json": { cell: 2, tiles: ["42_-80"], kinds: { library: 3, community_centre: 1 } },
  "data/osm/t/42_-80.json": [
    ["Lillian H. Smith Library", "library", 43.6578, -79.3997],              // the same branch: skipped
    ["Toronto Public Library - Palmerston", "library", 43.6651, -79.4141],  // missing from Overture: added
    ["University College Library", "library", 43.6627, -79.3951],          // left out by the category's rule
    ["Stude Community Center", "community_centre", 43.6601, -79.3902],     // a park isn't a community centre
    ["FreshCo", "supermarket", 43.6550, -79.3850],                         // the chain's store: added
    ["Loblaws", "supermarket", 43.6560, -79.3860],                         // another chain: not added
  ],
};
global.fetch = async (url) => ({ ok: url in files, status: url in files ? 200 : 404, json: async () => files[url] });

const PlaceData = require("../public/places.js");
const { DEFAULT_CATEGORIES } = require("../public/categories.js");
const home = { lat: 43.6536, lng: -79.384 };

test("OpenStreetMap adds the places Overture lacks, once, within the category's rules", async () => {
  const library = { label: "Library", match: { cats: "^library$" }, osm: ["library"], exclude: "universit|college library" };
  const found = await PlaceData.find(library, home, 5000);
  assert.deepStrictEqual(found.map((p) => p.name), ["Toronto Public Library - Lillian H. Smith", "Toronto Public Library - Palmerston"]);
});

test("Only the category's OpenStreetMap kinds are added", async () => {
  const community = { label: "Community centre", match: { cats: "^community_center$" }, osm: ["community_centre"] };
  assert.deepStrictEqual((await PlaceData.find(community, home, 5000)).map((p) => p.name), ["Stude Community Center"]);
  const parks = { label: "Park", match: { cats: "^park$" } };   // no osm kinds: Overture only
  assert.deepStrictEqual((await PlaceData.find(parks, home, 5000)).map((p) => p.name), ["Stude Park"]);
});

test("Built-in library, community centre and school categories use OpenStreetMap", () => {
  for (const id of ["library", "community", "schools"]) {
    const c = DEFAULT_CATEGORIES.find((x) => x.id === id);
    if (c) assert.ok(c.osm && c.osm.length, `${id} has osm kinds`);
  }
});

test("Same place: near and sharing a distinctive word, or very near", () => {
  const { samePlace } = PlaceData._test;
  const at = (name, lat, lng) => ({ name, lat, lng });
  assert.ok(samePlace(at("Palmerston Library", 43.6651, -79.4141), at("Toronto Public Library - Palmerston", 43.6652, -79.4144), 200));
  assert.ok(samePlace(at("Anything", 43.6651, -79.4141), at("Something else", 43.6652, -79.4141), 200), "within 60 m");
  assert.ok(!samePlace(at("Palmerston Library", 43.6651, -79.4141), at("Annette Library", 43.6660, -79.4150), 200));
  assert.ok(!samePlace(at("Palmerston Library", 43.6651, -79.4141), at("Palmerston Library", 43.6751, -79.4141), 200), "too far");
});

test("places named as closed are left out", () => {
  const { CLOSED } = PlaceData._test;
  for (const n of ["Walgreens - Closed", "7-Eleven - CLOSED", "Champions at Eliot School - Closed", "Hickory Farms (closed)", "YOGA Loft Permanently Closed"]) assert.ok(CLOSED.test(n), n);
  for (const n of ["Closed Loop Recycling Centre", "Eliot School", "Enclosed Garden Park"]) assert.ok(!CLOSED.test(n), n);
});

test("mergeNear: one place under two names is listed once, with the specific name", async () => {
  const library = { label: "Library", match: { cats: "^library$" }, mergeNear: 150 };
  const found = await PlaceData.find(library, { lat: 43.95, lng: -79.05 }, 1000);
  assert.deepStrictEqual(found.map((p) => p.name).sort(), ["Ajax Public Library - Main Branch", "Ajax Public Library - Pickering Village Branch"]);
});

test("schools merge only at the same level, on two shared words", async () => {
  const schools = { label: "Schools", match: { cats: "^school$" }, mergeNear: 150, mergeLevels: true, mergeWords: 2 };
  const found = await PlaceData.find(schools, { lat: 43.805, lng: -79.205 }, 1500);
  assert.deepStrictEqual(found.map((p) => p.name).sort(), ["Denver North High School", "Josiah Quincy Elementary School", "Josiah Quincy Upper School", "North High School"]);
});

test("osmName: only the chain's stores among OpenStreetMap supermarkets", async () => {
  const chain = { label: "FreshCo", match: { cats: "^supermarket$", name: "\\bfresh ?co\\b" }, osm: ["supermarket"], osmName: "\\bfresh ?co\\b" };
  const found = await PlaceData.find(chain, home, 5000);
  assert.deepStrictEqual(found.map((p) => p.name), ["FreshCo"]);
});

test("osmOnly: OpenStreetMap's places replace the open data's where it has the kind", async () => {
  const library = { label: "Library", match: { cats: "^library$" }, osm: ["library"], osmOnly: true, exclude: "college library" };
  assert.deepStrictEqual((await PlaceData.find(library, home, 5000)).map((p) => p.name),
    ["Lillian H. Smith Library", "Toronto Public Library - Palmerston"]);
  // No OpenStreetMap parks in the tiles: the open data's stay.
  const parks = { label: "Park", match: { cats: "^park$" }, osm: ["park"], osmOnly: true };
  assert.deepStrictEqual((await PlaceData.find(parks, home, 5000)).map((p) => p.name), ["Stude Park"]);
});

test("mergeShort keeps the shorter of two alike names", async () => {
  const lib = { label: "Library", match: { cats: "^library$" }, mergeNear: 150, mergeShort: true };
  const names = (await PlaceData.find(lib, { lat: 43.95, lng: -79.05 }, 2000)).map((p) => p.name);
  assert.ok(names.includes("Ajax Public Library") && !names.includes("Ajax Public Library - Main Branch"), names.join(", "));
});

test("An acronym like I.D.A. is a name, not a nameless entry", () => {
  const { samePlace } = PlaceData._test;
  const at = (name, lat, lng) => ({ name, lat, lng });
  assert.ok(!samePlace(at("I.D.A.", 44.3826, -79.70436), at("Shoppers Drug Mart", 44.3858, -79.7056), 400));
  assert.ok(samePlace(at("Public Library", 43.6651, -79.4141), at("Toronto Public Library - Annette", 43.6655, -79.4146), 200));
});
