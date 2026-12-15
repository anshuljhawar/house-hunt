// House Hunt — shows what's near a house address, using free OpenStreetMap data.
// Map: Google Maps or Leaflet + OSM tiles (see maps.js). Address autocomplete: Photon.
// Places: Nominatim, plus Google Places and Foursquare when keys are set up.

// Each category has a `search` recipe: a list of steps. A step runs one Nominatim
// query `q` in a box around the house and keeps a hit when all of its filters pass:
//   name — regex on the place name
//   tags — regex on "category=type religion=…"
// `q` is free text ("walmart") or an OpenStreetMap tag in brackets ("[amenity=school]").
// Category-level `exclude` drops places whose name matches.
// `sizeSplit` colours places by footprint (used to tell big plazas from small ones).
// `extra` is the phrase sent to Google Places and Foursquare when you have added
// keys for them (see README); categories without it use OpenStreetMap only.
// Foursquare's text search is loose (a search for "Indian grocery store" also returns
// beer stores), so `fsq` narrows it: `queries` to run, and a hit is kept only when its
// Foursquare category matches `categories`, its name matches `name` (if given) and
// does not match `exclude`. Built-in categories without `fsq` skip Foursquare.
// `google` filters Google's results the same way, using Google's place types.
// Words that mark a grocery store as Indian / South Asian, since map data rarely says so.
const INDIAN_NAMES = "indian|india|desi|punjab|patel|bombay|apna|subzi|sabzi|sabji|mandi|panchvati|masala|spice|asian food|foodasia|kerala|chalo|luxshi|best price|fruiticana|singh|gujarat|tamil|lanka|iqbal|bazaar|sweets";

const DEFAULT_CATEGORIES = [
  {
    id: "schools", label: "Schools", icon: "🏫", color: "#f9ab00",
    ratings: true,   // add Ontario test-result ratings (see schools.js)
    search: [{ q: "[amenity=school]" }],
  },
  {
    id: "walmart", label: "Walmart", icon: "🛒", color: "#1a73e8",
    search: [{ q: "walmart", tags: "^shop=" }],
  },
  {
    id: "community", label: "Community centre", icon: "🏛️", color: "#9334e6",
    extra: "community centre",
    google: { categories: "community_center|sports_complex|recreation", name: "community cent|recreation|rec cent" },
    fsq: { queries: ["community centre"], categories: "Recreation Center|Community Center", name: "community cent|recreation|rec cent" },
    search: [
      { q: "[amenity=community_centre]" },
      { q: "[leisure=sports_centre]", name: "community|recreation|rec cent|ymca" },
    ],
  },
  {
    id: "plazas", label: "Plazas", icon: "🏬", color: "#1098ad",
    fallbackName: "Retail plaza (unnamed)",
    extra: "shopping plaza",
    google: { categories: "shopping_mall|plaza" },
    fsq: {
      queries: ["plaza", "shopping mall"],
      categories: "Shopping Plaza|Shopping Mall|Strip Mall",
      name: "plaza|centre|center|square|mall|corners|village|common|market|place",
      exclude: "dental|clinic|office|medical|pharmacy",
    },
    sizeSplit: { area: 40000, big: { label: "large", color: "#0b5c6b" }, small: { label: "small", color: "#4dd4e6" } },
    search: [{ q: "[landuse=retail]" }, { q: "plaza", tags: "^(landuse|shop|place|building)=" }],
  },
  {
    id: "malls", label: "Shopping mall", icon: "🛍️", color: "#e8710a",
    google: { categories: "shopping_mall", name: "mall|centre|center|outlet", exclude: "terminal|station|parking" },
    extra: "shopping mall",   // no `fsq`: Foursquare files every plaza under "Shopping Mall"
    search: [{ q: "[shop=mall]" }],
  },
  {
    id: "indian-grocery", label: "Indian grocery store", icon: "🥭", color: "#188038",
    exclude: "west indian|caribbean|african",
    extra: "Indian grocery store",
    google: {
      categories: "grocery|supermarket|food_store|market|convenience_store|wholesaler",
      exclude: "restaurant|sweets|tandoor|grill|paan|cuisine|chaat|gali|meat shop|freshco|walmart|no frills|fortinos|costco|metro|sobeys|food basics",
    },
    fsq: {
      queries: ["indian grocery", "sabzi mandi"],
      categories: "Grocery Store|Supermarket|Fruit and Vegetable|Food and Beverage Retail|Convenience Store",
      name: INDIAN_NAMES,
      exclude: "online|delivery|tandoor|restaurant|cuisine|kitchen|grill",
    },
    search: ["supermarket", "convenience", "greengrocer", "grocery", "spices"].map((shop) => ({
      q: `[shop=${shop}]`,
      name: INDIAN_NAMES,
    })),
  },
  {
    id: "temple", label: "Temple", icon: "🛕", color: "#d93025",
    extra: "Hindu temple",
    google: { categories: "hindu_temple|place_of_worship" },
    fsq: { queries: ["hindu temple"], categories: "Temple" },
    search: [
      { q: "[amenity=place_of_worship]", tags: "religion=(hindu|jain)" },
      { q: "[amenity=place_of_worship]", name: "mandir|temple" },
      { q: "mandir" },
    ],
  },
  {
    // Stations are sparse, so this looks at least 15 km out whatever radius is chosen.
    id: "go-train", label: "GO train station", icon: "🚆", color: "#37474f",
    minRadius: 15000, suffix: " GO",
    search: [{ q: "[railway=station]", tags: "network=.*GO Transit" }],
  },
  {
    id: "grocery-chains", label: "Costco, FreshCo, No Frills, Fortinos", icon: "🧺", color: "#c2185b",
    exclude: "tire|gas|fuel|pharmacy|optical|liquor",
    search: [
      { q: "[shop=supermarket]", name: "costco|fresh ?co|no ?frills|fortinos" },
      { q: "[shop=wholesale]", name: "costco" },
      { q: "costco", tags: "^shop=" },
    ],
  },
];

