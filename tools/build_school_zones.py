#!/usr/bin/env python3
"""Build school attendance zones (which school a home is zoned for) for the page.

Run after build_school_ratings.py: each zone points at its school in the ratings data
(by source and official ID), so the page can show the school's rating next to it.

Sources, only where boundaries are published under terms that allow reuse:
  US        NCES School Attendance Boundary Survey 2015-16 (public domain; the only
            national file, and no newer one is planned, so it is dated and labelled so).
  BC-SURREY City of Surrey's school catchments (Open Government Licence – Surrey).
Most Canadian boards (Toronto, Peel, York, Calgary…) publish PDF maps or a lookup tool
only, and some forbid republishing, so they are not included.

Writes public/data/zones/:
  meta.json          sources, levels, tile size and the list of tiles
  t/<k>_<a>_<b>.json zones clipped to a tile of 2/2^k degrees (k = 0…MAX_LEVEL; the tile
                     is split until it is small enough). Each zone:
                     [source, school source, school id, name, level, grades, school lat,
                      school lng, polygons]; a polygon is a list of rings, a ring a flat
                     list of integers: lng, lat in 1e-5 degrees, then differences.

Needs: pip install shapely pyshp
"""
import io
import json
import math
import os
import re
import shutil
import sys
import time
import urllib.request
import zipfile
from collections import defaultdict

import shapefile   # pyshp
import shapely
from shapely.geometry import MultiPolygon, Polygon, shape

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
OUT = os.path.join(ROOT, "public", "data", "zones")
SCHOOLS = os.path.join(ROOT, "public", "data", "schools")
CACHE = os.path.join(ROOT, ".cache", "schools")
USER_AGENT = "HouseHunt/1.0 (+https://github.com/anshuljhawar/house-hunt)"

SIMPLIFY = 0.00008     # degrees (~8 m): zone edges follow streets, so this keeps sides right
SCALE = 100000         # coordinates stored in 1e-5 degrees (~1 m)
TILE_BYTES = 800_000   # split a tile above this size (a house loads just one)
MAX_LEVEL = 4          # 2° down to 1/8°

SABS_URL = "https://nces.ed.gov/programs/edge/data/SABS_1516.zip"
SABS_LEVELS = {"1": "Elementary", "2": "Middle", "3": "High"}
SURREY = "https://services5.arcgis.com/YRpe0VKTJytZSSIB/arcgis/rest/services/{}/FeatureServer/0/query"


def fetch(url, timeout=600):
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=timeout) as res:
        return res.read()


def mercator_to_lnglat(x, y):
    r = 6378137.0
    return x / r * 180 / math.pi, (2 * math.atan(math.exp(y / r)) - math.pi / 2) * 180 / math.pi


def load_schools():
    """(school source, id) -> (lat, lng, name, level) from the ratings build."""
    with open(os.path.join(SCHOOLS, "meta.json"), encoding="utf-8") as f:
        meta = json.load(f)
    if "id" not in meta["fields"]:
        sys.exit("run build_school_ratings.py first (its rows need the id field)")
    out, by_source = {}, defaultdict(list)
    for tile in meta["tiles"]:
        with open(os.path.join(SCHOOLS, "t", f"{tile}.json"), encoding="utf-8") as f:
            for r in json.load(f):
                if len(r) > 10 and r[10]:
                    out[(r[0], str(r[10]))] = (r[4], r[5], r[1], r[2])
                by_source[r[0]].append(r)
    return out, by_source


def clean(geom):
    """Valid, simplified (multi)polygon in lng/lat, or None."""
    if geom is None or geom.is_empty:
        return None
    geom = shapely.make_valid(geom)
    geom = shapely.simplify(geom, SIMPLIFY, preserve_topology=True)
    polys = [g for g in getattr(geom, "geoms", [geom]) if isinstance(g, (Polygon, MultiPolygon))]
    parts = [p for g in polys for p in getattr(g, "geoms", [g]) if p.area > 0]
    return MultiPolygon(parts) if parts else None


# ---------- United States: SABS 2015-16 ----------

def sabs_zip():
    path = os.path.join(CACHE, "SABS_1516.zip")
    if not os.path.exists(path):
        os.makedirs(CACHE, exist_ok=True)
        print("downloading the US attendance boundary survey (557 MB, kept in .cache)…")
        req = urllib.request.Request(SABS_URL, headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=1800) as res, open(path + ".part", "wb") as f:
            shutil.copyfileobj(res, f, 1 << 20)
        os.replace(path + ".part", path)
    return path


def tidy(name):
    """'ALA AVENUE MIDDLE SCH' -> 'Ala Avenue Middle Sch' (only when all capitals)."""
    if not name.isupper():
        return name
    keep = {"PS", "IS", "MS", "HS", "JHS", "ES", "K-8", "KIPP", "STEM", "II", "III", "IV"}
    return " ".join(w if w in keep or re.fullmatch(r"\d+\w*", w) else w.capitalize() for w in name.split())


