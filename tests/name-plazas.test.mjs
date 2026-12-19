// tools/name_plazas.py names an unnamed plaza after its biggest store, skipping counters
// inside a store, stale (low-confidence) entries and closed chains.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("an unnamed plaza gets its anchor store; named plazas are left alone", () => {
  const dir = mkdtempSync(join(tmpdir(), "plazas-"));
  mkdirSync(join(dir, "places", "t"), { recursive: true });
  mkdirSync(join(dir, "plazas", "t"), { recursive: true });
  writeFileSync(join(dir, "places", "meta.json"), JSON.stringify({ cats: ["restaurant", "grocery_store", "discount_store", "superstore", "pharmacy"] }));
  writeFileSync(join(dir, "plazas", "meta.json"), JSON.stringify({ fields: ["name", "lat", "lng", "area_m2"], cell: 2, tiles: ["42_-80"] }));
  writeFileSync(join(dir, "plazas", "t", "42_-80.json"), JSON.stringify([
    ["", 43.5574, -79.6452, 60000],          // grocery and discount store: the grocery wins
    ["", 43.6000, -79.7000, 60000],          // only a stale entry and a store's pharmacy counter
    ["Erin Mills Town Centre", 43.5560, -79.7100, 90000],
    ["", 43.6500, -79.7500, 40000],          // only a restaurant and a closed chain
    ["", 43.7000, -79.8000, 40000],          // a superstore with a store number
  ]));
  writeFileSync(join(dir, "places", "t", "a.json"), JSON.stringify([
    ["Giant Tiger", 2, 43.5578, -79.6450, 100],
    ["FreshCo", 1, 43.5570, -79.6454, 100],
    ["Metro", 1, 43.6001, -79.7001, 77],
    ["Walmart Pharmacy", 4, 43.6002, -79.7002, 100],
    ["Real Canadian Superstore", 3, 43.5561, -79.7101, 100],
    ["Pizza Pizza", 0, 43.6501, -79.7501, 100],
    ["Zellers", 2, 43.6502, -79.7502, 100],
    ["Walmart Supercentre 3120", 3, 43.7001, -79.8001, 100],
  ]));
  execFileSync("python3", ["tools/name_plazas.py"], { env: { ...process.env, HOUSE_HUNT_DATA: dir } });
  const out = JSON.parse(readFileSync(join(dir, "plazas", "t", "42_-80.json"), "utf8"));
  assert.deepStrictEqual(out.map((p) => p[4] ?? null), ["FreshCo", "", null, "", "Walmart Supercentre"]);
  assert.equal(JSON.parse(readFileSync(join(dir, "plazas", "meta.json"), "utf8")).fields[4], "anchor");
  // Running it again gives the same result.
  execFileSync("python3", ["tools/name_plazas.py"], { env: { ...process.env, HOUSE_HUNT_DATA: dir } });
  assert.deepStrictEqual(JSON.parse(readFileSync(join(dir, "plazas", "t", "42_-80.json"), "utf8")), out);
});
