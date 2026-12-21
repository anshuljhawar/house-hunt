#!/usr/bin/env python3
"""Remove copies of famous malls that sit far from the real mall.

The open place data often has a big mall's name pinned somewhere else: "Yorkdale Mall"
next to Toronto City Hall, "Scarborough Town Centre" in three neighbourhoods, "The Outlets
at Orange" in downtown Los Angeles. Seen from one search circle these look fine, so this
runs over all the data after tools/build_places.py (and needs its plaza files).

Entries are the same mall when the distinctive words of one name are all in the other
("Yorkdale Mall Toronto" and "Yorkdale Shopping Centre"; not "Glendale Galleria" and
"Glendale Fashion Center"), and names giving two different towns are not. Within 45 km,
the copy at the real mall is the one that sits in an OpenStreetMap retail area of the same
name (or in an unnamed one of 250,000 m² or more, the size of a regional mall), and only
such a copy can claim the name (an unnamed retail area proves nothing: town
names like "Milton" are shared by many plazas). Copies more than 2.5 km from it are dropped
unless they too sit in a retail area of their own name. Entries named only "Mall" or
"Shopping Centre" are dropped too.

A one-vowel misspelling of a long word is the same word: "Bramlea City Centre" pinned 6 km
from "Bramalea City Centre" is a copy (see spellings()).

Run:  python3 tools/clean_malls.py           (rewrites public/data/places/t/*.json)
      python3 tools/clean_malls.py --dry     (only lists what it would remove)
      HOUSE_HUNT_DATA=dir python3 tools/clean_malls.py   (another data folder; the tests use this)
"""

import glob
import json
import math
import os
import re
import sys
import unicodedata
from collections import defaultdict

DATA = os.environ.get("HOUSE_HUNT_DATA") or os.path.join(os.path.dirname(__file__), "..", "public", "data")
GROUP_KM = 45
KEEP_KM = 2.5
REGIONAL_M2 = 250000
GENERIC = set("""the mall malls shopping shop shops shoppes centre center centres centers plaza square town village place
market marketplace at of and cf on in la el le les de du des commons crossing park station food court
lifestyle power city west east north south new old upper lower main""".split())
REGIONS = set("""al ak az ar ca co ct de fl ga hi id il in ia ks ky la me md ma mi mn ms mo mt ne nv nh nj nm ny nc nd oh ok or
pa ri sc sd tn tx ut vt va wa wv wi wy dc on qc bc ab mb sk ns nb nl pe yt nt nu
toronto montreal vancouver calgary edmonton ottawa winnipeg mississauga brampton houston chicago angeles dallas
phoenix philadelphia atlanta miami seattle boston denver detroit francisco diego antonio austin vegas orlando tampa
portland nashville charlotte baltimore minneapolis cleveland pittsburgh sacramento indianapolis columbus""".split())


MALL_RE = re.compile(r"\b(mall|centre|center|plaza|shops|shoppes|galleria|outlets?|marketplace|square)\b")


def words(name):
    # "Yorkdale Mall, Toronto" and "Atlanta Georgia, Perimeter Mall": the part that names the mall.
    parts = [x for x in name.lower().split(",") if x.strip()] or [""]
    part = next((x for x in parts if MALL_RE.search(x)), parts[0])
    s = unicodedata.normalize("NFD", part)
    s = re.sub(r"[^a-z0-9 ]", " ", "".join(c for c in s if not unicodedata.combining(c)))
    return [SPELLING.get(w, w) for w in s.split() if len(w) >= 3 and w not in REGIONS]


SPELLING = {}   # misspelt word -> the common spelling, filled by spellings()
VOWELS = re.compile(r"[aeiouy]")


def one_vowel_apart(a, b):
    """True when a and b differ by one vowel added, dropped or changed: "bramlea", "bramalea".
    Not at the end: "American Plaza" and "Americana Plaza" are two places."""
    if a == b or abs(len(a) - len(b)) > 1:
        return False
    if len(a) == len(b):
        diff = [k for k in range(len(a)) if a[k] != b[k]]
        return len(diff) == 1 and diff[0] < len(a) - 1 and VOWELS.match(a[diff[0]]) is not None and VOWELS.match(b[diff[0]]) is not None
    short, long_ = sorted((a, b), key=len)
    return any(long_[:k] + long_[k + 1:] == short and VOWELS.match(long_[k]) for k in range(len(long_) - 1))