def drop_district_wide(zones):
    """Magnet, choice and technical schools are often given a whole district (or city)
    as their zone. Real zones of one level split the map between them, so a zone that
    holds the middle of three or more other zones of its level is left out. (A district
    with one school per level keeps its district-wide zone: nothing else is inside it.)"""
    drop = set()
    by_level = defaultdict(list)
    for i, z in enumerate(zones):
        by_level[z[4]].append(i)
    for members in by_level.values():
        points = [shapely.point_on_surface(zones[i][8]) for i in members]
        tree = shapely.STRtree(points)
        for n, i in enumerate(members):
            g = zones[i][8]
            others = [h for h in tree.query(g, predicate="contains_properly") if h != n]
            if len(others) >= 3:
                drop.add(i)
    return [z for i, z in enumerate(zones) if i not in drop]


def united_states(schools):
    folder = os.path.join(CACHE, "sabs")
    shp = os.path.join(folder, "SABS_1516.shp")
    if not os.path.exists(shp):   # unpack the shapefile once (1.2 GB) next to the zip
        os.makedirs(folder, exist_ok=True)
        with zipfile.ZipFile(sabs_zip()) as z:
            for n in z.namelist():
                if os.path.basename(n).startswith("SABS_1516.") and n.rsplit(".", 1)[-1] in ("shp", "shx", "dbf"):
                    with z.open(n) as src, open(os.path.join(folder, os.path.basename(n)) + ".part", "wb") as dst:
                        shutil.copyfileobj(src, dst, 1 << 20)
                    os.replace(os.path.join(folder, os.path.basename(n)) + ".part", os.path.join(folder, os.path.basename(n)))
    zones = []
    reader = shapefile.Reader(shp)
    fields = [f[0] for f in reader.fields[1:]]
    for rec, shp_ in zip(reader.iterRecords(), reader.iterShapes()):
        r = dict(zip(fields, rec))
        level = SABS_LEVELS.get(str(r["level"]).strip())
        if not level or not shp_.points:
            continue
        # Shapefile rings are in Web Mercator; parts start at shp_.parts.
        pts = [mercator_to_lnglat(x, y) for x, y in shp_.points]
        bounds = list(shp_.parts) + [len(pts)]
        rings = [pts[bounds[i]:bounds[i + 1]] for i in range(len(bounds) - 1)]
        # Outer rings run clockwise in shapefiles, holes counter-clockwise.
        outers, holes = [], []
        for ring in rings:
            if len(ring) >= 4:
                (holes if shapely.LinearRing(ring).is_ccw else outers).append(shapely.make_valid(Polygon(ring)))
        if not outers:
            continue
        geom = shapely.union_all(outers)
        if holes:
            geom = geom.difference(shapely.union_all(holes))
        geom = clean(geom)
        if geom is None:
            continue
        sid = str(r["ncessch"]).strip().zfill(12)
        state = str(r["stAbbrev"]).strip()
        school_source = f"US-{state}"
        found = schools.get((school_source, sid))
        lat, lng = (found[0], found[1]) if found else (None, None)
        lo, hi = str(r["gslo"]).strip().lstrip("0") or "0", str(r["gshi"]).strip().lstrip("0") or "0"
        grades = f"{'K' if lo in ('KG', 'K', '0') else 'PK' if lo == 'PK' else lo}-{hi}"
        zones.append(["US", school_source, sid, found[2] if found else tidy(str(r["schnam"]).strip()), level, grades, lat, lng, geom])
    before = len(zones)
    zones = drop_district_wide(zones)
    print(f"US: {len(zones)} zones ({before - len(zones)} district-wide choice zones left out), "
          f"{sum(1 for z in zones if z[6] is not None)} matched to a school in the ratings data")
    source = {
        "label": "US attendance boundaries",
        "year": "2015-16",
        "by": "NCES School Attendance Boundary Survey",
        "url": "https://nces.ed.gov/programs/edge/SABS",
        "licence": "Public domain (US federal data)",
        "note": "Drawn in 2015-16 and many districts have changed since: check with the school district.",
    }
    return source, zones


# ---------- BC: Surrey ----------

def norm(name):
    name = re.sub(r"\b(ecole|école|elementary|secondary|school|community|traditional|the)\b", " ", name.lower())
    return re.sub(r"[^a-z0-9]+", " ", name).strip()


