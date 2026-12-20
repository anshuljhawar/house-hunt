#!/usr/bin/env python3
"""Fetch OpenStreetMap places around test cities, as an independent check on the place data.

OpenStreetMap isn't one of Overture's place sources (Meta, Microsoft, Foursquare, All The
Places), so where the two agree a place is very likely real, and where OpenStreetMap has a
place the data lacks, that's a likely gap. tools/coverage.mjs does the comparison.

Run:  python3 tools/osm_truth.py          (writes .cache/osm/<city>.json, reused for 30 days;
      add city names to fetch only those, --force to fetch them again)

Uses the public Overpass API, one query per city with pauses in between, as its usage
policy asks. Data (c) OpenStreetMap contributors, ODbL.
"""

import json
import os
import sys
import time
import urllib.parse
import urllib.request

OUT = os.path.join(os.path.dirname(__file__), "..", ".cache", "osm")
OVERPASS = os.environ.get("OVERPASS_URL", "https://overpass-api.de/api/interpreter")
RADIUS_M = 5000

# Centre of each test area: a downtown and a suburb or two per metro, Canada and the US.
CITIES = {
    "Toronto": (43.6532, -79.3832), "Scarborough": (43.7731, -79.2578), "NorthYork": (43.7615, -79.4111),
    "Mississauga": (43.5890, -79.6441), "Brampton": (43.6833, -79.7666), "Markham": (43.8561, -79.3370),
    "Hamilton": (43.2557, -79.8711), "Waterloo": (43.4643, -80.5204), "Ottawa": (45.4215, -75.6972),
    "Montreal": (45.5088, -73.5542), "Laval": (45.5700, -73.6920), "QuebecCity": (46.8139, -71.2080),
    "Halifax": (44.6488, -63.5752), "Winnipeg": (49.8951, -97.1384), "Calgary": (51.0447, -114.0719),
    "Edmonton": (53.5461, -113.4938), "Vancouver": (49.2827, -123.1207), "Surrey": (49.1913, -122.8490),
    "Burnaby": (49.2488, -122.9805),
    "NewYorkQueens": (40.7282, -73.7949), "Boston": (42.3601, -71.0589), "Philadelphia": (39.9526, -75.1652),
    "WashingtonDC": (38.9072, -77.0369), "Atlanta": (33.7490, -84.3880), "Miami": (25.7617, -80.1918),
    "Chicago": (41.8781, -87.6298), "Naperville": (41.7508, -88.1535), "Houston": (29.7604, -95.3698),
    "Plano": (33.0198, -96.6989), "Austin": (30.2672, -97.7431), "Denver": (39.7392, -104.9903),
    "Phoenix": (33.4484, -112.0740), "LosAngeles": (34.0522, -118.2437), "Irvine": (33.6846, -117.8265),
    "SanJose": (37.3382, -121.8863), "Seattle": (47.6062, -122.3321), "Portland": (45.5152, -122.6784),
    "Minneapolis": (44.9778, -93.2650), "Columbus": (39.9612, -82.9988), "Charlotte": (35.2271, -80.8431),
    "Raleigh": (35.7796, -78.6382), "SaltLakeCity": (40.7608, -111.8910),
    # Smaller cities, where the place data is thinner.
    "Guelph": (43.5448, -80.2482), "Kingston": (44.2312, -76.4860), "Barrie": (44.3894, -79.6903),
    "Sherbrooke": (45.4042, -71.8929), "Moncton": (46.0878, -64.7782), "Saskatoon": (52.1332, -106.6700),
    "RedDeer": (52.2690, -113.8116), "Kelowna": (49.8880, -119.4960), "Nanaimo": (49.1659, -123.9401),
    "StJohns": (47.5615, -52.7126),
    "Boise": (43.6150, -116.2023), "Fargo": (46.8772, -96.7898), "Spokane": (47.6588, -117.4260),
    "BurlingtonVT": (44.4759, -73.2121), "Asheville": (35.5951, -82.5515), "Knoxville": (35.9606, -83.9207),
    "Albuquerque": (35.0844, -106.6504), "LancasterPA": (40.0379, -76.3055), "Tulsa": (36.1540, -95.9928),
    "SiouxFalls": (43.5446, -96.7311), "Bakersfield": (35.3733, -119.0187), "DesMoines": (41.5868, -93.6250),
}
CANADA = {"Toronto", "Scarborough", "NorthYork", "Mississauga", "Brampton", "Markham", "Hamilton", "Waterloo",
          "Ottawa", "Montreal", "Laval", "QuebecCity", "Halifax", "Winnipeg", "Calgary", "Edmonton", "Vancouver",
          "Surrey", "Burnaby", "Guelph", "Kingston", "Barrie", "Sherbrooke", "Moncton", "Saskatoon", "RedDeer",
          "Kelowna", "Nanaimo", "StJohns"}

QUERY = """[out:json][timeout:120];
(
  nwr(around:{r},{lat},{lng})[amenity=school];
  nwr(around:{r},{lat},{lng})[amenity=library];
  nwr(around:{r},{lat},{lng})[amenity=community_centre];
  nwr(around:{r},{lat},{lng})[leisure=sports_centre][access!=private];
  nwr(around:{r},{lat},{lng})[shop=mall];
  nwr(around:{r},{lat},{lng})[shop=supermarket];
  nwr(around:{r},{lat},{lng})[amenity=place_of_worship];
  nwr(around:{r},{lat},{lng})[amenity=pharmacy];
  nwr(around:{r},{lat},{lng})[leisure=park][name];
  nwr(around:{r},{lat},{lng})[amenity=bank];
  nwr(around:{r},{lat},{lng})[amenity=fuel];
  nwr(around:{r},{lat},{lng})[leisure=fitness_centre][access!=private];
  nwr(around:{r},{lat},{lng})[railway=station];
  nwr(around:{r},{lat},{lng})[public_transport=station];
);
out center tags;"""

