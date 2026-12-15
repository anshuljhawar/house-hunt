// School-rating matching and wording, against a small sample of real rows from the
// build (tests/fixtures/data/schools: Brampton, a Vancouver school and Miami).
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

// schools.js fetches its data files; serve them from the fixture (missing tiles 404).
global.fetch = async (url) => {
  const file = path.join(__dirname, "fixtures", url);
  if (!fs.existsSync(file)) return { ok: false, status: 404, json: async () => null };
  return { ok: true, json: async () => JSON.parse(fs.readFileSync(file, "utf8")) };
};
// Just enough of the DOM for chip() and details(): elements keep text and children.
global.document = {
  createElement: () => {
    const el = { children: [], className: "", title: "", _text: "" };
    el.append = (...kids) => el.children.push(...kids);
    Object.defineProperty(el, "textContent", {
      get: () => el._text + el.children.map((k) => (typeof k === "string" ? k : k.textContent)).join("\n"),
      set: (v) => { el._text = v; },
    });
    return el;
  },
};
const SchoolRatings = require("../public/schools.js");
const { sameName, sharesName } = SchoolRatings._test;
const makePlace = (p) => ({ source: "schoollist", ...p });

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

test("where no results are published nothing is added", async () => {
  const out = await SchoolRatings.rate([], { lat: 45.5, lng: -73.57 }, 5000, makePlace);
  assert.strictEqual(out.length, 0);
});

test("BC and US ratings name their own province or state and level", async () => {
  const bc = await SchoolRatings.rate([{ name: "Little Flower Academy", pos: { lat: 49.2484, lng: -123.1422 }, dist: 300 }],
    { lat: 49.2484, lng: -123.1422 }, 1000, makePlace);
  const lfa = bc.find((p) => /little flower/i.test(p.name));
  assert.ok(lfa && lfa.rating, "rated");
  assert.match(SchoolRatings.chip(lfa.rating).title, /of BC secondary schools/);
  assert.match(SchoolRatings.details(lfa.rating).textContent, /Grade 12: literacy 100%/);

  const fl = await SchoolRatings.rate([], { lat: 25.765, lng: -80.1925 }, 1500, makePlace);
  assert.ok(fl.length > 0, "Miami schools added from the list");
  assert.ok(fl.every((p) => p.rating && p.rating.score != null), "only rated US schools are added");
  assert.match(SchoolRatings.chip(fl[0].rating).title, /of Florida (elementary|middle|high) schools/);
  assert.match(SchoolRatings.details(fl[0].rating).textContent, /2021-22/);
});
