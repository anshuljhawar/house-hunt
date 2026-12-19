// Cloudflare Worker for House Hunt.
//
// Static files in ./public (the page and the prebuilt place data) are served by
// Cloudflare directly, free and without limit. This Worker answers only /api/*:
//
//   /api/config    which optional keys are set up, and the browser map key
//   /api/suggest   address suggestions while typing (Photon)
//   /api/geocode   find the address that was searched for (Nominatim)
//   /api/routes    drive distance, time and route line to several places (OSRM)
//   /api/distances drive distance and time to many places, without lines (OSRM)
//   /api/transit   weekday-morning public transit trip between two points (Transitous)
//   /api/places    on request only: extra places from Google Places
//   /api/me        signed-in visitors' saved things (addresses, categories, commute and pinned places)
//   /api/event     what visitors do on the page, saved to D1 for the admin dashboard
//
// House searches are free up to FREE_SEARCHES different addresses; after that the page
// asks the visitor to sign in (Firebase Auth: Google or an emailed link). The check is
// made here, so it only switches on once FIREBASE_API_KEY is set.
//
// Every service is called on the visitor's behalf, so this Worker is where their
// usage rules are kept: an identifying User-Agent, caching where it is allowed (and
// required, for Nominatim), a per-visitor rate limit, and an off switch for each
// service (the DISABLE variable in wrangler.jsonc).

const USER_AGENT = "HouseHunt/1.0 (+https://github.com/anshuljhawar/house-hunt)";
const COVERAGE_BBOX = "-170,18,-52,72";   // Canada and the US; minLon,minLat,maxLon,maxLat
const COUNTRIES = ["CA", "US"];
const MAX_DESTINATIONS = 15;
const MAX_TABLE_DESTINATIONS = 99;

const PHOTON_URL = "https://photon.komoot.io/api/";
const NOMINATIM_URL = "https://nominatim.openstreetmap.org/search";
const OSRM_URL = "https://router.project-osrm.org/route/v1/driving/";
const OSRM_TABLE_URL = "https://router.project-osrm.org/table/v1/driving/";
const TRANSITOUS_URL = "https://api.transitous.org/api/v5/plan";
// Transitous asks projects making more than 720 trip searches a day to talk to them
// first (https://transitous.org/api/). Cached answers don't count toward this.
const TRANSIT_DAILY_CAP = 500;
const GOOGLE_URL = "https://places.googleapis.com/v1/places:searchText";
const GOOGLE_FIELDS = "places.id,places.displayName,places.formattedAddress,places.location,places.googleMapsUri,places.types,nextPageToken";
const GOOGLE_MAX_PAGES = 2;   // 20 places per page; each page is one billable request
// Site-wide daily caps that keep Google inside its free monthly allowance even if
// no quota is set in Google Cloud: 10,000 map loads and 5,000 text searches a month.
const MAP_DAILY_CAP = 300;
const GOOGLE_DAILY_CAP = 150;   // requests, so 75–150 clicks
const FREE_SEARCHES = 5;         // different house addresses per browser before signing in
const FREE_SEARCHES_PER_IP = 20; // per network in 30 days, so clearing the browser doesn't reset it
const SEARCH_MEMORY_DAYS = 30;   // a browser or network with no search for this long is forgotten
const MAX_SAVED_BYTES = 1000000;  // one person's saved things, as JSON
const FIREBASE_KEYS_URL = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";

// How long answers are kept in Cloudflare's cache. Google results are never kept:
// its terms forbid storing names and addresses.
const CACHE_SECONDS = { suggest: 86400, geocode: 30 * 86400, routes: 7 * 86400, distances: 7 * 86400, transit: 7 * 86400 };

const json = (payload, status = 200, extra = {}) => new Response(JSON.stringify(payload), {
  status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...extra },
});

async function fetchJson(url, init = {}) {
  const res = await fetch(url, init);
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { /* not JSON */ }
  if (!res.ok) {
    const detail = body?.error?.message || body?.message || text;
    const err = new Error(`${res.status}: ${String(detail).slice(0, 300)}`);
    err.body = body;
    throw err;
  }
  return body;
}

const identify = { "User-Agent": USER_AGENT, Referer: "https://github.com/anshuljhawar/house-hunt" };

