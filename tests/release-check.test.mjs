// tools/release_check.mjs: which changes in the category counts stop a deploy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { problems } from "../tools/release_check.mjs";

const base = { Park: { listed: 1000, dupes: 10 }, Gurdwara: { listed: 6, dupes: 0 } };

test("a normal data refresh passes", () => {
  assert.deepStrictEqual(problems(base, { Park: { listed: 930, dupes: 15 }, Gurdwara: { listed: 4, dupes: 0 }, New: { listed: 5, dupes: 0 } }), []);
});

test("a lost source, a flood, duplicates, an empty or missing category all fail", () => {
  assert.match(problems(base, { ...base, Park: { listed: 600, dupes: 5 } })[0], /Park: 600 places, was 1000/);
  assert.match(problems(base, { ...base, Park: { listed: 1500, dupes: 15 } })[0], /up from 1000/);
  assert.match(problems(base, { ...base, Park: { listed: 1000, dupes: 80 } })[0], /listed twice/);
  assert.match(problems(base, { ...base, Gurdwara: { listed: 0, dupes: 0 } })[0], /lists nothing/);
  assert.match(problems(base, { Park: base.Park })[0], /gone/);
});

test("a change still rolling out may show the old or the new count, nothing else", () => {
  const rolling = { Playground: { listed: 2000, dupes: 0, before: { listed: 570, dupes: 0 } } };
  for (const listed of [570, 2000]) assert.deepStrictEqual(problems(rolling, { Playground: { listed, dupes: 0 } }), []);
  for (const listed of [0, 300, 1000, 4000]) assert.strictEqual(problems(rolling, { Playground: { listed, dupes: 0 } }).length, 1, String(listed));
});