// Ready-made categories offered as you type in "Add a category". Each one fills in
// the icon and uses a precise OpenStreetMap recipe instead of a loose text search.
const worship = (religion) => [{ q: "[amenity=place_of_worship]", tags: `religion=${religion}` }];
const CATEGORY_PRESETS = [
  { label: "Hospital", icon: "🏥", search: [{ q: "[amenity=hospital]" }] },
  { label: "Walk-in clinic / doctor", icon: "🩺", search: [{ q: "[amenity=clinic]" }, { q: "[amenity=doctors]" }], extra: "walk-in clinic" },
  { label: "Pharmacy", icon: "💊", search: [{ q: "[amenity=pharmacy]" }] },
  { label: "Dentist", icon: "🦷", search: [{ q: "[amenity=dentist]" }] },
  { label: "Daycare", icon: "🧸", search: [{ q: "[amenity=childcare]" }, { q: "[amenity=kindergarten]" }], extra: "daycare" },
  { label: "Library", icon: "📚", search: [{ q: "[amenity=library]" }] },
  { label: "University / college", icon: "🎓", search: [{ q: "[amenity=university]" }, { q: "[amenity=college]" }] },
  { label: "Park", icon: "🌳", search: [{ q: "[leisure=park]" }] },
  { label: "Playground", icon: "🛝", search: [{ q: "[leisure=playground]" }] },
  { label: "Dog park", icon: "🐕", search: [{ q: "[leisure=dog_park]" }] },
  { label: "Gym", icon: "🏋️", search: [{ q: "[leisure=fitness_centre]" }], extra: "gym" },
  { label: "Golf course", icon: "⛳", search: [{ q: "[leisure=golf_course]" }] },
  { label: "Cinema", icon: "🎬", search: [{ q: "[amenity=cinema]" }] },
  { label: "Restaurant", icon: "🍽️", search: [{ q: "[amenity=restaurant]" }] },
  { label: "Cafe", icon: "☕", search: [{ q: "[amenity=cafe]" }] },
  { label: "Tim Hortons", icon: "🍩", search: [{ q: "tim hortons", tags: "^amenity=" }] },
  { label: "Supermarket", icon: "🛒", search: [{ q: "[shop=supermarket]" }] },
  { label: "Costco", icon: "📦", search: [{ q: "costco", tags: "^shop=" }, { q: "[shop=wholesale]", name: "costco" }], exclude: "tire|gas|fuel|pharmacy|optical|liquor" },
  { label: "Liquor store (LCBO)", icon: "🍷", search: [{ q: "[shop=alcohol]" }] },
  { label: "Gas station", icon: "⛽", search: [{ q: "[amenity=fuel]" }] },
  { label: "EV charging", icon: "🔌", search: [{ q: "[amenity=charging_station]" }] },
  { label: "Bank", icon: "🏦", search: [{ q: "[amenity=bank]" }] },
  { label: "Post office", icon: "📮", search: [{ q: "[amenity=post_office]" }] },
  { label: "Bus station", icon: "🚌", search: [{ q: "[amenity=bus_station]" }] },
  { label: "Train station", icon: "🚉", search: [{ q: "[railway=station]" }] },
  { label: "Police station", icon: "👮", search: [{ q: "[amenity=police]" }] },
  { label: "Fire station", icon: "🚒", search: [{ q: "[amenity=fire_station]" }] },
  { label: "Gurdwara", icon: "🪯", search: worship("sikh"), extra: "gurdwara" },
  { label: "Mosque", icon: "🕌", search: worship("muslim"), extra: "mosque" },
  { label: "Church", icon: "⛪", search: worship("christian") },
  { label: "Synagogue", icon: "🕍", search: worship("jewish") },
  { label: "Buddhist temple", icon: "☸️", search: worship("buddhist") },
];

// Colours offered to categories you add yourself. Each new one takes the colour that
// looks least like the ones already in use, so two route lines never look alike.
const PALETTE = ["#795548", "#283593", "#827717", "#00695c", "#ad1457", "#6a1b9a", "#ef6c00", "#0277bd", "#558b2f", "#c62828", "#5f6368", "#00838f"];

function distinctColor(inUse) {
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const gap = (a, b) => Math.hypot(...rgb(a).map((v, i) => v - rgb(b)[i]));
  const taken = inUse.filter((c) => /^#[0-9a-f]{6}$/i.test(c));
  if (!taken.length) return PALETTE[0];
  return PALETTE.map((c) => [Math.min(...taken.map((t) => gap(c, t))), c]).sort((a, b) => b[0] - a[0])[0][1];
}
const NOMINATIM_URL = "https://nominatim.openstreetmap.org/search";
const PHOTON_URL = "https://photon.komoot.io/api/";
const OSRM_URL = "https://router.project-osrm.org/route/v1/driving/";
const PAGE_SIZE = 50;       // Nominatim's maximum per request
const MAX_PAGES = 5;        // up to 250 places per query
const CACHE_HOURS = 24;

const $ = (id) => document.getElementById(id);

const store = {
  get(key, fallback) {
    try { const v = localStorage.getItem("hh." + key); return v === null ? fallback : JSON.parse(v); }
    catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem("hh." + key, JSON.stringify(value)); } catch { /* storage full or unavailable */ }
  },
};

const state = {
  categories: store.get("categories.v4", null) || DEFAULT_CATEGORIES.map((c) => ({ ...c, enabled: true })),
  myPlaces: store.get("myplaces", []),   // places you pinned yourself: { id, name, address, lat, lng, catId }
  results: {},   // category id -> [{ name, address, pos, dist, marker, color }]
  errors: {},    // category id -> message
  history: store.get("history", []),   // addresses searched before: { label, home, at }
  sources: {},   // extra place sources with keys: { google: true, foursquare: false }
  sourceErrors: {},  // source name -> last error message
  loading: new Set(),  // category ids still being searched
  routes: {},    // category id -> { line, place } driving route to the closest place
  pickedRoute: null,   // route line for a place you clicked
  open: {},      // category id -> list expanded?
  home: null,    // { lat, lng, address }
  map: null, homeMarker: null, circle: null,
};

// ---------- helpers ----------

function setStatus(text, isError = false) {
  $("status").textContent = text;
  $("status").classList.toggle("error", isError);
}

function radiusMeters() {
  const n = Number($("radius").value);
  return $("unit").value === "mi" ? n * 1609.344 : n * 1000;
}

