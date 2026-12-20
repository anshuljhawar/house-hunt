#!/usr/bin/env python3
"""Build the house age map data for Ontario from the 2021 census.

The census asks every fourth household when their home was built, and Statistics Canada
publishes the counts by period (1960 or before, 1961 to 1980, ... 2016 to 2021) for each
dissemination area, a block of roughly 400 to 700 people. This script puts each area at
the centre of its outline and adds the counts up in hexagons at three sizes, for the map
on /tools/house-age-map/.

Sources (both Statistics Canada, Open Government Licence - Canada):
  - Census Profile 2021, through the census SDMX API (api.statcan.gc.ca)
  - 2021 cartographic boundary files, through StatCan's ArcGIS service (geo.statcan.gc.ca)

Writes public/data/house-age/:
  meta.json       periods, hex sizes, Ontario totals, sources
  h<level>.json   {"size": metres, "cells": [[q, r, n1, n2, ... n8], ...]}
                  q, r: axial coordinates of a pointy-top hexagon in Web Mercator metres
                  n1..n8: occupied homes built in each period

Run:  python3 tools/build_house_age.py      (about 2 minutes, no API keys needed)
"""

import csv
import io
import json
import math
import os
import sys
import time
import urllib.parse
import urllib.request

USER_AGENT = "HouseHunt/1.0 (+https://github.com/anshuljhawar/house-hunt)"
ROOT = os.path.join(os.path.dirname(__file__), "..")
OUT = os.path.join(ROOT, "public", "data", "house-age")
CACHE = os.path.join(ROOT, ".cache", "house-age")
PROVINCE = "35"   # Ontario

# Census Profile characteristic codes: occupied private dwellings by period of construction.
PERIODS = [
    ("1427", "1960 or before", 1920, 1961),   # open-ended; 1920 is only a floor for the estimate
    ("1428", "1961 to 1980", 1961, 1981),
    ("1429", "1981 to 1990", 1981, 1991),
    ("1430", "1991 to 2000", 1991, 2001),
    ("1431", "2001 to 2005", 2001, 2006),
    ("1432", "2006 to 2010", 2006, 2011),
    ("1433", "2011 to 2015", 2011, 2016),
    ("1434", "2016 to 2021", 2016, 2022),
]
SDMX = ("https://api.statcan.gc.ca/census-recensement/profile/sdmx/rest/data/STC_CP,DF_DA/"
        "A5..1." + "+".join(p[0] for p in PERIODS) + ".1")
BOUNDARIES = "https://geo.statcan.gc.ca/geo_wa/rest/services/2021/Cartographic_boundary_files/MapServer/12/query"

# Hexagon sizes, centre to corner, in true kilometres at about 44°N. The map picks one by zoom.
LEVELS = [12, 4, 1.4]
REF_LAT = 44.0
MIN_HOMES = 20          # hexagons with fewer homes are left out: too few to say anything
MIN_AREAS = 19000       # Ontario has 20,180 areas with data; fewer means something broke


def fetch(url, accept=None, tries=4):
    headers = {"User-Agent": USER_AGENT}
    if accept:
        headers["Accept"] = accept
    for attempt in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=300) as res:
                return res.read()
        except Exception as e:
            if attempt == tries - 1:
                raise
            print(f"  retrying after {e}", file=sys.stderr)
            time.sleep(5 * (attempt + 1))


def cached(name, get):
    path = os.path.join(CACHE, name)
    if os.path.exists(path) and time.time() - os.path.getmtime(path) < 30 * 86400:
        with open(path, "rb") as f:
            return f.read()
    data = get()
    os.makedirs(CACHE, exist_ok=True)
    with open(path, "wb") as f:
        f.write(data)
    return data


def census_counts():
    """{DAUID: [n1..n8]} for Ontario."""
    raw = cached("period-of-construction.csv", lambda: fetch(SDMX, "application/vnd.sdmx.data+csv;version=1.0.0"))
    col = {code: i for i, (code, *_rest) in enumerate(PERIODS)}
    counts = {}
    for row in csv.DictReader(io.StringIO(raw.decode("utf-8-sig"))):
        if row["PROV_TERR"] != PROVINCE or row["CHARACTERISTIC"] not in col:
            continue
        try:
            n = int(float(row["OBS_VALUE"]))
        except ValueError:
            continue   # suppressed for privacy (tiny areas)
        counts.setdefault(row["ALT_GEO_CODE"], [0] * len(PERIODS))[col[row["CHARACTERISTIC"]]] = n
    return counts


def ring_centroid(rings):
    """Area-weighted centre of an Esri polygon (outer rings clockwise, holes counter-clockwise)."""
    a = cx = cy = 0.0
    for ring in rings:
        for (x0, y0), (x1, y1) in zip(ring, ring[1:]):
            c = x0 * y1 - x1 * y0
            a += c
            cx += (x0 + x1) * c
            cy += (y0 + y1) * c
    if abs(a) < 1e-12:
        xs = [p[0] for r in rings for p in r]
        ys = [p[1] for r in rings for p in r]
        return sum(xs) / len(xs), sum(ys) / len(ys)
    return cx / (3 * a), cy / (3 * a)


