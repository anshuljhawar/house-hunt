// tools/build_osm_places.py kind_of(): which OpenStreetMap places the layer keeps, and as what.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

const kinds = (cases) => JSON.parse(execFileSync("python3", ["-c", `
import json, sys; sys.path.insert(0, "tools")
from build_osm_places import kind_of
print(json.dumps([kind_of(t) for t in json.loads(sys.argv[1])]))`, JSON.stringify(cases)], { encoding: "utf8" }));

test("public services are kept even when tagged private; private parks and schools are not", () => {
  assert.deepStrictEqual(kinds([
    { amenity: "hospital", access: "private", name: "Jesse Brown VA Medical Center" },
    { amenity: "police", access: "private" },
    { amenity: "college" },
    { amenity: "cinema" },
    { leisure: "park", access: "private" },
    { amenity: "school", access: "private" },
    { amenity: "hospital", disused: "yes" },
  ]), ["hospital", "police", "university", "cinema", null, null, null]);
});

test("banks, gas stations and gyms are kept; a building's or private gym is not", () => {
  assert.deepStrictEqual(kinds([
    { amenity: "bank" }, { amenity: "fuel" }, { leisure: "fitness_centre" },
    { leisure: "fitness_centre", access: "residents" }, { leisure: "fitness_centre", access: "private" },
    { leisure: "fitness_centre", name: "Modo Yoga" }, { leisure: "fitness_centre", name: "The Studio", sport: "climbing" },
    { leisure: "fitness_centre", name: "Barry's" }, { amenity: "kindergarten" }, { amenity: "dentist" },
  ]), ["bank", "fuel", "fitness_centre", null, null, null, null, "fitness_centre", "childcare", "dentist"]);
});