function formatDist(meters) {
  const v = $("unit").value === "mi" ? meters / 1609.344 : meters / 1000;
  return `${v.toFixed(1)} ${$("unit").value}`;
}

function haversine(a, b) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function boundsAround(center, meters) {
  const dLat = meters / 111320;
  const dLng = meters / (111320 * Math.cos(center.lat * Math.PI / 180));
  return { north: center.lat + dLat, south: center.lat - dLat, east: center.lng + dLng, west: center.lng - dLng };
}

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function saveCategories() { store.set("categories.v4", state.categories); }

// A saved list keeps your edits, but still picks up defaults added to the app later.
(function refreshDefaults() {
  // Built-in categories keep their on/off state but always use the current recipe.
  state.categories = state.categories.map((c) => {
    const d = DEFAULT_CATEGORIES.find((x) => x.id === c.id);
    return d ? { ...d, enabled: c.enabled } : c;
  });
  const seen = store.get("defaultsSeen", null) || ["schools", "walmart", "community", "plazas", "malls", "indian-grocery", "temple"];
  for (const d of DEFAULT_CATEGORIES) {
    if (!seen.includes(d.id) && !state.categories.some((c) => c.id === d.id)) state.categories.push({ ...d, enabled: true });
  }
  store.set("defaultsSeen", DEFAULT_CATEGORIES.map((d) => d.id));
  saveCategories();
})();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- data sources ----------

// Nominatim allows one request per second, so every call goes through this queue.
let nominatimQueue = Promise.resolve();
function nominatim(params) {
  const run = async () => {
    // The free server sometimes answers "too busy"; wait and try again.
    for (let attempt = 1; ; attempt++) {
      const res = await fetch(`${NOMINATIM_URL}?${new URLSearchParams({ format: "jsonv2", ...params })}`);
      if (res.ok) return res.json();
      if (attempt === 3 || (res.status !== 429 && res.status < 500)) throw new Error(`search returned ${res.status}`);
      await sleep(2500 * attempt);
    }
  };
  const result = nominatimQueue.then(run);
  nominatimQueue = result.catch(() => {}).then(() => sleep(1100));
  return result;
}

async function geocode(address) {
  const [hit] = await nominatim({ q: address, limit: 1, addressdetails: 1 });
  if (!hit) return null;
  const a = hit.address || {};
  return { lat: Number(hit.lat), lng: Number(hit.lon), address: hit.display_name, city: a.city || a.town || a.village || a.municipality || "" };
}

// Search results are remembered for a day, so repeat searches are instant
// and don't hit the free server again.
const cache = store.get("cache", {});
for (const key of Object.keys(cache)) {
  if (Date.now() - cache[key].at > CACHE_HOURS * 3600 * 1000) delete cache[key];
}
const inFlight = new Map();

// Every place matching `q` inside the box, fetched page by page.
function placesInBox(q, box) {
  const viewbox = [box.west, box.north, box.east, box.south].map((n) => n.toFixed(4)).join(",");
  const key = `${q}|${viewbox}`;
  if (cache[key]) return Promise.resolve(cache[key].hits);
  if (inFlight.has(key)) return inFlight.get(key);

  const job = (async () => {
    const hits = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      const batch = await nominatim({
        q, viewbox, bounded: 1, limit: PAGE_SIZE, extratags: 1,
        exclude_place_ids: hits.map((h) => h.id).join(","),
      });
      for (const h of batch) {
        const [south, north, west, east] = (h.boundingbox || []).map(Number);
        const parts = h.display_name.split(",").map((x) => x.trim());
        hits.push({
          id: h.place_id,
          name: h.name || "",
          address: parts.slice(h.name ? 1 : 0, h.name ? 4 : 3).join(", "),
          lat: Number(h.lat), lng: Number(h.lon),
          tags: `${h.category}=${h.type} religion=${h.extratags?.religion || ""} network=${h.extratags?.network || ""}`,
          // Footprint in square metres, from the outline's bounding box.
          area: Number.isFinite(south) ? haversine({ lat: south, lng: west }, { lat: north, lng: west }) * haversine({ lat: south, lng: west }, { lat: south, lng: east }) : 0,
          osmUrl: `https://www.openstreetmap.org/${h.osm_type}/${h.osm_id}`,
        });
      }
      if (batch.length < PAGE_SIZE) break;
    }
    cache[key] = { at: Date.now(), hits };
    store.set("cache", cache);
    return hits;
  })();
  inFlight.set(key, job);
  job.catch(() => {}).then(() => inFlight.delete(key));
  return job;
}

async function findPlaces(cat, home, radius) {
  const box = boundsAround(home, radius);
  const steps = cat.search || [{ q: cat.query || cat.label }];
  const out = [];
  for (const step of steps) {
    const nameRe = step.name ? new RegExp(step.name, "i") : null;
    const tagsRe = step.tags ? new RegExp(step.tags) : null;
    for (const h of await placesInBox(step.q, box)) {
      if (nameRe && !nameRe.test(h.name)) continue;
      if (tagsRe && !tagsRe.test(h.tags)) continue;
      out.push({ ...h, pos: { lat: h.lat, lng: h.lng } });
    }
  }

  // Add what Google Places and Foursquare know, when keys are set up.
  const phrase = cat.extra || cat.query;
  const sources = phrase ? Object.keys(state.sources).filter((name) => state.sources[name]) : [];
  const jobs = [];
  for (const name of sources) {
    const recipe = name === "foursquare" ? cat.fsq : cat.google;
    if (recipe) {
      const catRe = new RegExp(recipe.categories, "i");
      const nameRe = recipe.name ? new RegExp(recipe.name, "i") : null;
      const notRe = recipe.exclude ? new RegExp(recipe.exclude, "i") : null;
      const keep = (p) => p.categories.some((c) => catRe.test(c)) && (!nameRe || nameRe.test(p.name)) && !(notRe && notRe.test(p.name));
      for (const q of recipe.queries || [phrase]) jobs.push(extraPlaces(name, q, home, radius, keep));
    } else if (name === "foursquare" && !cat.query) {
      continue;   // built-in category with no Foursquare recipe
    } else {
      jobs.push(extraPlaces(name, phrase, home, radius));
    }
  }
  return [...out, ...(await Promise.all(jobs)).flat()];
}

