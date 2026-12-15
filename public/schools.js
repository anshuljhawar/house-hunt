// School ratings for Ontario, from the province's open data (see tools/build_school_ratings.py).
//
// The rating is not an official ranking. It is the average share of a school's students
// who met the provincial standard across the EQAO tests published for that school, shown
// out of 10, together with how that compares with other Ontario schools of the same level.

const SchoolRatings = (() => {
  const DATA_URL = "data/ontario-schools.json";
  // Rough box around Ontario, so the file isn't downloaded for houses elsewhere.
  const ONTARIO = { south: 41.6, north: 56.9, west: -95.2, east: -74.3 };
  const TESTS = [
    ["Grade 3", [["reading", "g3r"], ["writing", "g3w"], ["maths", "g3m"]]],
    ["Grade 6", [["reading", "g6r"], ["writing", "g6w"], ["maths", "g6m"]]],
    ["Grade 9", [["maths", "g9m"]]],
    ["Grade 10", [["literacy test", "lit"]]],
  ];
  // Words that say nothing about which school it is.
  const GENERIC = new Set(("public school schools catholic elementary secondary high senior junior middle intermediate "
    + "academy collegiate institute vocational the of and st saint ss sr jr ps hs ci es ecole école élémentaire elementaire "
    + "secondaire catholique publique separate district community centre center campus").split(" "));

  let loading = null;   // Promise of { meta, schools } once requested

  function load() {
    if (!loading) {
      loading = fetch(DATA_URL).then((res) => {
        if (!res.ok) throw new Error(`school ratings file returned ${res.status}`);
        return res.json();
      }).then((data) => {
        const schools = data.schools.map((row) => Object.fromEntries(data.fields.map((f, i) => [f, row[i]])));
        return { meta: data, schools };
      });
      loading.catch(() => { loading = null; });   // allow a retry later
    }
    return loading;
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

  // "green" / "amber" / "red": top, middle and bottom third of Ontario schools of that level.
  const band = (s) => (s.pct == null ? "none" : s.pct >= 67 ? "good" : s.pct >= 33 ? "mid" : "low");

  function toRating(s, meta) {
    return {
      score: s.score, pct: s.pct, band: band(s), level: s.level.replace(/ schools?$/i, "").toLowerCase(),
      grades: s.grades, board: s.board, enrolment: s.enrolment, lang: s.lang, tests: s, year: meta.year,
      officialName: s.name,
    };
  }

  // Attach a rating to each school already found on the map, and add ministry-listed
  // schools the map data missed. `places` are the app's result objects ({ name, pos, dist, ... }).
  async function rate(places, home, radius, makePlace) {
    const inOntario = home.lat > ONTARIO.south && home.lat < ONTARIO.north && home.lng > ONTARIO.west && home.lng < ONTARIO.east;
    if (!inOntario) return places;
    let data;
    try { data = await load(); } catch (err) { console.warn(err.message); return places; }

    // Look a little past the search circle so schools near its edge can still be paired.
    const nearby = data.schools.filter((s) => metres(home, s) <= radius + 2500);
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
    nearby.forEach((s, j) => {
      if (usedSchool.has(j)) return;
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
      ? `${rating.score.toFixed(1)} out of 10, better than ${rating.pct}% of Ontario ${rating.level} schools`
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
      head.append(chip(rating), ` out of 10 · better than ${rating.pct}% of Ontario ${rating.level} schools`);
      box.append(head);
      for (const [grade, parts] of TESTS) {
        const shown = parts.filter(([, code]) => rating.tests[code] != null).map(([label, code]) => `${label} ${rating.tests[code]}%`);
        if (shown.length) line(`${grade}: ${shown.join(" · ")}`);
      }
    } else {
      line("No published test results for this school.");
    }
    const facts = [rating.grades && `Grades ${rating.grades}`, rating.enrolment && `${rating.enrolment} students`, rating.board, rating.lang !== "English" && rating.lang].filter(Boolean);
    if (facts.length) line(facts.join(" · "), "rating-facts");
    line(`% of students meeting the provincial standard (EQAO), ${rating.year}. Ontario Ministry of Education open data.`, "rating-source");
    return box;
  }

  return { rate, chip, details, _test: { sameName, sharesName } };
})();

if (typeof module !== "undefined") module.exports = SchoolRatings;
