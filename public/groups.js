// Which pins of one category are close enough on screen to show as one bubble with a
// count (like house-listing maps). Pure: works on screen positions, so it is the same
// for either map library and easy to test.

const PinGroups = (() => {
  // points: [{ x, y, item }] in screen pixels. Each group gathers the points within
  // `radius` px of its first point, nearest groups first, so a pin joins the closest
  // bubble. Returns arrays of items; a group of one is a pin left as it is.
  function group(points, radius) {
    const seeds = [];   // { x, y, items }
    const r2 = radius * radius;
    // Top-left first, so the same view always gives the same groups.
    const sorted = [...points].sort((a, b) => a.y - b.y || a.x - b.x);
    for (const p of sorted) {
      let best = null, bestD = r2;
      for (const s of seeds) {
        const d = (s.x - p.x) ** 2 + (s.y - p.y) ** 2;
        if (d <= bestD) { best = s; bestD = d; }
      }
      if (best) best.items.push(p.item);
      else seeds.push({ x: p.x, y: p.y, items: [p.item] });
    }
    return seeds.map((s) => s.items);
  }

  // "Sacred Heart, Great Lakes PS, Burnt Elm PS +9 more"
  function names(items, show = 3) {
    const shown = items.slice(0, show).map((r) => r.name).join(", ");
    return items.length > show ? `${shown} +${items.length - show} more` : shown;
  }

  return { group, names };
})();

if (typeof module !== "undefined") module.exports = PinGroups;
