// Routes sharing a road drawn side by side.
const test = require("node:test");
const assert = require("node:assert");
const RouteLanes = require("../public/lanes.js");

const ZOOM = 16, STEP = 6;
const scale = 256 * 2 ** ZOOM;
const px = ([lat, lng]) => {
  const s = Math.sin((lat * Math.PI) / 180);
  return { x: ((lng + 180) / 360) * scale, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * scale };
};
// Distance in screen pixels from a point to the nearest point on a path.
function gap(point, path) {
  const P = px(point);
  let best = Infinity;
  for (let i = 1; i < path.length; i++) {
    const A = px(path[i - 1]), B = px(path[i]);
    const dx = B.x - A.x, dy = B.y - A.y, len2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((P.x - A.x) * dx + (P.y - A.y) * dy) / len2));
    best = Math.min(best, Math.hypot(A.x + t * dx - P.x, A.y + t * dy - P.y));
  }
  return best;
}
const near = (a, b, tol = 0.2) => assert.ok(Math.abs(a - b) <= tol, `${a} is not ~${b}`);

// Home, east along one road, then north to a corner where two plaza stores split.
const home = [43.7, -79.76], corner = [43.7, -79.75], plaza = [43.708, -79.75];
const walmart = [43.708, -79.745], grocery = [43.708, -79.755];

test("a route alone stays exactly on its road", () => {
  const shared = RouteLanes.share([[home, corner, plaza]]);
  const out = RouteLanes.offset(shared, 0, ZOOM, STEP);
  for (const p of out) near(gap(p, [home, corner, plaza]), 0, 0.01);
});

test("two routes on the same road sit one lane apart, and each ends at its own store", () => {
  const shared = RouteLanes.share([[home, corner, plaza, walmart], [home, corner, plaza, grocery]]);
  const a = RouteLanes.offset(shared, 0, ZOOM, STEP), b = RouteLanes.offset(shared, 1, ZOOM, STEP);
  const midRoad = [43.7, -79.755], midNorth = [43.704, -79.75];
  // Each is half a lane off the road, on opposite sides: one lane apart.
  for (const mid of [midRoad, midNorth]) {
    near(gap(mid, a), STEP / 2);
    near(gap(mid, b), STEP / 2);
  }
  // Past the split each is alone, so back on its own road.
  near(gap([43.708, -79.746], a), 0, 0.01);
  near(gap([43.708, -79.754], b), 0, 0.01);
});

test("lines keep the same side through a turn instead of crossing", () => {
  const shared = RouteLanes.share([[home, corner, plaza, walmart], [home, corner, plaza, grocery]]);
  const a = RouteLanes.offset(shared, 0, ZOOM, STEP), b = RouteLanes.offset(shared, 1, ZOOM, STEP);
  // Going east then turning north, the line on the left (north) side going east must be
  // on the left (west) side going north.
  const aLeftEast = px(a[0]).y < px(b[0]).y;
  const aLeftNorth = px(a[2]).x < px(b[2]).x;
  assert.strictEqual(aLeftEast, aLeftNorth);
});

test("points a couple of metres apart, or one route's point mid-way along another's segment, still match", () => {
  const nudged = [43.70001, -79.76001];                       // about 1.5 m from home
  const mid = [43.7, -79.755];                                // lies on home→corner
  const shared = RouteLanes.share([[home, corner, plaza], [nudged, mid, corner, walmart]]);
  const a = RouteLanes.offset(shared, 0, ZOOM, STEP), b = RouteLanes.offset(shared, 1, ZOOM, STEP);
  near(gap([43.7, -79.757], a), STEP / 2);
  near(gap([43.7, -79.757], b), STEP / 2);
  near(gap([43.7, -79.752], a), STEP / 2);
});

test("roads a block apart are not treated as one", () => {
  const parallel = [[43.7003, -79.76], [43.7003, -79.75]];    // about 33 m north
  const shared = RouteLanes.share([[home, corner], parallel]);
  const a = RouteLanes.offset(shared, 0, ZOOM, STEP);
  near(gap([43.7, -79.755], a), 0, 0.01);
});

test("three routes spread evenly around the road, the middle one on it", () => {
  const paths = [[home, corner, walmart], [home, corner, plaza], [home, corner, grocery]];
  const shared = RouteLanes.share(paths);
  const gaps = paths.map((_, i) => gap([43.7, -79.755], RouteLanes.offset(shared, i, ZOOM, STEP)));
  near(gaps[0], STEP);
  near(gaps[1], 0);
  near(gaps[2], STEP);
});

test("where routes part, the one turning right has the right-hand lane, whatever order they came in", () => {
  // Heading east together, then the first route turns right (south) and the second left (north).
  const south = [43.692, -79.75];
  const shared = RouteLanes.share([[home, corner, south], [home, corner, plaza]]);
  const toSouth = RouteLanes.offset(shared, 0, ZOOM, STEP), toNorth = RouteLanes.offset(shared, 1, ZOOM, STEP);
  // On the shared eastbound road (screen y grows southward), the south-bound one is below.
  assert.ok(px(toSouth[0]).y > px(toNorth[0]).y);
  near(px(toSouth[0]).y - px(toNorth[0]).y, STEP);
});

test("routes that join and go on together line up by the side they came from", () => {
  // One comes down from the north, one up from the south, then both head east to the same place.
  const north = [43.708, -79.75], south = [43.692, -79.75], east = [43.7, -79.74];
  const shared = RouteLanes.share([[south, corner, east], [north, corner, east]]);
  const fromSouth = RouteLanes.offset(shared, 0, ZOOM, STEP), fromNorth = RouteLanes.offset(shared, 1, ZOOM, STEP);
  const last = (p) => px(p[p.length - 1]);
  assert.ok(last(fromNorth).y < last(fromSouth).y);
});

test("a route that turns sharply back doesn't get a long spike at the corner", () => {
  const out = [home, corner, [43.70005, -79.7599]];           // out and almost straight back
  const shared = RouteLanes.share([out, [home, corner, plaza]]);
  const path = RouteLanes.offset(shared, 0, ZOOM, STEP);
  const c = px(corner);
  for (const p of path) assert.ok(Math.hypot(px(p).x - c.x, px(p).y - c.y) < 1e4);
  const nearCorner = path.map(px).filter((p) => Math.hypot(p.x - c.x, p.y - c.y) < 200);
  for (const p of nearCorner) assert.ok(Math.hypot(p.x - c.x, p.y - c.y) <= STEP * 4);
});
