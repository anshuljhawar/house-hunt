// Gyms: brands that start with a number are gyms; buildings' own gyms ("150 N Riverside Gym") aren't.
const test = require("node:test");
const assert = require("node:assert");
const { CATEGORY_PRESETS } = require("../public/categories.js");
const PlaceData = require("../public/places.js");

const gym = CATEGORY_PRESETS.find((c) => c.label === "Gym");
const listed = (name, cat = "gym") => PlaceData._test.matches(gym, { name, cat });

test("gyms whose names start with a number", () => {
  for (const name of ["24 Hour Fitness", "24/7 Fitness", "305 Fitness", "Barry's Bootcamp"]) assert.ok(listed(name), name);
  for (const name of ["150 N Riverside Gym", "1200 Main St Fitness Center"]) assert.ok(!listed(name), name);
});

test("YMCAs filed as community centres, not their offices or child care", () => {
  assert.ok(listed("University Family YMCA", "community_center"));
  for (const name of ["YMCA of Greater Seattle", "Parkallen YMCA Child Care", "Downtown YMCA Housing"]) assert.ok(!listed(name, "community_center"), name);
});