KEEP_TAGS = ("name", "amenity", "leisure", "shop", "railway", "public_transport", "station", "subway",
             "light_rail", "train", "religion", "access", "school", "isced:level", "disused", "operator")


sys.path.insert(0, os.path.dirname(__file__))
from build_osm_places import bare_import  # noqa: E402


# Banks, gas stations and gyms, added later: `--add-banks` fetches only these into the existing files.
BANKS_QUERY = """[out:json][timeout:120];
(
  nwr(around:{r},{lat},{lng})[amenity=bank];
  nwr(around:{r},{lat},{lng})[amenity=fuel];
  nwr(around:{r},{lat},{lng})[leisure=fitness_centre][access!=private];
);
out center tags;"""
BANKS = lambda t: t.get("amenity") in ("bank", "fuel") or t.get("leisure") == "fitness_centre"


def fetch(lat, lng, query=QUERY):
    body = urllib.parse.urlencode({"data": query.format(r=RADIUS_M, lat=lat, lng=lng)}).encode()
    req = urllib.request.Request(OVERPASS, data=body, headers={"User-Agent": "house-hunt-accuracy-check"})
    with urllib.request.urlopen(req, timeout=180) as res:
        data = json.load(res)
    out = []
    for e in data.get("elements", []):
        c = e.get("center") or e
        if "lat" not in c:
            continue
        tags = e.get("tags", {})
        if bare_import(tags):   # a 2008 GNIS point no one has touched since: often long closed,
            continue            # and left out of the place layer too
        out.append({"lat": round(c["lat"], 6), "lng": round(c["lon"], 6),
                    "tags": {k: v for k, v in tags.items() if k in KEEP_TAGS}})
    return out


# Kinds from tools/build_osm_places.py's region cache, as the tags this file keeps.
KIND_TAGS = {"school": {"amenity": "school"}, "library": {"amenity": "library"},
             "community_centre": {"amenity": "community_centre"}, "pharmacy": {"amenity": "pharmacy"},
             "supermarket": {"shop": "supermarket"}, "mall": {"shop": "mall"}, "park": {"leisure": "park"},
             "station": {"railway": "station"}}
RELIGION = {"church": "christian", "mosque": "muslim", "gurdwara": "sikh", "hindu": "hindu", "jain": "jain",
            "synagogue": "jewish", "buddhist": "buddhist"}


def from_regions(lat, lng):
    """The same places from the OpenStreetMap region cache (.cache/osm-regions), for when every
    Overpass server is down. Only "confirmed" stays independent: these are the layer's own places."""
    import glob, math
    out = []
    paths = {}
    for path in sorted(glob.glob(os.path.join(os.path.dirname(OUT), "osm-regions", "*.json"))):
        paths[os.path.basename(path).split(".")[0]] = path   # the newest version of each region
    for path in paths.values():
        with open(path, encoding="utf-8") as f:
            rows = json.load(f)
        for name, kind, plat, plng in rows:
            if abs(plat - lat) > 0.05 or abs(plng - lng) > 0.07:
                continue
            if math.hypot((plng - lng) * 111320 * math.cos(math.radians(lat)), (plat - lat) * 111320) > RADIUS_M:
                continue
            if kind.startswith("worship_"):
                tags = {"amenity": "place_of_worship", "religion": RELIGION.get(kind[8:], "other")}
            else:
                tags = dict(KIND_TAGS.get(kind, {}))
            out.append({"lat": plat, "lng": plng, "tags": {"name": name, **tags}})
    return out


def main():
    os.makedirs(OUT, exist_ok=True)
    only = set(a for a in sys.argv[1:] if not a.startswith("--"))
    order = list(CITIES.items())
    if "--reverse" in sys.argv:   # a second copy on another server works from the other end
        order.reverse()
    for city, (lat, lng) in order:
        if only and city not in only:
            continue
        path = os.path.join(OUT, f"{city}.json")
        if "--add-banks" in sys.argv:
            if not os.path.exists(path):
                continue
            with open(path, encoding="utf-8") as f:
                saved = json.load(f)
            if any(BANKS(p["tags"]) for p in saved["places"]):
                continue
            for attempt in range(4):
                try:
                    extra = fetch(lat, lng, BANKS_QUERY)
                    break
                except Exception as e:  # busy server: wait and retry
                    print(f"{city}: {e}; retrying", file=sys.stderr)
                    time.sleep(30 * (attempt + 1))
            else:
                continue
            saved["places"] += extra
            with open(path, "w", encoding="utf-8") as f:
                json.dump(saved, f, ensure_ascii=False)
            print(f"{city}: +{len(extra)}")
            time.sleep(5)
            continue
        if os.path.exists(path) and time.time() - os.path.getmtime(path) < 30 * 86400 and "--force" not in sys.argv:
            continue
        for attempt in range(3):
            try:
                places = from_regions(lat, lng) if "--from-regions" in sys.argv else fetch(lat, lng)
                break
            except Exception as e:  # busy server: wait and retry
                print(f"{city}: {e}; retrying", file=sys.stderr)
                time.sleep(30 * (attempt + 1))
        else:
            continue
        with open(path, "w", encoding="utf-8") as f:
            json.dump({"city": city, "country": "CA" if city in CANADA else "US", "lat": lat, "lng": lng,
                       "radius": RADIUS_M, "places": places}, f, ensure_ascii=False)
        print(f"{city}: {len(places)}")
        time.sleep(0 if "--from-regions" in sys.argv else 5)


if __name__ == "__main__":
    main()