const SOURCE_NAMES = { google: "Google", foursquare: "Foursquare", ontario: "Ontario school list" };

// Places from an optional keyed source, fetched through serve.py so the key
// never reaches the browser. A failing source is reported but never blocks the rest.
async function extraPlaces(source, phrase, home, radius, keep = null) {
  try {
    const params = new URLSearchParams({ source, q: phrase, lat: home.lat, lng: home.lng, radius: Math.round(radius) });
    const res = await fetch(`/api/places?${params}`);
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || `returned ${res.status}`);
    delete state.sourceErrors[source];
    return json.places.filter((p) => !keep || keep({ ...p, categories: p.categories || [] })).map((p) => ({
      name: p.name, address: p.address, pos: { lat: p.lat, lng: p.lng }, area: 0, osmUrl: p.url, source,
    }));
  } catch (err) {
    console.warn(`${SOURCE_NAMES[source]} search failed`, err);
    state.sourceErrors[source] = err.message;
    return [];
  } finally {
    renderSources();
  }
}

function renderSources() {
  const on = Object.keys(state.sources).filter((name) => state.sources[name]);
  const parts = ["OpenStreetMap", ...on.map((name) => SOURCE_NAMES[name] + (state.sourceErrors[name] ? " (failing)" : ""))];
  const errors = on.filter((name) => state.sourceErrors[name]).map((name) => `${SOURCE_NAMES[name]}: ${state.sourceErrors[name]}`);
  $("sources").textContent = `Place data: ${parts.join(" + ")}` + (errors.length ? `. ${errors.join(". ")}` : "");
  $("sources").classList.toggle("error", errors.length > 0);
}

// Two entries are the same place when they sit close together and one name contains the other.
function samePlace(a, b, maxMetres = 600) {
  const metres = haversine(a.pos, b.pos);
  if (metres > maxMetres) return false;
  const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const x = norm(a.name), y = norm(b.name);
  if (!x || !y) return false;
  // Sources pin a big plaza at different spots, so identical names match from further away.
  if (x === y) return true;
  return metres <= 150 && (x.includes(y) || y.includes(x));
}

// Driving route between two points, from the free OSRM demo server.
// Times assume free-flowing traffic.
const routeCache = new Map();
function drivingRoute(from, to) {
  const key = `${from.lng},${from.lat};${to.lng},${to.lat}`;
  if (!routeCache.has(key)) {
    const job = (async () => {
      const res = await fetch(`${OSRM_URL}${key}?overview=full&geometries=geojson`);
      if (!res.ok) throw new Error(`routing returned ${res.status}`);
      const route = (await res.json()).routes?.[0];
      if (!route) throw new Error("no driving route found");
      return { meters: route.distance, seconds: route.duration, path: route.geometry.coordinates.map(([lng, lat]) => [lat, lng]) };
    })();
    job.catch(() => routeCache.delete(key));
    routeCache.set(key, job);
  }
  return routeCache.get(key);
}

function formatDrive(drive) {
  return `${formatDist(drive.meters)} · ${Math.max(1, Math.round(drive.seconds / 60))} min drive`;
}

// ---------- searching ----------

async function searchAddress() {
  const address = $("address").value.trim();
  if (!address) return;
  hideSuggestions();
  setStatus("Finding address…");
  try {
    const home = await geocode(address);
    if (!home) { setStatus("Couldn't find that address. Try adding the city or postal code.", true); return; }
    setHome(home, address);
  } catch (err) {
    setStatus(`Address lookup failed: ${err.message}`, true);
  }
}

function setHome(home, typed) {
  state.home = home;
  store.set("address", typed);
  store.set("home", home);
  rememberAddress(home, typed);
  drawHome();
  refreshAll();
}

// ---------- address history ----------

const MAX_HISTORY = 15;

function rememberAddress(home, typed) {
  const same = (h) => Math.abs(h.home.lat - home.lat) < 1e-5 && Math.abs(h.home.lng - home.lng) < 1e-5;
  state.history = [{ label: home.address || typed, home, at: Date.now() }, ...state.history.filter((h) => !same(h))].slice(0, MAX_HISTORY);
  store.set("history", state.history);
  renderHistory();
}

// City for an address that was saved before cities were recorded, read from its text:
// the part just before "… Region / County", or else the part before the province.
function cityFromLabel(label) {
  const parts = label.split(",").map((x) => x.trim()).filter(Boolean);
  const region = parts.findIndex((x) => /\b(region|county|municipality|district|division)\b/i.test(x));
  if (region > 0) return parts[region - 1];
  let end = parts.length - 1;                      // drop country, postal code, province
  if (end >= 0) end--;
  if (end >= 0 && /\d/.test(parts[end])) end--;
  if (end >= 0) end--;
  return end >= 1 ? parts[end] : "";
}

// "58, Indigo Street, Laurentian West, Kitchener, …" -> "58 Indigo Street"
function streetFromLabel(label) {
  const parts = label.split(",").map((x) => x.trim()).filter(Boolean);
  return /^\d+[a-z]?$/i.test(parts[0]) && parts[1] ? `${parts[0]} ${parts[1]}` : parts[0];
}

// Tag colours for cities (background, text).
const CITY_COLORS = [
  ["#e8f0fe", "#1a56b8"], ["#e6f4ea", "#137333"], ["#fef7e0", "#955a00"], ["#fce8e6", "#b3261e"],
  ["#f3e8fd", "#7627bb"], ["#e0f7fa", "#00697a"], ["#fde7f3", "#a8176b"], ["#ede7e3", "#5d4037"],
  ["#e8eaf6", "#3949ab"], ["#f1f8e9", "#4b6b1c"],
];
// A city keeps the colour it is first given (remembered in the browser), and a new
// city takes the colour used least so far, so cities only share once all are in use.
const cityColorIndex = store.get("cityColors", {});
function cityColor(city) {
  const key = city.toLowerCase();
  if (!(key in cityColorIndex)) {
    const used = CITY_COLORS.map((_, i) => Object.values(cityColorIndex).filter((v) => v === i).length);
    cityColorIndex[key] = used.indexOf(Math.min(...used));
    store.set("cityColors", cityColorIndex);
  }
  return CITY_COLORS[cityColorIndex[key] % CITY_COLORS.length];
}

