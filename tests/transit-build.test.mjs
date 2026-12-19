// tools/build_transit.py tells streetcars (stops every block or two, which don't count
// as stations) from light rail (which does, however its stops are named) by stop spacing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

const run = (code) => execFileSync("python3", ["-c", `import sys; sys.path.insert(0, "tools"); import build_transit as b\n${code}`], { encoding: "utf8" }).trim();

test("streetcar routes are the light rail routes with stops under 600 m apart", () => {
  const out = run(`
routes = {"tram": {"route_type": "0"}, "lrt": {"route_type": "0"}, "subway": {"route_type": "1"}}
stops = {f"t{i}": {"stop_lat": str(43.65), "stop_lon": str(-79.40 + i * 0.003)} for i in range(6)}   # ~240 m apart
stops.update({f"l{i}": {"stop_lat": str(39.74 + i * 0.012), "stop_lon": "-104.99"} for i in range(6)})  # ~1.3 km apart
trip_route = {"a": "tram", "b": "lrt"}
trip_stops = {"a": [(i, f"t{i}") for i in range(6)], "b": [(i, f"l{i}") for i in range(6)]}
print(sorted(b.streetcar_routes(routes, trip_route, trip_stops, stops)))`);
  assert.equal(out, "['tram']");
});

test("track and depot points are not stops", () => {
  const out = run(`print([bool(b.NOT_A_STOP.search(n)) for n in ["Light Rail Yard (NOT A PUBLIC STOP)", "Warm Springs Relief Point", "Heath Sciences Tail Track", "Moody Park NB", "16th & Stout", "Union Station"]])`);
  assert.equal(out, "[True, True, True, False, False, False]");
});
