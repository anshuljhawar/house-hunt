// School ratings from published test results (see tools/build_school_ratings.py), for
// each province or state that publishes them openly.
//
// The rating is not an official ranking. It is the average share of a school's students
// who met the standard across the tests published for that school, shown out of 10,
// together with how that compares with schools of the same level in the same province
// or state. Standards differ between places, so scores only compare within one.

const SchoolRatings = (() => {
  const BASE = "data/schools/";
  // Words that say nothing about which school it is.
  const GENERIC = new Set(("public school schools catholic elementary secondary high senior junior middle intermediate "
    + "academy collegiate institute vocational the of and st saint ss sr jr ps hs ci es ecole école élémentaire elementaire "
    + "secondaire catholique publique separate district community centre center campus").split(" "));

  let metaJob = null;          // Promise of meta.json
  const tiles = new Map();     // "a_b" -> Promise of that cell's schools

  const getJson = (path) => fetch(BASE + path).then((res) => {
    if (!res.ok) throw new Error(`school ratings ${path} returned ${res.status}`);
    return res.json();
  });

  function loadMeta() {
    if (!metaJob) {
      metaJob = getJson("meta.json").then((m) => ({ ...m, tileSet: new Set(m.tiles) }));
      metaJob.catch(() => { metaJob = null; });   // allow a retry later
    }
    return metaJob;
  }

  // Schools within `radius` metres of home, from the cells (meta.cell degrees wide) that box touches.
  async function schoolsNear(home, radius) {
    const meta = await loadMeta();
    const size = meta.cell || 1, corner = (x) => Math.floor(x / size) * size;
    const dLat = radius / 111320, dLng = radius / (111320 * Math.cos(home.lat * Math.PI / 180));
    const keys = [];
    for (let a = corner(home.lat - dLat); a <= corner(home.lat + dLat); a += size) {
      for (let b = corner(home.lng - dLng); b <= corner(home.lng + dLng); b += size) if (meta.tileSet.has(`${a}_${b}`)) keys.push(`${a}_${b}`);
    }
    const lists = await Promise.all(keys.map((k) => {
      if (!tiles.has(k)) {
        const job = getJson(`t/${k}.json`);
        job.catch(() => tiles.delete(k));
        tiles.set(k, job);
      }
      return tiles.get(k);
    }));
    const schools = lists.flat().map((row) => Object.fromEntries(meta.fields.map((f, i) => [f, row[i]])));
    return { meta, schools: schools.filter((s) => metres(home, s) <= radius) };
  }

  function metres(a, b) {
    const R = 6371000, rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  const tokens = (name) => name.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length > 1 && !GENERIC.has(w));

  function sharesName(a, b) {
    const ta = tokens(a), tb = new Set(tokens(b));
    return ta.some((w) => tb.has(w));
  }

  // Same distinctive words in the same order: "St. Evan Catholic Elementary School" and
  // "St Evan Catholic School" match, "St. Evan" and "St. John the Evangelist" do not.
  function sameName(a, b) {
    const ta = tokens(a).join(" "), tb = tokens(b).join(" ");
    return ta !== "" && ta === tb;
  }

  // "green" / "amber" / "red": top, middle and bottom third of schools of that level there.
  const band = (s) => (s.pct == null ? "none" : s.pct >= 67 ? "good" : s.pct >= 33 ? "mid" : "low");

  function toRating(s, meta) {
    const source = meta.sources[s.source] || {};
    return {
      score: s.score, pct: s.pct, band: band(s), level: String(s.level || "").replace(/ schools?$/i, "").toLowerCase(),
      grades: s.grades, info: s.info, tests: s.tests || {}, source, officialName: s.name,
    };
  }

  // "better than 92% of Ontario elementary schools"
  const comparison = (r) => `better than ${r.pct}% of ${r.source.label || ""} ${r.level ? `${r.level} ` : ""}schools`.replace(/\s+/g, " ");

  // Attach a rating to each school already found on the map, and add ministry-listed
  // schools the map data missed. `places` are the app's result objects ({ name, pos, dist, ... }).
  async function rate(places, home, radius, makePlace) {
    let data;
    // Look a little past the search circle so schools near its edge can still be paired.
    try { data = await schoolsNear(home, radius + 2500); } catch (err) { console.warn(err.message); return places; }
    const nearby = data.schools;
    if (!nearby.length) return places;
    // Pair each map school with the closest ministry record that plausibly is the same
    // school: very close by, or close and sharing a distinctive word in the name.
    const pairs = [];
    places.forEach((p, i) => nearby.forEach((s, j) => {
      const d = metres(p.pos, s);
      if (d <= 120 || (d <= 450 && sharesName(p.name, s.name))) pairs.push({ i, j, d });
    }));
    pairs.sort((a, b) => a.d - b.d);
    const usedPlace = new Set(), usedSchool = new Set();
    for (const { i, j } of pairs) {
      if (usedPlace.has(i) || usedSchool.has(j)) continue;
      usedPlace.add(i); usedSchool.add(j);
      places[i].rating = toRating(nearby[j], data.meta);
    }

    // The province's location is sometimes off by a kilometre or more (St. Evan Catholic in
    // Caledon is listed 1.3 km from its building). So a school still unpaired after that
    // is matched by exact name from further away. The map's location is kept: it usually
    // marks the building itself.
    const far = [];
    places.forEach((p, i) => {
      if (usedPlace.has(i)) return;
      nearby.forEach((s, j) => {
        if (usedSchool.has(j) || !sameName(p.name, s.name)) return;
        const d = metres(p.pos, s);
        if (d <= 2500) far.push({ i, j, d });
      });
    });
    far.sort((a, b) => a.d - b.d);
    for (const { i, j } of far) {
      if (usedPlace.has(i) || usedSchool.has(j)) continue;
      usedPlace.add(i); usedSchool.add(j);
      places[i].rating = toRating(nearby[j], data.meta);
    }

    // The map data often has a school twice (from different sources, a little apart).
    // Once one copy carries the rating, drop unrated copies with the same name nearby.
    const ratedNames = places.filter((p, i) => usedPlace.has(i)).map((p) => ({ pos: p.pos, names: [p.name, p.rating.officialName] }));
    places = places.filter((p, i) => usedPlace.has(i)
      || !ratedNames.some((r) => metres(p.pos, r.pos) <= 3000 && r.names.some((n) => sameName(p.name, n))));

    // Schools the province lists that the map data doesn't have.
    const added = [];
    // Only rated ones: the US list also has holding centres, virtual schools and the like.
    nearby.forEach((s, j) => {
      if (usedSchool.has(j) || s.score == null) return;
      const dist = metres(home, s);
      if (dist > radius) return;
      added.push(makePlace({ name: s.name, pos: { lat: s.lat, lng: s.lng }, dist, rating: toRating(s, data.meta) }));
    });
    return [...places, ...added].sort((a, b) => a.dist - b.dist);
  }

  // Small coloured score shown next to a school's name.
  function chip(rating) {
    const span = document.createElement("span");
    span.className = `rating-chip ${rating && rating.score != null ? rating.band : "none"}`;
    span.textContent = rating && rating.score != null ? rating.score.toFixed(1) : "–";
    span.title = rating && rating.score != null
      ? `${rating.score.toFixed(1)} out of 10, ${comparison(rating)}`
      : "No published test results";
    return span;
  }

  // The block shown in a school's pop-up.
  function details(rating) {
    const box = document.createElement("div");
    box.className = "rating-box";
    const line = (text, cls) => { const d = document.createElement("div"); d.textContent = text; if (cls) d.className = cls; box.append(d); };

    if (rating.score != null) {
      const head = document.createElement("div");
      head.className = "rating-head";
      head.append(chip(rating), ` out of 10 · ${comparison(rating)}`);
      box.append(head);
      for (const [grade, parts] of rating.source.tests || []) {
        const shown = parts.filter(([, code]) => rating.tests[code] != null).map(([label, code]) => `${label} ${rating.tests[code]}%`);
        if (shown.length) line(`${grade}: ${shown.join(" · ")}`);
      }
    } else {
      line("No published test results for this school.");
    }
    const facts = [rating.grades && `Grades ${rating.grades}`, rating.info].filter(Boolean);
    if (facts.length) line(facts.join(" · "), "rating-facts");
    const src = rating.source;
    line(`${src.what || "Test results"}, ${src.year || ""}. ${src.by || ""}.`.replace(/, \./, "."), "rating-source");
    return box;
  }

  // The rating of one school by its source and official ID (used for zoned schools).
  // Returns { name, lat, lng, rating } or null.
  async function byId(source, id, lat, lng) {
    if (!id || lat == null) return null;
    try {
      const { meta, schools } = await schoolsNear({ lat, lng }, 200);
      const s = schools.find((x) => x.source === source && String(x.id) === String(id));
      return s ? { name: s.name, lat: s.lat, lng: s.lng, rating: toRating(s, meta) } : null;
    } catch (err) {
      console.warn(err.message);
      return null;
    }
  }

  return { rate, chip, details, byId, comparison, _test: { sameName, sharesName } };
})();

if (typeof module !== "undefined") module.exports = SchoolRatings;
