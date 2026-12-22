#!/usr/bin/env python3
"""Build House Hunt's place data for Canada and the United States from open datasets.

Writes into public/data/ (served as static files, free on Cloudflare):

  places/meta.json           release, build date, category names, list of tiles
  places/t/<level>_<a>_<b>.json  places in each tile (see "Tiles" below)
  plazas/meta.json, plazas/t/<a>_<b>.json  retail areas (strip plazas) with size, by 2° cell
  ATTRIBUTION.txt            credits and licences for all of the above
  version.json               release and build date (committed by the weekly job)

Sources (all free, no account):
  - Overture Maps places, monthly release (CDLA-Permissive-2.0, plus Apache-2.0
    for Foursquare-sourced records and CC0 for AllThePlaces records)
  - Overture Maps land use, which comes from OpenStreetMap (ODbL-1.0). Kept in
    its own files because ODbL data must stay under ODbL.

Transit stations are built separately by tools/build_transit.py.

Tiles: Cloudflare's free plan serves up to 20,000 files per site, so tiles adapt
to density. Each 1° cell is split into quarters until a piece holds at most
TILE_CAP places (down to 1/64°). A tile "k_a_b" covers latitudes a/2^k to
(a+1)/2^k and longitudes b/2^k to (b+1)/2^k.

Usage:
    pip install duckdb
    python3 tools/build_places.py            # latest Overture release
    python3 tools/build_places.py --release 2026-11-18.0

Takes a few minutes, downloads about 1 GB, and needs no keys.
"""
import argparse
import collections
import datetime
import json
import os
import shutil
import sys
import tempfile
import urllib.request

import duckdb

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
OUT = os.path.join(ROOT, "public", "data")
STAC = "https://stac.overturemaps.org/catalog.json"
USER_AGENT = "HouseHunt-data-build/1.0 (+https://github.com/anshuljhawar/house-hunt)"

# Box around Canada and the US (including Alaska and Hawaii); rows are then kept
# only if their address says CA or US.
BOX = {"west": -170.0, "east": -52.0, "south": 18.0, "north": 72.0}
COUNTRIES = ("CA", "US")
MIN_CONFIDENCE = 0.6
TILE_CAP = 4000      # most places in one tile file
MAX_LEVEL = 6        # smallest tile is 1/64° (about 1.7 km north-south)
PLAZA_CELL = 2        # degrees per plaza tile (1° made ~1,000 files)
MIN_PLAZA_M2 = 15000  # unnamed retail areas smaller than this are left out

# Overture's top-level groups that the app's categories use. Business services,
# beauty and other personal services, and hotels are left out to keep the data
# small; a few categories from those groups are kept by name.
KEEP_GROUPS = ("shopping", "health_care", "food_and_drink", "travel_and_transportation",
               "cultural_and_historic", "sports_and_recreation", "community_and_government",
               "education", "arts_and_entertainment", "geographic_entities")
KEEP_CATEGORIES = ("bank", "bank_or_credit_union", "child_care_and_day_care", "day_care_preschool", "post_office",
                   "veterinarian", "animal_hospital", "emergency_pet_hospital")


def fetch(url):
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=300) as response:
        return response.read()


def latest_release():
    return json.loads(fetch(STAC))["latest"]


def connect():
    con = duckdb.connect()
    con.execute("INSTALL httpfs; LOAD httpfs; INSTALL spatial; LOAD spatial;")
    con.execute("SET s3_region='us-west-2'; SET geometry_always_xy = true;")
    return con


def overture(release, theme, kind):
    return (f"read_parquet('s3://overturemaps-us-west-2/release/{release}/theme={theme}/type={kind}/*', "
            "hive_partitioning=1)")


def in_box():
    return (f"bbox.xmin BETWEEN {BOX['west']} AND {BOX['east']} "
            f"AND bbox.ymin BETWEEN {BOX['south']} AND {BOX['north']}")


def quote(values):
    return ", ".join(f"'{v}'" for v in values)


def build_tiles(con):
    """Pick adaptive tiles from place counts on a 1/64° grid. Returns {level: set((a, b))}."""
    fine = 1 << MAX_LEVEL
    counts = con.execute(f"""
        SELECT floor(lat * {fine})::BIGINT, floor(lng * {fine})::BIGINT, count(*) FROM places GROUP BY 1, 2
    """).fetchall()
    levels = []
    for k in range(MAX_LEVEL + 1):
        shift = MAX_LEVEL - k
        level = collections.Counter()
        for a, b, n in counts:
            level[(a >> shift, b >> shift)] += n
        levels.append(level)
    leaves = collections.defaultdict(set)

    def split(k, a, b):
        n = levels[k].get((a, b), 0)
        if not n:
            return
        if n <= TILE_CAP or k == MAX_LEVEL:
            leaves[k].add((a, b))
            return
        for da in (0, 1):
            for db in (0, 1):
                split(k + 1, a * 2 + da, b * 2 + db)

    for a, b in list(levels[0]):
        split(0, a, b)
    return leaves


