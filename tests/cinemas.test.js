// Dine-in cinemas are cinemas; studios, grills and head offices are not.
const test = require("node:test");
const assert = require("node:assert");
const { CATEGORY_PRESETS } = require("../public/categories.js");

const cat = CATEGORY_PRESETS.find((c) => c.label === "Cinema");
const kept = (name) => !new RegExp(cat.exclude, "i").test(name);

test("dine-in cinemas are kept", () => {
  assert.ok(kept("Studio Movie Grill"));
  assert.ok(kept("Cinemark West Plano and XD"));
});

test("studios, grills and offices are left out", () => {
  assert.ok(!kept("Fred Astaire Dance Studios"));
  assert.ok(!kept("Sushi Awaji Korean BBQ Grill"));
  assert.ok(!kept("Cinépolis USA Headquarters"));
});