const HISTORY_SHOWN = 3;   // the rest sit behind a "more" link
let historyExpanded = false;

function renderHistory() {
  $("history-box").hidden = state.history.length === 0;
  const shown = historyExpanded ? state.history : state.history.slice(0, HISTORY_SHOWN);
  const hidden = state.history.length - HISTORY_SHOWN;
  const more = $("history-more");
  more.hidden = hidden <= 0;
  more.textContent = historyExpanded ? "Show fewer" : `${hidden} more`;
  more.classList.toggle("open", historyExpanded);
  $("history").replaceChildren(...shown.map((h) => {
    const current = state.home && h.home.lat === state.home.lat && h.home.lng === state.home.lng;
    const city = h.home.city || cityFromLabel(h.label);
    const name = el("span", { className: "h-name", title: h.label }, el("span", { className: "h-street", textContent: streetFromLabel(h.label) }));
    if (city) {
      const tag = el("span", { className: "city-tag", textContent: city });
      const [bg, fg] = cityColor(city);
      tag.style.background = bg;
      tag.style.color = fg;
      name.append(tag);
    }
    name.addEventListener("click", () => { $("address").value = h.label; showAddressClear(); setHome(h.home, h.label); });
    const remove = el("button", { type: "button", className: "cat-remove", textContent: "✕", title: "Forget this address" });
    remove.addEventListener("click", () => {
      state.history = state.history.filter((x) => x !== h);
      store.set("history", state.history);
      renderHistory();
    });
    return el("li", { className: current ? "current" : "" }, name, remove);
  }));
}

// A map set up while its tab is in the background can't size itself, so frame the
// search area again the first time the page is actually looked at.
let needsReframe = document.hidden;
document.addEventListener("visibilitychange", () => {
  if (document.hidden || !needsReframe) return;
  needsReframe = false;
  if (state.circle) state.circle.fit();
});

function drawHome() {
  if (!state.map) return;   // the map is still loading; init draws the house once it is ready
  if (state.homeMarker) state.homeMarker.remove();
  const home = state.home;
  state.homeMarker = state.map.marker({
    pos: home, icon: "🏠", home: true, title: home.address,
    popup: () => el("div", { className: "info" }, el("b", { textContent: "The house" }), el("div", { textContent: home.address })),
  });
  state.homeMarker.show(true);
  if (state.circle) state.circle.remove();
  state.circle = state.map.circle(home, radiusMeters());
  state.circle.fit();
}

async function refreshAll() {
  if (!state.home) return;
  const home = state.home;
  clearResults();
  renderCategories();
  const enabled = state.categories.filter((c) => c.enabled);
  let done = 0;
  const progress = () => setStatus(`Searching… ${done} of ${enabled.length} categories done. A new address takes about 30 seconds.`);
  progress();
  await Promise.all(enabled.map(async (cat) => {
    await fetchCategory(cat);
    done++;
    if (state.home === home) progress();
  }));
  if (state.home !== home) return;
  const total = Object.values(state.results).reduce((n, list) => n + list.filter((r) => r.dist <= radiusMeters()).length, 0);
  const failed = Object.keys(state.errors).length;
  setStatus(`${total} places within ${$("radius").value} ${$("unit").value}` + (failed ? ` · ${failed} categories failed, untick and tick them to retry` : ""), failed > 0);
}

function clearResults(id) {
  const ids = id ? [id] : [...new Set([...Object.keys(state.results), ...Object.keys(state.errors)])];
  for (const key of ids) {
    (state.results[key] || []).forEach((r) => r.marker.remove());
    if (state.routes[key]) state.routes[key].line.remove();
    delete state.results[key];
    delete state.errors[key];
    delete state.routes[key];
  }
  if (state.pickedRoute && !id) { state.pickedRoute.remove(); state.pickedRoute = null; }
}

async function fetchCategory(cat) {
  const home = state.home, chosenRadius = radiusMeters();
  const radius = Math.max(chosenRadius, cat.minRadius || 0);
  let found = [];
  let error = null;
  state.loading.add(cat.id);
  renderCategories();
  try {
    found = await findPlaces(cat, home, radius);
  } catch (err) {
    console.error(`Search failed for ${cat.label}`, err);
    error = err.message;
  }
  state.loading.delete(cat.id);

  // The house or radius may have changed while this request was in flight.
  if (state.home !== home || radiusMeters() !== chosenRadius) return;

  // Places you pinned yourself come first so they win over duplicates.
  const mine = state.myPlaces.filter((p) => p.catId === cat.id)
    .map((p) => ({ name: p.name, address: p.address, pos: { lat: p.lat, lng: p.lng }, area: 0, myId: p.id }));

  const seen = new Set();
  const list = [];
  const excludeRe = cat.exclude ? new RegExp(cat.exclude, "i") : null;
  for (const p of [...mine, ...found]) {
    if (excludeRe && !p.myId && excludeRe.test(p.name)) continue;
    const dist = haversine(home, p.pos);
    if (dist > radius) continue;
    // The same place is often mapped twice (a point and a building outline).
    const keys = [p.osmUrl, p.name && `${p.name.toLowerCase()}|${p.pos.lat.toFixed(3)}|${p.pos.lng.toFixed(3)}`].filter(Boolean);
    if (keys.some((k) => seen.has(k))) continue;
    // The same store usually comes back from OpenStreetMap, Google and Foursquare.
    // The map data also often has one place twice under the same name (a point and a
    // building outline a little apart), which the key check above misses.
    // Kept tight between two map-data entries so two branches of a chain stay separate.
    if (list.some((kept) => samePlace(kept, p, p.source || kept.source ? 600 : 250))) continue;
    keys.forEach((k) => seen.add(k));
    const size = cat.sizeSplit ? (p.area >= cat.sizeSplit.area ? cat.sizeSplit.big : cat.sizeSplit.small) : null;
    let name = p.name || cat.fallbackName || cat.label;
    if (cat.suffix && p.name && !new RegExp(`\\b${cat.suffix.trim()}\\b`).test(name)) name += cat.suffix;
    list.push({ ...p, name, dist, color: size ? size.color : cat.color, sizeLabel: size ? size.label : "" });
  }
  list.sort((a, b) => a.dist - b.dist);

  let rated = list;
  if (cat.ratings) {
    // Schools the province lists but the map data lacks are added in the same shape.
    const makePlace = (p) => ({ address: "", area: 0, color: cat.color, sizeLabel: "", source: "ontario", ...p });
    rated = await SchoolRatings.rate(list, home, radius, makePlace);
    if (state.home !== home || radiusMeters() !== chosenRadius) return;
  }

  clearResults(cat.id);
  if (error) state.errors[cat.id] = error;
  state.results[cat.id] = rated.map((r) => {
    r.marker = state.map.marker({
      pos: r.pos, icon: cat.icon, color: r.color, title: r.name,
      popup: () => infoContent(cat, r),
      onOpen: () => showPickedRoute(cat, r),
    });
    r.marker.show(cat.enabled);
    return r;
  });
  renderCategories();
  if (rated.length) drawClosestRoute(cat, rated[0], home);
}

