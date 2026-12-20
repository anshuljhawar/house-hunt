#!/usr/bin/env python3
"""Build a second source of places from OpenStreetMap, to fill gaps in the Overture data.

Overture misses many places that matter when choosing a house: city community centres
inside parks ("Stude Community Center", Houston), public library branches ("Toronto Public
Library - Palmerston"), small parks, schools and places of worship. OpenStreetMap often
has them. These are kept apart from the Overture tiles because OpenStreetMap is under the
ODbL; the page adds them to a category (its `osm` kinds) only where no Overture place is
the same.

Reads Geofabrik's extract of each state and province (https://download.geofabrik.de,
about 14 GB in all, one at a time) with pyosmium (pip install osmium), and keeps only
named places of the kinds below, a few MB per region, in .cache/osm-regions/.

Writes public/data/osm/:
  meta.json            tile list, kinds and field names
  t/<lat>_<lng>.json   places in each 2° cell (south-west corner): [name, kind, lat, lng]

Run:  python3 tools/build_osm_places.py               (first run about an hour)
      python3 tools/build_osm_places.py --refresh=16    (re-read only the 16 oldest regions;
                                                       the weekly osm-places workflow does this)
      python3 tools/build_osm_places.py US-VT           (just those regions, for a quick look)
      python3 tools/build_osm_places.py --cached-only   (no downloads: tiles from what's cached)
      python3 tools/build_osm_places.py --fetch-only    (downloads only, no tiles)
Data (c) OpenStreetMap contributors, ODbL-1.0.
"""

import datetime
import glob
import json
import math
import os
import queue
import re
import socket
import sys
import threading
import time
import urllib.request
from collections import defaultdict

HERE = os.path.dirname(__file__)
OUT = os.path.join(HERE, "..", "public", "data", "osm")
CACHE = os.path.join(HERE, "..", ".cache", "osm-regions")
USER_AGENT = "HouseHunt/1.0 (+https://github.com/anshuljhawar/house-hunt)"
GEOFABRIK_INDEX = "https://download.geofabrik.de/index-v1-nogeom.json"
DOWNLOADS = os.path.join(HERE, "..", ".cache", "osm-extracts")
CELL = 1   # degrees; a search loads 1-4 tiles (New York's, the largest, is 730 KB, 206 KB gzipped)
US = ("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND "
      "OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY").split()
CA = "AB BC MB NB NL NS NT NU ON PE QC SK YT".split()
REGIONS = [f"US-{s}" for s in US] + [f"CA-{p}" for p in CA]

# Tag keys worth reading at all; kind_of() decides the rest.
KEYS = ("amenity", "shop", "leisure", "railway")
SPORTS_NAME = re.compile(r"community|recreation|\brec\b|ymca|leisure|aquatic|civic|arena", re.I)

# Filed as fitness centres, but not what someone looking for a gym wants.
STUDIO = re.compile(r"yoga|pilates|\bbarre?\b|lagree|megaformer|solidcore|karat|martial|ji?u.?jitsu|taekwondo|danc|cycl|\bspin"
                    r"|climb|boulder|escalade|stretch|therap|wellness", re.I)

RELIGIONS = {"christian": "church", "muslim": "mosque", "sikh": "gurdwara", "hindu": "hindu", "jewish": "synagogue",
             "buddhist": "buddhist", "jain": "jain"}


PUBLIC_SERVICES = ("hospital", "police", "fire_station", "post_office", "cinema", "university", "college")


# Kinds most people map without a name: 94% of Alberta's 5,094 playgrounds and 45% of its dog
# parks have none. They're kept nameless in the cache and named by name_by_place().
UNNAMED = ("playground", "dog_park")


