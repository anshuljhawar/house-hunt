// Checks that the category rules pick the right places, using real examples from
// Brampton and Burlington that were wrong at some point.
const test = require("node:test");
const assert = require("node:assert");
const PlaceData = require("../public/places.js");
const { DEFAULT_CATEGORIES, CATEGORY_PRESETS, regionOf, appliesHere } = require("../public/categories.js");

const { matches } = PlaceData._test;
const cat = (id) => DEFAULT_CATEGORIES.find((c) => c.id === id);
const preset = (label) => CATEGORY_PRESETS.find((p) => p.label === label);
const place = (name, category) => ({ name, cat: category });

test("Indian grocery: Indian stores in, West Indian and restaurants out", () => {
  const c = preset("Indian grocery store");
  assert.ok(matches(c, place("FoodAsia Indian Grocery", "indian_grocery_store")));
  assert.ok(matches(c, place("Kerala Grocery", "grocery_store")));
  assert.ok(matches(c, place("Swadesh Supermarket", "grocery_store")));
  assert.ok(!matches(c, place("Island People West Indian Supermarket", "grocery_store")));
  assert.ok(matches(c, place("Sabzi Market", "indian_restaurant")), "Sabzi Market is a grocer the data files as a restaurant");
  assert.ok(!matches(c, place("Metro", "grocery_store")));
  assert.ok(!matches(c, place("Di Costanzo Design", "grocery_store")), "desi inside Design");
  assert.ok(!matches(c, place("Penzeys Spices", "specialty_foods_store")));
  assert.ok(!matches(c, place("Indiana Market", "grocery_store")));
  assert.ok(matches(c, place("Patel Brothers", "grocery_store")));
  assert.ok(matches(c, place("Indian Punjabi Bazaar", "indian_restaurant")), "grocer filed as a restaurant");
  assert.ok(!matches(c, place("Patiala House Indian Restaurant", "indian_restaurant")));
  assert.ok(!matches(c, place("Spice Seven", "indian_restaurant")));
});

test("Temple: Hindu temples in, Sikh and Christian places out", () => {
  const c = preset("Hindu temple");
  assert.ok(matches(c, place("Shiva Ganesh Mandir", "hindu_place_of_worship")));
  assert.ok(matches(c, place("ISKCON Burlington", "religious_organization")));
  assert.ok(!matches(c, place("Guru Ravidass Sabha", "sikh_place_of_worship")));
  assert.ok(!matches(c, place("Temple Baptist Church", "baptist_place_of_worship")));
  assert.ok(!matches(c, place("Victory Temple", "religious_organization")), "US churches called Temple");
  assert.ok(matches(c, place("Broome Street Ganesha Temple", "religious_organization")));
  assert.ok(matches(c, place("Shri Shirdi Sai Baba Temple", "religious_organization")));
});

test("Schools: schools in, board offices and tutoring out", () => {
  const c = cat("schools");
  assert.ok(matches(c, place("Burnt Elm Public School", "public_school")));
  assert.ok(matches(c, place("Trinity Christian School", "private_school")));
  assert.ok(!matches(c, place("Halton District School Board", "elementary_school")));
  assert.ok(!matches(c, place("Spirit of Math Schools Brampton", "school")));
  assert.ok(!matches(c, place("Driving school", "driving_school")));
  assert.ok(!matches(c, place("Buffalo Public Schools", "school")));
  assert.ok(!matches(c, place("Erie County Holding Center", "school")));
});

test("Malls, chains and Walmart ignore shops filed under them", () => {
  assert.ok(matches(cat("malls"), place("Bramalea City Centre", "shopping_mall")));
  assert.ok(!matches(cat("malls"), place("Kore Lifestyle", "shopping_mall")));
  assert.ok(!matches(cat("malls"), place("Shareshopship", "shopping_mall")));
  assert.ok(matches(cat("malls"), place("Jersey Garden Outlet Mall", "shopping_mall")));
  // Costco, No Frills, Fortinos and Walmart come from store lists (tests/chains.test.js); FreshCo from the open data.
  assert.ok(matches(cat("grocery-chains"), place("FreshCo Steeles & Kennedy", "grocery_store")));
  assert.ok(!matches(cat("grocery-chains"), place("Mike's NOFRILLS Brampton", "grocery_store")), "No Frills comes from its store list");
  assert.ok(!matches(cat("walmart"), place("Walmart Canada", "grocery_store")), "pickup lockers never match");
});