// Line along the roads from the house to the closest place in a category,
// labelled with the driving distance and time.
async function drawClosestRoute(cat, r, home) {
  try {
    r.drive = await drivingRoute(home, r.pos);
  } catch (err) {
    console.warn(`No driving route for ${cat.label}`, err);
    return;
  }
  // Results may have been replaced while the route was loading.
  if (state.home !== home || state.results[cat.id]?.[0] !== r) return;
  if (state.routes[cat.id]) state.routes[cat.id].line.remove();
  const line = state.map.line(r.drive.path, { color: cat.color, weight: 5, opacity: 0.85, onClick: () => r.marker.openPopup() });
  // The label sits on the destination pin, so labels for different categories don't pile up.
  r.marker.setLabel(`${cat.icon} ${formatDrive(r.drive)}`);
  state.routes[cat.id] = { line, place: r };
  line.show(cat.enabled);
  renderCategories();
}

// Clicking any other place shows its driving route too, as a dashed line.
async function showPickedRoute(cat, r) {
  if (state.pickedRoute) { state.pickedRoute.remove(); state.pickedRoute = null; }
  if (state.routes[cat.id]?.place === r) return;   // already drawn as the closest
  const home = state.home;
  try {
    r.drive = await drivingRoute(home, r.pos);
  } catch { return; }
  if (state.home !== home || !r.marker.isPopupOpen()) return;
  r.marker.refreshPopup();
  state.pickedRoute = state.map.line(r.drive.path, { color: r.color, weight: 4, opacity: 0.9, dashed: true });
  state.pickedRoute.show(true);
}

function infoContent(cat, r) {
  const dirUrl = `https://www.google.com/maps/dir/?api=1&origin=${state.home.lat},${state.home.lng}&destination=${r.pos.lat},${r.pos.lng}`;
  const kind = r.sizeLabel ? `${cat.label} (${r.sizeLabel})` : cat.label;
  const links = el("div", {}, el("a", { href: dirUrl, target: "_blank", rel: "noopener", textContent: "Directions" }));
  if (r.osmUrl) links.append(el("a", { href: r.osmUrl, target: "_blank", rel: "noopener", textContent: "Details" }));
  if (r.myId) {
    const remove = el("a", { href: "#", textContent: "Remove my pin" });
    remove.addEventListener("click", (e) => { e.preventDefault(); removeMyPlace(r.myId, cat); });
    links.append(remove);
  }
  const box = el("div", { className: "info" },
    el("b", { textContent: r.name }),
    el("div", { className: "meta", textContent: `${cat.icon} ${kind}${r.myId ? " · added by you" : ""}${r.source ? ` · via ${SOURCE_NAMES[r.source]}` : ""}` }),
    el("div", { className: "drive", textContent: r.drive ? `🚗 ${formatDrive(r.drive)}` : `${formatDist(r.dist)} in a straight line` }));
  if (r.rating) box.append(SchoolRatings.details(r.rating));
  if (r.address) box.append(el("div", { textContent: r.address }));
  box.append(links);
  return box;
}

// ---------- address autocomplete ----------

let suggestTimer = null, suggestSeq = 0, suggestions = [], activeSuggestion = -1;

function suggestionLabel(p) {
  const street = [p.housenumber, p.street].filter(Boolean).join(" ");
  const first = p.name && p.name !== street ? [p.name, street] : [street];
  return [...first, p.city || p.town || p.village, p.state, p.postcode, p.country].filter(Boolean).join(", ");
}

async function fetchSuggestions(text) {
  const seq = ++suggestSeq;
  const params = new URLSearchParams({ q: text, limit: 6, lang: "en" });
  // Prefer matches near the current house, if there is one.
  if (state.home) { params.set("lat", state.home.lat); params.set("lon", state.home.lng); }
  try {
    const res = await fetch(`${PHOTON_URL}?${params}`);
    if (!res.ok || seq !== suggestSeq) return;
    const json = await res.json();
    if (seq !== suggestSeq) return;
    const seen = new Set();
    suggestions = json.features.map((f) => ({
      label: suggestionLabel(f.properties),
      city: f.properties.city || f.properties.town || f.properties.village || "",
      lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0],
    })).filter((s) => s.label && !seen.has(s.label) && seen.add(s.label));
    activeSuggestion = -1;
    renderSuggestions();
  } catch { /* autocomplete is optional; typing the full address still works */ }
}

function renderSuggestions() {
  const ul = $("suggestions");
  ul.replaceChildren(...suggestions.map((s, i) => {
    const li = el("li", { textContent: s.label, className: i === activeSuggestion ? "active" : "" });
    // mousedown fires before the input loses focus
    li.addEventListener("mousedown", (e) => { e.preventDefault(); pickSuggestion(s); });
    return li;
  }));
  ul.hidden = suggestions.length === 0;
}

function hideSuggestions() {
  clearTimeout(suggestTimer);
  suggestSeq++;
  suggestions = [];
  renderSuggestions();
}

function pickSuggestion(s) {
  $("address").value = s.label;
  showAddressClear();
  hideSuggestions();
  setHome({ lat: s.lat, lng: s.lng, address: s.label, city: s.city }, s.label);
}