def kind_of(t):
    """The place's kind, as the categories name it, or None to leave it out."""
    a = t.get("amenity")
    if t.get("disused") or t.get("abandoned"):
        return None
    if t.get("leisure") == "golf_course":   # members' clubs are tagged private, and are still courses
        return "golf_course"
    # A private park or school ground is out; a veterans' hospital or police station tagged
    # private ("Jesse Brown VA Medical Center") is still one.
    if t.get("access") == "private" and a not in PUBLIC_SERVICES:
        return None
    # A playground or dog park for tenants, guests or customers only.
    if t.get("leisure") in UNNAMED and t.get("access") in ("no", "customers", "residents", "permit"):
        return None
    if a in PUBLIC_SERVICES:
        return "university" if a == "college" else a
    if a == "community_centre" or (t.get("leisure") == "sports_centre" and SPORTS_NAME.search(t.get("name", ""))):
        return "community_centre"
    if a in ("library", "bank", "fuel"):
        return a
    # A hotel's, office's or building's own gym isn't one to join.
    if t.get("leisure") == "fitness_centre" and t.get("access") not in ("customers", "residents", "no", "permit"):
        return None if STUDIO.search(f"{t.get('sport', '')} {t.get('name', '')}") else "fitness_centre"
    if a in ("childcare", "kindergarten"):
        return "childcare"
    if a in ("clinic", "doctors", "dentist"):
        return a
    if a == "school":
        return "school"
    if a == "pharmacy":
        return "pharmacy"
    if a == "place_of_worship":
        return f"worship_{RELIGIONS.get(t.get('religion', ''), 'other')}"
    if t.get("shop") == "supermarket":
        return "supermarket"
    if t.get("shop") == "mall":
        return "mall"
    if t.get("leisure") == "park":
        return "park"
    if t.get("leisure") in ("playground", "dog_park"):
        return t.get("leisure")
    if t.get("leisure") == "ice_rink":
        return "ice_rink"
    if t.get("leisure") in ("swimming_pool", "water_park") or (t.get("leisure") == "sports_centre" and "swimming" in t.get("sport", "")):
        return "pool" if t.get("access") not in ("customers", "residents", "no", "permit") else None
    if a == "veterinary":
        return "veterinary"
    if a == "bus_station":
        return "bus_station"
    if a == "charging_station" and t.get("motorcar") != "no" and t.get("access") not in ("customers", "permissive_customers"):
        return "charging_station"   # car chargers open to the public (not e-bike docks or a hotel's guests')
    if t.get("railway") == "station" and t.get("station") != "funicular" and t.get("usage") != "tourism":
        return "station"
    return None


# Mapped by people: an address, contact or detail. The US government's GNIS import (2008)
# added thousands of schools and churches as bare points, many long closed.
DETAIL = re.compile(r"^(addr:|contact:|website|url|phone|operator|opening_hours|isced|grades|denomination|wheelchair|wikidata|brand)")


def bare_import(t):
    """A GNIS point no one has added anything to since: likely gone or misplaced."""
    return "gnis:feature_id" in t and not any(DETAIL.match(k) for k in t)


# GitHub's Ubuntu 26.04 runners have no IPv6 route, yet resolve Geofabrik to IPv6 first: every
# download failed with "Network is unreachable" (December 2026). Try IPv4 addresses first.
_getaddrinfo = socket.getaddrinfo
socket.getaddrinfo = lambda *a, **k: sorted(_getaddrinfo(*a, **k), key=lambda r: r[0] != socket.AF_INET)


def fetch_url(url):
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    return urllib.request.urlopen(req, timeout=600)


_index = None
def extract_url(code):
    """Geofabrik's .osm.pbf link for a region, from its index (ISO 3166-2 codes)."""
    global _index
    if _index is None:
        with fetch_url(GEOFABRIK_INDEX) as res:
            _index = {}
            for f in json.load(res)["features"]:
                p = f["properties"]
                for iso in p.get("iso3166-2") or []:
                    _index.setdefault(iso, p["urls"]["pbf"])
    return _index[code]


# Raise when kind_of() keeps a new kind, so every region is downloaded again
# (2: hospitals, universities, police, fire stations, post offices, cinemas,
# golf courses, playgrounds, dog parks, bus stations).
# Until a region has been, the build reads its older copy.
CACHE_VERSION = 6   # 3: charging stations; 4: banks, gas stations, gyms; 5: clinics, doctors, dentists, childcare, edit dates;
#                     6: playgrounds and dog parks without a name; vets; pools and ice rinks (not used yet)


# Businesses that close or move while their OpenStreetMap entry stays. Their rows in the cache
# carry a fifth field: the day the place was last edited or checked.
# RECENT ones go into the tiles only when that was in the last two years. Of those that only
# OpenStreetMap had and that were edited since mid-2024, Google Maps showed 13 of 13 banks and
# 12 of 16 daycares at the spot; of those not touched since 2021, 3 of 7 (December 2026).
# Clinics and doctors are mostly specialists; the clinic list keeps those named like a clinic.
# HELD ones stay out: too many gyms are gone even so (4 of 7 there), few dentists are missing, and
# most recreation centres' pools and rinks have no name (Brampton: 2 of Google's 27 pools).
RECENT = {"bank", "childcare", "clinic", "doctors", "veterinary"}
HELD = {"fitness_centre", "dentist", "pool", "ice_rink"}
RECENT_DAYS = 730