def spellings(names):
    """Map each rare spelling of a distinctive word of 7+ letters to a more common one a vowel
    away. Shorter words are left alone: "Milton" and "Malton" are two towns."""
    count = defaultdict(int)
    for n in names:
        for w in set(words(n)):
            if w not in GENERIC and len(w) >= 7:
                count[w] += 1
    by_skeleton = defaultdict(list)
    for w in count:
        by_skeleton[VOWELS.sub("", w)].append(w)
    out = {}
    for group in by_skeleton.values():
        group.sort(key=lambda w: (-count[w], w))
        for k, w in enumerate(group):
            for common in group[:k]:
                if common not in out and one_vowel_apart(w, common):
                    out[w] = common
                    break
    return out


def core(name):
    """The distinctive words of a mall's name, as a set."""
    return {x for x in words(name) if x not in GENERIC}


MALL_WORDS = set("mall malls shopping centre center centres centers plaza square shops shoppes market marketplace commons".split())


def trailing_extras(longer, shorter_core):
    """True when the longer name is the shorter one plus location words at the end,
    after a word like "mall" ("Yorkdale Mall Toronto"), not inside it ("Beverly Hills Mall")."""
    w = words(longer)
    last = max((k for k, x in enumerate(w) if x in MALL_WORDS), default=None)
    if last is None or any(k > last for k, x in enumerate(w) if x in shorter_core):
        return False   # "Plaza at Golden Valley" is not "Golden Plaza" plus a tail
    return all(k > last for k, x in enumerate(w) if x not in GENERIC and x not in shorter_core)


# Generic words that mean "a mall" and nothing more; the other generic words (plaza, crossing,
# place, east…) tell two places of one town apart, so they have to match too.
MEANS_MALL = set("the mall malls shopping centre center centres centers food cf".split())


CALLS_ITSELF_MALL = re.compile(r"\b(mall|centre|center|plaza|square|galleria|shops|shoppes|marketplace|commons)\b")


def qualifiers(name):
    return {x for x in words(name) if x in GENERIC and x not in MEANS_MALL}


def places_named(name):
    s = re.sub(r"[^a-z0-9 ]", " ", name.lower())
    return {x for x in s.split() if x in REGIONS and len(x) > 2}


def same_mall(a, b):
    if qualifiers(a["name"]) != qualifiers(b["name"]):
        return False
    pa, pb = places_named(a["name"]), places_named(b["name"])
    if pa and pb and pa != pb:   # "SmartCentres Mississauga" and "SmartCentres Toronto"
        return False
    if a["core"] == b["core"]:
        return True
    if a["core"] < b["core"]:
        return trailing_extras(b["name"], a["core"])
    if b["core"] < a["core"]:
        return trailing_extras(a["name"], b["core"])
    return False


def km(a, b):
    r = math.pi / 180
    x = (b[1] - a[1]) * r * math.cos((a[0] + b[0]) / 2 * r)
    y = (b[0] - a[0]) * r
    return math.hypot(x, y) * 6371


def load_plazas():
    out = []
    for f in glob.glob(os.path.join(DATA, "plazas", "t", "*.json")):
        with open(f, encoding="utf-8") as fh:
            for name, lat, lng, area, *_ in json.load(fh):   # a 5th field: anchor store (name_plazas.py)
                out.append((name or "", lat, lng, area))
    grid = defaultdict(list)
    for p in out:
        grid[(int(p[1] * 10), int(p[2] * 10))].append(p)
    return grid


def retail_score(grid, lat, lng, mall_core):
    """How surely this spot is the mall: 2 in a retail area of the same name or in an unnamed
    one the size of a regional mall (big malls are often mapped without a name), 1 in a large one."""
    best = 0
    for da in (-1, 0, 1):
        for db in (-1, 0, 1):
            for name, plat, plng, area in grid.get((int(lat * 10) + da, int(lng * 10) + db), []):
                reach = math.sqrt(area) / 2000 + 0.25   # km: about the area's half-width, plus a margin
                if km((lat, lng), (plat, plng)) > reach:
                    continue
                if mall_core and mall_core & core(name):
                    return 2
                if area >= REGIONAL_M2 and not name:
                    best = 2
                elif area >= 50000:
                    best = max(best, 1)
    return best


