// The Worker asks OSRM for one route through every destination and splits it into
// separate house-to-place routes.
import test from "node:test";
import assert from "node:assert";
import { legsToRoutes, tableToDistances, summariseTrips } from "../worker/index.js";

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

test("transit trips are summarised fastest first, with walking added up", () => {
  const leg = (mode, duration, extra = {}) => ({ mode, duration, from: { name: "A" }, to: { name: "B" }, ...extra });
  const answer = {
    itineraries: [
      { duration: 4020, transfers: 2, legs: [leg("WALK", 480), leg("BUS", 480, { routeShortName: "3" }), leg("REGIONAL_RAIL", 2100, { routeShortName: "KI", agencyName: "GO Transit" })] },
      { duration: 3540, transfers: 1, legs: [leg("WALK", 120), leg("BUS", 780, { routeShortName: "23" }), leg("WALK", 120), leg("REGIONAL_RAIL", 2460, { routeShortName: "KI" })] },
    ],
    direct: [],
  };
  const { trips, walkOnly } = summariseTrips(answer);
  assert.strictEqual(trips[0].minutes, 59);
  assert.strictEqual(trips[0].walk, 4);
  assert.deepStrictEqual(trips[0].legs.map((l) => l.line), ["23", "KI"]);
  assert.strictEqual(walkOnly, null);
  assert.strictEqual(summariseTrips({ direct: [{ duration: 600, legs: [{ mode: "WALK" }] }] }).walkOnly, 10);
});

test("other addresses of the site redirect to the main one, keeping path and query", async () => {
  const { canonicalRedirect } = await import("../worker/index.js");
  const go = (u) => canonicalRedirect(new URL(u), "househunt.pro");
  assert.strictEqual(go("https://www.househunt.pro/?a=1"), "https://househunt.pro/?a=1");
  assert.strictEqual(go("https://house-hunt.someone.workers.dev/"), "https://househunt.pro/");
  assert.strictEqual(go("http://househunt.pro/index.html"), "https://househunt.pro/index.html");
  assert.strictEqual(go("https://househunt.pro/"), null);                              // already there
  assert.strictEqual(go("https://www.househunt.pro/api/suggest?q=x"), null);           // API answers where asked
  assert.strictEqual(go("https://abc123-house-hunt.someone.workers.dev/"), null);      // version previews stay
  assert.strictEqual(go("http://localhost:4317/"), null);
  assert.strictEqual(canonicalRedirect(new URL("https://www.househunt.pro/"), ""), null); // switched off
});

test("Photon fallback keeps the house number typed and Canada/US only", async () => {
  const { photonResult } = await import("../worker/index.js");
  const hall = { geometry: { coordinates: [-73.554, 45.5088] }, properties: { countrycode: "CA", name: "Hôtel de Ville de Montréal", housenumber: "275", street: "Rue Notre-Dame Est", city: "Montréal", state: "Québec", postcode: "H2Y 1G8", country: "Canada" } };
  const wrongNumber = { ...hall, properties: { ...hall.properties, housenumber: "1275" } };
  const mexico = { ...hall, properties: { ...hall.properties, countrycode: "MX" } };
  const r = photonResult("275 Notre-Dame St E, Montreal, QC", [mexico, wrongNumber, hall]);
  assert.strictEqual(r.lat, 45.5088);
  assert.strictEqual(r.city, "Montréal");
  assert.match(r.address, /^Hôtel de Ville de Montréal, 275 Rue Notre-Dame Est, Montréal/);
  assert.strictEqual(photonResult("275 Notre-Dame St E", [wrongNumber, mexico]), null);
  assert.strictEqual(photonResult("Montreal", [hall]).lng, -73.554);
});
