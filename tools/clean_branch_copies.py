#!/usr/bin/env python3
"""Remove the stray copy of a place whose name says which branch it is.

The open place data sometimes pins one business twice, kilometres apart: "Altima Dental
Centre at First Canadian Place" downtown and again 12 km away, "Boom Breakfast & Co. St.
Clair Ave. West" on St. Clair and on King Street. Seen from one search circle each copy
looks fine, so this runs over all the data after tools/build_places.py.

Only names that name their branch count: "... at <place>", "... - <branch>", a street
("... Ave. West"), "North York". Two pins under such a name contradict each other. A plain
name can be a small chain ("La Maison Simons" is at Square One and at Yorkdale), so it's left
alone. When exactly two copies of the name sit 1.5 to 60 km apart and the data's confidence
differs by 10 or more, the less confident copy goes if the other's is 85 or more: of 13
checked in Google Maps, the more confident copy was the real place in all 12 above 85
(the one miss, "Einstein Orthopedics at Elkins Park", was 80 against 62). Copies closer than 1.5 km are left to the
page's own merging; equal confidence, or three or more copies, can't be told apart.

Run:  python3 tools/clean_branch_copies.py         (rewrites public/data/places/t/*.json)
      python3 tools/clean_branch_copies.py --dry   (only lists what it would remove)
      HOUSE_HUNT_DATA=dir python3 tools/clean_branch_copies.py   (another data folder; the tests use this)
"""

import glob
import json
import math
import os
import re
import sys
from collections import defaultdict

DATA = os.environ.get("HOUSE_HUNT_DATA") or os.path.join(os.path.dirname(__file__), "..", "public", "data")
NEAR_KM, FAR_KM, GAP, SURE = 1.5, 60, 10, 85

STREET = re.compile(r"\b(ave|st|rd|blvd|dr|pkwy|hwy)\b\.?( (east|west|north|south|e|w|n|s)\b\.?)?\s*$", re.I)
AREA = re.compile(r"\b(north|south|east|west) (york|end|side|vancouver|calgary|houston|loop)\b", re.I)
# "at Macy's" is every Macy's, not one branch.
AT = re.compile(r"\b[Aa]t (?!(?i:(the )?(home|macy|walmart|target|kroger|costco|safeway|meijer|sears|jcpenney|kohl|home depot|cvs|walgreens|publix|h-e-b|heb|wegmans))\b)[A-Z0-9]")
# Words that describe a business, not a place: "- ABA Therapy for Autism", "- Poke Bowl & Ramen".
TRADE = re.compile(r"(?i)\b(therapy|clinic|cent(er|re)s?|surgeon|doctor|dental|dentist|medical|health|care|ramen|bowl|tea|pizza|"
                   r"grill|bar|cafe|kitchen|restaurant|bakery|salon|spa|studio|store|shop|services?|repair|law|insurance|"
                   r"realty|school|academy|church|ministr\w*|catering|gate|office|bank|inc|llc|ltd|corp|surgery|medicine|sleep|"
                   r"pediatrics|cardiology|oncology|radiology|imaging|lab|permanente|closed|dealer|authorized)\b")


def names_branch(name):
    """True when the name says which branch it is: "... at First Canadian Place", "... -
    Killeen West", "... St. Clair Ave. West", "... North York"."""
    if AT.search(name) or STREET.search(name) or AREA.search(name):
        return True
    m = re.search(r"\s[-–|]\s*([^-–|]+)$", name)
    if not m:
        return False
    tail = m.group(1).split()
    return 1 <= len(tail) <= 3 and all(w[:1].isupper() for w in tail) and not TRADE.search(m.group(1)) and "&" not in m.group(1)


def key(name):
    return re.sub(r"[^a-z0-9]", "", name.lower())


def km(a, b):
    r = math.pi / 180
    x = (b[1] - a[1]) * r * math.cos((a[0] + b[0]) / 2 * r)
    return math.hypot(x, (b[0] - a[0]) * r) * 6371


def find_copies(rows):
    """rows: [(name, lat, lng, conf, ref)]. Returns {ref: reason} for the copies to drop."""
    groups = defaultdict(list)
    for row in rows:
        if len(row[0]) >= 12 and names_branch(row[0]):
            groups[key(row[0])].append(row)
    drop = {}
    for copies in groups.values():
        for a in copies:
            near = [b for b in copies if b is not a and km(a[1:3], b[1:3]) <= FAR_KM]
            if len(near) != 1:
                continue
            b = near[0]
            d = km(a[1:3], b[1:3])
            if d >= NEAR_KM and b[3] - a[3] >= GAP and b[3] >= SURE:
                drop[a[4]] = f"copy of {b[0]!r} {d:.1f} km away (confidence {a[3]} vs {b[3]})"
    return drop


def main():
    dry = "--dry" in sys.argv
    tiles, rows = {}, []
    for path in glob.glob(os.path.join(DATA, "places", "t", "*.json")):
        with open(path, encoding="utf-8") as f:
            tiles[path] = json.load(f)
        for k, (name, _ci, lat, lng, conf, *_) in enumerate(tiles[path]):
            rows.append((name, lat, lng, conf, (path, k)))
    drop = find_copies(rows)
    by_tile = defaultdict(set)
    for (path, k), reason in drop.items():
        by_tile[path].add(k)
        if dry:
            name, _ci, lat, lng, *_ = tiles[path][k]
            print(f"{name} ({lat:.4f},{lng:.4f}): {reason}")
    print(f"branch copies removed: {len(drop)}", file=sys.stderr)
    if dry:
        return
    for path, ks in by_tile.items():
        with open(path, "w", encoding="utf-8") as f:
            json.dump([r for k, r in enumerate(tiles[path]) if k not in ks], f, ensure_ascii=False, separators=(",", ":"))


if __name__ == "__main__":
    main()
