#!/usr/bin/env python3
"""Gives each unnamed retail plaza its anchor store, so the map can say "Plaza with
Canadian Tire" instead of "Retail plaza (unnamed)".

Run after tools/build_places.py (which writes plazas/ and places/). For every plaza with
no name, it looks at the Overture places inside it (within a radius set by its size) and
picks the biggest kind of store there: a superstore or warehouse club first, then a
department store, grocery store, discount store, hardware store and so on. Among stores of
the same kind, a chain (a name found 15 or more times) wins over a one-off shop. The anchor
goes in a fifth field; plazas with a name of their own are left alone.

    python3 tools/name_plazas.py            rewrite public/data/plazas/t/*.json
    python3 tools/name_plazas.py --dry      only print a sample
    HOUSE_HUNT_DATA=dir python3 tools/name_plazas.py   (another data folder; the tests use this)
"""
import glob
import json
import math
import os
import re
import sys
from collections import Counter, defaultdict

DATA = os.environ.get("HOUSE_HUNT_DATA") or os.path.join(os.path.dirname(__file__), "..", "public", "data")

# Kinds of store that anchor a plaza, biggest first.
ANCHOR_KINDS = ["superstore", "warehouse_club_store", "department_store", "supermarket", "grocery_store",
                "discount_store", "home_improvement_store", "hardware_store", "furniture_store",
                "electronics_store", "sporting_goods_store", "pharmacy"]
RANK = {k: i for i, k in enumerate(ANCHOR_KINDS)}
# Counters and services inside a store, not the store ("Walmart Pharmacy", "Pro Desk at RONA").
NOT_A_STORE = re.compile(r"pickup|delivery|pharmacy|\batm\b|garden cent|pro desk|photo|optical|wireless|"
                         r"drone|bakery|deli\b|gas\b|fuel|tire|auto cent|\bat\b|kiosk|depot pickup|financial", re.I)
# Chains that have closed (or nearly all their stores), still in the open data.
DEFUNCT = re.compile(r"radio ?shack|comp ?usa|circuit city|\bsears\b|\bk ?mart\b|toys ?r ?us|bed bath|pier 1|"
                     r"stein mart|tuesday morning|payless|fry'?s electronics|party city|big lots|rite aid|bi-?lo\b|"
                     r"zellers|target canada|future shop|\bxs cargo", re.I)
# Filed under a store kind but not a store.
MISFILED = re.compile(r"dispensary|cannabis|drive-?in|restaurant|\bgrill\b|\bcafe\b|church|school|clinic|"
                      r"energy|services?\b|solutions|insurance|realty|\bllc\b|\binc\b|\bltd\b|distribut", re.I)
CHAIN_MIN = 15
MIN_CONF = 90
CELL = 0.01   # grid for the lookup, about 1 km


def anchor_radius(area):
    """How far from the plaza's centre its stores can be: about the plaza's half-width."""
    return max(80.0, min(300.0, math.sqrt(area) / 1.5))


def metres(lat1, lng1, lat2, lng2):
    x = (lng2 - lng1) * 111320 * math.cos(math.radians((lat1 + lat2) / 2))
    return math.hypot(x, (lat2 - lat1) * 111320)


def load_anchors():
    """Every anchor-kind store in the place data, on a grid, and how often each name occurs."""
    with open(os.path.join(DATA, "places", "meta.json"), encoding="utf-8") as f:
        cats = json.load(f)["cats"]
    wanted = {i: c for i, c in enumerate(cats) if c in RANK}
    grid, names = defaultdict(list), Counter()
    for path in glob.glob(os.path.join(DATA, "places", "t", "*.json")):
        with open(path, encoding="utf-8") as f:
            for name, ci, lat, lng, *rest in json.load(f):
                kind = wanted.get(ci)
                # Overture's confidence: stores that moved or closed score lower (77 for a Metro
                # that's now a Giant Tiger); the ones checked on Google scored 100.
                if rest and rest[0] is not None and rest[0] < MIN_CONF:
                    continue
                if not kind or not name or DEFUNCT.search(name) or MISFILED.search(name):
                    continue
                if kind == "pharmacy":
                    # A store's own pharmacy counter ("Walmart Pharmacy") isn't the plaza's anchor.
                    if re.search(r"\b(walmart|target|costco|kroger|safeway|publix|loblaw|superstore|sobeys|"
                                 r"h-e-b|meijer|albertsons|giant|stop & shop|wegmans|winn-dixie|food lion)\b", name, re.I):
                        continue
                elif NOT_A_STORE.search(name):
                    continue
                name = re.sub(r"\s*(#|no\.?\s*|store\s*)?\d{3,}$", "", name).strip()   # "Sonic Drivein 3913"
                grid[(math.floor(lat / CELL), math.floor(lng / CELL))].append((name, kind, lat, lng))
                names[name.lower()] += 1
    return grid, names


def pick(plaza, grid, names):
    _, lat, lng, area = plaza[:4]
    r = anchor_radius(area)
    a, b = math.floor(lat / CELL), math.floor(lng / CELL)
    best = None
    for da in (-1, 0, 1):
        for db in (-1, 0, 1):
            for name, kind, plat, plng in grid.get((a + da, b + db), ()):
                if metres(lat, lng, plat, plng) > r:
                    continue
                score = (RANK[kind], 0 if names[name.lower()] >= CHAIN_MIN else 1, len(name))
                if best is None or score < best[0]:
                    best = (score, name)
    return best[1] if best else ""


def main():
    dry = "--dry" in sys.argv
    grid, names = load_anchors()
    named = total = 0
    sample = []
    for path in sorted(glob.glob(os.path.join(DATA, "plazas", "t", "*.json"))):
        with open(path, encoding="utf-8") as f:
            plazas = json.load(f)
        out = []
        for p in plazas:
            p = p[:4]
            if not p[0]:
                total += 1
                anchor = pick(p, grid, names)
                if anchor:
                    named += 1
                    if len(sample) < 20 and total % 50 == 0:
                        sample.append(f"{p[1]},{p[2]} {p[3]} m2 -> {anchor}")
                p = p + [anchor]
            out.append(p)
        if not dry:
            with open(path, "w", encoding="utf-8") as f:
                json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    if not dry:
        meta_path = os.path.join(DATA, "plazas", "meta.json")
        with open(meta_path, encoding="utf-8") as f:
            meta = json.load(f)
        meta["fields"] = ["name", "lat", "lng", "area_m2", "anchor"]
        with open(meta_path, "w", encoding="utf-8") as f:
            json.dump(meta, f, separators=(",", ":"))
    print(f"plazas: {named} of {total} unnamed plazas given an anchor store")
    for s in sample:
        print("  " + s)


if __name__ == "__main__":
    main()