// Keep a JSON answer in Cloudflare's cache under a made-up URL, and reuse it.
async function cached(ctx, kind, key, produce) {
  const request = new Request(`https://house-hunt.cache/${kind}/${encodeURIComponent(key)}`);
  const hit = await caches.default.match(request);
  if (hit) return { body: await hit.json(), hit: true };
  const body = await produce();
  ctx.waitUntil(caches.default.put(request, new Response(JSON.stringify(body), {
    headers: { "Content-Type": "application/json", "Cache-Control": `public, max-age=${CACHE_SECONDS[kind]}` },
  })));
  return { body, hit: false };
}

const point = (text) => {
  const [lat, lng] = String(text || "").split(",").map(Number);
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
};

// ---------- the services ----------

async function suggest(q) {
  const query = (q.get("q") || "").trim().slice(0, 120);
  if (query.length < 3) return { features: [] };
  const params = new URLSearchParams({ q: query, limit: "10", lang: "en", bbox: COVERAGE_BBOX });
  const near = point(`${q.get("lat")},${q.get("lng")}`);
  if (near) { params.set("lat", near.lat.toFixed(3)); params.set("lon", near.lng.toFixed(3)); }
  const answer = await fetchJson(`${PHOTON_URL}?${params}`, { headers: identify });
  // The box also takes in parts of Mexico and Greenland; keep Canada and the US only.
  const features = (answer.features || [])
    .filter((f) => COUNTRIES.includes(String(f.properties?.countrycode || "").toUpperCase()))
    .slice(0, 6)
    .map((f) => ({ geometry: f.geometry, properties: f.properties }));
  return { features };
}

async function geocode(q) {
  const query = (q.get("q") || "").trim().slice(0, 200);
  if (!query) return { result: null };
  const params = new URLSearchParams({ q: query, format: "jsonv2", limit: "1", addressdetails: "1", countrycodes: "ca,us" });
  const [hit] = await fetchJson(`${NOMINATIM_URL}?${params}`, { headers: identify });
  if (hit) {
    const a = hit.address || {};
    return { result: { lat: Number(hit.lat), lng: Number(hit.lon), address: hit.display_name, city: a.city || a.town || a.village || a.municipality || "" } };
  }
  // Nominatim wants street names as they are written locally, so "275 Notre-Dame St E,
  // Montreal" finds nothing (it is "Rue Notre-Dame Est"). Photon is more forgiving.
  const answer = await fetchJson(`${PHOTON_URL}?${new URLSearchParams({ q: query, limit: "5", lang: "en", bbox: COVERAGE_BBOX })}`, { headers: identify });
  return { result: photonResult(query, answer.features || []) };
}

// The first Photon hit in Canada or the US that fits the address typed. When it starts
// with a house number, the hit must have that number, so a near miss on the street
// doesn't put the house somewhere else.
function photonResult(query, features) {
  const number = (query.match(/^\s*(\d+[a-z]?)\b/i) || [])[1];
  for (const f of features) {
    const p = f.properties || {};
    if (!COUNTRIES.includes(String(p.countrycode || "").toUpperCase())) continue;
    if (number && String(p.housenumber || "").toLowerCase() !== number.toLowerCase()) continue;
    const [lng, lat] = f.geometry?.coordinates || [];
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const street = [p.housenumber, p.street].filter(Boolean).join(" ");
    const address = [p.name, street, p.district, p.city, p.state, p.postcode, p.country]
      .filter((x, i, all) => x && all.indexOf(x) === i).join(", ");
    return { lat, lng, address, city: p.city || p.town || p.village || "" };
  }
  return null;
}

// One OSRM request for every destination: the route goes house → place 1 → house →
// place 2 → …, and each "house → place" leg is a separate route. Coordinates are
// lng,lat for OSRM; paths are returned as [lat, lng] pairs.
function legsToRoutes(answer, count) {
  const legs = answer.routes?.[0]?.legs || [];
  const routes = [];
  for (let i = 0; i < count; i++) {
    const leg = legs[i * 2];
    if (!leg) { routes.push(null); continue; }
    const path = [];
    for (const step of leg.steps || []) {
      for (const [lng, lat] of step.geometry?.coordinates || []) {
        const last = path[path.length - 1];
        if (!last || last[0] !== lat || last[1] !== lng) path.push([lat, lng]);
      }
    }
    routes.push({ meters: Math.round(leg.distance), seconds: Math.round(leg.duration), path });
  }
  return routes;
}

async function osrm(home, places) {
  const stops = [home];
  places.forEach((p, i) => { stops.push(p); if (i < places.length - 1) stops.push(home); });
  const coords = stops.map((p) => `${p.lng.toFixed(5)},${p.lat.toFixed(5)}`).join(";");
  const url = `${OSRM_URL}${coords}?steps=true&geometries=geojson&overview=false&continue_straight=false`;
  return legsToRoutes(await fetchJson(url, { headers: identify }), places.length);
}

