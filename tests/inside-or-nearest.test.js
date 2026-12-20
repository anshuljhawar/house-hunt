// A category that looked past the circle: what's inside it wins, else only the nearest one.
const test = require("node:test");
const assert = require("node:assert");
const { insideOrNearest } = require("../public/places.js");

test("a place inside the circle (your own pin, a listed school) is kept, not marked outside", () => {
  const pin = { name: "My Walmart", dist: 900, myId: "a" }, pin2 = { name: "Other pin", dist: 1500, myId: "b" };
  assert.deepStrictEqual(insideOrNearest([pin, pin2, { name: "Far", dist: 4000 }], 2000), [pin, pin2]);
});

test("with none inside, only the nearest, marked outside", () => {
  assert.deepStrictEqual(insideOrNearest([{ name: "B", dist: 5000 }, { name: "A", dist: 2228 }], 2000), [{ name: "A", dist: 2228, outside: true }]);
  assert.deepStrictEqual(insideOrNearest([], 2000), []);
});