// Forgets the current house: its marker, search circle, places and the closest lines.
// The map keeps its view, and the address history keeps the entry.
function clearHome() {
  state.home = null;   // in-flight searches see this and drop their results
  if (state.homeMarker) { state.homeMarker.remove(); state.homeMarker = null; }
  if (state.circle) { state.circle.remove(); state.circle = null; }
  clearResults();
  state.loading.clear();
  store.set("address", "");
  store.set("home", null);
  setStatus("");
  renderCategories();
  renderHistory();
}

// The ✕ inside the address box empties it and clears the house, ready for a new address.
const showAddressClear = () => { $("address-clear").hidden = $("address").value === ""; };
$("address-clear").addEventListener("mousedown", (e) => e.preventDefault());   // keep focus in the box
$("address-clear").addEventListener("click", () => {
  $("address").value = "";
  hideSuggestions();
  showAddressClear();
  clearHome();
  $("address").focus();
});

$("address").addEventListener("input", () => {
  showAddressClear();
  clearTimeout(suggestTimer);
  const text = $("address").value.trim();
  if (text.length < 3) { hideSuggestions(); return; }
  suggestTimer = setTimeout(() => fetchSuggestions(text), 250);
});

$("address").addEventListener("keydown", (e) => {
  if (!suggestions.length) return;
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    const step = e.key === "ArrowDown" ? 1 : -1;
    activeSuggestion = (activeSuggestion + step + suggestions.length) % suggestions.length;
    renderSuggestions();
  } else if (e.key === "Enter" && activeSuggestion >= 0) {
    e.preventDefault();
    pickSuggestion(suggestions[activeSuggestion]);
  } else if (e.key === "Escape") {
    hideSuggestions();
  }
});

$("address").addEventListener("blur", hideSuggestions);

// ---------- sidebar ----------

function renderCategories() {
  const ul = $("categories");
  ul.replaceChildren();
  for (const cat of state.categories) {
    const list = state.results[cat.id];
    const error = state.errors[cat.id];
    const toggle = el("input", { type: "checkbox", checked: cat.enabled, title: "Show on map" });
    toggle.addEventListener("change", () => toggleCategory(cat, toggle.checked));

    const badge = el("span", { className: "badge", textContent: cat.icon });
    badge.style.background = cat.color;

    const open = Boolean(state.open[cat.id]) && cat.enabled;
    const toggleList = () => { state.open[cat.id] = !state.open[cat.id]; renderCategories(); };
    const name = el("span", { className: "cat-name", textContent: cat.label, title: "Show / hide the list" });
    name.addEventListener("click", toggleList);
    const chevron = el("button", { type: "button", className: `chevron${open ? " open" : ""}`, title: open ? "Hide the list" : "Show the list" });
    chevron.setAttribute("aria-expanded", String(open));
    chevron.disabled = !cat.enabled;
    chevron.addEventListener("click", toggleList);

    const count = el("span", { className: "cat-count", textContent: state.loading.has(cat.id) ? "searching…" : error ? "!" : list ? String(list.length) : "" });
    const remove = el("button", { type: "button", className: "cat-remove", textContent: "✕", title: `Remove ${cat.label}` });
    remove.addEventListener("click", () => removeCategory(cat));

    const li = el("li", { className: "cat" }, el("div", { className: "cat-head" }, toggle, badge, name, count, chevron, remove));

    const closest = state.routes[cat.id]?.place;
    if (closest && cat.enabled) {
      const line = el("div", { className: "closest", title: "Show on map" },
        el("span", { className: "closest-name", textContent: `Closest: ${closest.name}` }),
        el("span", { className: "closest-drive", textContent: `🚗 ${formatDrive(closest.drive)}` }));
      line.addEventListener("click", () => { state.routes[cat.id].line.fit(); closest.marker.openPopup(); });
      li.append(line);
    }

    if (cat.ratings && list && cat.enabled) {
      const best = list.filter((r) => r.rating && r.rating.score != null).sort((a, b) => b.rating.score - a.rating.score || a.dist - b.dist)[0];
      if (best) {
        const line = el("div", { className: "closest", title: "Show on map" },
          el("span", { className: "closest-name", textContent: `Best rated: ${best.name}` }),
          el("span", { className: "closest-drive" }, SchoolRatings.chip(best.rating), ` out of 10 · ${formatDist(best.dist)} away`));
        line.addEventListener("click", () => { state.map.panTo(best.pos); best.marker.openPopup(); });
        li.append(line);
      }
    }

    if (cat.sizeSplit) {
      const legend = el("div", { className: "legend" });
      for (const size of [cat.sizeSplit.big, cat.sizeSplit.small]) {
        const dot = el("span", { className: "dot" });
        dot.style.background = size.color;
        legend.append(dot, `${size.label}  `);
      }
      li.append(legend);
    }

    if (list && cat.enabled && state.open[cat.id]) {
      const places = el("ul", { className: "places" });
      if (!list.length) {
        places.append(el("li", { className: "empty", textContent: error ? `Search failed: ${error}` : "None found in range" }));
      }
      for (const r of list) {
        const dot = el("span", { className: "dot" });
        dot.style.background = r.color;
        const label = el("span", { className: "p-name" }, dot, r.name);
        const item = el("li", {}, label);
        if (cat.ratings) item.append(SchoolRatings.chip(r.rating));
        item.append(el("span", { className: "p-dist", textContent: formatDist(r.dist) }));
        item.addEventListener("click", () => { state.map.panTo(r.pos); r.marker.openPopup(); });
        places.append(item);
      }
      li.append(places);
    }
    ul.append(li);
  }

  // Keep the "pin a missing place" category picker in step with the list.
  const select = $("place-cat");
  const chosen = select.value;
  select.replaceChildren(...state.categories.map((c) => el("option", { value: c.id, textContent: `${c.icon} ${c.label}` })));
  if (state.categories.some((c) => c.id === chosen)) select.value = chosen;
}

function toggleCategory(cat, enabled) {
  cat.enabled = enabled;
  saveCategories();
  const list = state.results[cat.id];
  if (list && !state.errors[cat.id]) {
    list.forEach((r) => r.marker.show(enabled));
    const route = state.routes[cat.id];
    if (route) route.line.show(enabled);
  } else if (enabled && state.home) fetchCategory(cat);
  renderCategories();
}