// Drive distance and time from the house to each place, from OSRM's table service.
// Places the router cannot reach come back as null.
function tableToDistances(answer, count) {
  const meters = answer.distances?.[0] || [], seconds = answer.durations?.[0] || [];
  return Array.from({ length: count }, (_, i) => (meters[i + 1] == null || seconds[i + 1] == null
    ? null : { meters: Math.round(meters[i + 1]), seconds: Math.round(seconds[i + 1]) }));
}

async function distances(q) {
  const home = point(q.get("from"));
  const places = String(q.get("to") || "").split("|").map(point);
  if (!home || !places.length || places.some((p) => !p) || places.length > MAX_TABLE_DESTINATIONS) {
    throw Object.assign(new Error(`expected from=lat,lng and up to ${MAX_TABLE_DESTINATIONS} to=lat,lng|lat,lng`), { status: 400 });
  }
  const coords = [home, ...places].map((p) => `${p.lng.toFixed(5)},${p.lat.toFixed(5)}`).join(";");
  const answer = await fetchJson(`${OSRM_TABLE_URL}${coords}?sources=0&annotations=distance,duration`, { headers: identify });
  return { distances: tableToDistances(answer, places.length) };
}

// A public transit trip, cut down to what the page shows. Times are minutes.
// A Google-style encoded polyline ("precision" decimal places) as [[lat, lng], …].
function decodePolyline(text, precision = 6) {
  const factor = 10 ** precision, out = [];
  let i = 0, lat = 0, lng = 0;
  const next = () => {
    let result = 0, shift = 0, b;
    do { b = text.charCodeAt(i++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (i < text.length) {
    lat += next(); lng += next();
    out.push([+(lat / factor).toFixed(5), +(lng / factor).toFixed(5)]);
  }
  return out;
}

// Keeps at most `max` points of a line, always the first and last.
function thin(points, max) {
  if (points.length <= max) return points;
  const step = (points.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, k) => points[Math.round(k * step)]);
}

// The shape of a trip for the map: each part (walks too) with its line colour.
function tripShape(legs) {
  return legs.map((l) => {
    let points = [];
    try { points = thin(decodePolyline(l.legGeometry?.points || "", l.legGeometry?.precision || 6), 250); } catch { /* no shape */ }
    return { mode: l.mode, color: /^[0-9a-f]{6}$/i.test(l.routeColor || "") ? `#${l.routeColor}` : "", points };
  }).filter((p) => p.points.length > 1);
}

function summariseTrips(answer) {
  const minutes = (s) => Math.round(s / 60);
  const trips = (answer.itineraries || []).map((it) => {
    const legs = it.legs || [];
    return {
      minutes: minutes(it.duration),
      transfers: it.transfers || 0,
      walk: minutes(legs.filter((l) => l.mode === "WALK").reduce((n, l) => n + l.duration, 0)),
      legs: legs.filter((l) => l.mode !== "WALK").map((l) => ({
        mode: l.mode, line: l.routeShortName || l.displayName || "", name: l.routeLongName || "",
        agency: l.agencyName || "", minutes: minutes(l.duration), from: l.from?.name || "", to: l.to?.name || "",
      })),
      raw: legs,
    };
  }).sort((a, b) => a.minutes - b.minutes).slice(0, 3);
  // Only the quickest trip is drawn on the map, so only it carries a shape.
  trips.forEach((t, k) => { if (k === 0) t.shape = tripShape(t.raw); delete t.raw; });
  // Close enough to walk: Transitous offers that as a "direct" trip.
  const walk = (answer.direct || []).find((d) => (d.legs || []).every((l) => l.mode === "WALK"));
  return { trips, walkOnly: walk ? minutes(walk.duration) : null };
}

async function transit(q, env) {
  const from = point(q.get("from")), to = point(q.get("to"));
  const time = String(q.get("time") || "");
  if (!from || !to || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00Z$/.test(time)) {
    throw Object.assign(new Error("expected from=lat,lng, to=lat,lng and time=YYYY-MM-DDTHH:MM:00Z"), { status: 400 });
  }
  if (!(await spend(env, "transit", 1, TRANSIT_DAILY_CAP))) {
    throw Object.assign(new Error("today's transit lookups are used up; try again tomorrow"), { status: 503 });
  }
  const params = new URLSearchParams({
    fromPlace: `${from.lat.toFixed(5)},${from.lng.toFixed(5)}`, toPlace: `${to.lat.toFixed(5)},${to.lng.toFixed(5)}`,
    time, arriveBy: "true", numItineraries: "3",
  });
  return summariseTrips(await fetchJson(`${TRANSITOUS_URL}?${params}`, { headers: identify }));
}

async function routes(q) {
  const home = point(q.get("from"));
  const places = String(q.get("to") || "").split("|").map(point);
  if (!home || !places.length || places.some((p) => !p) || places.length > MAX_DESTINATIONS) {
    throw Object.assign(new Error(`expected from=lat,lng and up to ${MAX_DESTINATIONS} to=lat,lng|lat,lng`), { status: 400 });
  }
  try {
    return { routes: await osrm(home, places) };
  } catch (err) {
    // One unreachable place fails the whole request; then ask for each place alone.
    if (places.length === 1) throw err;
    const each = await Promise.all(places.map((p) => osrm(home, [p]).then((r) => r[0]).catch(() => null)));
    return { routes: each };
  }
}

async function googlePlaces(env, q) {
  const key = env.GOOGLE_KEY;
  const query = (q.get("q") || "").trim().slice(0, 120);
  const [lat, lng, radius] = ["lat", "lng", "radius"].map((name) => Number(q.get(name)));
  if (!query || ![lat, lng, radius].every(Number.isFinite) || radius <= 0 || radius > 50000) {
    throw Object.assign(new Error("expected q, lat, lng and radius"), { status: 400 });
  }
  const dLat = radius / 111320, dLng = radius / (111320 * Math.cos(lat * Math.PI / 180));
  const body = {
    textQuery: query,
    pageSize: 20,
    locationRestriction: { rectangle: {
      low: { latitude: lat - dLat, longitude: lng - dLng },
      high: { latitude: lat + dLat, longitude: lng + dLng },
    } },
  };
  const headers = { "Content-Type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": GOOGLE_FIELDS };
  const places = [];
  for (let page = 0; page < GOOGLE_MAX_PAGES; page++) {
    if (!(await spend(env, "google", 1, GOOGLE_DAILY_CAP))) {
      if (page) break;   // keep the first page's places
      throw Object.assign(new Error("today's Google searches are used up; try again tomorrow"), { status: 503 });
    }
    const answer = await fetchJson(GOOGLE_URL, { method: "POST", headers, body: JSON.stringify(body) });
    for (const p of answer.places || []) {
      if (p.location?.latitude == null) continue;
      places.push({
        name: p.displayName?.text || "", address: p.formattedAddress || "",
        lat: p.location.latitude, lng: p.location.longitude,
        url: p.googleMapsUri || "", categories: p.types || [],
      });
    }
    if (!answer.nextPageToken) break;
    body.pageToken = answer.nextPageToken;
  }
  return { places };
}

// ---------- site-wide daily counts ----------

// One Durable Object holds today's counts, so the caps apply across every Cloudflare
// location. Each request is handled alone, which makes the check-and-add exact.
export class DailyCounts {
  constructor(state) { this.storage = state.storage; }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/search") return Response.json(await this.search(url.searchParams));
    const q = url.searchParams;
    const day = new Date().toISOString().slice(0, 10);
    const key = `${day}:${q.get("name")}`;
    const used = (await this.storage.get(key)) || 0;
    const amount = Number(q.get("amount")) || 1, cap = Number(q.get("cap")) || 0;
    if (used + amount > cap) return new Response("no");
    await this.storage.put(key, used + amount);
    await this.cleanOnceADay(day);
    return new Response("ok");
  }

  // Once a day: drop earlier days' counts, and forget browsers and networks that
  // haven't searched for SEARCH_MEMORY_DAYS.
  async cleanOnceADay(day) {
    // The first time after hashing came in, delete the old unhashed records straight away.
    const hashedSince = await this.storage.get("hashedSince");
    if ((await this.storage.get("cleaned")) === day && hashedSince) return;
    if (!hashedSince) await this.storage.put("hashedSince", day);
    const old = [...(await this.storage.list({ end: day })).keys()].filter((k) => /^\d{4}-\d\d-\d\d:/.test(k));
    if (old.length) await this.storage.delete(old);
    await forgetOldSearches(this.storage, Date.now());
    await this.storage.put("cleaned", day);
  }

  // Counts a house search by an anonymous visitor: free if this browser has searched
  // that place before, or has searched fewer than FREE_SEARCHES places (and its network
  // fewer than FREE_SEARCHES_PER_IP in the last 30 days).
  async search(q) {
    const result = await searchAllowance(this.storage, q.get("visitor"), q.get("ip"), q.get("place"), Date.now());
    await this.cleanOnceADay(new Date().toISOString().slice(0, 10));
    return result;
  }
}

// The free-search counter keeps no addresses, IP addresses or browser ids, only
// salted hashes of them: enough to tell "the same place again" or "the same network",
// not to say which place or network it was. The salt is made once, at random, and
// never leaves this storage.
async function hashed(storage, text) {
  let salt = await storage.get("salt");
  if (!salt) {
    salt = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
    await storage.put("salt", salt);
  }
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${salt}|${text}`));
  return [...new Uint8Array(digest).slice(0, 12)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function searchAllowance(storage, visitor, ip, place, now) {
  const fresh = (e) => now - e.at < SEARCH_MEMORY_DAYS * 86400e3;
  const vkey = `vh:${await hashed(storage, `v:${visitor}`)}`, ikey = `nh:${await hashed(storage, `ip:${ip}`)}`;
  const spot = await hashed(storage, `p:${place}`);
  const saved = await storage.get(vkey);
  const mine = saved && fresh(saved) ? saved.places : [];
  const network = ((await storage.get(ikey)) || []).filter(fresh);
  if (mine.includes(spot)) {
    await storage.put(vkey, { places: mine, at: now });
    return { ok: true, left: Math.max(0, FREE_SEARCHES - mine.length) };
  }
  const seenHere = network.some((e) => e.place === spot);
  if (mine.length >= FREE_SEARCHES || (!seenHere && network.length >= FREE_SEARCHES_PER_IP)) return { ok: false, left: 0 };
  mine.push(spot);
  if (!seenHere) network.push({ place: spot, at: now });
  await storage.put(vkey, { places: mine, at: now });
  await storage.put(ikey, network);
  return { ok: true, left: FREE_SEARCHES - mine.length };
}

// Deletes browsers and networks with no search in SEARCH_MEMORY_DAYS, and the
// unhashed records kept before this was hashed.
async function forgetOldSearches(storage, now) {
  const cutoff = now - SEARCH_MEMORY_DAYS * 86400e3;
  const gone = [];
  for (const prefix of ["vh:", "nh:", "v:", "ip:"]) {
    for (const [key, value] of await storage.list({ prefix })) {
      if (prefix === "v:" || prefix === "ip:") gone.push(key);
      else if (prefix === "vh:" ? value.at < cutoff : value.every((e) => e.at < cutoff)) gone.push(key);
      else if (prefix === "nh:" && value.some((e) => e.at < cutoff)) await storage.put(key, value.filter((e) => e.at >= cutoff));
    }
  }
  for (let i = 0; i < gone.length; i += 128) await storage.delete(gone.slice(i, i + 128));   // at most 128 keys a call
}

// Uses up `amount` of today's allowance for `name`; false once the cap is reached.
// Without the counter (an old local setup) nothing is counted.
async function spend(env, name, amount, cap) {
  if (!env.DAILY) return true;
  const stub = env.DAILY.get(env.DAILY.idFromName("site"));
  const params = new URLSearchParams({ name, amount: String(amount), cap: String(cap) });
  return (await (await stub.fetch(`https://daily.counts/?${params}`)).text()) === "ok";
}

// ---------- sign-in ----------

const b64url = (text) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(text.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
const jsonPart = (text) => JSON.parse(new TextDecoder().decode(b64url(text)));

// Google's public keys for Firebase sign-in tokens; they change every few hours.
async function firebaseKeys() {
  const res = await fetch(FIREBASE_KEYS_URL, { cf: { cacheTtl: 3600, cacheEverything: true } });
  return (await res.json()).keys || [];
}

// The signed-in user's id if `token` is a valid Firebase ID token for this project, else null.
async function verifyIdToken(token, projectId, keys, now = Date.now() / 1000) {
  const claims = await verifyIdClaims(token, projectId, keys, now);
  return claims ? claims.sub : null;
}

// The token's claims (sub, email, ...) if it is a valid Firebase ID token, else null.
async function verifyIdClaims(token, projectId, keys, now = Date.now() / 1000) {
  try {
    const [h, p, sig] = String(token).split(".");
    const header = jsonPart(h), claims = jsonPart(p);
    if (header.alg !== "RS256" || claims.aud !== projectId || claims.iss !== `https://securetoken.google.com/${projectId}`) return null;
    if (!(claims.exp > now) || !(claims.iat <= now + 300) || !claims.sub) return null;
    const jwk = keys.find((k) => k.kid === header.kid);
    if (!jwk) return null;
    const alg = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
    const key = await crypto.subtle.importKey("jwk", jwk, alg, false, ["verify"]);
    const ok = await crypto.subtle.verify(alg, key, b64url(sig), new TextEncoder().encode(`${h}.${p}`));
    return ok ? claims : null;
  } catch {
    return null;
  }
}

// IPv6 visitors get a whole /64 each, so count the network rather than the address.
const ipNetwork = (ip) => (ip.includes(":") ? ip.split(":").slice(0, 4).join(":") : ip);

// May this house search go ahead? `left` is how many free searches remain (null once signed in).
async function searchGate(request, env, result) {
  const token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (token && (await verifyIdToken(token, env.FIREBASE_PROJECT_ID, await firebaseKeys()))) return { ok: true, left: null };
  if (!env.DAILY) return { ok: true, left: null };
  const ip = ipNetwork(request.headers.get("CF-Connecting-IP") || "unknown");
  const id = request.headers.get("X-Visitor") || "";
  const visitor = /^[\w-]{8,64}$/.test(id) ? id : `ip-${ip}`;
  const place = `${result.lat.toFixed(4)},${result.lng.toFixed(4)}`;
  const stub = env.DAILY.get(env.DAILY.idFromName("site"));
  const params = new URLSearchParams({ visitor, ip, place });
  return (await stub.fetch(`https://daily.counts/search?${params}`)).json();
}

// ---------- saved things for signed-in visitors ----------

// One small Durable Object per signed-in person, named by their Firebase user id.
export class UserData {
  constructor(state) { this.storage = state.storage; }

  async fetch(request) {
    if (request.method === "PUT") {
      await this.storage.put("data", await request.text());
      await this.storage.put("updated", Date.now());
      return Response.json({ ok: true });
    }
    if (request.method === "DELETE") {
      await this.storage.deleteAll();
      return Response.json({ ok: true });
    }
    const data = await this.storage.get("data");
    return Response.json({ data: data ? JSON.parse(data) : null, updated: (await this.storage.get("updated")) || null });
  }
}

// GET, PUT or DELETE /api/me, with the visitor's Firebase ID token.
async function handleMe(request, env) {
  if (!env.USERS || !signupOn(env)) return json({ error: "accounts aren't set up on this site" }, 503);
  if (!["GET", "PUT", "DELETE"].includes(request.method)) return json({ error: "method not allowed" }, 405);
  const token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const uid = token && (await verifyIdToken(token, env.FIREBASE_PROJECT_ID, await firebaseKeys()));
  if (!uid) return json({ error: "please sign in again" }, 401);
  const limiter = env.API_LIMIT;
  if (limiter && !(await limiter.limit({ key: `${uid}:me` })).success) return json({ error: "too many requests, please wait a minute" }, 429);
  let body;
  if (request.method === "PUT") {
    body = await request.text();
    if (body.length > MAX_SAVED_BYTES) return json({ error: "too much to save" }, 413);
    try { if (typeof JSON.parse(body).data !== "object") throw new Error(); } catch { return json({ error: "bad data" }, 400); }
    body = JSON.stringify(JSON.parse(body).data);
  }
  const stub = env.USERS.get(env.USERS.idFromName(uid));
  return json(await (await stub.fetch("https://user.data/", { method: request.method, body })).json());
}

const signupOn = (env) => Boolean(env.FIREBASE_API_KEY && env.FIREBASE_PROJECT_ID);

// ---------- usage events for the admin dashboard ----------

const EVENT_NAME = /^[a-z][a-z0-9_]{1,39}$/;
const ID = /^[A-Za-z0-9-]{8,64}$/;
const MAX_EVENT_BYTES = 4000;

// The parts of a POST /api/event body worth keeping, trimmed, or null if it isn't one.
function cleanEvent(raw) {
  if (!raw || typeof raw !== "object") return null;
  const event = String(raw.event || "");
  const visitor = String(raw.visitor || "");
  if (!EVENT_NAME.test(event) || !ID.test(visitor)) return null;
  const session = ID.test(String(raw.session || "")) ? String(raw.session) : null;
  let detail = null;
  if (raw.detail && typeof raw.detail === "object" && !Array.isArray(raw.detail)) {
    const kept = {};
    for (const [k, v] of Object.entries(raw.detail).slice(0, 12)) {
      if (!/^[A-Za-z][A-Za-z0-9_]{0,30}$/.test(k)) continue;
      if (typeof v === "string") kept[k] = v.slice(0, 200);
      else if (typeof v === "number" && Number.isFinite(v)) kept[k] = v;
      else if (typeof v === "boolean") kept[k] = v;
    }
    if (Object.keys(kept).length) detail = JSON.stringify(kept);
  }
  const path = typeof raw.path === "string" ? raw.path.slice(0, 200) : null;
  let referrer = null;
  try { if (raw.referrer) referrer = new URL(String(raw.referrer)).hostname.slice(0, 100); } catch { /* not a URL */ }
  return { event, visitor, session, detail, path, referrer };
}

// Rough phone / tablet / desktop, browser and system from a User-Agent header.
function deviceOf(ua = "") {
  const device = /iPad|Tablet|Android(?!.*Mobile)/i.test(ua) ? "tablet" : /Mobi|iPhone|Android/i.test(ua) ? "phone" : "desktop";
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /SamsungBrowser/.test(ua) ? "Samsung"
    : /Firefox\/|FxiOS/.test(ua) ? "Firefox" : /Chrome\/|CriOS/.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Other";
  const os = /iPhone|iPad|iPod/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "macOS"
    : /Windows/.test(ua) ? "Windows" : /CrOS/.test(ua) ? "ChromeOS" : /Linux/.test(ua) ? "Linux" : "Other";
  return { device, browser, os };
}

const looksLikeBot = (ua = "") => !ua || /bot|crawl|spider|slurp|headless|lighthouse|preview/i.test(ua);

// POST /api/event from the site's own pages: one action by one visitor.
async function handleEvent(request, env, ctx, url) {
  const done = new Response(null, { status: 204 });
  if (request.method !== "POST") return json({ error: "POST only" }, 405);
  if (!env.EVENTS) return done;
  let fromHere = false;
  try { fromHere = new URL(request.headers.get("Origin") || request.headers.get("Referer") || "").host === url.host; } catch { /* none */ }
  if (!fromHere) return json({ error: "this endpoint only serves the House Hunt page" }, 403);
  const ua = request.headers.get("User-Agent") || "";
  if (looksLikeBot(ua)) return done;
  if (env.EVENT_LIMIT) {
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    if (!(await env.EVENT_LIMIT.limit({ key: `${ip}:event` })).success) return json({ error: "too many requests" }, 429);
  }
  const text = await request.text();
  if (text.length > MAX_EVENT_BYTES) return json({ error: "too big" }, 413);
  let ev;
  try { ev = cleanEvent(JSON.parse(text)); } catch { ev = null; }
  if (!ev) return json({ error: "bad event" }, 400);

  let uid = null, email = null;
  const token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (token && signupOn(env)) {
    const claims = await verifyIdClaims(token, env.FIREBASE_PROJECT_ID, await firebaseKeys());
    if (claims) { uid = claims.sub; email = claims.email || null; }
  }
  const cf = request.cf || {};
  const { device, browser, os } = deviceOf(ua);
  ctx.waitUntil(env.EVENTS.prepare(
    `INSERT INTO events (ts, visitor, session, uid, email, event, detail, path, referrer, country, region, city, device, browser, os)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(Date.now(), ev.visitor, ev.session, uid, email, ev.event, ev.detail, ev.path, ev.referrer,
    cf.country || null, cf.region || null, cf.city || null, device, browser, os).run()
    .catch((err) => console.error("event not saved", err.message)));
  return done;
}

// ---------- the request handler ----------

const ENDPOINTS = {
  suggest: { limiter: "SUGGEST_LIMIT", cache: true, run: (q) => suggest(q) },
  geocode: { limiter: "GEOCODE_LIMIT", cache: true, run: (q) => geocode(q) },
  routes: { limiter: "API_LIMIT", cache: true, run: (q) => routes(q) },
  distances: { limiter: "API_LIMIT", cache: true, run: (q) => distances(q), service: "routes" },
  transit: { limiter: "API_LIMIT", cache: true, run: (q, env) => transit(q, env) },
  places: { limiter: "API_LIMIT", cache: false, run: (q, env) => googlePlaces(env, q), needs: "GOOGLE_KEY", service: "google" },
};

const disabled = (env, service) => String(env.DISABLE || "").split(",").map((s) => s.trim()).includes(service);

async function handleApi(request, env, ctx, url) {
  const name = url.pathname.slice("/api/".length);

  if (name === "config" || name === "sources") {
    // Each page load that gets the map key is one Google map load; past the daily
    // cap the page draws the OpenStreetMap map instead.
    let mapsKey = disabled(env, "map") ? "" : env.GOOGLE_MAPS_KEY || "";
    if (mapsKey && !(await spend(env, "map", 1, MAP_DAILY_CAP))) mapsKey = "";
    return json({
      google: Boolean(env.GOOGLE_KEY) && !disabled(env, "google"),
      mapsKey,
      disabled: String(env.DISABLE || ""),
      // Firebase's web settings are not secret (the page has to have them), but are kept
      // out of the repository like the other keys.
      firebase: signupOn(env) ? {
        apiKey: env.FIREBASE_API_KEY,
        authDomain: `${env.FIREBASE_PROJECT_ID}.firebaseapp.com`,
        projectId: env.FIREBASE_PROJECT_ID,
        appId: env.FIREBASE_APP_ID || undefined,
      } : null,
      freeSearches: FREE_SEARCHES,
    });
  }

  if (name === "me") return handleMe(request, env);
  if (name === "event") return handleEvent(request, env, ctx, url);

  const endpoint = ENDPOINTS[name];
  if (!endpoint) return json({ error: "not found" }, 404);
  if (request.method !== "GET") return json({ error: "GET only" }, 405);
  const service = endpoint.service || name;
  if (disabled(env, service)) return json({ error: `${service} is switched off for now` }, 503);
  if (endpoint.needs && !env[endpoint.needs]) return json({ error: `no ${service} key configured` }, 400);

  // Only this site's own pages may use these lookups. This stops other sites and
  // casual scripts; it is not strong protection, which is what the limits are for.
  let fromHere = false;
  try { fromHere = new URL(request.headers.get("Referer") || "").host === url.host; } catch { /* no referer */ }
  if (!fromHere) return json({ error: "this endpoint only serves the House Hunt page" }, 403);

  // Per-visitor rate limit (counted per Cloudflare location, so approximate).
  const limiter = env[endpoint.limiter];
  if (limiter) {
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    const { success } = await limiter.limit({ key: `${ip}:${endpoint.limiter}` });
    if (!success) return json({ error: "too many requests, please wait a minute" }, 429, { "Retry-After": "60" });
  }

  const q = url.searchParams;
  try {
    if (!endpoint.cache) return json(await endpoint.run(q, env));
    const key = [...q.entries()].sort().map(([k, v]) => `${k}=${v}`).join("&");
    const { body, hit } = await cached(ctx, name, key, () => endpoint.run(q, env));
    const headers = { "X-Cache": hit ? "hit" : "miss" };
    // A house search (not a commute or pinned place) counts towards the free searches.
    if (name === "geocode" && body.result && request.headers.get("X-Search") === "house" && signupOn(env)) {
      const gate = await searchGate(request, env, body.result);
      if (!gate.ok) return json({ error: `You've used your ${FREE_SEARCHES} free searches. Sign in (free) with Google or your email to keep searching.`, signin: true }, 401);
      return json({ ...body, searchesLeft: gate.left }, 200, headers);
    }
    return json(body, 200, headers);
  } catch (err) {
    return json({ error: err.message }, err.status || 502);   // the page reports this and carries on
  }
}

// Where a page request on another address of this site should go: www.<site> and the
// Worker's own house-hunt.<account>.workers.dev move permanently to https://<site>, same
// path and query. Version preview addresses (<version>-house-hunt...) and localhost stay.
function canonicalRedirect(url, canonicalHost) {
  if (!canonicalHost || url.pathname.startsWith("/api/")) return null;
  const host = url.hostname;
  const isWww = host === `www.${canonicalHost}`;
  const isWorkersDev = host.startsWith("house-hunt.") && host.endsWith(".workers.dev");
  const isPlainHttp = host === canonicalHost && url.protocol === "http:";
  if (!isWww && !isWorkersDev && !isPlainHttp) return null;
  return `https://${canonicalHost}${url.pathname}${url.search}`;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const moved = canonicalRedirect(url, env.CANONICAL_HOST);
    if (moved) return Response.redirect(moved, 301);
    if (url.pathname.startsWith("/api/")) return handleApi(request, env, ctx, url);
    return env.ASSETS.fetch(request);
  },
};

export { photonResult, cleanEvent, deviceOf, canonicalRedirect, legsToRoutes, tableToDistances, summariseTrips, decodePolyline, verifyIdToken, searchAllowance, forgetOldSearches };
