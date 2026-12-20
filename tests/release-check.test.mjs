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
