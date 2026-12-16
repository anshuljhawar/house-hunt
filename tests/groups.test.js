// Grouping nearby pins of one category into a bubble with a count.
const test = require("node:test");
const assert = require("node:assert");
const PinGroups = require("../public/groups.js");

const pt = (name, x, y) => ({ x, y, item: { name } });
const names = (groups) => groups.map((g) => g.map((r) => r.name).sort()).sort((a, b) => a[0].localeCompare(b[0]));

test("pins close on screen join one group, far ones stay alone", () => {
  const groups = PinGroups.group([pt("a", 100, 100), pt("b", 120, 110), pt("c", 130, 90), pt("d", 400, 400)], 60);
  assert.deepStrictEqual(names(groups), [["a", "b", "c"], ["d"]]);
});

test("a pin joins the nearest group, not just the first one in range", () => {
  // Two groups start at y=0 (x=0 and x=100); a pin at x=70 is in range of both but nearer the second.
  const groups = PinGroups.group([pt("left", 0, 0), pt("right", 100, 0), pt("mid", 70, 5)], 80);
  assert.deepStrictEqual(names(groups), [["left"], ["mid", "right"]]);
});

test("the same view always gives the same groups, whatever order the pins come in", () => {
  const pins = [pt("a", 10, 10), pt("b", 50, 12), pt("c", 95, 14), pt("d", 140, 16)];
  const one = names(PinGroups.group(pins, 60));
  const two = names(PinGroups.group([...pins].reverse(), 60));
  assert.deepStrictEqual(one, two);
});

test("bubble tooltip lists a few names and how many more", () => {
  const items = ["Sacred Heart", "Great Lakes PS", "Burnt Elm PS", "Hewson PS", "Calderstone MS"].map((name) => ({ name }));
  assert.strictEqual(PinGroups.names(items), "Sacred Heart, Great Lakes PS, Burnt Elm PS +2 more");
  assert.strictEqual(PinGroups.names(items.slice(0, 2)), "Sacred Heart, Great Lakes PS");
});
