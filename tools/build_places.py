#!/usr/bin/env python3
"""Build House Hunt's place data for Ontario from open datasets.

Writes into public/data/ (served as static files, free on Cloudflare):

  places/meta.json        release, build date, category names, list of tiles
  places/t/<lat>_<lng>.json  places in each 0.1 x 0.1 degree tile
  plazas-odbl.json        named retail areas (strip plazas), with size
  go-stations.json        GO Transit train stations
  ATTRIBUTION.txt         credits and licences for all of the above

Sources (all free, no account):
  - Overture Maps places, monthly release (CDLA-Permissive-2.0, plus Apache-2.0
    for Foursquare-sourced records and CC0 for AllThePlaces records)
  - Overture Maps land use, which comes from OpenStreetMap (ODbL-1.0). Kept in its
    own file because ODbL data must stay under ODbL.
  - Metrolinx GO Transit GTFS feed

Usage:
    pip install duckdb
    python3 tools/build_places.py            # latest Overture release
    python3 tools/build_places.py --release 2026-11-18.0

Takes about a minute and needs no keys.
"""
import argparse
import csv
import datetime
import io
import json
import math
import os
import shutil
import sys
import urllib.request
import zipfile

import duckdb

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
OUT = os.path.join(ROOT, "public", "data")
STAC = "https://stac.overturemaps.org/catalog.json"
GTFS_URL = "https://assets.metrolinx.com/raw/upload/Documents/Metrolinx/Open%20Data/GO-GTFS.zip"
USER_AGENT = "HouseHunt-data-build/1.0 (+https://github.com/anshuljhawar/house-hunt)"

# Rough box around Ontario; rows are then kept only if their address says Ontario.
BOX = {"west": -95.2, "east": -74.3, "south": 41.6, "north": 56.9}
TILE = 0.1          # degrees; about 11 km north-south, 8 km east-west in southern Ontario
MIN_CONFIDENCE = 0.6
MIN_PLAZA_M2 = 15000  # unnamed retail areas smaller than this are left out


def fetch(url):
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=120) as response:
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


def tile_key(lat, lng):
    return f"{math.floor(lat / TILE)}_{math.floor(lng / TILE)}"


def norm(name):
    return "".join(ch for ch in name.lower() if ch.isalnum())