function removeCategory(cat) {
  clearResults(cat.id);
  state.categories = state.categories.filter((c) => c !== cat);
  saveCategories();
  renderCategories();
}

function addCategory(icon, label, query, preset = null) {
  const cat = {
    id: `custom-${Date.now()}`,
    label, icon,
    color: distinctColor(state.categories.map((c) => c.color)),
    enabled: true,
  };
  // A preset brings its own recipe; anything else is a free-text search.
  if (preset && !query) Object.assign(cat, { search: preset.search, extra: preset.extra, exclude: preset.exclude });
  else cat.query = query || label;
  state.categories.push(cat);
  state.open[cat.id] = true;
  saveCategories();
  renderCategories();
  if (state.home) fetchCategory(cat);
}

// ---------- pinning places the map data is missing ----------

async function addMyPlace(name, address, catId) {
  const note = $("place-note");
  note.textContent = "Looking up that address…";
  note.classList.remove("error");
  try {
    const hit = await geocode(address);
    if (!hit) { note.textContent = "Couldn't find that address."; note.classList.add("error"); return false; }
    state.myPlaces.push({ id: `mine-${Date.now()}`, name, address, lat: hit.lat, lng: hit.lng, catId });
    store.set("myplaces", state.myPlaces);
    note.textContent = `Pinned ${name}.`;
    const cat = state.categories.find((c) => c.id === catId);
    if (cat && state.home) { state.open[cat.id] = true; fetchCategory(cat); }
    return true;
  } catch (err) {
    note.textContent = `Lookup failed: ${err.message}`;
    note.classList.add("error");
    return false;
  }
}

function removeMyPlace(id, cat) {
  state.myPlaces = state.myPlaces.filter((p) => p.id !== id);
  store.set("myplaces", state.myPlaces);
  state.map.closePopup();
  if (state.home) fetchCategory(cat);
}

// ---------- events ----------

$("address-form").addEventListener("submit", (e) => { e.preventDefault(); searchAddress(); });

// ---------- category suggestions ----------

let presetMatches = [], activePreset = -1;
const presetByLabel = (text) => CATEGORY_PRESETS.find((p) => p.label.toLowerCase() === text.trim().toLowerCase());

function renderPresets() {
  const ul = $("preset-list");
  ul.replaceChildren(...presetMatches.map((p, i) => {
    const li = el("li", { className: i === activePreset ? "active" : "", textContent: `${p.icon}  ${p.label}` });
    li.addEventListener("mousedown", (e) => { e.preventDefault(); pickPreset(p); });
    return li;
  }));
  ul.hidden = presetMatches.length === 0;
}

function updatePresets() {
  const text = $("add-label").value.trim().toLowerCase();
  const have = new Set(state.categories.map((c) => c.label.toLowerCase()));
  const pool = CATEGORY_PRESETS.filter((p) => !have.has(p.label.toLowerCase()));
  // Names starting with what was typed first, then names containing it.
  presetMatches = [
    ...pool.filter((p) => p.label.toLowerCase().startsWith(text)),
    ...pool.filter((p) => text && !p.label.toLowerCase().startsWith(text) && p.label.toLowerCase().includes(text)),
  ].slice(0, 8);
  activePreset = -1;
  renderPresets();
}

function hidePresets() { presetMatches = []; renderPresets(); }

function pickPreset(p) {
  $("add-label").value = p.label;
  $("add-icon").value = p.icon;
  hidePresets();
}

$("add-label").addEventListener("input", updatePresets);
$("add-label").addEventListener("focus", updatePresets);
$("add-label").addEventListener("blur", hidePresets);
$("add-label").addEventListener("keydown", (e) => {
  if (!presetMatches.length) return;
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    activePreset = (activePreset + (e.key === "ArrowDown" ? 1 : -1) + presetMatches.length) % presetMatches.length;
    renderPresets();
  } else if (e.key === "Enter" && activePreset >= 0) {
    e.preventDefault();
    pickPreset(presetMatches[activePreset]);
  } else if (e.key === "Escape") {
    hidePresets();
  }
});

$("add-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const label = $("add-label").value.trim();
  if (!label) return;
  const preset = presetByLabel(label);
  addCategory($("add-icon").value.trim() || (preset ? preset.icon : "📍"), label, $("add-query").value.trim(), preset);
  e.target.reset();
  hidePresets();
});

$("place-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("place-name").value.trim(), address = $("place-address").value.trim();
  if (!name || !address) return;
  if (await addMyPlace(name, address, $("place-cat").value)) { $("place-name").value = ""; $("place-address").value = ""; }
});

$("reset-list").addEventListener("click", () => {
  clearResults();
  state.categories = DEFAULT_CATEGORIES.map((c) => ({ ...c, enabled: true }));
  saveCategories();
  renderCategories();
  if (state.home) refreshAll();
});

$("history-more").addEventListener("click", () => { historyExpanded = !historyExpanded; renderHistory(); });

for (const id of ["radius", "unit"]) {
  $(id).addEventListener("change", () => {
    store.set(id, $(id).value);
    if (state.home) { drawHome(); refreshAll(); }
  });
}

async function init() {
  $("address").value = store.get("address", "");
  showAddressClear();
  $("radius").value = store.get("radius", "5");
  $("unit").value = store.get("unit", "km");
  renderCategories();
  renderSources();
  // Ask the server which optional keys are set up. A plain static server has no
  // such endpoint, and then the app uses OpenStreetMap for both places and the map.
  let config = {};
  try {
    const res = await fetch("/api/sources");
    if (res.ok) config = await res.json();
  } catch { /* OpenStreetMap only */ }
  state.sources = { google: Boolean(config.google), foursquare: Boolean(config.foursquare) };
  state.map = await MapKit.create($("map"), config.mapsKey);
  renderSources();
  const home = store.get("home", null);
  // Addresses searched before this history existed still get an entry.
  if (home && !state.history.length) state.history = [{ label: home.address, home, at: Date.now() }];
  if ($("address").value && home) { state.home = home; drawHome(); refreshAll(); }
  renderHistory();
}

init();