def surrey(schools, by_source):
    bc = [r for r in by_source.get("BC", []) if r[8].startswith("Surrey")]
    zones = []
    for layer, level, levels in (("Elementary%20School%20Catchments", "Elementary", ("Elementary", "Middle")),
                                 ("Secondary%20School%20Catchments", "Secondary", ("Secondary",))):
        url = SURREY.format(layer) + "?where=1%3D1&outFields=SCHOOL_NAME&outSR=4326&f=geojson"
        for feat in json.loads(fetch(url))["features"]:
            name = (feat["properties"].get("SCHOOL_NAME") or "").strip()
            geom = clean(shape(feat["geometry"])) if feat.get("geometry") else None
            if not name or geom is None:
                continue
            key = norm(name)
            cands = [r for r in bc if r[2] in levels and (norm(r[1]) == key or norm(r[1]).startswith(key + " ") or key.startswith(norm(r[1]) + " "))]
            if len(cands) > 1:   # prefer the one inside its own catchment
                inside = [r for r in cands if geom.contains(shapely.Point(r[5], r[4]))]
                cands = inside or cands
            r = cands[0] if cands else None
            if r is None:
                print(f"BC-SURREY: no school found for {level} catchment {name!r}")
            zones.append(["BC-SURREY", "BC", str(r[10]) if r else "", r[1] if r else name.title(), level, "",
                          r[4] if r else None, r[5] if r else None, geom])
    print(f"BC-SURREY: {len(zones)} zones, {sum(1 for z in zones if z[2])} matched")
    source = {
        "label": "Surrey school catchments",
        "year": time.strftime("%Y"),
        "by": "City of Surrey open data; contains information licensed under the Open Government License – City of Surrey",
        "url": "https://data.surrey.ca",
        "licence": "Open Government License – City of Surrey",
        "note": "Catchments can change: check with the Surrey School District.",
    }
    return source, zones


SOURCES = {"US": united_states, "BC-SURREY": surrey}


# ---------- tiles ----------

def encode(geom):
    out = []
    for poly in geom.geoms:
        rings = []
        for ring in [poly.exterior, *poly.interiors]:
            flat, px, py = [], 0, 0
            for x, y in ring.coords[:-1]:
                ix, iy = round(x * SCALE), round(y * SCALE)
                flat += [ix - px, iy - py]
                px, py = ix, iy
            if len(flat) >= 6:
                rings.append(flat)
        if rings:
            out.append(rings)
    return out


def tile_rows(zones, box):
    w, s, e, n = box
    rows = []
    for z in zones:
        g = z[8]
        gx0, gy0, gx1, gy1 = g.bounds
        if gx1 < w or gx0 > e or gy1 < s or gy0 > n:
            continue
        part = g if (gx0 >= w and gx1 <= e and gy0 >= s and gy1 <= n) else clean(shapely.clip_by_rect(g, w, s, e, n))
        if part is None:
            continue
        geom = encode(part)
        if geom:
            rows.append([*z[:6], z[6] and round(z[6], 5), z[7] and round(z[7], 5), geom])
    return rows


def write_tiles(zones):
    shutil.rmtree(os.path.join(OUT, "t"), ignore_errors=True)
    os.makedirs(os.path.join(OUT, "t"))
    # Start with 2° cells holding any zone, then split big ones into four.
    todo = defaultdict(list)
    for z in zones:
        x0, y0, x1, y1 = z[8].bounds
        for a in range(math.floor(y0 / 2), math.floor(y1 / 2) + 1):
            for b in range(math.floor(x0 / 2), math.floor(x1 / 2) + 1):
                todo[(0, a, b)].append(z)
    tiles, total = [], 0
    stack = list(todo.items())
    while stack:
        (k, a, b), members = stack.pop()
        size = 2 / (1 << k)
        rows = tile_rows(members, (b * size, a * size, (b + 1) * size, (a + 1) * size))
        if not rows:
            continue
        text = json.dumps(rows, ensure_ascii=False, separators=(",", ":"))
        if len(text) > TILE_BYTES and k < MAX_LEVEL:
            for da in (0, 1):
                for db in (0, 1):
                    stack.append(((k + 1, a * 2 + da, b * 2 + db), [z for z in members]))
            continue
        with open(os.path.join(OUT, "t", f"{k}_{a}_{b}.json"), "w", encoding="utf-8") as f:
            f.write(text)
        tiles.append(f"{k}_{a}_{b}")
        total += len(text)
    return sorted(tiles), total


def main(only=None):
    schools, by_source = load_schools()
    zones, sources = [], {}
    for code, build in SOURCES.items():
        if only and code not in only:
            continue
        try:
            source, built = build(schools, by_source) if code == "BC-SURREY" else build(schools)
        except Exception as err:   # one source failing shouldn't stop the others
            print(f"{code}: failed ({err})", file=sys.stderr)
            continue
        sources[code] = source
        zones += built
    if not zones:
        sys.exit("no school zones could be built")
    os.makedirs(OUT, exist_ok=True)
    tiles, total = write_tiles(zones)
    meta = {
        "fields": ["source", "school source", "school id", "name", "level", "grades", "school lat", "school lng", "polygons"],
        "scale": SCALE, "maxLevel": MAX_LEVEL, "sources": sources,
        "built": time.strftime("%Y-%m-%d"), "tiles": tiles,
    }
    with open(os.path.join(OUT, "meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, separators=(",", ":"))
    print(f"{len(zones)} zones in {len(tiles)} tiles, {total // 1024} KB")


if __name__ == "__main__":
    main(set(sys.argv[1:]) or None)
