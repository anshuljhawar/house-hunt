#!/usr/bin/env python3
"""Build the chain store list (Walmart, Costco, Target, Trader Joe's, Whole Foods,
No Frills, Fortinos) from each chain's own store locator, as collected by All The Places
(https://alltheplaces.xyz, data released under CC-0).

Open place data (Overture) has these chains, but also pickup lockers, photo centres,
offices and closed stores under the same names, and is missing many Costco warehouses.
A chain's own store list is right by definition, so these categories use it instead.

Writes public/data/chains/:
  meta.json            tile list, brands and field names
  t/<lat>_<lng>.json   stores in each 2° cell (south-west corner): [name, lat, lng, brand, address]

Run:  python3 tools/build_chains.py        (under a minute, about 8 MB of downloads)
Downloads are kept in .cache/chains/ and reused for a day.
"""

import json
import math
import os
import sys
import time
import urllib.request
from collections import defaultdict

LATEST = "https://data.alltheplaces.xyz/runs/latest.json"
USER_AGENT = "HouseHunt/1.0 (+https://github.com/anshuljhawar/house-hunt)"
HERE = os.path.dirname(__file__)
OUT = os.path.join(HERE, "..", "public", "data", "chains")
CACHE = os.path.join(HERE, "..", ".cache", "chains")
CELL = 2
COUNTRIES = {"CA", "US"}

# brand id -> (spider file, which features count as a store)
BRANDS = {
    "walmart": ("walmart_us", lambda p: True),
    "walmart-ca": ("walmart_ca", lambda p: True),
    "costco": ("costco_ca_gb_us", lambda p: p.get("shop") == "wholesale"),   # not its gas stations or pharmacies
    "target": ("target_us", lambda p: True),
    "trader-joes": ("trader_joes_us", lambda p: p.get("shop") == "supermarket"),
    "whole-foods": ("whole_foods", lambda p: True),
    "no-frills": ("loblaws", lambda p: p.get("brand") == "No Frills"),
    "fortinos": ("loblaws", lambda p: p.get("brand") == "Fortinos"),
    # Store lists for the presets (Tim Hortons, Pharmacy, Liquor store, Supermarket).
    "tim-hortons": ("tim_hortons", lambda p: True),
    "lcbo": ("lcbo_ca", lambda p: True),
    "shoppers-drug-mart": ("shoppers_drug_mart_ca", lambda p: True),
    "pharmasave": ("pharmasave_ca", lambda p: True),
    "walgreens": ("walgreens", lambda p: p.get("amenity") == "pharmacy" or p.get("shop") == "chemist" or not p.get("amenity")),
    "publix": ("publix_us", lambda p: p.get("shop") == "supermarket"),
    "safeway": ("safeway", lambda p: p.get("shop") == "supermarket"),
    "aldi": ("aldi_sud_us", lambda p: p.get("shop") == "supermarket"),
}
# The fewest stores each brand should have; fewer means the source broke, so the build stops.
MIN_STORES = {"walmart": 3500, "walmart-ca": 300, "costco": 700, "target": 1700, "trader-joes": 500,
              "whole-foods": 450, "no-frills": 250, "fortinos": 15, "tim-hortons": 3000, "lcbo": 600,
              "shoppers-drug-mart": 1000, "pharmasave": 300, "walgreens": 6000, "publix": 1000, "safeway": 700, "aldi": 1800}
# Every Walmart counts as brand "walmart" in the page; the two spiders are split only by country.
SAME_AS = {"walmart-ca": "walmart"}


def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=120) as res:
        return res.read()


def spider_file(run, spider):
    os.makedirs(CACHE, exist_ok=True)
    path = os.path.join(CACHE, f"{spider}.geojson")
    if not os.path.exists(path) or time.time() - os.path.getmtime(path) > 86400:
        data = fetch(f"{run['output_url'].rsplit('/', 1)[0]}/output/{spider}.geojson")
        with open(path, "wb") as f:
            f.write(data)
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def main():
    run = json.loads(fetch(LATEST))
    print(f"All The Places run {run['run_id']}")
    files, stores, counts = {}, [], defaultdict(int)
    for brand, (spider, is_store) in BRANDS.items():
        if spider not in files:
            files[spider] = spider_file(run, spider)
        for f in files[spider]["features"]:
            p = f.get("properties") or {}
            g = f.get("geometry") or {}
            if g.get("type") != "Point" or p.get("addr:country") not in COUNTRIES or not is_store(p):
                continue
            if "no public access" in json.dumps(p).lower():   # a staff-only counter ("555 University Ave - No Public Access")
                continue
            lng, lat = g["coordinates"][:2]
            name = p.get("name") or p.get("brand") or brand
            address = ", ".join(x for x in [p.get("addr:street_address"), p.get("addr:city")] if x)
            stores.append([name, round(lat, 5), round(lng, 5), SAME_AS.get(brand, brand), address])
            counts[brand] += 1

    short = [f"{b} {counts[b]} (want {n})" for b, n in MIN_STORES.items() if counts[b] < n]
    if short:
        sys.exit("too few stores, not replacing the chain data: " + ", ".join(short))

    cells = defaultdict(list)
    for s in stores:
        cells[(math.floor(s[1] / CELL) * CELL, math.floor(s[2] / CELL) * CELL)].append(s)
    os.makedirs(os.path.join(OUT, "t"), exist_ok=True)
    for old in os.listdir(os.path.join(OUT, "t")):
        os.remove(os.path.join(OUT, "t", old))
    for (a, b), items in cells.items():
        with open(os.path.join(OUT, "t", f"{a}_{b}.json"), "w", encoding="utf-8") as f:
            json.dump(sorted(items), f, ensure_ascii=False, separators=(",", ":"))
    meta = {
        "source": f"Each chain's store locator, via All The Places (https://alltheplaces.xyz), run {run['run_id']}, CC-0",
        "fields": ["name", "lat", "lng", "brand", "address"],
        "brands": sorted(set(SAME_AS.get(b, b) for b in BRANDS)),
        "built": time.strftime("%Y-%m-%d"),
        "cell": CELL,
        "tiles": sorted(f"{a}_{b}" for a, b in cells),
    }
    with open(os.path.join(OUT, "meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, separators=(",", ":"))
    print(f"chain stores: {len(stores)} in {len(cells)} cells ({dict(counts)})")


if __name__ == "__main__":
    main()
