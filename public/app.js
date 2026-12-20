// House Hunt — shows what's near a house address in Canada and the US.
// Places come from open data built into static files (places.js, tools/build_places.py),
// so a search calls no place API. The Worker (worker/index.js) handles the few live
// lookups: address suggestions, finding the address, and drive times.
// Categories and their rules are in categories.js.

// Colours for categories you add yourself come from the fixed set in categories.js:
// the first colour of the fixed set that no category uses yet (after all 20, start over).
function nextColor(inUse) {
  return CATEGORY_COLORS.find((c) => !inUse.includes(c)) || CATEGORY_COLORS[inUse.length % CATEGORY_COLORS.length];
}
const $ = (id) => document.getElementById(id);

const store = {
  get(key, fallback) {
    try { const v = localStorage.getItem("hh." + key); return v === null ? fallback : JSON.parse(v); }
    catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem("hh." + key, JSON.stringify(value)); } catch { /* storage full or unavailable */ }
    if (store.onChange) store.onChange(key);
  },
};

const state = {
  categories: store.get("categories.v4", null) || DEFAULT_CATEGORIES.map((c) => ({ ...c, enabled: true })),
  myPlaces: store.get("myplaces", []),   // places you pinned yourself: { id, name, address, lat, lng, catId }
  results: {},   // category id -> [{ name, address, pos, dist, marker, color }]
  zones: null,   // schools this house is zoned for (SchoolZones.lookup), or null
  errors: {},    // category id -> message
  history: store.get("history", []),
  shown: {},     // category id -> how many places its list shows (the rest behind "Show more")   // addresses searched before: { label, home, at }
  sources: {},   // optional keyed sources that are set up: { google: true }
  googleDone: {},    // category id -> true once topped up from Google for this house
  loading: new Set(),  // category ids still being searched
  routes: {},    // category id -> { line, place } driving route to the closest place
  pickedRoute: null,   // route line for a place you clicked
  bubbles: new Map(),   // "category:members" -> map bubble standing for several pins of one category
  focus: null,   // a place picked from a list: always shown as its own pin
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
  // The GO train category became the wider transit category.
  const go = state.categories.find((c) => c.id === "go-train");
  if (go) {
    state.categories = state.categories.map((c) => (c.id === "go-train" ? { ...DEFAULT_CATEGORIES.find((x) => x.id === "transit"), enabled: go.enabled } : c));
  }
  state.categories = state.categories.map((c) => {
    const d = DEFAULT_CATEGORIES.find((x) => x.id === c.id);
    if (d) return { ...d, enabled: c.enabled };
    // Ready-made categories follow the preset's current recipe too (a chain's store list,
    // OpenStreetMap places), keeping their own name, icon, colour and on/off state.
    const current = CATEGORY_PRESETS.find((p) => p.label.toLowerCase() === String(c.label).toLowerCase());
    if (current && !c.query) {
      const { match, exclude, chains, osm, osmWithin, osmName, osmOnly, mergeNear, mergeShort, listOnly, nameNeeds, mergeLevels, mergeWords, source, minRadius, osmPins, nearestWithin, ...rest } = c;
      return { ...rest, ...recipeOf(current) };
    }
    if (c.match || c.query) return c;
    // Categories added before the switch to open data carried OpenStreetMap search
    // steps; give them the matching ready-made rules, or a word search on the name.
    const preset = CATEGORY_PRESETS.find((p) => p.label.toLowerCase() === String(c.label).toLowerCase());
    const { search, extra, fsq, google, ...rest } = c;
    return preset ? { ...rest, match: preset.match, exclude: preset.exclude } : { ...rest, query: c.label };
  });
  // One of each: a deploy mid-load, or two devices meeting in one account, could leave a name twice.
  state.categories = oneOfEach(state.categories);
  const seen = store.get("defaultsSeen", null) || ["schools", "walmart", "community", "plazas", "malls", "indian-grocery", "temple"];
  for (const d of DEFAULT_CATEGORIES) {
    // Skip one you already added yourself under the same name (Library was a ready-made category first).
    const have = state.categories.some((c) => c.id === d.id || String(c.label).toLowerCase() === d.label.toLowerCase());
    if (!seen.includes(d.id) && !have) state.categories.push({ ...d, enabled: true });
  }
  store.set("defaultsSeen", DEFAULT_CATEGORIES.map((d) => d.id));
  // Categories you added take the next free colours of the fixed set, in the order you added them.
  const used = state.categories.filter((c) => DEFAULT_CATEGORIES.some((d) => d.id === c.id)).map((c) => c.color);
  for (const c of state.categories) {
    if (DEFAULT_CATEGORIES.some((d) => d.id === c.id)) continue;
    c.color = nextColor(used);
    used.push(c.color);
  }
  saveCategories();
})();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- data sources ----------

// The few live lookups go through the Worker (worker/index.js), which adds the keys,
// caches what may be cached, and limits how fast any one visitor can call.
async function api(path, params, headers = {}) {
  let res;
  try {
    res = await fetch(`/api/${path}?${new URLSearchParams(params)}`, { headers });
  } catch {
    throw new Error("couldn't reach House Hunt. Check your internet connection and try again.");
  }
  let body = null;
  try { body = await res.json(); } catch { /* not JSON */ }
  if (res.status === 401 && body && body.signin) {
    const err = new Error(body.error);
    err.signin = true;
    throw err;
  }
  if (!res.ok) {
    // The Worker's own answers (limits, caps, switched-off services) are written for
    // people; an outside service's failure is passed through raw, so say it plainly.
    const own = [400, 403, 429, 503].includes(res.status) && body && body.error;
    console.error(`/api/${path} returned ${res.status}`, body);
    const err = new Error(own || "the lookup service didn't answer. Try again in a minute.");
    err.status = res.status;
    err.retryAfter = Number(res.headers.get("Retry-After")) || 0;
    throw err;
  }
  return body;
}

// The fields that say which places a category picks, copied from a ready-made one.
function recipeOf(p) {
  const out = {};
  for (const k of ["match", "exclude", "chains", "osm", "osmWithin", "osmName", "osmOnly", "mergeNear", "mergeShort", "listOnly", "nameNeeds", "mergeLevels", "mergeWords", "source", "minRadius", "osmPins", "nearestWithin"]) if (p[k] !== undefined) out[k] = p[k];
  return out;
}

// Drive lookups share a per-minute limit, so a few quick searches in a row can hit it.
// Rather than leave the lists without drive times, wait as the Worker asks and try again.
const ROUTE_RETRIES = 2;
async function apiRetrying(path, params) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await api(path, params);
    } catch (err) {
      if (err.status !== 429 || attempt >= ROUTE_RETRIES) throw err;
      await sleep(Math.min(err.retryAfter || 20, 60) * 1000);
    }
  }
}

async function geocode(address) {
  const { result } = await api("geocode", { q: address });
  return result;   // { lat, lng, address, city } or null
}

// A house search, which counts towards the free searches until the visitor signs in.
async function geocodeHouse(address) {
  let visitor = store.get("visitor", "");
  if (!visitor) { visitor = crypto.randomUUID(); store.set("visitor", visitor); }
  const headers = { "X-Search": "house", "X-Visitor": visitor };
  const token = await Auth.token();
  if (token) headers.Authorization = `Bearer ${token}`;
  const body = await api("geocode", { q: address }, headers);
  if (typeof body.searchesLeft === "number") { state.searchesLeft = body.searchesLeft; renderAccount(); }
  return body.result;
}

async function findPlaces(cat, home, radius) {
  return PlaceData.find(cat, home, radius);
}

const SOURCE_NAMES = { google: "Google", schoollist: "the published school list" };

// Places from Google, on request only (the "More from Google" button), fetched through
// the Worker so the key never reaches the browser. Google's terms forbid storing them.
async function googlePlaces(cat, home, radius) {
  const recipe = cat.google || { phrase: cat.query || cat.label };
  const catRe = recipe.categories ? new RegExp(recipe.categories, "i") : null;
  const nameRe = recipe.name ? new RegExp(recipe.name, "i") : null;
  const notRe = recipe.exclude ? new RegExp(recipe.exclude, "i") : null;
  const { places } = await api("places", { source: "google", q: recipe.phrase, lat: home.lat, lng: home.lng, radius: Math.round(radius) });
  return places
    .filter((p) => (!catRe || (p.categories || []).some((c) => catRe.test(c))) && (!nameRe || nameRe.test(p.name)) && !(notRe && notRe.test(p.name)))
    .map((p) => ({ name: p.name, address: p.address, pos: { lat: p.lat, lng: p.lng }, area: 0, link: p.url, source: "google" }));
}

