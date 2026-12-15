// School-rating matching against the real provincial data file.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

// schools.js fetches its data file; serve it from disk.
global.fetch = async (url) => ({
  ok: true,
  json: async () => JSON.parse(fs.readFileSync(path.join(__dirname, "..", "public", url), "utf8")),
});
const SchoolRatings = require("../public/schools.js");
const { sameName, sharesName } = SchoolRatings._test;
const makePlace = (p) => ({ source: "ontario", ...p });

test("name matching", () => {
  assert.ok(sameName("St. Evan Catholic Elementary School", "St. Evan Catholic Elementary School"));
  assert.ok(sameName("St Evan Catholic School", "St. Evan Catholic Elementary School"));
  assert.ok(!sameName("St. Evan Catholic Elementary School", "St John the Evangelist Catholic School"));
  assert.ok(sharesName("SouthFields Village Public School", "SouthFields Village (Elementary)"));
});

test("a school listed twice in the map data keeps its rating and appears once", async () => {
  const home = { lat: 43.74, lng: -79.81 };
  const places = [
    { name: "SouthFields Village Public School", pos: { lat: 43.75756, lng: -79.82441 } },
    { name: "SouthFields Village Public School", pos: { lat: 43.7581, lng: -79.82468 } },
  ].map((p) => ({ ...p, dist: 2300 }));
  const out = await SchoolRatings.rate(places, home, 5000, makePlace);
  const southfields = out.filter((p) => /southfields/i.test(p.name));
  assert.strictEqual(southfields.length, 1);
  assert.strictEqual(southfields[0].rating.score, 6.5);
});

test("a school the province places far from its building still gets its rating", async () => {
  const home = { lat: 43.74, lng: -79.81 };
  const places = [{ name: "St. Evan Catholic Elementary School", pos: { lat: 43.75287, lng: -79.83582 }, dist: 2500 }];
  const out = await SchoolRatings.rate(places, home, 5000, makePlace);
  const evan = out.filter((p) => /evan catholic/i.test(p.name));
  assert.strictEqual(evan.length, 1, "no duplicate at the province's location");
  assert.strictEqual(evan[0].rating.score, 7.1);
  assert.deepStrictEqual(evan[0].pos, { lat: 43.75287, lng: -79.83582 }, "keeps the map's location");
});

test("outside Ontario nothing is added", async () => {
  const out = await SchoolRatings.rate([], { lat: 49.28, lng: -123.12 }, 5000, makePlace);
  assert.strictEqual(out.length, 0);
});
