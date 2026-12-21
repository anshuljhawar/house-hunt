// tools/clean_malls.py removes copies of a famous mall's name pinned far from the mall,
// and keeps different malls that only share a word or a chain name.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("mall copies far from the real mall are removed, real malls kept", () => {
  const dir = mkdtempSync(join(tmpdir(), "malls-"));
  mkdirSync(join(dir, "places", "t"), { recursive: true });
  mkdirSync(join(dir, "plazas", "t"), { recursive: true });
  writeFileSync(join(dir, "places", "meta.json"), JSON.stringify({ cats: ["restaurant", "shopping_mall"] }));
  // OpenStreetMap retail areas: [name, lat, lng, square metres]
  writeFileSync(join(dir, "plazas", "t", "43_-80.json"), JSON.stringify([
    ["Yorkdale Shopping Centre", 43.7255, -79.4522, 400000],
    ["SmartCentres Mississauga", 43.5951, -79.7888, 120000],
    ["SmartCentres Toronto", 43.7000, -79.6000, 120000],
  ]));
  const M = 1;
  const rows = [
    ["Yorkdale Shopping Centre", M, 43.7256, -79.4521, 0.9],
    ["Yorkdale Mall", M, 43.6532, -79.3832, 0.95],               // next to City Hall: a copy
    ["Yorkdale Mall Toronto,On", M, 43.6999, -79.4364, 0.9],      // 3 km away: a copy
    ["Yorkdale Plaza", M, 43.6600, -79.4000, 0.9],                // a plaza is not the mall
    ["SmartCentres Mississauga", M, 43.5951, -79.7888, 0.9],     // a chain: both kept
    ["SmartCentres Toronto", M, 43.7000, -79.6000, 0.9],
    ["Mall", M, 43.6800, -79.4100, 0.8],                          // no name at all
    ["Pizza Pizza", 0, 43.6532, -79.3832, 0.9],
  ];
  const tile = join(dir, "places", "t", "k_43_-80.json");
  writeFileSync(tile, JSON.stringify(rows));
  execFileSync("python3", ["tools/clean_malls.py"], { env: { ...process.env, HOUSE_HUNT_DATA: dir }, stdio: "pipe" });
  const kept = JSON.parse(readFileSync(tile, "utf8")).map((r) => r[0]);
  assert.deepEqual(kept, ["Yorkdale Shopping Centre", "Yorkdale Plaza", "SmartCentres Mississauga", "SmartCentres Toronto", "Pizza Pizza"]);
});

test("a misspelt copy is the same mall; a name a vowel longer at the end is not", () => {
  const dir = mkdtempSync(join(tmpdir(), "malls-"));
  mkdirSync(join(dir, "places", "t"), { recursive: true });
  mkdirSync(join(dir, "plazas", "t"), { recursive: true });
  writeFileSync(join(dir, "places", "meta.json"), JSON.stringify({ cats: ["restaurant", "shopping_mall"] }));
  writeFileSync(join(dir, "plazas", "t", "43_-80.json"), JSON.stringify([
    ["Bramalea City Centre", 43.7156, -79.7220, 300000],
    ["Americana Plaza", 43.6000, -79.6000, 300000],
  ]));
  const M = 1;
  const rows = [
    ["Bramalea City Centre", M, 43.7156, -79.7220, 1],
    ["Bramlea City Centre", M, 43.6915, -79.7851, 0.78],   // 5.7 km off, one vowel short: a copy
    ["Americana Plaza", M, 43.6000, -79.6000, 0.9],
    ["American Plaza", M, 43.6500, -79.6500, 0.9],          // another place
  ];
  const tile = join(dir, "places", "t", "k_43_-80.json");
  writeFileSync(tile, JSON.stringify(rows));
  execFileSync("python3", ["tools/clean_malls.py"], { env: { ...process.env, HOUSE_HUNT_DATA: dir }, stdio: "pipe" });
  const kept = JSON.parse(readFileSync(tile, "utf8")).map((r) => r[0]);
  assert.deepEqual(kept, ["Bramalea City Centre", "Americana Plaza", "American Plaza"]);
});
