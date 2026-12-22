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
import re
import shutil
import sys
import time
import urllib.request
from collections import defaultdict

LATEST = "https://data.alltheplaces.xyz/runs/latest.json"
HISTORY = "https://data.alltheplaces.xyz/runs/history.json"
RUNS = "https://alltheplaces-data.openaddresses.io/runs"
USER_AGENT = "HouseHunt/1.0 (+https://github.com/anshuljhawar/house-hunt)"
HERE = os.path.dirname(__file__)
OUT = os.path.join(HERE, "..", "public", "data", "chains")
CACHE = os.path.join(HERE, "..", ".cache", "chains")
CELL = 4   # degrees; per-brand tiles, so most brands have few stores per tile
COUNTRIES = {"CA", "US"}

BRANCH = lambda p: p.get("amenity") == "bank"   # not the ATMs
SUPERMARKET = lambda p: p.get("shop") == "supermarket"   # not the in-store pharmacies or gas bars
FUEL = lambda p: p.get("amenity") == "fuel"     # not the stations' convenience stores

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
    # Banks (branches, not ATMs) and gas stations, for the Bank and Gas station presets.
    "chase": ("chase_us", BRANCH), "bank-of-america": ("bank_of_america", BRANCH), "wells-fargo": ("wells_fargo_us", BRANCH),
    "td": ("td_bank", BRANCH), "bmo": ("bmo_ca", BRANCH), "bmo-us": ("bmo_us", BRANCH), "cibc": ("cibc_ca", BRANCH),
    "scotiabank": ("scotiabank", BRANCH), "pnc": ("pnc_bank_us", BRANCH), "us-bank": ("us_bank", BRANCH),
    "rbc": ("royal_bank_of_canada_ca", BRANCH),
    "shell": ("shell", FUEL), "chevron": ("chevron_us", FUEL), "exxon-mobil": ("exxon_mobil", FUEL),
    "speedway": ("speedway_us", FUEL), "sunoco": ("sunoco_us", FUEL), "irving": ("irving_oil", FUEL), "pioneer": ("pioneer_ca", FUEL),
    # Post offices (Canada Post's own and its outlets in stores), gyms, daycares.
    "usps-post-office": ("usps", lambda p: True), "canada-post": ("canada_post_ca", lambda p: p.get("amenity") == "post_office"),
    "planet-fitness": ("planet_fitness_us", lambda p: True), "goodlife": ("goodlife_fitness", lambda p: True),
    "anytime-fitness": ("anytime_fitness", lambda p: True), "kindercare": ("kindercare_us", lambda p: True),
    # More supermarkets: Loblaw's other banners (Zehrs, Superstore, Independent, Maxi...), Albertsons'
    # (Jewel-Osco, Vons, Acme, Shaw's...), and regional chains. (Hy-Vee's list has no locations.)
    "loblaw": ("loblaws", lambda p: p.get("shop") == "supermarket" and p.get("brand") not in ("No Frills", "Fortinos")),
    "albertsons": ("albertsons", SUPERMARKET), "iga": ("iga", SUPERMARKET), "meijer": ("meijer_us", SUPERMARKET),
    "heb": ("h_e_b_us", SUPERMARKET), "sprouts": ("sprouts_farmers_market", SUPERMARKET),
    "save-on-foods": ("save_on_foods_ca", SUPERMARKET), "stop-and-shop": ("stop_and_shop_us", SUPERMARKET),
    "wegmans": ("wegmans_us", SUPERMARKET), "winn-dixie": ("winn_dixie_us", SUPERMARKET), "hannaford": ("hannaford", SUPERMARKET),
    "ingles": ("ingles", SUPERMARKET), "shoprite": ("shoprite_us", SUPERMARKET), "giant-eagle": ("giant_eagle_us", SUPERMARKET),
    # EV charging networks (one entry per station; a network's chargers at one site are merged below).
    "flo": ("flo_ca_us", lambda p: True), "circuit-electrique": ("electric_circuit_ca", lambda p: True),
    "electrify-america": ("electrify_america_us", lambda p: True), "electrify-canada": ("electrify_canada_ca", lambda p: True),
    "blink": ("blink", lambda p: True), "ionna": ("ionna_us", lambda p: True), "rivian": ("rivian_us", lambda p: True),
    # Hardware stores (Lowe's, Canadian Tire, RONA and Home Hardware have no list; the open data has them).
    "home-depot": ("home_depot", lambda p: True), "home-depot-ca": ("home_depot_ca", lambda p: True), "menards": ("menards", lambda p: True),
    "jean-coutu": ("jean_coutu_ca", lambda p: True), "saq": ("saq_ca", lambda p: True), "total-wine": ("total_wine_and_more_us", lambda p: True),
    # Kroger's banners (King Soopers, Ralphs, Fred Meyer, Smith's, Fry's, QFC, Mariano's...): the
    # stores, the pharmacies in them (not The Little Clinic, a walk-in clinic) and the fuel centres.
    "kroger": ("kroger_us", SUPERMARKET),
    "kroger-pharmacy": ("kroger_us", lambda p: p.get("amenity") == "pharmacy" and p.get("brand") != "The Little Clinic"),
    "kroger-fuel": ("kroger_us", FUEL),
    # Independent pharmacies under McKesson's banners (I.D.A., Guardian, Remedy'sRx, Uniprix) and PharmaChoice.
    "mckesson-pharmacy": ("mckesson_ca", lambda p: p.get("amenity") == "pharmacy"),
    "pharmachoice": ("pharma_choice_ca", lambda p: p.get("amenity") == "pharmacy"),
    # Gas: Circle K and Couche-Tard stores that sell fuel; 7-Eleven's pumps (Speedway's are in its own
    # list); QuikTrip, whose stores all have pumps.
    "circle-k": ("circle_k", lambda p: p.get("shop") == "convenience" and "yes" in (p.get("fuel:gasoline"), p.get("fuel:diesel"))),
    "seven-eleven": ("seven_eleven_ca_us", lambda p: p.get("amenity") == "fuel" and p.get("brand") != "Speedway"),
    "quiktrip": ("quiktrip_us", lambda p: p.get("shop") == "convenience"),
    # More gyms and US daycare chains.
    "orangetheory": ("orangetheory_fitness", lambda p: not re.search(r"\b(prod|test)\b", p.get("name") or "", re.I)),
    "snap-fitness": ("snap_fitness", lambda p: True), "crunch": ("crunch_fitness", lambda p: True), "golds-gym": ("golds_gym", lambda p: True),
    "goddard": ("goddard_school_us", lambda p: True), "primrose": ("primrose_school_us", lambda p: True),
    "childtime": ("childtime_us", lambda p: True),
}
# A store's name where the list has none or shouts it ("BELLE COTE PO").
NAME = {"usps-post-office": lambda p: f"{(p.get('addr:city') or '').title()} Post Office".strip(),
        "canada-post": lambda p: canada_post_name(p.get("name") or ""),
        "mckesson-pharmacy": lambda p: mckesson_name(p), "seven-eleven": lambda p: p.get("brand") or "7-Eleven",
        "kroger": lambda p: kroger_name(p), "kroger-pharmacy": lambda p: f"{kroger_banner(p)} Pharmacy", "kroger-fuel": lambda p: f"{kroger_banner(p)} Fuel Center"}


