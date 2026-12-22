// Place data for Canada and the US, served as static files built by tools/build_places.py.
//
// The map is cut into tiles that adapt to density: a tile "k_a_b" covers latitudes
// a/2^k to (a+1)/2^k and longitudes b/2^k to (b+1)/2^k, from 1° in empty country
// down to 1/64° downtown. A search loads only the tiles its circle touches (a few
// hundred KB) and filters them here, in the browser. No place API is called, so
// searches are fast and cost nothing.
//
// A category's `match` is one rule or a list of rules (a place matching any rule counts):
//   cats        regex on the Overture category, e.g. "^pharmacy$"
//   name        regex the place name must match
//   excludeCats regex on the category that rules a place out
// Category-level `exclude` (regex on the name), `nameNeeds` (see looksLikeAPerson) and
// `source` ("plazas" or "go") are
// handled here too. A free-text `query` matches places whose name or category
// contains every word typed.

const PlaceData = (() => {
  const BASE = "data/";
  let meta = null;            // Promise of places/meta.json
  let plazaMeta = null;       // Promise of plazas/meta.json
  const tiles = new Map();    // file path -> Promise of its JSON
  let transitMeta = null;     // Promise of transit/meta.json

  const getJson = (path) => fetch(BASE + path).then((res) => {
    if (!res.ok) throw new Error(`${path} returned ${res.status}`);
    return res.json();
  });

  const once = (cacheVar, path) => {
    const job = getJson(path);
    job.catch(() => { if (cacheVar === "meta") meta = null; else if (cacheVar === "plazaMeta") plazaMeta = null; else transitMeta = null; });
    return job;
  };
  function loadMeta() {
    if (!meta) meta = once("meta", "places/meta.json").then((m) => ({ ...m, tileSet: new Set(m.tiles) }));
    return meta;
  }
  function loadPlazaMeta() {
    if (!plazaMeta) plazaMeta = once("plazaMeta", "plazas/meta.json").then((m) => ({ ...m, tileSet: new Set(m.tiles) }));
    return plazaMeta;
  }

  const boxAround = (home, radius) => {
    const dLat = radius / 111320, dLng = radius / (111320 * Math.cos(home.lat * Math.PI / 180));
    return { south: home.lat - dLat, north: home.lat + dLat, west: home.lng - dLng, east: home.lng + dLng };
  };

  // Keys of the existing tiles that overlap the box, checking every tile size.
  function tilesFor(box, tileSet, maxLevel) {
    const keys = [];
    for (let k = 0; k <= maxLevel; k++) {
      const n = 2 ** k;
      for (let a = Math.floor(box.south * n); a <= Math.floor(box.north * n); a++) {
        for (let b = Math.floor(box.west * n); b <= Math.floor(box.east * n); b++) {
          const key = `${k}_${a}_${b}`;
          if (tileSet.has(key)) keys.push(key);
        }
      }
    }
    return keys;
  }

  function loadTile(path) {
    if (!tiles.has(path)) {
      const job = getJson(path);
      job.catch(() => tiles.delete(path));
      tiles.set(path, job);
    }
    return tiles.get(path);
  }

  async function placesNear(home, radius) {
    const m = await loadMeta();
    const keys = tilesFor(boxAround(home, radius), m.tileSet, m.maxLevel);
    const lists = await Promise.all(keys.map((k) => loadTile(`places/t/${k}.json`)));
    const out = [];
    for (const list of lists) for (const [name, ci, lat, lng, conf] of list) out.push({ name, cat: m.cats[ci], lat, lng, conf });
    return out;
  }

  // Keys of the existing fixed-size cells (meta.cell degrees, default 1) that overlap the box.
  function cellsFor(box, m) {
    const size = m.cell || 1, corner = (x) => Math.floor(x / size) * size;
    const keys = [];
    for (let a = corner(box.south); a <= corner(box.north); a += size) {
      for (let b = corner(box.west); b <= corner(box.east); b += size) if (m.tileSet.has(`${a}_${b}`)) keys.push(`${a}_${b}`);
    }
    return keys;
  }

  async function plazasNear(home, radius) {
    const m = await loadPlazaMeta();
    const keys = cellsFor(boxAround(home, radius), m);
    const lists = await Promise.all(keys.map((k) => loadTile(`plazas/t/${k}.json`)));
    // An unnamed plaza is called after its anchor store (tools/name_plazas.py).
    return lists.flat().map(([name, lat, lng, area, anchor]) =>
      ({ name: name || (anchor ? `Plaza with ${anchor}` : ""), cat: "retail_area", lat, lng, area }));
  }

  // Subway, light rail and train stations, in fixed cells like the plazas.
  async function stationsNear(home, radius) {
    if (!transitMeta) transitMeta = once("transitMeta", "transit/meta.json").then((m) => ({ ...m, tileSet: new Set(m.tiles) }));
    const m = await transitMeta;
    const keys = cellsFor(boxAround(home, radius), m);
    const lists = await Promise.all(keys.map((k) => loadTile(`transit/t/${k}.json`)));
    return lists.flat().map(([name, lat, lng, kind, lines, agencies]) => ({ name, cat: kind, lat, lng, lines, agencies }));
  }

  // Chain stores from the chains' own store locators (tools/build_chains.py), in fixed
  // cells like the transit stations.
  let chainMeta = null;
  // `listOnly`: the category's `match` is only for when the chain data lacks its brands
  // (a store list that broke this week); otherwise the list alone is used.
  async function listsHave(brands) {
    try {
      const m = await (chainMeta || getJson("chains/meta.json"));
      return brands.every((b) => (m.brands || []).includes(b));
    } catch { return false; }
  }

  async function chainStoresNear(home, radius, brands) {
    if (!chainMeta) {
      chainMeta = getJson("chains/meta.json").then((m) => ({ ...m, tileSet: new Set(m.tiles) }));
      chainMeta.catch(() => { chainMeta = null; });
    }
    const m = await chainMeta;
    const box = boxAround(home, radius);
    const row = ([name, lat, lng, brand, address]) => ({ name, cat: `chain:${brand}`, brand, lat, lng, address });
    // Per-brand tiles where the data has them: only the category's own brands are downloaded.
    if (m.byBrand) {
      const lists = await Promise.all(brands.flatMap((b) => cellsFor(box, { cell: m.cell, tileSet: new Set(m.byBrand[b] || []) })
        .map((k) => loadTile(`chains/b/${b}/${k}.json`))));
      return lists.flat().map(row);
    }
    const keys = cellsFor(box, m);
    const lists = await Promise.all(keys.map((k) => loadTile(`chains/t/${k}.json`)));
    return lists.flat().map(row).filter((p) => brands.includes(p.brand));
  }

  // Extra places in layers of their own, kept apart from the Overture tiles because of their
  // licences: "osm" (OpenStreetMap, tools/build_osm_places.py) and "registers" (official lists
  // of licensed places, tools/build_registers.py). Missing files just mean no extra places.
  const layerMeta = {};
  async function layerNear(layer, home, radius) {
    if (!layerMeta[layer]) {
      layerMeta[layer] = getJson(`${layer}/meta.json`).then((m) => ({ ...m, tileSet: new Set(m.tiles) }));
      layerMeta[layer].catch(() => { layerMeta[layer] = null; });
    }
    try {
      const m = await layerMeta[layer];
      const lists = await Promise.all(cellsFor(boxAround(home, radius), m).map((k) => loadTile(`${layer}/t/${k}.json`)));
      return lists.flat().map(([name, kind, lat, lng]) => ({ name, cat: `${layer === "osm" ? "osm" : "register"}:${kind}`, lat, lng }));
    } catch { return []; }
  }

  // Two entries for one place: close together, and very close or sharing a distinctive
  // word of the name ("Palmerston Library" and "Toronto Public Library - Palmerston").
  const GENERIC = new Set(("the of and at de du la le des st saint public school elementary middle high secondary junior " +
    "senior academy library branch community centre center recreation rec sports complex arena mall shopping plaza " +
    "station pharmacy drug store market supermarket food foods park church parish mosque masjid islamic temple mandir " +
    "gurdwara sahib catholic baptist christian ministries inc ltd ecole publique elementaire secondaire bibliotheque biblioteca parc parque centre communautaire loisirs bank banque").split(" "));
  const nameWords = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length >= 3 && !GENERIC.has(w));
  // A school's level words, normalised and sorted: "Prince Arthur Jr High" -> "high junior".
  const LEVEL = { elementary: "elementary", elementaire: "elementary", elem: "elementary", primary: "elementary", primaire: "elementary",
    middle: "middle", intermediate: "middle", junior: "junior", jr: "junior", high: "high", secondary: "high", secondaire: "high",
    senior: "senior", sr: "senior", upper: "upper", lower: "lower", k8: "k8" };
  const levels = (s) => [...new Set(String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/k-8/g, "k8").split(/[^a-z0-9]+/).map((w) => LEVEL[w]).filter(Boolean))].sort().join(" ");
  const metres = (a, b) => {
    const r = Math.PI / 180, x = (b.lng - a.lng) * r * Math.cos(((a.lat + b.lat) / 2) * r), y = (b.lat - a.lat) * r;
    return Math.hypot(x, y) * 6371000;
  };
  function samePlace(a, b, within) {
    const d = metres(a, b);
    if (d > within) return false;
    if (d <= 60) return true;
    const wa = placeWords(a.name), wb = placeWords(b.name);
    return !wa.length || !wb.length || wa.some((w) => wb.includes(w));
  }

  // A chain's store and another entry for it: within 400 m and named for the brand ("Chase Bank"
  // for the list's "Chicago-Greektown" Chase branch, "No Frills" for "Cynthia's NOFRILLS"), or
  // within 60 m. A nameless entry ("Full Service Banking Centre") must be within 150 m.
  const compact = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[^a-z0-9]/g, "");
  function sameStore(p, s) {
    const d = metres(p, s);
    if (d > 400) return false;
    if (d <= 60) return true;
    const pc = compact(p.name);
    if (!placeWords(p.name).length && pc.length < 2) return d <= 150;
    const keys = [compact(s.brand), compact(String(s.name || "").split(/\s+/)[0])].filter((k) => k.length >= 2);
    const brandWords = String(s.brand || "").split("-").filter((w) => w.length >= 3 && !GENERIC.has(w));
    // ...or the entry's whole name is in the store's ("Your Independent Grocer" for
    // "Belfiore's Your Independent Grocer Kitchener"), or all its words are ("I.D.A." for
    // "Town Care IDA Pharmacy", from a list of several banners under one brand id).
    const own = nameWords(s.name), words = placeWords(p.name);
    return keys.some((k) => pc.startsWith(k)) || (pc.length >= 6 && compact(s.name).includes(pc)) ||
      words.some((w) => brandWords.includes(w)) || (words.length > 0 && words.every((w) => own.includes(w)));
  }

  // Two names for one place: a shared distinctive word ("Mister Pharmacist Pharmacy" and
  // "MisterPharmacist" run together count too), or nameless/acronym-only names that agree.
  function sameName(a, b) {
    const ca = compact(a), cb = compact(b);
    if (ca && cb && (ca.includes(cb) || cb.includes(ca))) return true;
    const wa = placeWords(a), wb = placeWords(b);
    return wa.length > 0 && wa.some((w) => wb.includes(w));
  }
  // One name's distinctive words all in the other's.
  function oneInOther(a, b) {
    const wa = nameWords(a), wb = nameWords(b);
    const ca = compact(a), cb = compact(b);
    // A name in another script ("하늘둥지교회") has no letters left here, and mustn't match every name.
    if (!ca || !cb) return false;
    return ca.includes(cb) || cb.includes(ca) || (wa.length > 0 && wa.every((w) => wb.includes(w))) || (wb.length > 0 && wb.every((w) => wa.includes(w)));
  }

  // The shorter name, as whole words, inside the longer one ("barBurrito" in "BarBurrito Canada",
  // "Tasty Burger Corp." in "Tasty Burger Corporation"), ignoring "the", "and" and company
  // suffixes; a fragment of a word isn't enough ("Eat" in "Great Thai Chef").
  const FILLER = new Set("the and et a la le inc llc ltd corp corporation co company dba pa pc".split(" "));
  const tokens = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f']/g, "")
    .split(/[^a-z0-9]+/).filter((w) => w && !FILLER.has(w));
  function wordsInside(a, b) {
    let [x, y] = [tokens(a), tokens(b)];
    if (x.join("").length > y.join("").length) [x, y] = [y, x];
    const want = x.join("");
    if (want.length < 3) return false;
    for (let i = 0; i < y.length; i++) {
      let run = "";
      for (let j = i; j < y.length && run.length < want.length; j++) run += y[j];
      if (run === want) return true;
    }
    return false;
  }

  // The entries that are copies of a list store. Within 60 m any entry of the brand is; farther
  // out (up to 400 m) each store claims only its nearest one, since downtown a bank's or a
  // drugstore's branches can be a block apart and the list may lack one of them.
  function withoutCopies(list, stores) {
    if (!stores.length) return list;
    const copies = new Set();
    for (const s of stores) {
      let best = null, bestD = Infinity, close = false;
      for (const p of list) {
        if (copies.has(p) || !sameStore(p, s)) continue;
        const d = metres(p, s);
        if (d <= 60) { copies.add(p); close = true; } else if (d < bestD) { best = p; bestD = d; }
        // The store's own name, when it says more than the brand ("Cynthia's NOFRILLS Calgary"),
        // is that store wherever it is within reach, even after a closer copy was claimed.
        if (d > 60 && compact(p.name) === compact(s.name) && compact(s.name).length > compact(s.brand).length + 3) copies.add(p);
      }
      if (best && !close) copies.add(best);
    }
    return copies.size ? list.filter((p) => !copies.has(p)) : list;
  }

  // A name's distinctive words. An acronym ("I.D.A.", "TD", "BP") counts as a word, so the
  // entry isn't taken for a nameless one and merged with any store nearby.
  function placeWords(name) {
    const w = nameWords(name);
    if (w.length) return w;
    const n = String(name || "").trim();
    if (/^[\p{L}\d]([.\s]+[\p{L}\d])+\.?$/u.test(n)) return [n.toLowerCase().replace(/[^\p{L}\d]/gu, "")];
    return (n.match(/\b[A-Z]{2,}\b/g) || []).map((x) => x.toLowerCase());
  }

  const rx = (s) => (s ? new RegExp(s, "i") : null);

  // Entries whose name says the place has shut ("Walgreens - Closed", "7-Eleven - CLOSED").
  const CLOSED = /[-–(\[]\s*(permanently |now )?closed\b|\bpermanently closed\b|\bclosed\s*[)\]]|^closed$|\bdefunct\b/i;

  // A name that is just a person's ("Paquette Suzanne", "Shore N J & D Sumbulian"): two to
  // four capitalised words and no word from the category's `nameNeeds` ("pharm|drug|rx...").
  // The open data lists Quebec's pharmacists this way, at their pharmacy's address.
  function looksLikeAPerson(name, needs) {
    const words = String(name || "").trim().split(/\s+/).filter((w) => !/^(&|et|and)$/i.test(w));
    return words.length >= 2 && words.length <= 4 && words.every((w) => /^\p{Lu}[\p{L}'’.-]*$/u.test(w)) && !rx(needs).test(name);
  }

  // True when the place matches the category's rules (or its free-text query).
  function matches(cat, p) {
    if (cat.exclude && rx(cat.exclude).test(p.name)) return false;
    if (cat.nameNeeds && looksLikeAPerson(p.name, cat.nameNeeds)) return false;
    if (cat.match) {
      const rules = Array.isArray(cat.match) ? cat.match : [cat.match];
      return rules.some((r) => (!r.cats || rx(r.cats).test(p.cat))
        && (!r.name || rx(r.name).test(p.name))
        && !(r.excludeCats && rx(r.excludeCats).test(p.cat)));
    }
    if (cat.query) {
      const hay = `${p.name} ${String(p.cat).replace(/_/g, " ")}`.toLowerCase();
      return cat.query.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
    }
    return false;
  }

  // Places of a `tenants` rule's category whose name lacks the rule's words, but which others
  // are named after: "Sephora Arundel Mills" and "Code Ninjas Arundel Mills" beside "Arundel
  // Mills". A town's or district's name ("Falcon") is on businesses kilometres around instead.
  function namedByTenants(cat, pool) {
    const rules = (Array.isArray(cat.match) ? cat.match : [cat.match]).filter((r) => r && r.tenants);
    if (!rules.length) return [];
    const plain = (s) => ` ${String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f'’]/g, "").replace(/[^a-z0-9]+/g, " ").trim()} `;
    return pool.filter((p) => {
      if (!rules.some((r) => rx(r.cats).test(p.cat)) || matches(cat, p) || (cat.exclude && rx(cat.exclude).test(p.name))) return false;
      const name = plain(p.name);
      if (name.length < 7) return false;
      const near = new Set(), others = [];
      for (const q of pool) {
        const d = metres(p, q);
        if (d > 1000 && d < 8000) others.push(q);
        if (d > 350) continue;
        const n = plain(q.name);
        if (n.includes(name) && !n.startsWith(name)) near.add(n);
      }
      return near.size >= 2 && others.filter((q) => plain(q.name).includes(name)).length * 2 <= near.size;
    });
  }

  // Three or more entries on the very same spot whose names follow one template ("Ogle County
  // Library", "Winnebago County Library", "Lee County Library" all at one downtown Chicago
  // point) are placeholders for places elsewhere, not places there. Shops sharing a mall's
  // address have names of their own and stay.
  function withoutStacks(list) {
    const spots = new Map();
    for (const p of list) {
      const k = `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`;
      spots.set(k, [...(spots.get(k) || []), p]);
    }
    const drop = new Set();
    for (const group of spots.values()) {
      const names = [...new Set(group.map((p) => String(p.name).toLowerCase().trim()))];
      if (names.length < 3) continue;
      const tails = names.map((n) => n.split(/\s+/).slice(-2).join(" "));
      if (tails.every((t) => t === tails[0]) && names.every((n) => n.split(/\s+/).length >= 3)) group.forEach((p) => drop.add(p));
    }
    return drop.size ? list.filter((p) => !drop.has(p)) : list;
  }

  // Places for one category inside the circle, as { name, pos, area, cat }.
  // A category's `chains` (brand ids) come from the store locator files; its `match`
  // rules, if any, add places from the open data (chains without a store list); its `osm`
  // kinds add OpenStreetMap places that the open data doesn't have; its `registers` kinds add
  // officially licensed places, which replace the others' entries for the same place.
  async function find(cat, home, radius) {
    const [listed, pool, osm, licensed, hosts] = await Promise.all([
      cat.chains ? chainStoresNear(home, radius, cat.chains) : [],
      cat.source === "plazas" ? plazasNear(home, radius)
        : cat.source === "transit" ? stationsNear(home, radius)
        : cat.chains && (!cat.match || (cat.listOnly && await listsHave(cat.chains))) ? []
        : placesNear(home, radius),
      cat.osm ? layerNear("osm", home, radius) : [],
      cat.registers ? layerNear("registers", home, radius) : [],
      cat.inside ? chainStoresNear(home, radius, cat.inside.map((c) => c.brand)) : [],
    ]);
    // A chain's list can hold one store twice on one spot ("Hector & Alicja's NOFRILLS Brampton"
    // and "NOFRILLS Brampton"): within 25 m, one store of a brand, under the longer name.
    const stores = listed.sort((a, b) => String(b.name).length - String(a.name).length)
      .filter((s, i, all) => !all.slice(0, i).some((t) => t.brand === s.brand && metres(s, t) <= 25));
    const dLat = radius / 111320, dLng = radius / (111320 * Math.cos(home.lat * Math.PI / 180));
    const inBox = (p) => Math.abs(p.lat - home.lat) <= dLat && Math.abs(p.lng - home.lng) <= dLng;
    let picked = pool.filter(inBox)
      .filter((p) => (cat.source === "plazas" ? !p.name || !cat.plazaName || rx(cat.plazaName).test(p.name) : cat.source ? true : matches(cat, p)))
    if (cat.match) picked = picked.concat(namedByTenants(cat, pool).filter(inBox));
    // A store the chain's own list already has (same name word within 400 m) isn't added again.
    picked = withoutCopies(picked, stores);
    picked = withoutStacks(picked);
    // The same place entered twice (same name, within 200 m: a point and a building or
    // park outline) is shown once.
    const key = (p) => String(p.name).toLowerCase().replace(/[^a-z0-9]/g, "");
    // The copy with the larger outline is kept: its centre is the better spot for the pin.
    picked = picked.sort((a, b) => (b.area || 0) - (a.area || 0))
      .filter((p, i, all) => !all.slice(0, i).some((q) => key(q) === key(p) && metres(p, q) <= 200));
    // On the very same spot (60 m), one name inside the other is one place too, whatever the
    // category: "barBurrito" and "BarBurrito Canada", "I.D.A." and "Bay College Drug Mart I.D.A.".
    // The fuller name is kept.
    picked = picked.sort((a, b) => tokens(b.name).length - tokens(a.name).length)
      .filter((p, i, all) => !all.slice(0, i).some((q) => metres(p, q) <= 60 && wordsInside(p.name, q.name)
        && (!cat.mergeLevels || levels(p.name) === levels(q.name))
        && Math.min(nameWords(p.name).length, nameWords(q.name).length) >= (cat.mergeWords || 0)));
    // A name that is only a banner's dotted initials ("I.D.A.") is usually a second entry for a
    // named store a few doors off ("Aurora IDA Pharmacy"); with any other place of the category
    // within 150 m, it is left out.
    const initials = (n) => /^(\p{L}\.){2,}$/u.test(String(n || "").replace(/\s/g, ""));
    picked = picked.filter((p) => !initials(p.name)
      || ![...stores, ...picked].some((q) => q !== p && !initials(q.name) && metres(p, q) <= 150));
    // Where two places of the category rarely share a name word (libraries, community
    // centres, parks), entries that close together and alike are one place under two
    // names ("Washington Park Library", "Atlanta-Fulton Public Library - Washington Park Branch").
    // One name's distinctive words must all be in the other's: "Toronto Public Library" in
    // "Toronto Public Library - Yorkville Branch", but not "Main Branch" in "Pickering Village Branch".
    const contained = (a, b) => a.length > 0 && a.every((w) => b.includes(w));
    const alike = (p, q) => {
      if (metres(p, q) > cat.mergeNear) return false;
      // Schools: a different level is a different school ("Josiah Quincy Upper" and
      // "Josiah Quincy Elementary"); a level on one name only could be either.
      if (cat.mergeLevels && levels(p.name) !== levels(q.name)) return false;
      const a = nameWords(p.name), b = nameWords(q.name);
      // `mergeWords`: how many words must match ("Chicago" alone mustn't join an academy to a university).
      const enough = (x) => x.length >= (cat.mergeWords || 1);
      return (enough(a) && contained(a, b)) || (enough(b) && contained(b, a));
    };
    // The entry with the more specific name is kept ("Toronto Public Library - Yorkville
    // Branch" over "Toronto Public Library").
    // `mergeShort`: keep the shorter name instead ("Stone Road Mall" over "Stone Road Mall-North").
    if (cat.mergeNear) {
      const dir = cat.mergeShort ? -1 : 1;
      picked = picked.sort((a, b) => dir * (nameWords(b.name).length - nameWords(a.name).length))
        .filter((p, i, all) => !all.slice(0, i).some((q) => alike(p, q)));
    }
    // `renamed`: {old banner: new banner} (regexes); an old-banner entry with a new-banner one
    // within 300 m is the same store under its former name (Lowe's Canada became RONA+ in 2024).
    if (cat.renamed) {
      for (const [was, now] of Object.entries(cat.renamed)) {
        const isNow = picked.filter((q) => rx(now).test(q.name));
        picked = picked.filter((p) => !rx(was).test(p.name) || !isNow.some((q) => metres(p, q) <= 300));
      }
    }
    // `osmOnly`: where the OpenStreetMap tiles have the kind at all, their places replace the
    // open data's (hospitals: the open data lists departments, entrances and closed hospitals).
    // Only OpenStreetMap places the category would show count, here and for `osmFirst`: an
    // excluded office mustn't hide the station next to it (Chicago's 19th District).
    const shown = osm.filter((p) => cat.osm && cat.osm.includes(p.cat.slice(4)) && !(cat.exclude && rx(cat.exclude).test(p.name))
      && (!cat.osmName || rx(cat.osmName).test(p.name)));
    if (cat.osmOnly && shown.length) picked = [];
    // `osmFirst` (metres): the open data's entries only where OpenStreetMap has none of the kind
    // that close: its stations fill the map, the open data the few it lacks ("Plano Fire Station 3").
    if (cat.osmFirst) {
      picked = picked.filter((p) => !shown.some((q) => metres(p, q) <= cat.osmFirst));
    }
    const notExcluded = (p) => !(cat.exclude && rx(cat.exclude).test(p.name));
    const within = cat.osmWithin || 200;
    // `osmName`: only OpenStreetMap places with this name (a chain's stores among all supermarkets).
    const osmCands = osm.filter(inBox).filter((p) => cat.osm.includes(p.cat.slice(4)) && notExcluded(p)
        && (!cat.osmName || rx(cat.osmName).test(p.name)));
    // `osmPins`: a place both have goes where OpenStreetMap puts it (the open data can be a few
    // hundred metres off: a FreshCo pinned across the road and down the block).
    if (cat.osmPins && osmCands.length) {
      // Only an entry named like the OpenStreetMap place moves (a shared name word, or one
      // name inside the other): a differently named place next door is a neighbour, not a copy.
      // Two open-data entries for one OpenStreetMap place become one, under the fuller name,
      // when one name is the other's ("Chalo FreshCo" and "Chalo FreshCo Bramalea and Sandalwood").
      const named = (p, q) => metres(p, q) <= within && sameName(p.name, q.name);
      const taken = new Map(), dropped = new Set();
      for (const p of picked) {
        let best = null, bestD = Infinity;
        for (const q of osmCands) { const d = metres(p, q); if (d < bestD && named(p, q)) { best = q; bestD = d; } }
        if (!best) continue;
        const prev = taken.get(best);
        if (!prev) { taken.set(best, p); continue; }
        if (!oneInOther(prev.name, p.name) || (cat.mergeLevels && levels(prev.name) !== levels(p.name))) continue;
        if (nameWords(p.name).length > nameWords(prev.name).length) { dropped.add(prev); taken.set(best, p); } else dropped.add(p);
      }
      const keep = new Map([...taken].map(([q, p]) => [p, q]));
      picked = picked.filter((p) => !dropped.has(p))
        .map((p) => (keep.has(p) ? { ...p, lat: keep.get(p).lat, lng: keep.get(p).lng } : p));
    }
    let extra = osmCands.filter((p) => !picked.some((q) => samePlace(p, q, within)));
    extra = withoutCopies(extra, stores);
    if (licensed.length) {
      // One site can hold a licence per age group, under nearly the same name.
      const about = (p) => Math.abs(p.lat - home.lat) <= dLat + 0.14 && Math.abs(p.lng - home.lng) <= dLng + 0.25;
      const regs = [], cells = new Map();   // ~110 m cells, so each entry meets only its neighbours
      for (const p of licensed) {
        if (!about(p) || !cat.registers.includes(p.cat.slice(9)) || !notExcluded(p)) continue;
        const a = Math.round(p.lat * 1000), b = Math.round(p.lng * 1000), near = [];
        for (let i = -1; i <= 1; i++) for (let j = -2; j <= 2; j++) near.push(...(cells.get(`${a + i},${b + j}`) || []));
        if (near.some((q) => metres(p, q) <= 100 && (key(q) === key(p) || oneInOther(p.name, q.name)))) continue;
        regs.push(p);
        cells.set(`${a},${b}`, [...(cells.get(`${a},${b}`) || []), p]);
      }
      const current = (q) => cat.registers[0] === q.cat.slice(9);
      // The first kind is a complete, current list: where it covers the area (the nearest listed
      // place is one of its own), an open-data entry it doesn't know is gone or never was one.
      // The other kinds are older: what the open data has at the spot is kept instead.
      const covered = (p) => {
        let best = null, bestD = 15000;
        for (const q of regs) { const d = metres(p, q); if (d < bestD) { best = q; bestD = d; } }
        return !!best && current(best);
      };
      const now = regs.filter(current), same = (p) => (q) => samePlace(p, q, 250);
      // The registers leave out programs only before and after school, so they can't vouch
      // against one ("Upper Canada Child Care at Buttonville PS", "PLASP - St. Charles").
      const atSchool = (p) => /before (and|&) after|school[- ]age|\bplasp\b|\bat .*\b(p\.?s|e\.?s|c\.?s|c\.?e\.?s|public school|elementary|catholic school|school)\.?$/iu.test(p.name || "");
      picked = picked.filter((p) => atSchool(p) || !covered(p));
      extra = extra.filter((p) => !now.some(same(p)));
      const have = [...stores, ...picked, ...extra];
      extra = [...extra, ...now.filter(inBox), ...regs.filter((p) => !current(p) && inBox(p) && !have.some(same(p)))];
    }
    // A category's `inside` chains hold one in nearly every store ("Publix" -> "Publix Pharmacy"):
    // added where nothing listed is within 120 m of the store.
    if (hosts.length) {
      const have = [...stores, ...picked, ...extra];
      for (const h of hosts) {
        const c = cat.inside.find((x) => x.brand === h.brand);
        if (!inBox(h) || (c.only && !rx(c.only).test(h.name)) || CLOSED.test(h.name || "")) continue;
        if (have.some((q) => metres(h, q) <= 120)) continue;
        const p = { ...h, name: c.name, cat: `inside:${h.brand}` };
        extra.push(p); have.push(p);
      }
    }
    // Closed entries are dropped last, so they still hide an OpenStreetMap copy of the place.
    return [...stores.filter(inBox), ...picked, ...extra].filter((p) => !CLOSED.test(p.name || ""))
      .map((p) => ({ name: p.name, pos: { lat: p.lat, lng: p.lng }, area: p.area || 0, kind: p.cat, address: p.address || "",
        ...(p.lines != null ? { lines: p.lines, agencies: p.agencies } : {}) }));
  }

  // After looking past the circle: the places inside it, or with none, only the nearest one,
  // marked `outside`. The list is sorted or not; each place has its `dist` in metres.
  function insideOrNearest(list, inCircle) {
    const inside = list.filter((p) => p.dist <= inCircle);
    if (inside.length || !list.length) return inside;
    return [{ ...list.reduce((a, b) => (b.dist < a.dist ? b : a)), outside: true }];
  }

  // Whether the data covers this spot (Canada and the US): true, false, or null if unknown.
  async function covers(home) {
    try {
      const m = await loadMeta();
      return tilesFor(boxAround(home, 20000), m.tileSet, m.maxLevel).length > 0;
    } catch { return null; }
  }

  // Overture release and build date, for the credits line.
  async function info() {
    try { const m = await loadMeta(); return { release: m.release, built: m.built }; } catch { return null; }
  }

  return { find, info, covers, insideOrNearest, _test: { CLOSED, matches, tilesFor, boxAround, cellsFor, samePlace } };
})();

if (typeof module !== "undefined") module.exports = PlaceData;
