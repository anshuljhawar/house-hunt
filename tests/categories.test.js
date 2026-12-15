// Checks that the category rules pick the right places, using real examples from
// Brampton and Burlington that were wrong at some point.
const test = require("node:test");
const assert = require("node:assert");
const PlaceData = require("../public/places.js");
const { DEFAULT_CATEGORIES, CATEGORY_PRESETS } = require("../public/categories.js");

const { matches, tilesFor } = PlaceData._test;
const cat = (id) => DEFAULT_CATEGORIES.find((c) => c.id === id);
const preset = (label) => CATEGORY_PRESETS.find((p) => p.label === label);
const place = (name, category) => ({ name, cat: category });

test("Indian grocery: Indian stores in, West Indian and restaurants out", () => {
  const c = cat("indian-grocery");
  assert.ok(matches(c, place("FoodAsia Indian Grocery", "indian_grocery_store")));
  assert.ok(matches(c, place("Kerala Grocery", "grocery_store")));
  assert.ok(matches(c, place("Swadesh Supermarket", "grocery_store")));
  assert.ok(!matches(c, place("Island People West Indian Supermarket", "grocery_store")));
  assert.ok(!matches(c, place("Sabzi Market", "indian_restaurant")));
  assert.ok(!matches(c, place("Metro", "grocery_store")));
});

test("Temple: Hindu temples in, Sikh and Christian places out", () => {
  const c = cat("temple");
  assert.ok(matches(c, place("Shiva Ganesh Mandir", "hindu_place_of_worship")));
  assert.ok(matches(c, place("ISKCON Burlington", "religious_organization")));
  assert.ok(!matches(c, place("Guru Ravidass Sabha", "sikh_place_of_worship")));
  assert.ok(!matches(c, place("Temple Baptist Church", "baptist_place_of_worship")));
});

test("Schools: schools in, board offices and tutoring out", () => {
  const c = cat("schools");
  assert.ok(matches(c, place("Burnt Elm Public School", "public_school")));
  assert.ok(matches(c, place("Trinity Christian School", "private_school")));
  assert.ok(!matches(c, place("Halton District School Board", "elementary_school")));
  assert.ok(!matches(c, place("Spirit of Math Schools Brampton", "school")));
  assert.ok(!matches(c, place("Driving school", "driving_school")));
});

test("Malls, chains and Walmart ignore shops filed under them", () => {
  assert.ok(matches(cat("malls"), place("Bramalea City Centre", "shopping_mall")));
  assert.ok(!matches(cat("malls"), place("Kore Lifestyle", "shopping_mall")));
  assert.ok(matches(cat("grocery-chains"), place("Fortinos Brampton Worthington", "grocery_store")));
  assert.ok(matches(cat("grocery-chains"), place("Mike's NOFRILLS Brampton", "grocery_store")));
  assert.ok(!matches(cat("grocery-chains"), place("Pane Fresco at Fortinos", "grocery_store")));
  assert.ok(matches(cat("walmart"), place("Walmart Supercentre", "superstore")));
  assert.ok(!matches(cat("walmart"), place("Walmart Pharmacy", "pharmacy")));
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

test("A 5 km search touches only a handful of tiles", () => {
  const keys = tilesFor({ lat: 43.7109, lng: -79.8105 }, 5000, 0.1);
  assert.ok(keys.length >= 1 && keys.length <= 6, `got ${keys.length}`);
  assert.ok(keys.includes("437_-799"));
});
