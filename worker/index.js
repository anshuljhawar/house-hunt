// Cloudflare Worker for House Hunt.
// Static files in ./public are served by Cloudflare directly. This Worker only
// answers /api/*: it looks up extra places from Google Places and Foursquare so
// the API keys (stored as Worker secrets) never reach the browser.
// It mirrors serve.py, which does the same job when running locally.

const GOOGLE_URL = "https://places.googleapis.com/v1/places:searchText";
const GOOGLE_FIELDS = "places.id,places.displayName,places.formattedAddress,places.location,places.googleMapsUri,places.types,nextPageToken";
const GOOGLE_MAX_PAGES = 2;            // 20 places per page; each page is one billable request
const FOURSQUARE_URL = "https://places-api.foursquare.com/places/search";
const FOURSQUARE_VERSION = "2025-06-17";
const FOURSQUARE_CACHE_DAYS = 7;       // its free plan is small, so answers are reused
const GOOGLE_MEMORY_MINUTES = 60;      // Google results are never stored, only held in memory briefly

const memory = new Map();              // lives only as long as this Worker instance

const json = (payload, status = 200) => new Response(JSON.stringify(payload), {
  status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
});

async function fetchJson(url, init) {
  const res = await fetch(url, init);
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { /* not JSON */ }
  if (!res.ok) {
    const detail = body?.error?.message || body?.message || text;
    throw new Error(`${res.status}: ${String(detail).slice(0, 300)}`);
  }
  return body;
}

async function googlePlaces(key, query, lat, lng, radius) {
  const dLat = radius / 111320;
  const dLng = radius / (111320 * Math.cos(lat * Math.PI / 180));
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
    const answer = await fetchJson(GOOGLE_URL, { method: "POST", headers, body: JSON.stringify(body) });
    for (const p of answer.places || []) {
      if (p.location?.latitude == null) continue;
      places.push({
        name: p.displayName?.text || "",
        address: p.formattedAddress || "",
        lat: p.location.latitude, lng: p.location.longitude,
        url: p.googleMapsUri || "",
        categories: p.types || [],
      });
    }
    if (!answer.nextPageToken) break;
    body.pageToken = answer.nextPageToken;
  }
  return places;
}

async function foursquarePlaces(key, query, lat, lng, radius) {
  const params = new URLSearchParams({ query, ll: `${lat},${lng}`, radius: Math.round(Math.min(radius, 100000)), limit: 50 });
  const answer = await fetchJson(`${FOURSQUARE_URL}?${params}`, {
    headers: { Accept: "application/json", Authorization: `Bearer ${key}`, "X-Places-Api-Version": FOURSQUARE_VERSION },
  });
  const places = [];
  for (const p of answer.results || []) {
    const main = p.geocodes?.main || {};
    const pLat = p.latitude ?? main.latitude, pLng = p.longitude ?? main.longitude;
    if (pLat == null || pLng == null) continue;
    const id = p.fsq_place_id || p.fsq_id || "";
    places.push({
      name: p.name || "",
      address: p.location?.formatted_address || "",
      lat: pLat, lng: pLng,
      url: id ? `https://foursquare.com/v/${id}` : "",
      categories: (p.categories || []).map((c) => c.name || ""),
    });
  }
  return places;
}

const SOURCES = {
  google: { secret: "GOOGLE_KEY", search: googlePlaces },
  foursquare: { secret: "FOURSQUARE_KEY", search: foursquarePlaces },
};

async function places(url, env, ctx) {
  const q = url.searchParams;
  const source = SOURCES[q.get("source")];
  const text = q.get("q");
  const [lat, lng, radius] = ["lat", "lng", "radius"].map((name) => Number(q.get(name)));
  if (!source || !text || ![lat, lng, radius].every(Number.isFinite) || radius <= 0) {
    return json({ error: "expected source, q, lat, lng and radius" }, 400);
  }
  const key = env[source.secret];
  if (!key) return json({ error: `no ${q.get("source")} key configured` }, 400);

  const cacheKey = `${q.get("source")}|${text.toLowerCase()}|${lat.toFixed(4)}|${lng.toFixed(4)}|${Math.round(radius)}`;
  const isFoursquare = q.get("source") === "foursquare";
  const edgeKey = new Request(`https://house-hunt.cache/${encodeURIComponent(cacheKey)}`);

  if (isFoursquare) {
    const hit = await caches.default.match(edgeKey);
    if (hit) return json({ places: await hit.json() });
  } else {
    const hit = memory.get(cacheKey);
    if (hit && Date.now() - hit.at < GOOGLE_MEMORY_MINUTES * 60000) return json({ places: hit.places });
  }

  let found;
  try {
    found = await source.search(key, text, lat, lng, radius);
  } catch (err) {
    return json({ error: err.message }, 502);   // the page reports this and carries on without the source
  }

  if (isFoursquare) {
    ctx.waitUntil(caches.default.put(edgeKey, new Response(JSON.stringify(found), {
      headers: { "Content-Type": "application/json", "Cache-Control": `public, max-age=${FOURSQUARE_CACHE_DAYS * 86400}` },
    })));
  } else {
    memory.set(cacheKey, { at: Date.now(), places: found });
  }
  return json({ places: found });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/api/sources") {
      const config = Object.fromEntries(Object.entries(SOURCES).map(([name, s]) => [name, Boolean(env[s.secret])]));
      // The map key runs in the browser, so unlike the others it is sent to the page.
      // Restrict it in Google Cloud to the Maps JavaScript API and to this site's address.
      config.mapsKey = env.GOOGLE_MAPS_KEY || "";
      return json(config);
    }
    if (url.pathname === "/api/places") {
      if (request.method !== "GET") return json({ error: "GET only" }, 405);
      // Only this site's own pages may spend the keys' quota. It stops other sites and
      // casual scripts from using this endpoint; it is not strong protection.
      let fromHere = false;
      try { fromHere = new URL(request.headers.get("Referer") || "").host === url.host; } catch { /* no referer */ }
      if (!fromHere) return json({ error: "this endpoint only serves the House Hunt page" }, 403);
      return places(url, env, ctx);
    }
    return env.ASSETS.fetch(request);
  },
};