def mckesson_name(p):
    """Uniprix lists its owners ("K. Lavallée, F. Dupuis et P. Bergeron"): "Uniprix Anjou". The others
    have a store name, shouted in some ("HERITAGE IDA PHARMACY" -> "Heritage IDA Pharmacy")."""
    name, brand = (p.get("name") or "").strip(), p.get("brand") or ""
    if brand == "Uniprix" or not name:
        return f"{brand} {p.get('addr:city') or ''}".strip()
    if name.isupper():
        name = re.sub(r"\b(Ida|Iii|Ii)\b", lambda m: m.group(1).upper(), " ".join(w[:1].upper() + w[1:].lower() for w in name.split()))
    # The banner in front where the name lacks it, as on the sign: "I.D.A. Faith Pharmacy".
    return name if squash(brand) in squash(name) else f"{brand} {name}"


def pair_fuel(features):
    """A list's pumps can be entries apart from its stores ("45408" beside "45408_SHOP") with no
    name or brand: they get the store's brand."""
    shops = {str(p.get("ref")).rsplit("_", 1)[0]: p.get("brand") for p in (f.get("properties") or {} for f in features)
             if str(p.get("ref") or "").endswith("_SHOP") and p.get("brand")}
    for f in features:
        p = f.get("properties") or {}
        if p.get("amenity") == "fuel" and not p.get("brand") and str(p.get("ref")) in shops:
            p["brand"] = shops[str(p["ref"])]


def kroger_banner(p):
    return (p.get("brand") or "Kroger").replace(" Food Stores", "")   # "Fry's Food Stores" -> "Fry's"


def kroger_name(p):
    """A store's own name when it starts with its banner ("Fry's Marketplace"), else the banner."""
    name, banner = p.get("name") or "", kroger_banner(p)
    return name if name.split(" ")[:1] == banner.split(" ")[:1] else banner


def squash(s):
    return re.sub(r"[^a-z0-9]", "", s.lower())


