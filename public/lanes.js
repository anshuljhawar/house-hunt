// Routes that share a road are drawn side by side, like lines on a subway map, instead
// of on top of each other (Walmart and the grocery store in the same plaza would
// otherwise look like one line until the last turn). Pure: works on [lat, lng] paths
// and a zoom level, so it is the same for either map library and easy to test.
//
//   const shared = RouteLanes.share(paths)          once per set of routes on the map
//   RouteLanes.offset(shared, i, zoom, step)        route i's path for this zoom, its lane
//                                                   `step` px from the next one

const RouteLanes = (() => {
  const SNAP_M = 4;      // points this close count as the same point on the road
  const CELL_M = 50;     // spatial grid for finding nearby points

  // Local flat metres around the first point; plenty for a town-sized area.
  function flat(paths) {
    const first = paths.find((p) => p.length)?.[0] || [0, 0];
    const kx = 111320 * Math.cos((first[0] * Math.PI) / 180), ky = 110540;
    return ([lat, lng]) => ({ x: lng * kx, y: lat * ky });
  }

  // Makes routes along the same road use exactly the same points, so their segments can
  // be matched: points within SNAP_M of one already seen take its place, and a point of
  // one route lying on another route's segment is added to that segment.
  function share(paths) {
    const toXY = flat(paths);
    const pts = [];                  // canonical points: { ll, x, y }
    const grid = new Map();
    const cellOf = (x, y) => `${Math.floor(x / CELL_M)},${Math.floor(y / CELL_M)}`;
    function canonical(ll) {
      const { x, y } = toXY(ll);
      const cx = Math.floor(x / CELL_M), cy = Math.floor(y / CELL_M);
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
        for (const k of grid.get(`${cx + i},${cy + j}`) || []) {
          if (Math.hypot(pts[k].x - x, pts[k].y - y) <= SNAP_M) return k;
        }
      }
      pts.push({ ll, x, y });
      const key = cellOf(x, y);
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push(pts.length - 1);
      return pts.length - 1;
    }
    const byIndex = paths.map((path) => path.map(canonical));

    // Points of other routes that sit on a segment, in order along it.
    function between(a, b) {
      const A = pts[a], B = pts[b];
      const dx = B.x - A.x, dy = B.y - A.y, len2 = dx * dx + dy * dy;
      if (!len2) return [];
      const x0 = Math.floor((Math.min(A.x, B.x) - SNAP_M) / CELL_M), x1 = Math.floor((Math.max(A.x, B.x) + SNAP_M) / CELL_M);
      const y0 = Math.floor((Math.min(A.y, B.y) - SNAP_M) / CELL_M), y1 = Math.floor((Math.max(A.y, B.y) + SNAP_M) / CELL_M);
      const found = [];
      for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) {
        for (const k of grid.get(`${cx},${cy}`) || []) {
          if (k === a || k === b) continue;
          const P = pts[k];
          const t = ((P.x - A.x) * dx + (P.y - A.y) * dy) / len2;
          if (t <= 0 || t >= 1) continue;
          if (Math.hypot(A.x + t * dx - P.x, A.y + t * dy - P.y) <= SNAP_M) found.push({ k, t });
        }
      }
      return found.sort((p, q) => p.t - q.t).map((p) => p.k);
    }

    const routes = byIndex.map((idx) => {
      const out = [];
      const push = (k) => { if (out[out.length - 1] !== k) out.push(k); };
      idx.forEach((k, i) => {
        if (i) between(idx[i - 1], k).forEach(push);
        push(k);
      });
      return out;
    });

    // Which routes use each stretch of road, and where on the stretch: positions run left
    // to right looking from the stretch's lower-numbered end to its higher one.
    const users = new Map();
    const at = routes.map(() => new Map());   // per route: stretch -> where it is in the route
    routes.forEach((r, ri) => {
      for (let i = 1; i < r.length; i++) {
        const key = segKey(r[i - 1], r[i]);
        if (!users.has(key)) users.set(key, []);
        if (!at[ri].has(key)) { at[ri].set(key, i); users.get(key).push(ri); }
      }
    });
    for (const [key, list] of users) {
      if (list.length > 1) list.sort((i, j) => leftOf(i, j, key) || i - j);
    }
    return { pts: pts.map((p) => p.ll), routes, users };

    // Route ri's points with this stretch running from its lower-numbered end to its higher.
    function along(ri, key) {
      const r = routes[ri], i = at[ri].get(key);
      return r[i - 1] < r[i] ? { seq: r, end: i } : { seq: [...r].reverse(), end: r.length - i };
    }

    // How far a route turns left (radians, negative for right) where it leaves the others:
    // c → d is the last stretch they share, n where it goes next (none: it stops there).
    function turn(c, d, n) {
      if (n === undefined) return 0;
      const ix = pts[d].x - pts[c].x, iy = pts[d].y - pts[c].y;
      const ox = pts[n].x - pts[d].x, oy = pts[n].y - pts[d].y;
      return Math.atan2(ix * oy - iy * ox, ix * ox + iy * oy);
    }

    // Negative when route i should sit left of route j on this stretch: going on together
    // until they part, the one that then turns further left takes the left lane, so routes
    // peel off without crossing. If they never part ahead (same destination), where they
    // joined decides it, mirrored. 0 when they share the whole way.
    function leftOf(i, j, key) {
      const A = along(i, key), B = along(j, key);
      let a = A.end, b = B.end;
      while (A.seq[a + 1] !== undefined && A.seq[a + 1] === B.seq[b + 1]) { a++; b++; }
      if (A.seq[a + 1] !== B.seq[b + 1]) {
        return turn(B.seq[b - 1], B.seq[b], B.seq[b + 1]) - turn(A.seq[a - 1], A.seq[a], A.seq[a + 1]);
      }
      a = A.end - 1; b = B.end - 1;
      while (a > 0 && b > 0 && A.seq[a - 1] === B.seq[b - 1]) { a--; b--; }
      if (A.seq[a - 1] !== B.seq[b - 1]) {
        return turn(A.seq[a + 1], A.seq[a], A.seq[a - 1]) - turn(B.seq[b + 1], B.seq[b], B.seq[b - 1]);
      }
      return 0;
    }
  }

  const segKey = (a, b) => (a < b ? `${a}-${b}` : `${b}-${a}`);

  // Web Mercator pixels at a zoom, as both map libraries draw them (256 px tiles).
  function project([lat, lng], scale) {
    const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
    return { x: ((lng + 180) / 360) * scale, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * scale };
  }
  function unproject({ x, y }, scale) {
    const n = Math.PI - (2 * Math.PI * y) / scale;
    return [+(Math.atan(Math.sinh(n)) * 180 / Math.PI).toFixed(7), +((x / scale) * 360 - 180).toFixed(7)];
  }

  // Route ri's path moved sideways onto its own lane. On each stretch the routes using
  // it are spread evenly around the road, in the order share() worked out and measured
  // from the same side, so lines keep their places and don't cross inside a stretch.
  function offset(shared, ri, zoom, step) {
    const r = shared.routes[ri];
    if (!r || r.length < 2) return (r || []).map((k) => shared.pts[k]);
    const scale = 256 * 2 ** zoom;
    const px = r.map((k) => project(shared.pts[k], scale));
    const segs = [];
    for (let i = 1; i < r.length; i++) {
      const p = px[i - 1], q = px[i];
      let dx = q.x - p.x, dy = q.y - p.y;
      const len = Math.hypot(dx, dy);
      if (len < 1e-6) continue;
      dx /= len; dy /= len;
      const list = shared.users.get(segKey(r[i - 1], r[i]));
      const side = r[i - 1] < r[i] ? 1 : -1;   // same side for every route, whichever way it goes
      const off = (list.indexOf(ri) - (list.length - 1) / 2) * step * side;
      segs.push({ a: { x: p.x - dy * off, y: p.y + dx * off }, b: { x: q.x - dy * off, y: q.y + dx * off }, dx, dy, at: q, off });
    }
    if (!segs.length) return r.map((k) => shared.pts[k]);
    const out = [segs[0].a];
    for (let i = 1; i < segs.length; i++) out.push(...join(segs[i - 1], segs[i], step));
    out.push(segs[segs.length - 1].b);
    return out.map((p) => unproject(p, scale));
  }

  // Where two offset stretches meet: the corner of the two lines, or a short sideways
  // step when they run straight on (a route leaving a shared stretch without turning)
  // or the corner would poke out far (a sharp turn).
  function join(s1, s2, step) {
    const cross = s1.dx * s2.dy - s1.dy * s2.dx;
    if (Math.abs(cross) > 1e-3) {
      const t = ((s2.a.x - s1.a.x) * s2.dy - (s2.a.y - s1.a.y) * s2.dx) / cross;
      const c = { x: s1.a.x + t * s1.dx, y: s1.a.y + t * s1.dy };
      const reach = Math.max(Math.abs(s1.off), Math.abs(s2.off)) * 3 + step;
      if (Math.hypot(c.x - s1.at.x, c.y - s1.at.y) <= reach) return [c];
    }
    return Math.hypot(s1.b.x - s2.a.x, s1.b.y - s2.a.y) < 0.01 ? [s1.b] : [s1.b, s2.a];
  }

  return { share, offset };
})();

if (typeof module !== "undefined") module.exports = RouteLanes;