def build_places(con, release):
    con.execute(f"""
        CREATE TABLE places AS
        SELECT name, cat, conf, lat, lng FROM (
            -- A gas station named by its operator's store code ("SEI 13194", "ROCKET 6548",
            -- "TX0150") gets its fuel brand's name instead ("Conoco", "Phillips 66", "Valero").
            SELECT CASE WHEN taxonomy.primary IN ('gas_station', 'fueling_station', 'truck_gas_station')
                         AND brand.names.primary IS NOT NULL
                         AND regexp_matches(names.primary, '^[A-Z&]{{2,8}}\\s*#?\\s*\\d{{3,}}$')
                        THEN brand.names.primary ELSE names.primary END AS name,
                   taxonomy.primary AS cat, confidence AS conf,
                   ST_Y(geometry) AS lat, ST_X(geometry) AS lng
            FROM {overture(release, 'places', 'place')}
            WHERE {in_box()}
              AND addresses[1].country IN ({quote(COUNTRIES)})
              AND coalesce(operating_status, 'open') <> 'permanently_closed'
              AND confidence >= {MIN_CONFIDENCE}
              AND names.primary IS NOT NULL AND taxonomy.primary IS NOT NULL
              AND (taxonomy.hierarchy[1] IN ({quote(KEEP_GROUPS)}) OR taxonomy.primary IN ({quote(KEEP_CATEGORIES)}))
        )
        -- The same place often appears more than once (different sources, slightly
        -- different spots). Keep the most confident copy per name within ~100 m.
        QUALIFY row_number() OVER (
            PARTITION BY lower(regexp_replace(name, '[^A-Za-z0-9]', '', 'g')), round(lat, 3), round(lng, 3)
            ORDER BY conf DESC) = 1
    """)
    total = con.execute("SELECT count(*) FROM places").fetchall()[0][0]
    cats = [c for (c,) in con.execute("SELECT DISTINCT cat FROM places ORDER BY cat").fetchall()]
    index = {c: i for i, c in enumerate(cats)}
    leaves = build_tiles(con)

    # Tag every place with its tile, then write the tiles one after another.
    con.execute("CREATE TABLE leaves (k INTEGER, a BIGINT, b BIGINT)")
    con.executemany("INSERT INTO leaves VALUES (?, ?, ?)", [(k, a, b) for k, cells in leaves.items() for a, b in cells])
    parts = " UNION ALL ".join(
        f"SELECT p.*, {k} AS k, floor(p.lat * {1 << k})::BIGINT AS a, floor(p.lng * {1 << k})::BIGINT AS b FROM places p "
        f"JOIN leaves l ON l.k = {k} AND l.a = floor(p.lat * {1 << k})::BIGINT AND l.b = floor(p.lng * {1 << k})::BIGINT"
        for k in range(MAX_LEVEL + 1))
    folder = os.path.join(OUT, "places")
    shutil.rmtree(folder, ignore_errors=True)
    os.makedirs(os.path.join(folder, "t"))
    cursor = con.execute(f"SELECT name, cat, conf, lat, lng, k, a, b FROM ({parts}) ORDER BY k, a, b, lat, lng")
    current, rows, written = None, [], 0

    def flush():
        nonlocal written
        if current is None:
            return
        with open(os.path.join(folder, "t", f"{current[0]}_{current[1]}_{current[2]}.json"), "w", encoding="utf-8") as f:
            json.dump(rows, f, ensure_ascii=False, separators=(",", ":"))
        written += len(rows)

    while True:
        batch = cursor.fetchmany(100000)
        if not batch:
            break
        for name, cat, conf, lat, lng, k, a, b in batch:
            key = (k, a, b)
            if key != current:
                flush()
                current, rows = key, []
            rows.append([name.strip(), index[cat], round(lat, 5), round(lng, 5), round(conf * 100)])
    flush()

    tiles = sorted(f"{k}_{a}_{b}" for k, cells in leaves.items() for a, b in cells)
    meta = {
        "source": f"Overture Maps Foundation, places, release {release}",
        "release": release,
        "built": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d"),
        "maxLevel": MAX_LEVEL,
        "fields": ["name", "cat", "lat", "lng", "confidence"],
        "cats": cats,
        "tiles": tiles,
    }
    with open(os.path.join(folder, "meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, separators=(",", ":"))
    print(f"places: {total} in {len(tiles)} tiles ({written} written)")
    return {(a, b) for a, b in leaves.get(0, set())} | {(a >> k, b >> k) for k, cells in leaves.items() for a, b in cells}


def build_plazas(con, release, place_cells):
    rows = con.execute(f"""
        SELECT names.primary, ST_Y(ST_Centroid(geometry)), ST_X(ST_Centroid(geometry)), ST_Area_Spheroid(geometry)
        FROM {overture(release, 'base', 'land_use')}
        WHERE {in_box()} AND class = 'retail'
    """).fetchall()
    cells = collections.defaultdict(list)
    for name, lat, lng, area in rows:
        if area is None or (not name and area < MIN_PLAZA_M2):
            continue
        cell = (int(lat // 1), int(lng // 1))
        if cell not in place_cells:   # outside Canada and the US (the box takes in Mexico, Greenland…)
            continue
        key = (int(lat // PLAZA_CELL) * PLAZA_CELL, int(lng // PLAZA_CELL) * PLAZA_CELL)
        cells[key].append([(name or "").strip(), round(lat, 5), round(lng, 5), round(area)])
    folder = os.path.join(OUT, "plazas")
    shutil.rmtree(folder, ignore_errors=True)
    os.makedirs(os.path.join(folder, "t"))
    for (a, b), plazas in cells.items():
        with open(os.path.join(folder, "t", f"{a}_{b}.json"), "w", encoding="utf-8") as f:
            json.dump(plazas, f, ensure_ascii=False, separators=(",", ":"))
    meta = {
        "source": f"OpenStreetMap contributors, via Overture Maps land use, release {release}",
        "licence": "ODbL-1.0 (https://opendatacommons.org/licenses/odbl/1-0/)",
        "fields": ["name", "lat", "lng", "area_m2"],
        "cell": PLAZA_CELL,
        "tiles": sorted(f"{a}_{b}" for a, b in cells),
    }
    with open(os.path.join(folder, "meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, separators=(",", ":"))
    total = sum(len(v) for v in cells.values())
    print(f"plazas: {total} in {len(cells)} cells ({sum(1 for v in cells.values() for p in v if p[0])} named)")


ATTRIBUTION = """House Hunt place data: credits and licences

Places: Overture Maps Foundation (https://overturemaps.org), release {release}.
  Licensed CDLA-Permissive-2.0. Includes data from Meta, Microsoft and others
  (CDLA-Permissive-2.0), Foursquare (Apache-2.0, see
  https://opensource.foursquare.com/places-notice-txt/) and AllThePlaces (CC0-1.0).

Plazas (plazas/): (c) OpenStreetMap contributors, via Overture Maps.
  Available under the Open Database License (ODbL-1.0):
  https://www.openstreetmap.org/copyright

Transit stations (transit/): the transit agencies' own GTFS timetables, found
  through the Mobility Database (https://mobilitydatabase.org). Each agency and
  its licence is listed in transit/sources.json.

Extra places (osm/): (c) OpenStreetMap contributors, via Geofabrik extracts.
  Available under the Open Database License (ODbL-1.0). Built by
  tools/build_osm_places.py.

Chain stores (chains/): each chain's own store list, collected by All The Places
  (https://alltheplaces.xyz), CC0-1.0. Built by tools/build_chains.py.

School ratings (schools/): built by tools/build_school_ratings.py from provincial
  and state test results; each source and its licence is listed in schools/meta.json
  and on the page.

House ages (house-age/): Statistics Canada, 2021 Census of Population (Census Profile,
  period of construction) and 2021 cartographic boundary files. Open Government
  Licence - Canada (https://open.canada.ca/en/open-government-licence-canada).
  Built by tools/build_house_age.py.
"""


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--release", help="Overture release, e.g. 2026-11-18.0 (default: latest)")
    args = parser.parse_args()
    release = args.release or latest_release()
    print(f"Overture release {release}")
    os.makedirs(OUT, exist_ok=True)
    # Spill to disk rather than hold everything in memory.
    con = connect()
    con.execute(f"SET temp_directory = '{tempfile.gettempdir()}'")
    place_cells = build_places(con, release)
    build_plazas(con, release, place_cells)
    for old in ("plazas-odbl.json", "go-stations.json"):   # replaced by plazas/ and transit/
        try:
            os.remove(os.path.join(OUT, old))
        except FileNotFoundError:
            pass
    with open(os.path.join(OUT, "ATTRIBUTION.txt"), "w", encoding="utf-8") as f:
        f.write(ATTRIBUTION.format(release=release))
    # Small, committed record of the last build (the weekly job commits it, which
    # also keeps GitHub from pausing the schedule on a quiet repo).
    with open(os.path.join(OUT, "version.json"), "w", encoding="utf-8") as f:
        json.dump({"overture_release": release,
                   "built": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d")}, f, indent=2)
        f.write("\n")


if __name__ == "__main__":
    sys.exit(main())