async function renderSources() {
  const info = await PlaceData.info();
  $("sources").textContent = info
    ? `Place data: Overture Maps (${info.release}), OpenStreetMap, chains' store lists (All The Places), school results, transit agencies. Updated ${info.built}. Drive times assume no traffic.`
    : "Place data is unavailable right now.";
  $("sources").classList.toggle("error", !info);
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

// Driving routes from the house, through the Worker. Several destinations are asked
// for in one request. Times assume free-flowing traffic.
const routeCache = new Map();   // "lat,lng>lat,lng" -> Promise of route
const routeKey = (from, to) => `${from.lat.toFixed(5)},${from.lng.toFixed(5)}>${to.lat.toFixed(5)},${to.lng.toFixed(5)}`;

const MAX_PER_REQUEST = 15;   // the Worker's limit

function drivingRoutes(from, destinations) {
  const unique = new Map();
  destinations.forEach((to) => { if (!routeCache.has(routeKey(from, to))) unique.set(routeKey(from, to), to); });
  const all = [...unique.values()];
  for (let start = 0; start < all.length; start += MAX_PER_REQUEST) {
    const missing = all.slice(start, start + MAX_PER_REQUEST);
    const job = apiRetrying("routes", {
      from: `${from.lat.toFixed(5)},${from.lng.toFixed(5)}`,
      to: missing.map((t) => `${t.lat.toFixed(5)},${t.lng.toFixed(5)}`).join("|"),
    }).then(({ routes }) => routes.map((r) => (r ? { meters: r.meters, seconds: r.seconds, path: r.path } : null)));
    missing.forEach((to, i) => {
      const one = job.then((routes) => { if (!routes[i]) throw new Error("no driving route found"); return routes[i]; });
      one.catch(() => routeCache.delete(routeKey(from, to)));
      routeCache.set(routeKey(from, to), one);
    });
  }
  return destinations.map((to) => routeCache.get(routeKey(from, to)));
}

const drivingRoute = (from, to) => drivingRoutes(from, [to])[0];

// Drive distance and time (no route line) to many places at once, for sorting lists.
const roadCache = new Map();   // same keys as routeCache -> Promise of { meters, seconds } or null
const MAX_PER_TABLE = 99;      // the Worker's limit

function roadDistances(from, destinations) {
  const unique = new Map();
  destinations.forEach((to) => { if (!roadCache.has(routeKey(from, to))) unique.set(routeKey(from, to), to); });
  const all = [...unique.values()];
  for (let start = 0; start < all.length; start += MAX_PER_TABLE) {
    const missing = all.slice(start, start + MAX_PER_TABLE);
    const job = apiRetrying("distances", {
      from: `${from.lat.toFixed(5)},${from.lng.toFixed(5)}`,
      to: missing.map((t) => `${t.lat.toFixed(5)},${t.lng.toFixed(5)}`).join("|"),
    }).then(({ distances }) => distances);
    missing.forEach((to, i) => {
      const one = job.then((d) => d[i] || null);
      one.catch(() => roadCache.delete(routeKey(from, to)));
      roadCache.set(routeKey(from, to), one);
    });
  }
  return destinations.map((to) => roadCache.get(routeKey(from, to)).catch(() => null));
}

// Puts each category's list in order of drive distance. Places the router can't reach,
// or every place if the lookup fails, keep their straight-line order after the rest.
const byRoad = (a, b) => (a.road && b.road ? a.road.meters - b.road.meters : a.road ? -1 : b.road ? 1 : a.dist - b.dist);

async function sortByRoad(cats, home) {
  const places = cats.flatMap((cat) => state.results[cat.id] || []);
  const roads = await Promise.all(roadDistances(home, places.map((r) => r.pos)));
  if (state.home !== home) return;
  places.forEach((r, i) => { r.road = roads[i]; });
  cats.forEach((cat) => state.results[cat.id]?.sort(byRoad));
}

// The distance shown for a place: by road when known, else in a straight line.
const placeDistance = (r) => (r.drive || r.road ? formatDist((r.drive || r.road).meters) : `~${formatDist(r.dist)}`);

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
    const home = await geocodeHouse(address);
    if (!home) { Track.send("search_not_found", { typed: address }); setStatus("Couldn't find that address in Canada or the US. Try adding the city, state or province, or postal code.", true); return; }
    setHome(home, address);
  } catch (err) {
    if (err.signin) { Track.send("search_limit", { typed: address }); state.searchesLeft = 0; renderAccount(); setStatus(err.message, true); openSignIn(address); return; }
    setStatus(`Address lookup failed: ${err.message}`, true);
  }
}

// ---------- signing in ----------

// The Sign in button by the title (your picture once signed in, which opens your
// profile), and under the search box how many free searches are left.
function renderAccount() {
  const box = $("account"), button = $("account-button");
  button.hidden = !Auth.enabled;
  box.hidden = true;
  if (!Auth.enabled) return;
  const user = Auth.user();
  button.classList.toggle("avatar", Boolean(user));
  if (user) {
    const name = user.displayName || user.email || "You";
    button.title = `${name}: your profile`;
    button.setAttribute("aria-label", "Your profile");
    if (user.photoURL) {
      const img = el("img", { src: user.photoURL, alt: "", referrerPolicy: "no-referrer" });
      img.onerror = () => { button.replaceChildren(name[0].toUpperCase()); };
      button.replaceChildren(img);
    } else {
      button.replaceChildren(name[0].toUpperCase());
    }
  } else {
    button.replaceChildren("Sign in");
    button.title = "Sign in with Google or your email";
    button.removeAttribute("aria-label");
    $("profile-menu").hidden = true;
  }
  const left = state.searchesLeft;
  if (!user && typeof left === "number" && left <= 3) {
    box.textContent = left ? `${left} free ${left === 1 ? "search" : "searches"} left. Sign in to keep searching.` : "Free searches used up. Sign in to keep searching.";
    box.hidden = false;
  }
}

// ---------- your profile and saved things ----------

const sync = { uid: null, timer: null, applying: false, lastSaved: null };

async function meApi(method, data) {
  const token = await Auth.token();
  if (!token) throw new Error("you're not signed in");
  const res = await fetch("/api/me", {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: data === undefined ? undefined : JSON.stringify({ data }),
  });
  let body = null;
  try { body = await res.json(); } catch { /* not JSON */ }
  if (!res.ok) throw new Error((body && body.error) || `couldn't reach your account (${res.status})`);
  return body;
}

function localData() {
  const data = {};
  for (const key of AccountSync.KEYS) {
    const value = store.get(key, undefined);
    if (value !== undefined) data[key] = value;
  }
  return data;
}

function saveToAccount() {
  if (!sync.uid) return;
  clearTimeout(sync.timer);
  sync.timer = setTimeout(() => {
    sync.timer = null;
    meApi("PUT", localData()).then(() => { sync.lastSaved = Date.now(); }, (err) => console.error("Saving to your account failed:", err));
  }, 1500);
}
store.onChange = (key) => { if (!sync.applying && AccountSync.KEYS.includes(key)) saveToAccount(); };
// Don't lose a change made just before leaving the page.
document.addEventListener("visibilitychange", () => {
  if (document.hidden && sync.timer) { clearTimeout(sync.timer); sync.timer = null; meApi("PUT", localData()).catch(() => {}); }
});

// Use saved things from the account in this page.
function applyData(data) {
  if (data["categories.v4"]) data = { ...data, "categories.v4": oneOfEach(data["categories.v4"]) };
  sync.applying = true;
  try { for (const [key, value] of Object.entries(data)) store.set(key, value); } finally { sync.applying = false; }
  if (data["categories.v4"]) state.categories = data["categories.v4"];
  if (data.myplaces) state.myPlaces = data.myplaces;
  if (data.history) state.history = data.history;
  if (data.commutes) commutes.list = data.commutes;
  if (data.unit) $("unit").value = data.unit;
  renderCategories();
  renderCommutes();
  renderHistory();
  if (state.home) { drawHome(); refreshAll(); }
  refreshAccountViews();
}

// On signing in: the first time on this browser, combine its things with the
// account's; after that, the account's are the ones to use.
async function linkAccount(user) {
  try {
    const { data } = await meApi("GET");
    const linkedBefore = store.get("accountUid", null) === user.uid;
    if (data) applyData(linkedBefore ? data : AccountSync.merge(data, localData()));
    store.set("accountUid", user.uid);
    sync.uid = user.uid;
    if (!data || !linkedBefore) { await meApi("PUT", localData()); sync.lastSaved = Date.now(); }
  } catch (err) {
    console.error("Loading your account failed:", err);
    setStatus(`Couldn't load your saved things: ${err.message}`, true);
  }
  refreshAccountViews();
}

// After signing in, the search that was refused is run again.
let pendingSearch = null;

function openSignIn(address = null) {
  pendingSearch = address;
  Track.send("signin_open", { reason: address ? "limit" : "button" });
  $("signin-title").textContent = address ? "Sign in to keep searching" : "Sign in to House Hunt";
  $("signin-note").textContent = "";
  $("signin-note").classList.remove("error");
  if (!$("signin").open) $("signin").showModal();
}

function signInNote(text, isError = false) {
  $("signin-note").textContent = text;
  $("signin-note").classList.toggle("error", isError);
}

