// The Worker asks OSRM for one route through every destination and splits it into
// separate house-to-place routes.
import test from "node:test";
import assert from "node:assert";
import { legsToRoutes, tableToDistances } from "../worker/index.js";

const leg = (distance, duration, coords) => ({ distance, duration, steps: [{ geometry: { coordinates: coords } }] });

test("house → A → house → B becomes two routes, as [lat, lng] paths", () => {
  const answer = { routes: [{ legs: [
    leg(1000, 120, [[-79.80, 43.70], [-79.79, 43.71]]),   // house → A
    leg(1000, 120, [[-79.79, 43.71], [-79.80, 43.70]]),   // A → house (ignored)
    leg(2500, 300, [[-79.80, 43.70], [-79.78, 43.72]]),   // house → B
  ] }] };
  const routes = legsToRoutes(answer, 2);
  assert.deepStrictEqual(routes[0], { meters: 1000, seconds: 120, path: [[43.70, -79.80], [43.71, -79.79]] });
  assert.strictEqual(routes[1].meters, 2500);
  assert.deepStrictEqual(routes[1].path[1], [43.72, -79.78]);
});

test("missing legs become null instead of failing", () => {
  assert.deepStrictEqual(legsToRoutes({ routes: [] }, 2), [null, null]);
});

test("the distance table skips the house and marks unreachable places as null", () => {
  const answer = { distances: [[0, 1234.4, null, 900]], durations: [[0, 200.6, null, 95]] };
  assert.deepStrictEqual(tableToDistances(answer, 3), [{ meters: 1234, seconds: 201 }, null, { meters: 900, seconds: 95 }]);
  assert.deepStrictEqual(tableToDistances({}, 2), [null, null]);
});