def usable(row, today=None):
    """Whether a cached row belongs in the tiles."""
    if row[1] in RECENT:
        oldest = (today or datetime.date.today()) - datetime.timedelta(days=RECENT_DAYS)
        return bool(row[0]) and len(row) > 4 and row[4] >= oldest.isoformat()
    return row[1] not in HELD


def cache_path(code):
    return os.path.join(CACHE, f"{code}.v{CACHE_VERSION}.json")


def readable(code):
    """The region's newest cached copy, or None."""
    for path in [cache_path(code)] + [os.path.join(CACHE, f"{code}.v{v}.json") for v in range(CACHE_VERSION - 1, 1, -1)] \
            + [os.path.join(CACHE, f"{code}.json")]:
        if os.path.exists(path):
            return path
    return None


CHECKED = ("check_date", "survey:date", "check_date:opening_hours")


def places_in(pbf):
    """[name, kind, lat, lng] for each named place of a kind we keep: points as they are,
    buildings and park outlines at the middle of their outer edge."""
    import osmium   # only needed when reading extracts
    rows = []
    fp = osmium.FileProcessor(pbf).with_locations().with_areas().with_filter(osmium.filter.KeyFilter(*KEYS))
    for o in fp:
        if o.is_way() or o.is_relation():
            continue   # each closed way and multipolygon also comes back as an area, handled below
        t = {k: v for k, v in o.tags}
        name = t.get("name", "").strip()
        if not name and t.get("amenity") == "charging_station":   # most are unnamed: "ChargePoint", "Tesla Supercharger"
            name = (t.get("brand") or t.get("network") or t.get("operator") or "EV charging").strip()
        if not name and t.get("amenity") == "fuel":   # many have only a brand: "Shell", "Petro-Canada"
            name = (t.get("brand") or t.get("operator") or "").strip()
        kind = (name or t.get("leisure") in UNNAMED) and kind_of(t)
        if not kind or (o.is_node() and bare_import(t)):
            continue
        if o.is_node():
            if not o.location.valid():
                continue
            lat, lng = o.location.lat, o.location.lon
        else:   # an area
            pts = [(n.lat, n.lon) for ring in o.outer_rings() for n in ring if n.location.valid()]
            if not pts:
                continue
            lat, lng = sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)
        row = [name, kind, round(lat, 5), round(lng, 5)]
        if kind in HELD or kind in RECENT:
            row.append(max([o.timestamp.strftime("%Y-%m-%d")] + [t[k][:10] for k in CHECKED if re.match(r"20\d\d-", t.get(k, ""))]))
        rows.append(row)
    return rows


def download(code, _worker=None):
    """Download a region's extract, keep its places in the cache, and delete the extract."""
    os.makedirs(DOWNLOADS, exist_ok=True)
    pbf = os.path.join(DOWNLOADS, f"{code}.osm.pbf")
    for attempt in range(3):
        try:
            with fetch_url(extract_url(code)) as res, open(pbf, "wb") as f:
                while chunk := res.read(1 << 20):
                    f.write(chunk)
            break
        except Exception as e:
            print(f"  {code}: {e}; waiting", file=sys.stderr)
            time.sleep(30 * (attempt + 1))
    else:
        return False
    try:
        rows = places_in(pbf)
    finally:
        os.remove(pbf)
    for old in glob.glob(os.path.join(CACHE, f"{code}.*json")):   # older versions
        os.remove(old)
    with open(cache_path(code), "w", encoding="utf-8") as f:
        json.dump(rows, f, ensure_ascii=False)
    print(f"{code}: {len(rows)}", flush=True)
    return True


