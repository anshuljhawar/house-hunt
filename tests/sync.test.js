// Combining this browser's saved things with an account's, the first time they meet.
const test = require("node:test");
const assert = require("node:assert");
const AccountSync = require("../public/sync.js");

const house = (lat, at) => ({ label: `h${lat}`, home: { lat, lng: -79 }, at });

test("account things come first, the browser's extras are kept, nothing twice", () => {
  const account = {
    commutes: [{ id: "a", label: "Work" }],
    myplaces: [{ id: "m1" }],
    "categories.v4": [{ id: "schools", enabled: false }],
    radius: "10",
    history: [house(1, 100), house(2, 300)],
  };
  const local = {
    commutes: [{ id: "a", label: "Old work" }, { id: "b", label: "Gym" }],
    myplaces: [{ id: "m2" }],
    "categories.v4": [{ id: "schools", enabled: true }, { id: "custom-1" }],
    radius: "5",
    unit: "mi",
    history: [house(2, 50), house(3, 200)],
  };
  const out = AccountSync.merge(account, local);
  assert.deepStrictEqual(out.commutes.map((c) => c.label), ["Work", "Gym"]);
  assert.deepStrictEqual(out.myplaces.map((p) => p.id), ["m1", "m2"]);
  assert.deepStrictEqual(out["categories.v4"], [{ id: "schools", enabled: false }, { id: "custom-1" }]);
  assert.strictEqual(out.radius, "10");
  assert.strictEqual(out.unit, "mi");
  assert.deepStrictEqual(out.history.map((h) => h.home.lat), [2, 3, 1]);   // newest first, house 2 once
});

test("an empty account takes the browser's things", () => {
  const local = { commutes: [{ id: "b" }], history: [house(1, 1)] };
  const out = AccountSync.merge({}, local);
  assert.deepStrictEqual(out.commutes, [{ id: "b" }]);
  assert.strictEqual(out.history.length, 1);
});
