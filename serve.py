#!/usr/bin/env python3
"""Run House Hunt locally.

Serves this folder (telling the browser never to cache, so edits show up on
reload) and, if you add API keys to keys.json, looks up extra places from
Google Places and Foursquare on the page's behalf. Keys stay on this machine:
the page asks this server, and this server asks Google or Foursquare.
"""
import http.server
import json
import math
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 4317
ROOT = os.path.dirname(os.path.abspath(__file__))
PUBLIC = os.path.join(ROOT, "public")      # the only folder that is served
KEYS_FILE = os.path.join(ROOT, "keys.json")

GOOGLE_URL = "https://places.googleapis.com/v1/places:searchText"
GOOGLE_FIELDS = "places.id,places.displayName,places.formattedAddress,places.location,places.googleMapsUri,places.types,nextPageToken"
GOOGLE_MAX_PAGES = 2          # 20 places per page; each page is one billable request
FOURSQUARE_URL = "https://places-api.foursquare.com/places/search"
FOURSQUARE_VERSION = "2025-06-17"

# Foursquare's free plan allows only a few hundred calls, so its answers are kept
# on disk for a week and reused. Google's terms don't allow storing results, so
# those are kept in memory only, until the server stops.
CACHE_FILE = os.path.join(ROOT, ".cache", "foursquare.json")
CACHE_DAYS = 7
_cache = {}


def load_disk_cache():
    try:
        with open(CACHE_FILE, encoding="utf-8") as f:
            saved = json.load(f)
    except (OSError, ValueError):
        return
    cutoff = time.time() - CACHE_DAYS * 86400
    for key, entry in saved.items():
        if entry.get("at", 0) >= cutoff:
            _cache[key] = entry


def save_disk_cache():
    keep = {key: entry for key, entry in _cache.items() if key.startswith("foursquare|")}
    os.makedirs(os.path.dirname(CACHE_FILE), exist_ok=True)
    with open(CACHE_FILE, "w", encoding="utf-8") as f:
        json.dump(keep, f)


def load_keys():
    """Read keys.json on every request, so adding a key needs no restart."""
    try:
        with open(KEYS_FILE, encoding="utf-8") as f:
            keys = json.load(f)
    except (OSError, ValueError):
        return {}
    return {name: value.strip() for name, value in keys.items() if isinstance(value, str) and value.strip()}


def fetch_json(url, headers, body=None):
    data = json.dumps(body).encode() if body is not None else None
    request = urllib.request.Request(url, data=data, headers=headers)
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            return json.load(response)
    except urllib.error.HTTPError as err:
        detail = err.read().decode("utf-8", "replace")
        try:
            parsed = json.loads(detail)
            detail = (parsed.get("error") or {}).get("message") or parsed.get("message") or detail
        except (ValueError, AttributeError):
            pass
        raise RuntimeError(f"{err.code}: {str(detail)[:300]}") from None


def google_places(key, query, lat, lng, radius):
    d_lat = radius / 111320
    d_lng = radius / (111320 * math.cos(math.radians(lat)))
    body = {
        "textQuery": query,
        "pageSize": 20,
        "locationRestriction": {"rectangle": {
            "low": {"latitude": lat - d_lat, "longitude": lng - d_lng},
            "high": {"latitude": lat + d_lat, "longitude": lng + d_lng},
        }},
    }
    headers = {"Content-Type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": GOOGLE_FIELDS}
    places = []
    for _ in range(GOOGLE_MAX_PAGES):
        answer = fetch_json(GOOGLE_URL, headers, body)
        for p in answer.get("places", []):
            location = p.get("location") or {}
            if "latitude" not in location:
                continue
            places.append({
                "name": (p.get("displayName") or {}).get("text", ""),
                "address": p.get("formattedAddress", ""),
                "lat": location["latitude"], "lng": location["longitude"],
                "url": p.get("googleMapsUri", ""),
                "categories": p.get("types") or [],
            })
        token = answer.get("nextPageToken")
        if not token:
            break
        body["pageToken"] = token
    return places


def foursquare_places(key, query, lat, lng, radius):
    params = urllib.parse.urlencode({
        "query": query, "ll": f"{lat},{lng}", "radius": int(min(radius, 100000)), "limit": 50,
    })
    headers = {
        "Accept": "application/json",
        "Authorization": f"Bearer {key}",
        "X-Places-Api-Version": FOURSQUARE_VERSION,
    }
    answer = fetch_json(f"{FOURSQUARE_URL}?{params}", headers)
    places = []
    for p in answer.get("results", []):
        main = (p.get("geocodes") or {}).get("main") or {}
        p_lat, p_lng = p.get("latitude", main.get("latitude")), p.get("longitude", main.get("longitude"))
        if p_lat is None or p_lng is None:
            continue
        place_id = p.get("fsq_place_id") or p.get("fsq_id") or ""
        places.append({
            "name": p.get("name", ""),
            "address": (p.get("location") or {}).get("formatted_address", ""),
            "lat": p_lat, "lng": p_lng,
            "url": f"https://foursquare.com/v/{place_id}" if place_id else "",
            "categories": [c.get("name", "") for c in p.get("categories") or []],
        })
    return places


SOURCES = {"google": google_places, "foursquare": foursquare_places}


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=PUBLIC, **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def send_json(self, payload, status=200):
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        url = urllib.parse.urlparse(self.path)
        if url.path == "/api/sources":
            keys = load_keys()
            config = {name: name in keys for name in SOURCES}
            # The map key runs in the browser, so unlike the others it is sent to the page.
            # Restrict it in Google Cloud to the Maps JavaScript API and to your own addresses.
            config["mapsKey"] = keys.get("googleMaps", "")
            self.send_json(config)
        elif url.path == "/api/places":
            self.places(urllib.parse.parse_qs(url.query))
        elif os.path.basename(url.path) == "keys.json":
            self.send_error(404)   # never hand the keys to the browser
        else:
            super().do_GET()

    def places(self, query):
        try:
            source = query["source"][0]
            text = query["q"][0]
            lat, lng, radius = (float(query[name][0]) for name in ("lat", "lng", "radius"))
            search = SOURCES[source]
        except (KeyError, ValueError):
            self.send_json({"error": "expected source, q, lat, lng and radius"}, 400)
            return
        key = load_keys().get(source)
        if not key:
            self.send_json({"error": f"no {source} key in keys.json"}, 400)
            return
        cache_key = f"{source}|{text.lower()}|{lat:.4f}|{lng:.4f}|{round(radius)}"
        if cache_key not in _cache:
            try:
                _cache[cache_key] = {"at": time.time(), "places": search(key, text, lat, lng, radius)}
            except Exception as err:  # report any upstream failure to the page
                self.send_json({"error": str(err)}, 502)
                return
            if source == "foursquare":
                save_disk_cache()
        self.send_json({"places": _cache[cache_key]["places"]})


if __name__ == "__main__":
    load_disk_cache()
    with http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Handler) as server:
        found = ", ".join(sorted(set(load_keys()) & set(SOURCES))) or "none (OpenStreetMap only)"
        print(f"House Hunt running at http://localhost:{PORT}")
        print(f"Extra place sources with keys: {found}")
        server.serve_forever()