def build_places(con, release):
    rows = con.execute(f"""
        SELECT names.primary, taxonomy.primary, confidence, ST_Y(geometry), ST_X(geometry)
        FROM {overture(release, 'places', 'place')}
        WHERE {in_box()}
          AND addresses[1].region IN ('CA-ON', 'ON')
          AND coalesce(operating_status, 'open') <> 'permanently_closed'
          AND confidence >= {MIN_CONFIDENCE}
          AND names.primary IS NOT NULL AND taxonomy.primary IS NOT NULL
    """).fetchall()

    # The same place often appears more than once (different sources, slightly
    # different spots). Keep the most confident copy per name within ~100 m.
    best = {}
    for name, cat, conf, lat, lng in rows:
        key = (norm(name), round(lat, 3), round(lng, 3))
        if key not in best or conf > best[key][2]:
            best[key] = (name.strip(), cat, conf, lat, lng)

    cats = sorted({cat for _, cat, _, _, _ in best.values()})
    index = {cat: i for i, cat in enumerate(cats)}
    tiles = {}
    for name, cat, conf, lat, lng in best.values():
        tiles.setdefault(tile_key(lat, lng), []).append([name, index[cat], round(lat, 5), round(lng, 5), round(conf * 100)])

    folder = os.path.join(OUT, "places")
    shutil.rmtree(folder, ignore_errors=True)
    os.makedirs(os.path.join(folder, "t"))
    for key, places in tiles.items():
        places.sort(key=lambda p: (p[2], p[3]))
        with open(os.path.join(folder, "t", f"{key}.json"), "w", encoding="utf-8") as f:
            json.dump(places, f, ensure_ascii=False, separators=(",", ":"))
    meta = {
        "source": f"Overture Maps Foundation, places, release {release}",
        "release": release,
        "built": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d"),
        "tile": TILE,
        "fields": ["name", "cat", "lat", "lng", "confidence"],
        "cats": cats,
        "tiles": sorted(tiles),
    }
    with open(os.path.join(folder, "meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, separators=(",", ":"))
    print(f"places: {len(best)} in {len(tiles)} tiles ({len(rows)} rows before merging duplicates)")


def build_plazas(con, release):
    rows = con.execute(f"""
        SELECT names.primary, ST_Y(ST_Centroid(geometry)), ST_X(ST_Centroid(geometry)), ST_Area_Spheroid(geometry)
        FROM {overture(release, 'base', 'land_use')}
        WHERE {in_box()} AND class = 'retail'
    """).fetchall()
    plazas = []
    for name, lat, lng, area in rows:
        if area is None or (not name and area < MIN_PLAZA_M2):
            continue
        plazas.append([(name or "").strip(), round(lat, 5), round(lng, 5), round(area)])
    # Keep only plazas inside a tile that has Ontario places, which drops US ones.
    with open(os.path.join(OUT, "places", "meta.json"), encoding="utf-8") as f:
        ontario_tiles = set(json.load(f)["tiles"])
    plazas = [p for p in plazas if tile_key(p[1], p[2]) in ontario_tiles]
    payload = {
        "source": f"OpenStreetMap contributors, via Overture Maps land use, release {release}",
        "licence": "ODbL-1.0 (https://opendatacommons.org/licenses/odbl/1-0/)",
        "fields": ["name", "lat", "lng", "area_m2"],
        "plazas": plazas,
    }
    with open(os.path.join(OUT, "plazas-odbl.json"), "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
    print(f"plazas: {len(plazas)} ({sum(1 for p in plazas if p[0])} named)")


def build_go_stations():
    feed = zipfile.ZipFile(io.BytesIO(fetch(GTFS_URL)))
    read = lambda name: csv.DictReader(io.TextIOWrapper(feed.open(name), "utf-8-sig"))
    rail_routes = {r["route_id"] for r in read("routes.txt") if r["route_type"] == "2"}
    rail_trips = {t["trip_id"] for t in read("trips.txt") if t["route_id"] in rail_routes}
    rail_stops = {s["stop_id"] for s in read("stop_times.txt") if s["trip_id"] in rail_trips}
    stations = sorted(
        [s["stop_name"].strip(), round(float(s["stop_lat"]), 5), round(float(s["stop_lon"]), 5)]
        for s in read("stops.txt") if s["stop_id"] in rail_stops
    )
    payload = {
        "source": "Metrolinx GO Transit GTFS",
        "licence": "Contains information provided by Metrolinx (Metrolinx Open Data)",
        "fields": ["name", "lat", "lng"],
        "stations": stations,
    }
    with open(os.path.join(OUT, "go-stations.json"), "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
    print(f"GO train stations: {len(stations)}")


ATTRIBUTION = """House Hunt place data: credits and licences

Places: Overture Maps Foundation (https://overturemaps.org), release {release}.
  Licensed CDLA-Permissive-2.0. Includes data from Meta, Microsoft and others
  (CDLA-Permissive-2.0), Foursquare (Apache-2.0, see
  https://opensource.foursquare.com/places-notice-txt/) and AllThePlaces (CC0-1.0).

Plazas (plazas-odbl.json): (c) OpenStreetMap contributors, via Overture Maps.
  Available under the Open Database License (ODbL-1.0):
  https://www.openstreetmap.org/copyright

GO train stations (go-stations.json): contains information provided by Metrolinx.

School ratings (ontario-schools.json): Ontario Ministry of Education, "School
  information and student demographics". Contains information licensed under
  the Open Government Licence - Ontario.
"""


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--release", help="Overture release, e.g. 2026-11-18.0 (default: latest)")
    args = parser.parse_args()
    release = args.release or latest_release()
    print(f"Overture release {release}")
    os.makedirs(OUT, exist_ok=True)
    con = connect()
    build_places(con, release)
    build_plazas(con, release)
    build_go_stations()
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