def canada_post_name(raw):
    """"TORONTO RPO BLOORCOURT" -> "Bloorcourt Postal Outlet"; "CREELMAN PO" -> "Creelman Post Office"."""
    m = re.match(r"^(.*?)\s+(RPO|PO|STN)\b\s*(.*)$", raw.strip())
    if not m:
        return raw.title() or "Canada Post"
    city, kind, rest = m.groups()
    rest = re.sub(r"^(RPO|PO|STN)\s+", "", rest)   # "FIRST CANADIAN PLACE RPO RPO FIRST CAN"
    label = {"RPO": "Postal Outlet", "PO": "Post Office", "STN": "Station"}[kind]
    place = rest if rest and not re.fullmatch(r"[A-Z]|SUB \d+|MAIN", rest) and not city.startswith(rest) else city
    return f"{place.title()} {label}" + (f" {rest}" if re.fullmatch(r"[A-Z]", rest or "") else "")
# The fewest stores each brand should have; fewer means the source broke, so the build stops.
MIN_STORES = {"walmart": 3500, "walmart-ca": 300, "costco": 700, "target": 1700, "trader-joes": 500,
              "whole-foods": 450, "no-frills": 250, "fortinos": 15, "tim-hortons": 3000, "lcbo": 600,
              "shoppers-drug-mart": 1000, "pharmasave": 300, "walgreens": 6000, "publix": 1000, "safeway": 700, "aldi": 1800,
              "chase": 2500, "bank-of-america": 2500, "wells-fargo": 2800, "td": 1400, "bmo": 550, "bmo-us": 550, "cibc": 700,
              "scotiabank": 600, "pnc": 800, "us-bank": 1400, "rbc": 800, "shell": 9000, "chevron": 6000, "exxon-mobil": 5000,
              "speedway": 2000, "sunoco": 3800, "irving": 550, "pioneer": 140, "usps-post-office": 25000, "canada-post": 4000,
              "planet-fitness": 600, "goodlife": 130, "anytime-fitness": 1800, "kindercare": 1000,
              "loblaw": 500, "albertsons": 900, "iga": 350, "meijer": 200, "heb": 250, "sprouts": 350,
              "save-on-foods": 130, "stop-and-shop": 250, "wegmans": 80, "winn-dixie": 160, "hannaford": 130, "ingles": 130,
              "shoprite": 200, "giant-eagle": 150, "jean-coutu": 300, "flo": 4000, "circuit-electrique": 1800, "electrify-america": 700, "electrify-canada": 30,
              "blink": 2500, "ionna": 100, "rivian": 200, "saq": 600, "total-wine": 200,
              "kroger": 2000, "kroger-pharmacy": 1800, "kroger-fuel": 1200,
              "mckesson-pharmacy": 1400, "pharmachoice": 600, "circle-k": 4000, "seven-eleven": 3000, "quiktrip": 900,
              "orangetheory": 1000, "snap-fitness": 300, "crunch": 450, "golds-gym": 60,
              "goddard": 550, "primrose": 450, "childtime": 180,
              "home-depot": 1800, "home-depot-ca": 150, "menards": 300}
# Brands the default categories need: too few of these stops the build.
REQUIRED = {"walmart", "walmart-ca", "costco", "target", "trader-joes", "whole-foods", "no-frills", "fortinos"}
# Every Walmart counts as brand "walmart" in the page; the two spiders are split only by country.
SAME_AS = {"walmart-ca": "walmart", "bmo-us": "bmo", "electrify-canada": "electrify-america", "home-depot-ca": "home-depot"}
# Lists with one entry per charger: entries of one network within about 30 m are one station.
PER_SITE = {"flo", "circuit-electrique", "electrify-america", "blink", "ionna", "rivian"}


def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=120) as res:
        return res.read()


def spider_file(runs, spider, least=0):
    """A spider's list from the newest run where it is whole: a run can hold a list cut off
    part way (Walmart's of 2026-12-19 stopped after 65 stores, Publix's after 108), so older
    runs, back about two months, are tried next (Kroger's has read 0 since 2026-12-05). `least`: fewer entries than this is a cut-off list."""
    os.makedirs(CACHE, exist_ok=True)
    path = os.path.join(CACHE, f"{spider}.geojson")
    if os.path.exists(path) and time.time() - os.path.getmtime(path) <= 86400:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    last, short = None, None
    for run_id in runs:
        try:
            data = fetch(f"{RUNS}/{run_id}/output/{spider}.geojson")
            found = json.loads(data)
        except Exception as e:
            last = e
            continue
        if len(found.get("features") or []) < least:
            short = short or (data, found)
            continue
        if run_id != runs[0]:
            print(f"  {spider}: broken or cut off in run {runs[0]}, using run {run_id}", file=sys.stderr)
        with open(path, "wb") as f:
            f.write(data)
        return found
    if short:   # no run has it whole: the newest readable one, and the counts below decide
        return short[1]
    raise last