test("Ready-made and free-text categories", () => {
  assert.ok(matches(preset("Gurdwara"), place("Gurdwara Sikh Sangat", "sikh_place_of_worship")));
  assert.ok(matches(preset("Hospital"), place("Brampton Civic Hospital", "hospital")));
  assert.ok(!matches(preset("Hospital"), place("Whitby Vein Clinic", "hospital")));
  assert.ok(matches({ query: "bakery" }, place("COBS Bread", "bakery")));
  assert.ok(matches({ query: "tim hortons" }, place("Tim Hortons", "coffee_shop")));
  assert.ok(!matches({ query: "bakery" }, place("Metro", "grocery_store")));
});

test("Every built-in rule and preset is a valid regular expression", () => {
  for (const c of [...DEFAULT_CATEGORIES, ...CATEGORY_PRESETS]) {
    const rules = c.match ? (Array.isArray(c.match) ? c.match : [c.match]) : [];
    for (const r of rules) for (const key of ["cats", "name", "excludeCats"]) if (r[key]) new RegExp(r[key], "i");
    if (c.exclude) new RegExp(c.exclude, "i");
  }
});

test("Adaptive tiles: a search finds the existing tiles of every size around it", () => {
  const { tilesFor, boxAround } = PlaceData._test;
  // A downtown 1/64° tile, a 1/16° tile next to it, and an unrelated 1° tile far away.
  const tileSet = new Set(["6_2797_-5108", "4_699_-1277", "0_49_-123"]);
  const keys = tilesFor(boxAround({ lat: 43.71, lng: -79.81 }, 5000), tileSet, 6);
  assert.deepStrictEqual(keys.sort(), ["4_699_-1277", "6_2797_-5108"]);
  assert.deepStrictEqual(tilesFor(boxAround({ lat: 19.43, lng: -99.13 }, 5000), tileSet, 6), [], "Mexico City: nothing");
});

test("Region: country and province come from the end of the address", () => {
  assert.deepStrictEqual(regionOf("84 Twin Pines Crescent, Brampton, Ontario, L7A 1M8, Canada"), { country: "CA", sub: "CA-ON" });
  assert.deepStrictEqual(regionOf("1000 Brickell Avenue, Miami, Florida, 33131, United States"), { country: "US", sub: null });
  assert.deepStrictEqual(regionOf("somewhere"), { country: null, sub: null });
});

test("Region: Canadian chains stay in Canada, US chains in the US, the rest everywhere", () => {
  const ca = regionOf("1 Main St, Toronto, Ontario, Canada"), us = regionOf("1 Main St, Miami, Florida, United States");
  assert.ok(appliesHere(cat("grocery-chains"), ca) && !appliesHere(cat("grocery-chains"), us));
  assert.ok(appliesHere(cat("grocery-chains-us"), us) && !appliesHere(cat("grocery-chains-us"), ca));
  assert.ok(appliesHere(cat("transit"), us) && appliesHere(cat("schools"), ca));
  assert.ok(appliesHere(cat("grocery-chains"), regionOf("unknown place")), "unknown places get everything");
});

test("built-in categories use distinct colours from the fixed set", () => {
  const { CATEGORY_COLORS } = require("../public/categories.js");
  assert.strictEqual(new Set(CATEGORY_COLORS).size, 20);
  const byColor = new Map();
  for (const c of DEFAULT_CATEGORIES) {
    assert.ok(CATEGORY_COLORS.includes(c.color), `${c.id} uses ${c.color}, which isn't in the set`);
    const other = byColor.get(c.color);
    // Only the Canadian and US grocery-chain lists share one, since they never show together.
    if (other) assert.deepStrictEqual([other, c.id].sort(), ["grocery-chains", "grocery-chains-us"]);
    byColor.set(c.color, c.id);
  }
});

test("oneOfEach: one category per name, the built-in wins over a copy you added", () => {
  const { oneOfEach } = require("../public/categories.js");
  const lib = DEFAULT_CATEGORIES[0];
  const mine = { id: "custom-1", label: ` ${lib.label.toUpperCase()} `, icon: "📍", enabled: true };
  const out = oneOfEach([{ id: "custom-0", label: "Gym" }, mine, { ...lib, enabled: false }, { id: "custom-0", label: "Gym" }]);
  assert.deepStrictEqual(out.map((c) => c.id), ["custom-0", lib.id]);
  assert.strictEqual(out[1].enabled, true, "stays shown if either copy was shown");
  const two = oneOfEach([{ id: "custom-2", label: "Hospital" }, { id: "custom-3", label: "HOSPITAL" }]);
  assert.deepStrictEqual(two.map((c) => c.id), ["custom-2"]);
});