def area_centres():
    """{DAUID: (lat, lng)} for Ontario, from simplified outlines."""
    def get():
        out, offset, page = {}, 0, 2000
        while True:
            q = urllib.parse.urlencode({
                "where": f"PRUID='{PROVINCE}'", "outFields": "DAUID", "returnGeometry": "true",
                "outSR": "4326", "maxAllowableOffset": "0.0005", "geometryPrecision": "5",
                "orderByFields": "DAUID", "resultOffset": offset, "resultRecordCount": page, "f": "json",
            })
            d = json.loads(fetch(f"{BOUNDARIES}?{q}"))
            if "error" in d:
                raise RuntimeError(d["error"])
            for f in d["features"]:
                rings = (f.get("geometry") or {}).get("rings")
                if rings:
                    lng, lat = ring_centroid(rings)
                    out[f["attributes"]["DAUID"]] = (round(lat, 5), round(lng, 5))
            print(f"  outlines: {len(out)}", file=sys.stderr)
            if len(d["features"]) < page:
                return json.dumps(out).encode()
            offset += page
    return {k: tuple(v) for k, v in json.loads(cached("area-centres.json", get)).items()}


# ----- hexagons -----

R = 6378137.0


def mercator(lat, lng):
    return R * math.radians(lng), R * math.log(math.tan(math.pi / 4 + math.radians(lat) / 2))


def hex_of(x, y, size):
    """Axial (q, r) of the pointy-top hexagon containing Mercator point (x, y)."""
    q = (math.sqrt(3) / 3 * x - y / 3) / size
    r = (2 / 3 * y) / size
    s = -q - r
    rq, rr, rs = round(q), round(r), round(s)
    dq, dr, ds = abs(rq - q), abs(rr - r), abs(rs - s)
    if dq > dr and dq > ds:
        rq = -rr - rs
    elif dr > ds:
        rr = -rq - rs
    return rq, rr


def median_year(n):
    """Estimated median build year from period counts (homes spread evenly within a period)."""
    total = sum(n)
    if not total:
        return None
    half, run = total / 2, 0
    for k, (_c, _label, lo, hi) in enumerate(PERIODS):
        if run + n[k] >= half:
            if k == 0:
                return 1960   # shown as "before 1961"
            return round(lo + (half - run) / n[k] * (hi - lo))
        run += n[k]
    return None


def main():
    print("census counts...", file=sys.stderr)
    counts = census_counts()
    print(f"  {len(counts)} areas with counts", file=sys.stderr)
    print("area outlines...", file=sys.stderr)
    centres = area_centres()
    areas = [(centres[k], v) for k, v in counts.items() if k in centres and sum(v)]
    print(f"  {len(areas)} areas placed", file=sys.stderr)
    if len(areas) < MIN_AREAS:
        sys.exit(f"only {len(areas)} areas: expected at least {MIN_AREAS}; keeping the old data")

    scale = 1 / math.cos(math.radians(REF_LAT))   # Mercator metres per true metre here
    os.makedirs(OUT, exist_ok=True)
    levels = []
    for i, km in enumerate(LEVELS):
        size = km * 1000 * scale
        cells = {}
        for (lat, lng), n in areas:
            key = hex_of(*mercator(lat, lng), size)
            acc = cells.setdefault(key, [0] * len(PERIODS))
            for k, v in enumerate(n):
                acc[k] += v
        rows = sorted([q, r, *n] for (q, r), n in cells.items() if sum(n) >= MIN_HOMES)
        with open(os.path.join(OUT, f"h{i}.json"), "w") as f:
            json.dump({"size": round(size, 1), "cells": rows}, f, separators=(",", ":"))
        levels.append({"file": f"h{i}.json", "km": km, "cells": len(rows)})
        print(f"  level {i}: {km} km hexagons, {len(rows)} shown", file=sys.stderr)

    total = [sum(n[k] for _p, n in areas) for k in range(len(PERIODS))]
    meta = {
        "census": 2021,
        "periods": [p[1] for p in PERIODS],
        "levels": levels,
        "ontario": {"homes": sum(total), "counts": total, "median": median_year(total), "areas": len(areas)},
        "sources": [
            "Statistics Canada, Census Profile, 2021 Census of Population: occupied private dwellings by period of construction (25% sample), dissemination areas",
            "Statistics Canada, 2021 Census cartographic boundary files: dissemination areas",
        ],
        "licence": "Open Government Licence - Canada (https://open.canada.ca/en/open-government-licence-canada)",
    }
    with open(os.path.join(OUT, "meta.json"), "w") as f:
        json.dump(meta, f, indent=1)
    print(f"Ontario: {sum(total):,} homes, median built {median_year(total)}", file=sys.stderr)


if __name__ == "__main__":
    main()