def main():
    run = json.loads(fetch(LATEST))
    print(f"All The Places run {run['run_id']}")
    older = [r["run_id"] for r in json.loads(fetch(HISTORY)) if r["run_id"] < run["run_id"]]
    runs = [run["run_id"], *sorted(older, reverse=True)[:7]]   # about two months of weekly runs
    files, stores, counts = {}, [], defaultdict(int)
    for brand, (spider, is_store) in BRANDS.items():
        if spider not in files:
            try:
                files[spider] = spider_file(runs, spider, max((MIN_STORES.get(b, 0) for b, (sp, _) in BRANDS.items() if sp == spider), default=0))
            except Exception as e:   # a missing list: a required brand stops the build below
                print(f"  {spider}: {e}", file=sys.stderr)
                files[spider] = {"features": []}
            pair_fuel(files[spider]["features"])
        for f in files[spider]["features"]:
            p = f.get("properties") or {}
            g = f.get("geometry") or {}
            if g.get("type") != "Point" or p.get("addr:country") not in COUNTRIES or not is_store(p):
                continue
            if "no public access" in json.dumps(p).lower():   # a staff-only counter ("555 University Ave - No Public Access")
                continue
            lng, lat = g["coordinates"][:2]
            name = NAME[brand](p) if brand in NAME else p.get("name") or p.get("brand") or brand
            address = ", ".join(x for x in [p.get("addr:street_address"), p.get("addr:city")] if x)
            # A store named for its branch ("East Hill Centre", "Chicago-Greektown") gets its banner
            # in front: "Save-On-Foods East Hill Centre", "Chase Chicago-Greektown".
            banner = p.get("brand") or ""
            if banner and " | " in name:   # "Bank of America Financial Center & Drive-Thru ATM | Hiram"
                name = f"{banner} {name.split(' | ')[-1]}"
            if banner and brand not in NAME and squash(banner) not in squash(name):
                name = f"{banner} {name}"
            name = re.sub(r",\s*[A-Z]{2}$", "", name)   # "Snap Fitness Cheney, WA", "Orangetheory Fitness Kennewick,WA"
            if p.get("addr:country") == "CA":   # Walmart Canada's stores are Supercentres
                name = name.replace("Supercenter", "Supercentre")
            row = [name, round(lat, 5), round(lng, 5), SAME_AS.get(brand, brand), address]
            stores.append((brand, row))
            counts[brand] += 1

    short = [b for b, n in MIN_STORES.items() if counts[b] < n]
    # The default categories' chains must all be there; a preset's broken list is left out
    # (its category then falls back to the open data) rather than stopping the build.
    required = [b for b in short if b in REQUIRED]
    if required:
        sys.exit("too few stores, not replacing the chain data: " + ", ".join(f"{b} {counts[b]} (want {MIN_STORES[b]})" for b in required))
    for b in short:
        print(f"  leaving out {b}: {counts[b]} stores (want {MIN_STORES[b]})", file=sys.stderr)
    stores = [row for brand, row in stores if brand not in short]
    # The same store twice on one list (same brand and name, within about 50 m).
    seen, unique = set(), []
    for row in stores:
        key = (row[3], "" if row[3] in PER_SITE else row[0].lower(), round(row[1] * 3000), round(row[2] * 3000))
        if key not in seen:
            seen.add(key)
            unique.append(row)
    stores = unique

    shutil.rmtree(os.path.join(OUT, "t"), ignore_errors=True)   # the older all-brands tiles
    # The same stores again, one folder per brand: a category loads only its own brands'
    # tiles (Walmart doesn't download every Tim Hortons in Toronto).
    by_brand = defaultdict(lambda: defaultdict(list))
    for s in stores:
        by_brand[s[3]][(math.floor(s[1] / CELL) * CELL, math.floor(s[2] / CELL) * CELL)].append(s)
    shutil.rmtree(os.path.join(OUT, "b"), ignore_errors=True)
    for brand, brand_cells in by_brand.items():
        os.makedirs(os.path.join(OUT, "b", brand))
        for (a, b), items in brand_cells.items():
            with open(os.path.join(OUT, "b", brand, f"{a}_{b}.json"), "w", encoding="utf-8") as f:
                json.dump(sorted(items), f, ensure_ascii=False, separators=(",", ":"))
    meta = {
        "byBrand": {brand: sorted(f"{a}_{b}" for a, b in c) for brand, c in sorted(by_brand.items())},
        "source": f"Each chain's store locator, via All The Places (https://alltheplaces.xyz), run {run['run_id']}, CC-0",
        "fields": ["name", "lat", "lng", "brand", "address"],
        "brands": sorted(by_brand),
        "built": time.strftime("%Y-%m-%d"),
        "cell": CELL,
        "tiles": [],
    }
    with open(os.path.join(OUT, "meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, separators=(",", ":"))
    print(f"chain stores: {len(stores)} in {sum(len(c) for c in by_brand.values())} brand tiles ({dict(counts)})")


if __name__ == "__main__":
    main()