def refresh(codes, limit, workers=2):
    """Download regions missing from the cache, and up to `limit` of the oldest others
    (older than 6 days), two at a time."""
    os.makedirs(CACHE, exist_ok=True)
    age = lambda c: time.time() - os.path.getmtime(cache_path(c))
    missing = [c for c in codes if not os.path.exists(cache_path(c))]
    stale = sorted((c for c in codes if c not in missing and age(c) > 6 * 86400), key=age, reverse=True)
    todo = queue.Queue()
    for c in missing + stale[:limit]:
        todo.put(c)
    todo_count = todo.qsize()
    failed = []

    def worker():
        while True:
            try:
                code = todo.get_nowait()
            except queue.Empty:
                return
            try:
                ok = download(code)
            except Exception as e:   # a broken extract: keep the older copy, if any
                print(f"  {code}: {e}", file=sys.stderr)
                ok = False
            if not ok:
                failed.append(code)

    threads = [threading.Thread(target=worker) for _ in range(workers)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    lost = [c for c in failed if not readable(c)]
    if lost:
        raise SystemExit(f"no data for {' '.join(lost)}")
    # Older copies keep the site going, but most failing means the downloads are broken.
    if len(failed) > todo_count / 2:
        raise SystemExit(f"{len(failed)} of {todo_count} downloads failed: {' '.join(sorted(failed))}")


def dedupe(rows):
    """The same place drawn as a building and a point: same name and kind within 150 m."""
    seen, out = defaultdict(list), []
    for r in rows:
        key = (r[0].lower(), r[1])
        if any(abs(r[2] - p[2]) < 0.0014 and abs(r[3] - p[3]) < 0.002 for p in seen[key]):
            continue
        seen[key].append(r)
        out.append(r)
    return out


def name_by_place(rows, within=250):
    """Nameless playgrounds and dog parks named after the nearest park, else school, whose
    middle is close: "Playground at Elm Park"; on their own they're just "Playground"."""
    hosts = defaultdict(list)
    for r in rows:
        if r[0] and r[1] in ("park", "school", "community_centre"):
            hosts[(math.floor(r[2] * 200), math.floor(r[3] * 200))].append(r)
    out = []
    for r in rows:
        if r[0]:
            out.append(r)
            continue
        a, b = math.floor(r[2] * 200), math.floor(r[3] * 200)
        best, best_d = None, None
        for h in (h for i in (-1, 0, 1) for j in (-1, 0, 1) for h in hosts.get((a + i, b + j), [])):
            d = math.hypot((h[2] - r[2]) * 111320, (h[3] - r[3]) * 111320 * math.cos(math.radians(r[2])))
            rank = (h[1] != "park", d)
            if d <= within and (best is None or rank < best_d):
                best, best_d = h, rank
        what = "Dog park" if r[1] == "dog_park" else "Playground"
        out.append([f"{what} at {best[0]}" if best else what] + r[1:])
    return out


def main():
    codes = [c for c in sys.argv[1:] if re.match(r"^(US|CA)-[A-Z]{2}$", c)] or REGIONS
    limit = int(next((a.split("=", 1)[1] for a in sys.argv if a.startswith("--refresh=")), len(codes)))
    if "--cached-only" in sys.argv:   # the deploy: no downloads, whatever the weekly job left
        have = [c for c in codes if readable(c)]
        if len(have) < len(codes):
            print(f"osm: {len(codes) - len(have)} regions not downloaded yet: {' '.join(sorted(set(codes) - set(have)))}")
        if not have:
            return
        codes = have
    else:
        refresh(codes, limit, int(os.environ.get("OSM_WORKERS", "2")))
    if "--fetch-only" in sys.argv:
        return
    rows = []
    for code in codes:
        with open(readable(code), encoding="utf-8") as f:
            rows += [r[:4] for r in json.load(f) if usable(r)]
    rows = dedupe(name_by_place(rows))
    if len(codes) == len(REGIONS) and len(rows) < 400000:   # a full run has about 560,000; far fewer means it broke
        raise SystemExit(f"only {len(rows)} places; not writing")
    cells = defaultdict(list)
    for r in rows:
        cells[(math.floor(r[2] / CELL) * CELL, math.floor(r[3] / CELL) * CELL)].append(r)
    os.makedirs(os.path.join(OUT, "t"), exist_ok=True)
    for name in os.listdir(os.path.join(OUT, "t")):
        os.remove(os.path.join(OUT, "t", name))
    for (a, b), items in cells.items():
        with open(os.path.join(OUT, "t", f"{a}_{b}.json"), "w", encoding="utf-8") as f:
            json.dump(items, f, ensure_ascii=False, separators=(",", ":"))
    kinds = defaultdict(int)
    for r in rows:
        kinds[r[1]] += 1
    meta = {"cell": CELL, "fields": ["name", "kind", "lat", "lng"], "tiles": sorted(f"{a}_{b}" for a, b in cells),
            "kinds": dict(sorted(kinds.items())), "built": time.strftime("%Y-%m-%d"),
            "licence": "(c) OpenStreetMap contributors, ODbL-1.0"}
    with open(os.path.join(OUT, "meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, separators=(",", ":"))
    print(f"osm: {len(rows)} places in {len(cells)} cells; {dict(kinds)}")


if __name__ == "__main__":
    main()