def find_copies(malls, grid):
    """Indexes of mall entries to drop: [(i, reason)]."""
    drop = {}
    for i, m in enumerate(malls):
        w = re.findall(r"[a-z0-9]+", m["name"].lower())   # every word, places and short ones too
        if w and all(x in MEANS_MALL for x in w):
            drop[i] = "no name, only \"mall\""
    # Chains ("Costco Wholesale", "Tanger Outlets") have a store in several regions under one
    # name and no mall word in it; each is real, so they're left alone.
    regions, mallish = defaultdict(set), defaultdict(int)
    for m in malls:
        key = frozenset(m["core"])
        regions[key].add((round(m["lat"]), round(m["lng"])))
        mallish[key] += bool(CALLS_ITSELF_MALL.search(m["name"].lower()))
    count = defaultdict(int)
    for m in malls:
        count[frozenset(m["core"])] += 1
    chain = {k for k, r in regions.items() if len(r) >= 3 and mallish[k] * 2 < count[k]}
    for i, m in enumerate(malls):
        if frozenset(m["core"]) in chain:
            m["core"] = set()   # matches nothing below
    by_word = defaultdict(list)
    for i, m in enumerate(malls):
        for w in m["core"]:
            by_word[w].append(i)
    done = set()
    for i, m in sorted(enumerate(malls), key=lambda x: -x[1]["score"]):
        if i in drop or i in done or not m["core"]:
            continue
        if m["retail"] < 2:
            break   # only a mall in a large (or same-named) retail area can claim its name; the rest are sorted after

        # i is the best-placed entry among the ones not yet settled: the anchor of its name.
        for j in {j for w in m["core"] for j in by_word[w]}:
            if j == i or j in drop or j in done:
                continue
            o = malls[j]
            if not same_mall(m, o):
                continue
            d = km((m["lat"], m["lng"]), (o["lat"], o["lng"]))
            if d > GROUP_KM:
                continue
            if d > KEEP_KM and o["retail"] < 2:   # a copy in a retail area of its own name is a real mall
                drop[j] = f"copy of {m['name']!r} {d:.1f} km away (scores {o['score']:.2f} vs {m['score']:.2f})"
            done.add(j)
        done.add(i)
    return drop


def main():
    dry = "--dry" in sys.argv
    meta_path = os.path.join(DATA, "places", "meta.json")
    with open(meta_path, encoding="utf-8") as f:
        meta = json.load(f)
    mall_ci = meta["cats"].index("shopping_mall")
    grid = load_plazas()
    tiles, malls = {}, []
    names = []
    for path in glob.glob(os.path.join(DATA, "places", "t", "*.json")):
        with open(path, encoding="utf-8") as f:
            names += [r[0] for r in json.load(f) if r[1] == mall_ci]
    for p in grid.values():
        names += [x[0] for x in p if x[0]]
    SPELLING.update(spellings(names))
    for path in glob.glob(os.path.join(DATA, "places", "t", "*.json")):
        with open(path, encoding="utf-8") as f:
            rows = json.load(f)
        tiles[path] = rows
        for k, (name, ci, lat, lng, conf) in enumerate(rows):
            if ci == mall_ci:
                c = core(name)
                retail = retail_score(grid, lat, lng, c)
                malls.append({"path": path, "k": k, "name": name, "lat": lat, "lng": lng, "core": c,
                              "retail": retail, "score": retail + conf / 100})
    drop = find_copies(malls, grid)
    by_tile = defaultdict(set)
    for i, reason in drop.items():
        m = malls[i]
        by_tile[m["path"]].add(m["k"])
        if dry:
            print(f"{m['name']} ({m['lat']:.4f},{m['lng']:.4f}): {reason}")
    print(f"malls: {len(malls)}, removed {len(drop)}", file=sys.stderr)
    if dry:
        return
    for path, ks in by_tile.items():
        with open(path, "w", encoding="utf-8") as f:
            json.dump([r for k, r in enumerate(tiles[path]) if k not in ks], f, ensure_ascii=False, separators=(",", ":"))


if __name__ == "__main__":
    main()