function onSignInChange(user) {
  renderAccount();
  if (!user) { sync.uid = null; return; }
  linkAccount(user);
  if ($("signin").open) { Track.send("signin_done", { method: user.providerData?.[0]?.providerId || "email" }); $("signin").close(); }
  setStatus("");
  if (pendingSearch && $("address").value.trim() === pendingSearch) searchAddress();
  pendingSearch = null;
}

const signInError = (err) => {
  const code = err && err.code;
  if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") return "";
  if (code === "auth/popup-blocked") return "Your browser blocked the sign-in window. Allow pop-ups for this site, or use the email link.";
  if (code === "auth/invalid-email") return "That email address doesn't look right.";
  return `Sign-in didn't work: ${(err && err.message) || err}`;
};

// The country / province of the current house, which decides the categories shown.
const hereRegion = () => (state.home ? regionOf(state.home.address) : null);

function setHome(home, typed, via = "search") {
  Track.send("house", { via, address: home.address, city: home.city || cityFromLabel(home.address) || "", typed: typed || "" });
  state.home = home;
  store.set("address", typed);
  store.set("home", home);
  history.replaceState(null, "", houseLink(home, typed));
  rememberAddress(home, typed);
  renderHouseCard();
  drawHome();
  refreshAll();
  Sheet.set("half");
}

// The short name of a house for the search box and lists: your name for it, or its street.
function shortLabel(label, name) {
  return name || streetFromLabel(label || "");
}

// Under the search box: the house (name, full address, search area, Share), or a
// welcome with example places when there is none yet.
function renderHouseCard() {
  const home = state.home;
  $("welcome").hidden = Boolean(home);
  $("house-card").hidden = !home;
  $("list-title").textContent = home ? "Nearby" : "What to look for";
  if (!home) return;
  const saved = state.history.find((h) => h.home.lat === home.lat && h.home.lng === home.lng);
  const label = home.address || $("address").value;
  $("hc-name").textContent = shortLabel(label, saved && saved.name);
  $("hc-address").textContent = saved && saved.name ? label : label.split(",").slice(1).join(",").trim() || label;
  $("hc-address").title = label;
}

// Example places for a first visit. They open straight away, without an address
// lookup, so they don't use up a free search.
const EXAMPLES = [
  { name: "Union Station, Toronto", home: { lat: 43.6453, lng: -79.3806, address: "Union Station, 65 Front Street West, Toronto, Ontario, M5J 1E6, Canada", city: "Toronto" } },
  { name: "Granville Island, Vancouver", home: { lat: 49.2712, lng: -123.134, address: "Granville Island, Vancouver, British Columbia, V6H 3S3, Canada", city: "Vancouver" } },
  { name: "Brooklyn Heights, New York", home: { lat: 40.6959, lng: -73.9956, address: "Brooklyn Heights, Brooklyn, New York, 11201, United States", city: "New York" } },
];
for (const ex of EXAMPLES) {
  const b = el("button", { type: "button", className: "example", textContent: ex.name });
  b.addEventListener("click", () => { $("address").value = ex.name; showAddressClear(); setHome({ ...ex.home }, ex.name, "example"); });
  $("examples").append(b);
}

// ---------- address history ----------

const MAX_HISTORY = 500;      // every house you've searched (named ones are never dropped)
const HISTORY_EXPANDED = 15;  // shown in the sidebar after "more"; the rest are under "See all"

function rememberAddress(home, typed) {
  const same = (h) => Math.abs(h.home.lat - home.lat) < 1e-5 && Math.abs(h.home.lng - home.lng) < 1e-5;
  const old = state.history.find(same);
  const list = [{ ...(old || {}), label: home.address || typed, home, at: Date.now() }, ...state.history.filter((h) => !same(h))];
  let unnamed = MAX_HISTORY - list.filter((h) => h.name).length;
  state.history = list.filter((h) => h.name || unnamed-- > 0);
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

// Recent houses appear in the search box's dropdown when it is empty (see showRecent);
// all of them are in the account window.
function renderHistory() {
  if (document.activeElement === $("address") && $("address").value.trim().length < 3) showRecent();
  renderHouseCard();
  if (typeof refreshAccountViews === "function") refreshAccountViews();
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

const COVERAGE_NOTE = "House Hunt covers Canada and the United States, and this address is outside that area, so there are no places to show.";

// "Zoned for" lines under Schools: each zoned school with its rating, then where the
// boundaries come from and how old they are.
// The pin on the map for a zoned school, if it is in the list.
const zoneOnMap = (z, list) => list.find((r) => r.rating && r.rating.officialName === z.name)
  || list.find((r) => z.lat != null && Math.abs(r.pos.lat - z.lat) < 0.002 && Math.abs(r.pos.lng - z.lng) < 0.002 && r.name.split(" ")[0] === z.name.split(" ")[0]);

function zoneLines(zones, list) {
  const box = el("div", { className: "zones" });
  for (const z of zones) {
    const onMap = zoneOnMap(z, list);
    const away = onMap ? placeDistance(onMap)
      : z.lat != null ? `~${(haversine(state.home, { lat: z.lat, lng: z.lng }) / 1000).toFixed(1)} km` : "";
    const line = el("div", { className: "closest zone", title: z.lat != null ? "Show on map" : "" },
      el("span", { className: "closest-name", textContent: `Zoned for: ${z.name}` }),
      el("span", { className: "closest-drive" },
        z.rating && z.rating.score != null ? SchoolRatings.chip(z.rating) : "no published results ·",
        ` ${z.level.toLowerCase()}${z.grades ? ` (${z.grades})` : ""}${away ? ` · ${away} away` : ""}`));
    if (onMap) line.addEventListener("click", () => showPlace(onMap));
    else if (z.lat != null) line.addEventListener("click", () => state.map.panTo({ lat: z.lat, lng: z.lng }));
    box.append(line);
  }
  const sources = [...new Set(zones.map((z) => z.source))];
  for (const src of sources) {
    box.append(el("div", { className: "zone-note", textContent: `Boundaries: ${src.label || "school zones"}, ${src.year || ""}. ${src.note || ""}` }));
  }
  return box;
}

async function refreshAll() {
  if (!state.home) return;
  const home = state.home;
  if (commutes.line) { commutes.line.remove(); commutes.line = null; commutes.shown = null; }
  loadCommutes(home);
  state.zones = null;
  state.focus = null;
  SchoolZones.lookup(home).then((zones) => {
    if (state.home === home) { state.zones = zones; renderCategories(); scheduleLayout(); }
  });
  clearResults();
  renderCategories();
  if (await PlaceData.covers(home) === false) {
    if (state.home === home) setStatus(COVERAGE_NOTE, true);
    return;
  }
  const enabled = state.categories.filter((c) => c.enabled && appliesHere(c, hereRegion()));
  let done = 0;
  const progress = () => setStatus(`Searching… ${done} of ${enabled.length} categories done.`);
  progress();
  await Promise.all(enabled.map(async (cat) => {
    await fetchCategory(cat, { route: false });
    done++;
    if (state.home === home) progress();
  }));
  if (state.home !== home) return;
  const found = enabled.filter((c) => state.results[c.id]?.length);
  setStatus("Working out drive distances…");
  await sortByRoad(found, home);
  if (state.home !== home) return;
  renderCategories();
  // One request for the drive to the closest place in every category.
  drawClosestRoutes(found, home);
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
    delete state.googleDone[key];
  }
  if (state.pickedRoute && !id) { state.pickedRoute.remove(); state.pickedRoute = null; }
  scheduleLayout();
}

// ---------- pins and bubbles ----------
// Zoomed out, pins of one category that would overlap become one bubble with the
// count ("🏫 12"); zooming in splits them. Categories never mix. The closest place in
// each category (with its route), the best-rated and zoned-for schools, and a place
// picked from a list always stay as their own pins.

const GROUP_PX = 60;          // pins closer than this on screen join a bubble (about a bubble's width)
const GROUP_UNTIL_ZOOM = 17;  // from this zoom on, every pin is shown
const SHORT_LABELS_BELOW = 13; // zoomed further out, drive labels shrink to the icon
let compactLabels = false;
let layoutFrame = 0;

function scheduleLayout() {
  if (!state.map || layoutFrame) return;
  // A short timer rather than an animation frame, which background tabs never get.
  layoutFrame = setTimeout(() => { layoutFrame = 0; layoutPins(); }, 16);
}

function keptPins() {
  const keep = new Set(Object.values(state.routes).map((x) => x.place));
  if (state.focus) keep.add(state.focus);
  for (const cat of state.categories) {
    const list = cat.ratings && state.results[cat.id];
    if (!list) continue;
    const best = list.filter((r) => r.rating && r.rating.score != null).sort((a, b) => b.rating.score - a.rating.score || a.dist - b.dist)[0];
    if (best) keep.add(best);
    for (const z of state.zones || []) { const r = zoneOnMap(z, list); if (r) keep.add(r); }
  }
  return keep;
}

function setShown(r, on, instant = false) {
  if (r.shown === on) return;
  r.shown = on;
  r.marker.show(on, instant);
}

// A bubble is kept as long as it stands for the same pins, so zooming only touches
// what changes: new pins and bubbles fade in, ones no longer needed fade out.
const groupKey = (cat, group) => `${cat.id}:${group.map((r) => `${r.pos.lat},${r.pos.lng}`).sort().join("|")}`;

function layoutPins() {
  const zoom = state.map.zoom();
  const keep = keptPins();
  const before = state.bubbles;                 // key -> { key, b, pos, items }
  const next = new Map(), solo = [], hidden = [];
  const bubbleCats = new Map();

  for (const cat of state.categories) {
    const list = state.results[cat.id];
    if (!list) continue;
    if (!cat.enabled) { hidden.push(...list); continue; }
    const loose = [];
    for (const r of list) {
      const p = zoom < GROUP_UNTIL_ZOOM && !keep.has(r) ? state.map.toPixel(r.pos) : null;
      if (p) loose.push({ x: p.x, y: p.y, item: r });
      else solo.push(r);
    }
    for (const group of PinGroups.group(loose, GROUP_PX)) {
      if (group.length === 1) { solo.push(group[0]); continue; }
      const key = groupKey(cat, group);
      const pos = { lat: group.reduce((n, r) => n + r.pos.lat, 0) / group.length, lng: group.reduce((n, r) => n + r.pos.lng, 0) / group.length };
      const prev = before.get(key);   // same places (by position): keep the bubble, with today's list
      next.set(key, prev ? { ...prev, items: group } : { key, b: null, pos, items: group });
      bubbleCats.set(key, cat);
    }
  }

  hidden.forEach((r) => setShown(r, false));
  solo.forEach((r) => setShown(r, true));

  for (const [key, e] of next) {
    e.items.forEach((r) => setShown(r, false));
    if (e.b) { e.b.show(true); continue; }
    const cat = bubbleCats.get(key), group = e.items;
    e.b = state.map.bubble({
      pos: e.pos, icon: cat.icon, color: cat.color, count: group.length,
      title: `${group.length} ${cat.label.toLowerCase()}: ${PinGroups.names(group)}. Click to zoom in.`,
      onClick: () => state.map.zoomIn(group.map((r) => r.pos)),
    });
    e.b.show(true);
  }
  for (const e of before.values()) if (!next.has(e.key)) e.b.show(false);
  state.bubbles = next;

  const short = zoom < SHORT_LABELS_BELOW;
  if (short !== compactLabels) {
    compactLabels = short;
    for (const { place } of Object.values(state.routes)) if (place.label) place.marker.setLabel(short ? place.label.short : place.label.full);
  }
  layoutLanes(zoom);
}

// Drives to the closest places that share a road are drawn side by side, each in its
// own lane, rather than on top of each other (see lanes.js). Only routes on show take a
// lane, so ticking a category off closes its gap. Lanes are a fixed width on screen, so
// they're worked out again on zoom.
const LANE_PX = 6;   // a 5 px line and a hair of map between neighbours
// Further out a whole drive is a few pixels long, so lanes would fling lines kilometres
// off their roads. The map also passes through the world view on its way to a house,
// and routes can arrive before it gets there.
const LANES_FROM_ZOOM = 10;
let lanes = { lines: [], shared: null, zoom: null };

function layoutLanes(zoom) {
  const lines = state.categories.filter((c) => c.enabled && state.routes[c.id]).map((c) => state.routes[c.id].line);
  const same = lines.length === lanes.lines.length && lines.every((l, i) => l === lanes.lines[i]);
  if (same && zoom === lanes.zoom) return;
  if (!same) lanes = { lines, shared: RouteLanes.share(lines.map((l) => l.path)), zoom: null };
  lanes.zoom = zoom;
  lines.forEach((l, i) => l.setPath(zoom < LANES_FROM_ZOOM ? l.path : RouteLanes.offset(lanes.shared, i, zoom, LANE_PX)));
}

// Show a place picked from a list: keep it as its own pin, zoom in enough to see it.
function showPlace(r) {
  Track.send("place_open", { name: r.name || "", kind: r.kind || r.type || "" });
  Sheet.set("peek");
  state.focus = r;
  state.map.zoomTo(r.pos, 15);
  layoutPins();
  r.marker.openPopup();
}

// How far a category with nothing inside the circle looks for the nearest one.
const NEAREST_WITHIN = 25000;

async function fetchCategory(cat, { route = true } = {}) {
  const home = state.home, chosenRadius = radiusMeters();
  const inCircle = Math.max(chosenRadius, cat.minRadius || 0);
  let radius = inCircle;
  const excludeRe = cat.exclude ? new RegExp(cat.exclude, "i") : null;
  // Places you pinned yourself.
  const mine = state.myPlaces.filter((p) => p.catId === cat.id)
    .map((p) => ({ name: p.name, address: p.address, pos: { lat: p.lat, lng: p.lng }, area: 0, myId: p.id }));
  let found = [];
  let error = null;
  state.loading.add(cat.id);
  renderCategories();
  try {
    found = await findPlaces(cat, home, radius);
    // Nothing of the kind inside the circle: look farther out, a step at a time, so the list
    // names the nearest one instead of showing 0 (a Walmart 2.2 km away on a 2 km circle).
    // `nearestWithin` sets how far for a category; NEAREST_WITHIN otherwise.
    const inside = (p) => haversine(home, p.pos) <= inCircle && (p.myId || !(excludeRe && excludeRe.test(p.name)));
    for (const step of [10000, cat.nearestWithin || NEAREST_WITHIN]) {
      if ([...mine, ...found].some(inside) || step <= radius) continue;
      radius = step;
      found = await findPlaces(cat, home, radius);
      if (found.some((p) => haversine(home, p.pos) <= radius)) break;
    }
  } catch (err) {
    console.error(`Search failed for ${cat.label}`, err);
    error = err.message;
  }
  state.loading.delete(cat.id);

  // The house or radius may have changed while this request was in flight.
  if (state.home !== home || radiusMeters() !== chosenRadius) return;

  // Your own pins come first so they win over duplicates.
  const seen = new Set();
  const list = [];
  for (const p of [...mine, ...found]) {
    if (excludeRe && !p.myId && excludeRe.test(p.name)) continue;
    const dist = haversine(home, p.pos);
    if (dist > radius) continue;
    // The same place is often mapped twice (a point and a building outline).
    const keys = [p.name && `${p.name.toLowerCase()}|${p.pos.lat.toFixed(3)}|${p.pos.lng.toFixed(3)}`].filter(Boolean);
    if (keys.some((k) => seen.has(k))) continue;
    // The same store usually comes back from OpenStreetMap, Google and Foursquare.
    // The map data also often has one place twice under the same name (a point and a
    // building outline a little apart), which the key check above misses.
    // Kept tight between two map-data entries so two branches of a chain stay separate.
    if (list.some((kept) => samePlace(kept, p, p.source || kept.source ? 600 : 250))) continue;
    keys.forEach((k) => seen.add(k));
    const size = cat.sizeSplit ? (p.area >= cat.sizeSplit.area ? cat.sizeSplit.big : cat.sizeSplit.small)
      : cat.kindSplit ? cat.kindSplit[p.kind] || null : null;
    let name = p.name || cat.fallbackName || cat.label;
    if (cat.suffix && p.name && !new RegExp(`\\b${cat.suffix.trim()}\\b`).test(name)) name += cat.suffix;
    list.push({ ...p, name, dist, color: size ? size.color : cat.color, sizeLabel: size ? size.label : "" });
  }
  list.sort((a, b) => a.dist - b.dist);
  let rated = list;
  if (cat.ratings) {
    // Schools the province lists but the map data lacks are added in the same shape.
    const makePlace = (p) => ({ address: "", area: 0, color: cat.color, sizeLabel: "", source: "schoollist", ...p });
    rated = await SchoolRatings.rate(list, home, radius, makePlace);
    if (state.home !== home || radiusMeters() !== chosenRadius) return;
  }
  // After the ratings, which add schools of their own that may be inside the circle.
  if (radius > inCircle) rated = PlaceData.insideOrNearest(rated, inCircle);

  clearResults(cat.id);
  if (error) state.errors[cat.id] = error;
  state.results[cat.id] = rated.map((r) => {
    r.marker = state.map.marker({
      pos: r.pos, icon: cat.icon, color: r.color, title: r.name,
      popup: () => infoContent(cat, r),
      onOpen: () => showPickedRoute(cat, r),
    });
    return r;
  });
  scheduleLayout();
  renderCategories();
  if (route && rated.length) {
    await sortByRoad([cat], home);
    if (state.home !== home) return;
    renderCategories();
    drawClosestRoutes([cat], home);
  }
}

// Line along the roads from the house to the closest place in each category,
// labelled with the driving distance and time. That's the first in the list, which is
// sorted by drive; if road distances couldn't be had, the nearest few as the crow flies
// are compared by road instead.
const ROAD_CANDIDATES = 3;

async function drawClosestRoutes(cats, home) {
  const targets = cats.map((cat) => {
    const list = state.results[cat.id];
    // Lists are in drive order once road distances are in; otherwise compare the nearest few.
    return { cat, list, options: list[0].road ? [list[0]] : list.slice(0, ROAD_CANDIDATES) };
  });
  const jobs = drivingRoutes(home, targets.flatMap((t) => t.options.map((r) => r.pos)));
  let next = 0;
  await Promise.all(targets.map(async ({ cat, list, options }) => {
    const mine = jobs.slice(next, next += options.length);
    const drives = await Promise.all(mine.map((job) => job.catch(() => null)));
    options.forEach((r, i) => { if (drives[i]) r.drive = drives[i]; });
    const reachable = options.filter((r, i) => drives[i]);
    if (!reachable.length) { console.warn(`No driving route for ${cat.label}`); return; }
    const r = reachable.reduce((best, x) => (x.drive.meters < best.drive.meters ? x : best));
    // Results may have been replaced while the route was loading.
    if (state.home !== home || state.results[cat.id] !== list) return;
    if (state.routes[cat.id]) state.routes[cat.id].line.remove();
    const line = routeLine(home, r, { color: cat.color, weight: 5, opacity: 0.85, onClick: () => r.marker.openPopup() });
    // The label sits on the destination pin, so labels for different categories don't pile up.
    r.label = { full: `${cat.icon} ${formatDrive(r.drive)}`, short: cat.icon };
    r.marker.setLabel(compactLabels ? r.label.short : r.label.full);
    state.routes[cat.id] = { line, place: r };
    line.show(cat.enabled);
  }));
  scheduleLayout();
  renderCategories();
}

// A drive drawn on the map. Routes start and end on the nearest road, so dotted
// stubs join the house and the place to the road when they're more than a few
// metres off it.
function routeLine(home, r, { color, weight, opacity, dashed = false, onClick }) {
  const path = r.drive.path;
  const main = state.map.line(path, { color, weight, opacity, dashed, onClick });
  const parts = [main];
  const start = { lat: path[0][0], lng: path[0][1] }, end = { lat: path[path.length - 1][0], lng: path[path.length - 1][1] };
  const homeStub = haversine(home, start) > 15 && state.map.line([[home.lat, home.lng], path[0]], { color, weight: 3, opacity, dashed: true });
  const placeStub = haversine(r.pos, end) > 15 && state.map.line([path[path.length - 1], [r.pos.lat, r.pos.lng]], { color, weight: 3, opacity, dashed: true });
  if (homeStub) parts.push(homeStub);
  if (placeStub) parts.push(placeStub);
  return {
    path,
    show: (on) => parts.forEach((p) => p.show(on)),
    fit: () => main.fit(),
    remove: () => parts.forEach((p) => p.remove()),
    // The same drive moved onto its own lane (see layoutLanes); the stubs follow its ends.
    setPath(p) {
      main.setPath(p);
      if (homeStub) homeStub.setPath([[home.lat, home.lng], p[0]]);
      if (placeStub) placeStub.setPath([p[p.length - 1], [r.pos.lat, r.pos.lng]]);
    },
  };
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
  state.pickedRoute = routeLine(home, r, { color: r.color, weight: 4, opacity: 0.9, dashed: true });
  state.pickedRoute.show(true);
}

// Adds Google's places for one category, on request. Duplicates of places already
// listed are dropped; the rest are marked "via Google".
async function topUpFromGoogle(cat, button) {
  Track.send("google_topup", { category: cat.label });
  const home = state.home, radius = Math.max(radiusMeters(), cat.minRadius || 0);
  button.disabled = true;
  button.textContent = "Searching Google…";
  try {
    const extra = await googlePlaces(cat, home, radius);
    if (state.home !== home) return;
    const list = state.results[cat.id] || [];
    let added = 0;
    for (const p of extra) {
      const dist = haversine(home, p.pos);
      if (dist > radius || list.some((kept) => samePlace(kept, p))) continue;
      const r = { ...p, dist, color: cat.color, sizeLabel: "" };
      r.marker = state.map.marker({ pos: r.pos, icon: cat.icon, color: r.color, title: r.name, popup: () => infoContent(cat, r), onOpen: () => showPickedRoute(cat, r) });
      list.push(r);
      added++;
    }
    state.results[cat.id] = list;
    scheduleLayout();
    await sortByRoad([cat], home);
    state.googleDone[cat.id] = `Google added ${added} more`;
  } catch (err) {
    state.googleDone[cat.id] = `Google search failed: ${err.message}`;
  }
  renderCategories();
}

function infoContent(cat, r) {
  const dirUrl = `https://www.google.com/maps/dir/?api=1&origin=${state.home.lat},${state.home.lng}&destination=${r.pos.lat},${r.pos.lng}`;
  const kind = r.sizeLabel ? `${cat.label} (${r.sizeLabel})` : cat.label;
  const links = el("div", {}, el("a", { href: dirUrl, target: "_blank", rel: "noopener", textContent: "Directions" }));
  // Google's own link for its places; for the rest, a Google Maps search for the name there.
  const details = r.link || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${r.name.replace(/^Plaza with /, "")} ${r.pos.lat},${r.pos.lng}`)}`;
  links.append(el("a", { href: details, target: "_blank", rel: "noopener", textContent: "Details" }));
  if (r.myId) {
    const remove = el("a", { href: "#", textContent: "Remove my pin" });
    remove.addEventListener("click", (e) => { e.preventDefault(); removeMyPlace(r.myId, cat); });
    links.append(remove);
  }
  const box = el("div", { className: "info" },
    el("b", { textContent: r.name }),
    el("div", { className: "meta", textContent: `${cat.icon} ${kind}${r.myId ? " · added by you" : ""}${r.source ? ` · via ${SOURCE_NAMES[r.source]}` : ""}` }),
    el("div", { className: "drive", textContent: r.drive || r.road ? `🚗 ${formatDrive(r.drive || r.road)}, no traffic` : `${formatDist(r.dist)} in a straight line` }));
  const road = r.drive || r.road;
  if (cat.source === "transit" && road && road.meters <= 2500) {
    box.append(el("div", { className: "drive", textContent: `🚶 about ${Math.max(1, Math.round(road.meters / 80))} min walk` }));
  }
  if (r.lines) box.append(el("div", { textContent: r.lines }));
  if (r.agencies) box.append(el("div", { className: "meta", textContent: r.agencies }));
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

// Fallback for address suggestions: Photon straight from the browser, limited to
// Canada and the US like the Worker's version.
async function photonDirect(text) {
  const params = new URLSearchParams({ q: text, limit: "10", lang: "en", bbox: "-170,18,-52,72" });
  if (state.home) { params.set("lat", state.home.lat.toFixed(3)); params.set("lon", state.home.lng.toFixed(3)); }
  const res = await fetch(`https://photon.komoot.io/api/?${params}`);
  if (!res.ok) throw new Error(`suggestions returned ${res.status}`);
  const answer = await res.json();
  return { features: (answer.features || []).filter((f) => ["CA", "US"].includes(String(f.properties?.countrycode || "").toUpperCase())).slice(0, 6) };
}

// Address suggestions for what has been typed so far, nearest the current house first.
async function lookupSuggestions(text) {
  const params = { q: text };
  if (state.home) { params.lat = state.home.lat.toFixed(3); params.lng = state.home.lng.toFixed(3); }
  let json;
  try {
    json = await api("suggest", params);
  } catch {
    // Photon sometimes refuses requests from Cloudflare's network; ask it directly then.
    json = await photonDirect(text);
  }
  const seen = new Set();
  return json.features.map((f) => ({
    label: suggestionLabel(f.properties),
    city: f.properties.city || f.properties.town || f.properties.village || "",
    lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0],
  })).filter((s) => s.label && !seen.has(s.label) && seen.add(s.label));
}

async function fetchSuggestions(text) {
  const seq = ++suggestSeq;
  try {
    const found = await lookupSuggestions(text);
    if (seq !== suggestSeq) return;
    suggestions = found;
    activeSuggestion = -1;
    renderSuggestions();
  } catch { /* autocomplete is optional; typing the full address still works */ }
}

// The same suggestions under another address box (the commute one): picking one
// fills the box and remembers its place, so adding it needs no second lookup.
function addressSuggest(input, list, onPick) {
  let timer = null, seq = 0, items = [], active = -1;
  const draw = () => {
    list.replaceChildren(...items.map((s, i) => {
      const li = el("li", { textContent: s.label, className: i === active ? "active" : "", id: `${list.id}-${i}` });
      li.setAttribute("role", "option");
      li.addEventListener("mousedown", (e) => { e.preventDefault(); pick(s); });
      return li;
    }));
    list.hidden = items.length === 0;
    input.setAttribute("aria-expanded", String(!list.hidden));
  };
  const hide = () => { clearTimeout(timer); seq++; items = []; active = -1; draw(); };
  const pick = (s) => { input.value = s.label; hide(); onPick(s); };
  input.addEventListener("input", () => {
    onPick(null);
    clearTimeout(timer);
    const text = input.value.trim();
    if (text.length < 3) { hide(); return; }
    timer = setTimeout(async () => {
      const mine = ++seq;
      try {
        const found = await lookupSuggestions(text);
        if (mine === seq) { items = found; active = -1; draw(); }
      } catch { /* optional */ }
    }, 250);
  });
  input.addEventListener("keydown", (e) => {
    if (!items.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      active = (active + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      draw();
    } else if (e.key === "Enter" && active >= 0) {
      e.preventDefault();
      pick(items[active]);
    } else if (e.key === "Escape") hide();
  });
  input.addEventListener("blur", hide);
}

function renderSuggestions() {
  const ul = $("suggestions");
  const recent = suggestions.length > 0 && suggestions[0].house;
  const items = suggestions.map((s, i) => {
    const li = el("li", { className: i === activeSuggestion ? "active" : "", id: `sugg-${i}` });
    li.setAttribute("role", "option");
    li.setAttribute("aria-selected", String(i === activeSuggestion));
    if (s.house) {
      li.className += " recent";
      li.append(el("span", { className: "r-icon", textContent: "🕘" }), el("span", { className: "r-name", textContent: shortLabel(s.house.label, s.house.name) }));
      const city = s.house.home.city || cityFromLabel(s.house.label);
      if (city) li.append(el("span", { className: "r-city", textContent: city }));
    } else li.textContent = s.label;
    // mousedown fires before the input loses focus
    li.addEventListener("mousedown", (e) => { e.preventDefault(); pickSuggestion(s); });
    return li;
  });
  if (recent) {
    items.unshift(el("li", { className: "dropdown-head", textContent: "Recent houses" }));
    const all = el("li", { className: "dropdown-foot", textContent: `See all ${state.history.length} ${state.history.length === 1 ? "house" : "houses"}` });
    all.addEventListener("mousedown", (e) => { e.preventDefault(); hideSuggestions(); $("address").blur(); openAccount("houses"); });
    items.push(all);
  }
  ul.replaceChildren(...items);
  ul.hidden = suggestions.length === 0;
  $("address").setAttribute("aria-expanded", String(!ul.hidden));
  if (activeSuggestion >= 0) $("address").setAttribute("aria-activedescendant", `sugg-${activeSuggestion}`);
  else $("address").removeAttribute("aria-activedescendant");
}

// The last few houses, shown when the search box is empty and has focus.
function showRecent() {
  suggestions = state.history.slice(0, 6).map((h) => ({ house: h }));
  activeSuggestion = -1;
  renderSuggestions();
}

function hideSuggestions() {
  clearTimeout(suggestTimer);
  suggestSeq++;
  suggestions = [];
  renderSuggestions();
}

function pickSuggestion(s) {
  Track.send("suggestion_pick", { kind: s.house ? "recent" : "address" });
  hideSuggestions();
  if (s.house) {
    const label = shortLabel(s.house.label, s.house.name);
    $("address").value = label;
    showAddressClear();
    $("address").blur();
    setHome(s.house.home, label, "recent");
    return;
  }
  $("address").value = s.label;
  showAddressClear();
  setHome({ lat: s.lat, lng: s.lng, address: s.label, city: s.city }, s.label, "suggestion");
}

// ---------- commute ----------
// Places you travel to often (work, school). Each house shows the drive (no traffic)
// and a public transit trip arriving on a weekday morning.

const commutes = { list: store.get("commutes", []), results: new Map(), line: null };
const MODE_NAMES = {
  BUS: "Bus", COACH: "Coach", SUBWAY: "Subway", METRO: "Subway", TRAM: "Streetcar", FERRY: "Ferry",
  RAIL: "Train", REGIONAL_RAIL: "Train", REGIONAL_FAST_RAIL: "Train", HIGHSPEED_RAIL: "Train", LONG_DISTANCE: "Train",
  NIGHT_RAIL: "Train", SUBURBAN: "Train", FUNICULAR: "Funicular", AERIAL_LIFT: "Gondola",
};

// Arrive by 8:30 am on the next Tuesday, local standard time. The time zone is guessed
// from the longitude, which is right for the cities this covers (give or take daylight time).
function commuteTime(home) {
  const offset = Math.round(home.lng / 15);
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  do d.setUTCDate(d.getUTCDate() + 1); while (d.getUTCDay() !== 2);
  d.setUTCMinutes((8.5 - offset) * 60);
  return d.toISOString().replace(/\.\d{3}Z$/, "Z");
}

function loadCommutes(home) {
  for (const c of commutes.list) {
    const key = routeKey(home, c);
    if (commutes.results.has(key)) continue;
    const entry = {};
    commutes.results.set(key, entry);
    const done = () => { if (state.home === home) renderCommutes(); };
    drivingRoute(home, c).then((d) => { entry.drive = d; }, (err) => { entry.driveError = err.message; }).then(done);
    transitTrip(home, c).then((t) => { entry.transit = t; }, (err) => { entry.transitError = err.message; commutes.results.delete(key); }).then(done);
  }
  renderCommutes();
}

const transitTo = (home, to) => api("transit", {
  from: `${home.lat.toFixed(5)},${home.lng.toFixed(5)}`, to: `${to.lat.toFixed(5)},${to.lng.toFixed(5)}`, time: commuteTime(home),
});

// Big places (airports, campuses) are often mapped at a middle point nobody can walk to.
// If no trip is found, try once more to the nearest station within 4 km of the place, and say which.
async function transitTrip(home, c) {
  const trip = await transitTo(home, c);
  if (trip.trips.length || trip.walkOnly) return trip;
  const stations = await PlaceData.find({ source: "transit" }, c, 4000).catch(() => []);
  const nearest = stations.sort((a, b) => haversine(c, a.pos) - haversine(c, b.pos))[0];
  if (!nearest) return trip;
  const retry = await transitTo(home, nearest.pos);
  return retry.trips.length ? { ...retry, via: nearest.name } : trip;
}

function describeTransit(t) {
  const walk = t.walkOnly ? `🚶 ${t.walkOnly} min walk` : "";
  if (!t.trips.length) return walk || "🚆 No transit trip found for a weekday morning";
  const best = t.trips[0];
  // Trains by agency and line name ("GO Transit Kitchener"); buses and the rest by number ("Bus 23").
  const tidy = (x) => (x === x.toUpperCase() ? x.toLowerCase().replace(/\b\w/g, (ch) => ch.toUpperCase()) : x);
  const legs = best.legs.map((l) => (MODE_NAMES[l.mode] === "Train" && l.agency
    ? `${l.agency} ${tidy(l.name || l.line)}` : `${MODE_NAMES[l.mode] || "Transit"} ${l.line}`).trim()).join(" → ");
  const changes = best.transfers ? `${best.transfers} transfer${best.transfers > 1 ? "s" : ""}` : "no transfers";
  const text = `🚆 ${best.minutes} min · ${changes} · ${legs}${t.via ? ` (to ${t.via})` : ""}`;
  return walk && t.walkOnly < best.minutes ? `${text} (or ${walk})` : text;
}

function renderCommutes() {
  const ul = $("commutes");
  ul.replaceChildren();
  $("commute-hint").hidden = commutes.list.length > 0;
  for (const c of commutes.list) {
    const remove = el("button", { type: "button", className: "cat-remove", textContent: "✕", title: `Remove ${c.label}` });
    remove.addEventListener("click", (e) => {
      e.stopPropagation();
      if (commutes.shown && commutes.shown.id === c.id) { commutes.line.remove(); commutes.line = null; commutes.shown = null; }
      commutes.list = commutes.list.filter((x) => x.id !== c.id);
      store.set("commutes", commutes.list);
      renderCommutes();
    });
    const li = el("li", {},
      el("div", { className: "c-head" },
        el("span", { className: "c-label", textContent: c.label }),
        el("span", { className: "c-address", textContent: c.typed || c.address, title: c.address }),
        remove));
    const entry = state.home && commutes.results.get(routeKey(state.home, c));
    if (entry) {
      const shape = entry.transit?.trips?.[0]?.shape;
      li.append(el("div", { className: "c-modes" },
        commuteButton(c, "drive", entry.drive ? `🚗 ${formatDrive(entry.drive)}` : entry.driveError ? `🚗 ${entry.driveError}` : "🚗 …", Boolean(entry.drive), entry),
        commuteButton(c, "transit", entry.transit ? describeTransit(entry.transit) : entry.transitError ? `🚆 ${entry.transitError}` : "🚆 …", Boolean(shape && shape.length), entry)));
    }
    ul.append(li);
  }
}

// One way of getting there (drive or transit): its time, and a button to draw it on the map.
function commuteButton(c, mode, text, canShow, entry) {
  const on = commutes.shown && commutes.shown.id === c.id && commutes.shown.mode === mode;
  const b = el("button", { type: "button", className: `c-mode-btn${on ? " on" : ""}`, disabled: !canShow },
    el("span", { className: "c-text", textContent: text }));
  if (canShow) {
    b.append(el("span", { className: "c-show", textContent: on ? "Hide" : "Show on map" }));
    b.setAttribute("aria-pressed", String(on));
    b.addEventListener("click", () => (on ? hideCommuteRoute() : showCommuteRoute(c, mode, entry)));
  }
  return b;
}

function hideCommuteRoute() {
  if (commutes.line) commutes.line.remove();
  commutes.line = null;
  commutes.shown = null;
  renderCommutes();
}

// Draws the drive (grey dashed) or the quickest transit trip (each part in its line's
// colour, walks dotted) from the house to a commute place, with a pin where it ends.
function showCommuteRoute(c, mode, entry) {
  Track.send("commute_route", { mode, place: c.label || "" });
  if (commutes.line) commutes.line.remove();
  const dest = { lat: c.lat, lng: c.lng };
  const parts = [];
  if (mode === "drive") {
    parts.push(routeLine(state.home, { drive: entry.drive, pos: dest }, { color: "#3c4043", weight: 5, opacity: 0.85 }));
  } else {
    for (const p of entry.transit.trips[0].shape) {
      const walk = p.mode === "WALK";
      parts.push(state.map.line(p.points, { color: walk ? "#5f6368" : p.color || "#1a73e8", weight: walk ? 3 : 6, opacity: 0.95, dashed: walk }));
    }
  }
  const pin = state.map.marker({ pos: dest, icon: "📍", color: "#fff", title: c.label, popup: () => el("div", {}, el("b", { textContent: c.label }), el("div", { textContent: c.address })) });
  const all = [...parts, pin];
  commutes.line = { remove: () => all.forEach((p) => p.remove()) };
  parts.forEach((p) => p.show(true));
  pin.show(true);
  commutes.shown = { id: c.id, mode };
  Sheet.set("peek");
  state.map.fitPoints([state.home, dest]);
  renderCommutes();
}

// The suggestion picked in the commute address box, if the box still says it.
let commutePicked = null;
addressSuggest($("commute-address"), $("commute-suggestions"), (s) => { commutePicked = s; });

async function addCommute(label, address) {
  Track.send("commute_add", { label });
  const button = $("commute-form").querySelector("button[type=submit]");
  button.disabled = true;
  try {
    const picked = commutePicked && commutePicked.label === address ? { address: commutePicked.label, lat: commutePicked.lat, lng: commutePicked.lng } : null;
    const found = picked || await geocode(address);
    if (!found) { $("commute-error").textContent = "Couldn't find that address."; return; }
    commutes.list.push({ id: Date.now().toString(36), label: label || "Commute", typed: address, address: found.address, lat: found.lat, lng: found.lng });
    store.set("commutes", commutes.list);
    $("commute-form").reset();
    commutePicked = null;
    $("commute-error").textContent = "";
    if (state.home) loadCommutes(state.home); else renderCommutes();
  } catch (err) {
    $("commute-error").textContent = `Address lookup failed: ${err.message}`;
  } finally {
    button.disabled = false;
  }
}

// Forgets the current house: its marker, search circle, places and the closest lines.
// The map keeps its view, and the address history keeps the entry.
function clearHome() {
  Track.send("house_clear");
  state.home = null;   // in-flight searches see this and drop their results
  if (state.homeMarker) { state.homeMarker.remove(); state.homeMarker = null; }
  if (state.circle) { state.circle.remove(); state.circle = null; }
  if (commutes.line) { commutes.line.remove(); commutes.line = null; commutes.shown = null; }
  clearResults();
  state.loading.clear();
  store.set("address", "");
  store.set("home", null);
  setStatus("");
  renderCategories();
  renderCommutes();
  renderHistory();
}

// ---------- sharing a house ----------

// A link that opens this house: /?at=lat,lng&a=full address (&l=what was typed, if shorter).
// Opening it needs no address lookup, so it doesn't use up a free search.
function houseLink(home, typed) {
  const params = new URLSearchParams({ at: `${home.lat.toFixed(5)},${home.lng.toFixed(5)}`, a: home.address || typed || "" });
  if (typed && typed !== home.address) params.set("l", typed);
  return `${location.pathname}?${params}`;
}

// The house in this page's link, if it has one.
function houseFromLink() {
  const q = new URLSearchParams(location.search);
  const [lat, lng] = String(q.get("at") || "").split(",").map(Number);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  const address = (q.get("a") || "").slice(0, 300);
  return { home: { lat, lng, address, city: cityFromLabel(address) }, typed: (q.get("l") || address).slice(0, 200) };
}

// An address to search from a link: /?q=address (&from=the tool page it came from).
function addressFromLink() {
  const q = new URLSearchParams(location.search);
  const text = (q.get("q") || "").trim().slice(0, 200);
  if (!text || q.has("at")) return null;
  return { text, from: (q.get("from") || "").replace(/[^a-z0-9-]/g, "").slice(0, 40) || "link" };
}

$("share").addEventListener("click", async () => {
  if (!state.home) return;
  Track.send("share", { address: state.home.address });
  const url = new URL(houseLink(state.home, $("address").value.trim()), location.origin).href;
  const label = ($("address").value.trim() || state.home.address).split(",")[0];
  // Phones get the system share sheet; elsewhere the link is copied.
  if (navigator.share && matchMedia("(pointer: coarse)").matches) {
    try { await navigator.share({ title: `House Hunt: ${label}`, text: `What's near ${label}`, url }); } catch { /* cancelled */ }
    return;
  }
  try {
    await navigator.clipboard.writeText(url);
    $("share").textContent = "✓ Link copied";
  } catch {
    window.prompt("Copy this link:", url);
  }
  setTimeout(() => { $("share").textContent = "🔗 Share"; }, 2000);
});

// The ✕ inside the address box empties it and clears the house, ready for a new address.
const showAddressClear = () => { $("address-clear").hidden = $("address").value === ""; };
$("address-clear").addEventListener("mousedown", (e) => e.preventDefault());   // keep focus in the box
$("address-clear").addEventListener("click", () => {
  $("address").value = "";
  hideSuggestions();
  showAddressClear();
  clearHome();
  history.replaceState(null, "", location.pathname);
  renderHouseCard();
  if (state.map) state.map.showStart();
  $("address").focus();
});

$("address").addEventListener("input", () => {
  showAddressClear();
  clearTimeout(suggestTimer);
  const text = $("address").value.trim();
  if (text.length < 3) { hideSuggestions(); if (!text) showRecent(); return; }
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
$("address").addEventListener("focus", () => { if (!$("address").value.trim()) showRecent(); });

// ---------- sidebar ----------

function renderCategories() {
  const ul = $("categories");
  ul.replaceChildren();
  for (const cat of state.categories) {
    if (!appliesHere(cat, hereRegion())) continue;   // e.g. Canadian chains at a US address
    const list = state.results[cat.id];
    const error = state.errors[cat.id];
    const toggle = el("input", { type: "checkbox", checked: cat.enabled, title: "Show on map" });
    toggle.setAttribute("aria-label", `Show ${cat.label} on the map`);
    toggle.addEventListener("change", () => toggleCategory(cat, toggle.checked));

    const badge = el("span", { className: "badge", textContent: cat.icon });
    // A pale wash of the colour with a ring in the full colour, so any emoji reads on it.
    badge.style.background = `${cat.color}26`;
    badge.style.borderColor = cat.color;

    const open = Boolean(state.open[cat.id]) && cat.enabled;
    const toggleList = () => { state.open[cat.id] = !state.open[cat.id]; renderCategories(); };
    const name = el("span", { className: "cat-name", textContent: cat.label, title: cat.enabled ? "Show / hide the list" : "" });
    name.addEventListener("click", () => { if (cat.enabled) toggleList(); else { toggle.checked = true; toggleCategory(cat, true); } });
    const chevron = el("button", { type: "button", className: `chevron${open ? " open" : ""}`, title: open ? "Hide the list" : "Show the list" });
    chevron.setAttribute("aria-expanded", String(open));
    chevron.setAttribute("aria-label", `${open ? "Hide" : "Show"} the ${cat.label} list`);
    chevron.disabled = !cat.enabled;
    chevron.addEventListener("click", toggleList);

    const loading = state.loading.has(cat.id);
    const count = loading
      ? el("span", { className: "cat-count loading-pill", title: "Searching…" })
      : el("span", { className: `cat-count${error ? " error" : ""}`, textContent: error ? "!" : list ? String(list.filter((r) => !r.outside).length) : "", title: error ? `Search failed: ${error}` : "" });
    if (loading) count.setAttribute("aria-label", "Searching");

    const li = el("li", { className: `cat${cat.enabled ? "" : " off"}` }, el("div", { className: "cat-head" }, el("label", { className: "cat-toggle" }, toggle), badge, name, count, chevron));
    li.dataset.catId = cat.id;

    const closest = state.routes[cat.id]?.place;
    if (closest && cat.enabled) {
      const line = el("div", { className: "closest", title: "Show on map" },
        el("span", { className: "closest-name", textContent: closest.outside ? `Nearest: ${closest.name} (outside the circle)` : `Closest: ${closest.name}` }),
        el("span", { className: "closest-drive", textContent: `🚗 ${formatDrive(closest.drive)}`, title: "Drive time with no traffic" }));
      line.addEventListener("click", () => { Sheet.set("peek"); state.routes[cat.id].line.fit(); closest.marker.openPopup(); });
      li.append(line);
    }

    if (cat.ratings && list && cat.enabled) {
      const best = list.filter((r) => r.rating && r.rating.score != null).sort((a, b) => b.rating.score - a.rating.score || a.dist - b.dist)[0];
      if (best) {
        const line = el("div", { className: "closest", title: "Show on map" },
          el("span", { className: "closest-name", textContent: `Best rated: ${best.name}` }),
          el("span", { className: "closest-drive" }, SchoolRatings.chip(best.rating), ` out of 10 · ${placeDistance(best)} away`));
        line.addEventListener("click", () => showPlace(best));
        li.append(line);
      }
    }
    if (cat.ratings && cat.enabled && state.zones?.length) li.append(zoneLines(state.zones, list || []));

    if (cat.sizeSplit || cat.kindSplit) {
      const legend = el("div", { className: "legend" });
      for (const size of cat.sizeSplit ? [cat.sizeSplit.big, cat.sizeSplit.small] : Object.values(cat.kindSplit)) {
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
      if (state.sources.google && !cat.source) {
        const done = state.googleDone[cat.id];
        if (done) places.append(el("li", { className: "empty", textContent: done }));
        else {
          const more = el("button", { type: "button", className: "link google-more", textContent: "Missing a place? Search Google too" });
          more.addEventListener("click", (e) => { e.stopPropagation(); topUpFromGoogle(cat, more); });
          places.append(el("li", { className: "google-more-row" }, more));
        }
      }
      const limit = state.shown[cat.id] || 20;
      for (const r of list.slice(0, limit)) {
        const dot = el("span", { className: "dot" });
        dot.style.background = r.color;
        const label = el("span", { className: "p-name" }, dot, r.name);
        const item = el("li", {}, label);
        if (cat.ratings) item.append(SchoolRatings.chip(r.rating));
        item.append(el("span", { className: "p-dist", textContent: placeDistance(r), title: r.drive || r.road ? "by road" : "in a straight line" }));
        item.addEventListener("click", () => showPlace(r));
        item.tabIndex = 0;
        item.setAttribute("role", "button");
        item.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); showPlace(r); } });
        places.append(item);
      }
      if (list.length > limit) {
        const more = el("button", { type: "button", className: "text-btn show-more", textContent: `Show ${Math.min(50, list.length - limit)} more (${list.length - limit} left)` });
        more.addEventListener("click", () => { state.shown[cat.id] = limit + 50; renderCategories(); });
        places.append(el("li", { className: "show-more-row" }, more));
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
  Track.send("category_toggle", { category: cat.label, on: enabled });
  cat.enabled = enabled;
  saveCategories();
  const list = state.results[cat.id];
  if (list && !state.errors[cat.id]) {
    scheduleLayout();
    const route = state.routes[cat.id];
    if (route) route.line.show(enabled);
  } else if (enabled && state.home) fetchCategory(cat);
  renderCategories();
}

function removeCategory(cat) {
  Track.send("category_remove", { category: cat.label });
  clearResults(cat.id);
  state.categories = state.categories.filter((c) => c !== cat);
  saveCategories();
  renderCategories();
}

// The category already on the list under this name, if any.
const categoryNamed = (label, except = null) => state.categories.find((c) => c !== except && nameKey(c.label) === nameKey(label));

function addCategory(icon, label, query, preset = null) {
  const same = categoryNamed(label);
  if (same) {
    // Already there: show that one instead of a second copy of the same places.
    if (!same.enabled) { same.enabled = true; saveCategories(); if (state.home) fetchCategory(same); }
    state.open[same.id] = true;
    renderCategories();
    addNote(`${same.label} is already on your list.`);
    const row = document.querySelector(`[data-cat-id="${CSS.escape(same.id)}"]`);
    if (row) { row.scrollIntoView({ block: "nearest", behavior: "smooth" }); row.classList.add("flash"); setTimeout(() => row.classList.remove("flash"), 1600); }
    return false;
  }
  addNote("");
  Track.send("category_add", { category: label, preset: Boolean(preset) });
  const cat = {
    id: `custom-${Date.now()}`,
    label, icon,
    color: nextColor(state.categories.map((c) => c.color)),
    enabled: true,
  };
  // A preset brings its own recipe; anything else is a free-text search.
  if (preset && !query) Object.assign(cat, recipeOf(preset));
  else cat.query = query || label;
  state.categories.push(cat);
  state.open[cat.id] = true;
  saveCategories();
  renderCategories();
  if (state.home) fetchCategory(cat);
  return true;
}

function addNote(text) { $("add-note").textContent = text; }

// ---------- pinning places the map data is missing ----------

async function addMyPlace(name, address, catId) {
  Track.send("place_pin", { name });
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
$("account-button").addEventListener("click", () => { if (Auth.user()) toggleProfile(); else openSignIn(); });
$("github-link").addEventListener("click", () => Track.send("github_open"));
$("signin-google").addEventListener("click", async () => {
  Track.send("signin_try", { method: "google" });
  signInNote("Opening Google…");
  try { await Auth.google(); } catch (err) { signInNote(signInError(err), true); }
});
$("signin-email-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = $("signin-email").value.trim();
  Track.send("signin_try", { method: "email" });
  signInNote("Sending…");
  try {
    await Auth.emailLink(email);
    signInNote(`Check ${email} for a sign-in link and open it on this device. It may take a minute, and can land in spam.`);
  } catch (err) { signInNote(signInError(err), true); }
});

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

$("add-label").addEventListener("input", () => { addNote(""); updatePresets(); });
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

$("commute-form").addEventListener("submit", (e) => {
  e.preventDefault();
  addCommute($("commute-label").value.trim(), $("commute-address").value.trim());
});

$("add-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const label = $("add-label").value.trim();
  if (!label) return;
  const preset = presetByLabel(label);
  if (addCategory($("add-icon").value.trim() || (preset ? preset.icon : "📍"), label, $("add-query").value.trim(), preset)) e.target.reset();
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

$("manage-cats").addEventListener("click", () => openAccount("categories"));

// The radius starts at 5 km on every visit (a smaller circle chosen once and remembered made
// sparse places like Walmart look missing); the unit, km or miles, is remembered.
for (const id of ["radius", "unit"]) {
  $(id).addEventListener("change", () => {
    if (id === "unit") store.set(id, $(id).value);
    if (state.home) { drawHome(); refreshAll(); }
  });
}

async function init() {
  $("address").value = store.get("address", "");
  showAddressClear();
  $("radius").value = "5";
  $("unit").value = store.get("unit", "km");
  renderCategories();
  renderCommutes();
  renderSources();
  // Ask the Worker which optional keys are set up. Without it (or without keys) the
  // app uses the OpenStreetMap map and skips the Google top-up.
  let config = {};
  try { config = await api("config", {}); } catch { /* no Worker: OpenStreetMap only */ }
  state.sources = { google: Boolean(config.google) };
  Auth.init(config.firebase || null, onSignInChange)
    .catch((err) => setStatus(signInError(err), true))
    .finally(renderAccount);
  const asked = addressFromLink();
  Track.send("page_view", { shared: location.search.includes("a="), ...(asked && { from: asked.from }) });
  state.map = await MapKit.create($("map"), config.mapsKey);
  state.map.onView(scheduleLayout);
  // Lanes are sized in screen pixels, so they're redrawn the moment the zoom changes.
  state.map.onZoom(() => layoutLanes(state.map.zoom()));
  renderSources();
  // An address typed on one of the /tools/ pages arrives as /?q=…: search it now.
  if (asked) {
    $("address").value = asked.text;
    showAddressClear();
    history.replaceState(null, "", location.pathname);
    renderHouseCard();
    searchAddress();
    return;
  }
  const shared = houseFromLink();
  if (shared) {
    $("address").value = shared.typed;
    showAddressClear();
    setHome(shared.home, shared.typed, "link");
    return;
  }
  const home = store.get("home", null);
  // Addresses searched before this history existed still get an entry.
  if (home && !state.history.length) state.history = [{ label: home.address, home, at: Date.now() }];
  if ($("address").value && home) {
    state.home = home;
    history.replaceState(null, "", houseLink(home, $("address").value));
    drawHome();
    refreshAll();
  }
  renderHouseCard();
  Sheet.refresh();
}

init();
