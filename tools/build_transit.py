#!/usr/bin/env python3
"""Build the transit station list (subway, light rail, streetcar, commuter and intercity
train) for Canada and the US from the agencies' own GTFS timetable files.

Feeds are found through the Mobility Database catalog (https://mobilitydatabase.org),
which also mirrors each feed. Only the small route list is read from every feed, using
partial downloads; feeds that run trains are then downloaded in full.

Writes public/data/transit/:
  meta.json            tile list and field names
  t/<lat>_<lng>.json   stations in each 2° cell (south-west corner): [name, lat, lng, kind, lines, agencies]
  sources.json         every feed used, with its agency and licence, for the credits

Run:  python3 tools/build_transit.py        (about 5–10 minutes, no API keys needed)
"""

import csv
import datetime
import email.utils
import io
import json
import math
import os
import re
import unicodedata
import sys
import time
import urllib.request
import zipfile
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor

CATALOG_URL = "https://files.mobilitydatabase.org/feeds_v2.csv"
CELL = 2   # degrees per tile
USER_AGENT = "HouseHunt/1.0 (+https://github.com/anshuljhawar/house-hunt)"
OUT = os.path.join(os.path.dirname(__file__), "..", "public", "data", "transit")
COUNTRIES = {"CA", "US"}
STATUSES = {"active", "future"}   # "future" includes the TTC's current timetable
MIN_STATIONS = 1000               # fewer than this means something broke; keep the old data

# GTFS route types that run on rails, grouped the way people talk about them.
def kind_of(route_type):
    t = int(route_type)
    if t == 1 or 400 <= t <= 404:
        return "subway"
    if t == 2 or 100 <= t <= 117:
        return "train"
    if t in (0, 5, 7, 12) or t == 405 or 900 <= t <= 906:
        return "light rail"
    return None

KIND_ORDER = ["subway", "train", "light rail"]   # a station with several kinds shows the first


def fetch(url, headers=None, tries=3):
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, **(headers or {})})
            with urllib.request.urlopen(req, timeout=120) as res:
                return res.read(), res.headers
        except Exception:
            if attempt == tries - 1:
                raise
            time.sleep(2 * (attempt + 1))


class RemoteFile(io.RawIOBase):
    """A seekable view of a file on a server that supports Range requests, so
    zipfile can read one member without downloading the whole archive."""

    BLOCK = 256 * 1024

    def __init__(self, url):
        self.url, self.pos, self.blocks = url, 0, {}
        _, headers = fetch(url, {"Range": "bytes=0-0"})
        self.size = int(headers["Content-Range"].split("/")[-1])

    def seekable(self): return True
    def readable(self): return True
    def tell(self): return self.pos

    def seek(self, offset, whence=0):
        self.pos = offset if whence == 0 else self.pos + offset if whence == 1 else self.size + offset
        return self.pos

    def _block(self, n):
        if n not in self.blocks:
            start = n * self.BLOCK
            end = min(start + self.BLOCK, self.size) - 1
            self.blocks[n], _ = fetch(self.url, {"Range": f"bytes={start}-{end}"})
        return self.blocks[n]

    def read(self, size=-1):
        if size is None or size < 0:
            size = self.size - self.pos
        size = max(0, min(size, self.size - self.pos))
        out = bytearray()
        while size > 0:
            n, offset = divmod(self.pos, self.BLOCK)
            chunk = self._block(n)[offset:offset + size]
            out += chunk
            self.pos += len(chunk)
            size -= len(chunk)
        return bytes(out)

    def readinto(self, buffer):
        data = self.read(len(buffer))
        buffer[:len(data)] = data
        return len(data)


def rows(feed, name):
    try:
        member = next(n for n in feed.namelist() if n.split("/")[-1] == name)
    except StopIteration:
        return
    with feed.open(member) as raw:
        yield from csv.DictReader(io.TextIOWrapper(raw, "utf-8-sig", errors="replace"))


def rail_routes(feed):
    found = {}
    for r in rows(feed, "routes.txt"):
        try:
            kind = kind_of(r.get("route_type") or "3")
        except ValueError:
            continue
        if kind:
            found[r["route_id"]] = r
    return found


def tidy(name):
    """Station names as people say them: no platform or direction, and not in capitals."""
    name = re.sub(r"\s+", " ", name).strip()
    name = re.sub(r"\s*[-–(]\s*((north|south|east|west)bound|platform|track)\b.*$", "", name, flags=re.I)
    name = re.sub(r"\s+(rail\s+)?((north|south|east|west)bound|nb|sb|eb|wb)$", "", name, flags=re.I)
    name = re.sub(r"\s+platform\s*\w*$", "", name, flags=re.I)
    if name.isupper():
        name = re.sub(r"\b(\w)(\w*)", lambda m: m.group(1) + m.group(2).lower(), name)
    return name.strip(" -")


def line_name(route):
    short, long = (route.get("route_short_name") or "").strip(), (route.get("route_long_name") or "").strip()
    name = long if long and len(long) <= 40 else short or long
    name = re.sub(r"\s+", " ", name).strip()[:40]
    return tidy(name) if name.isupper() else name


# Track and depot points some feeds list as stops.
NOT_A_STOP = re.compile(r"not a public|relief point|tail track|\byard\b|facility|portal|layover|non.?revenue|test track", re.I)
STREETCAR_SPACING_M = 600


def streetcar_routes(routes, trip_route, trip_stops, stops):
    """Light rail routes whose stops are close together, like a streetcar's: median gap
    under 600 m on the route's longest trip (Toronto streetcars about 250 m, Atlanta's
    400 m; light rail lines such as Denver's or Houston's about a kilometre)."""
    longest = {}
    for trip, seq in trip_stops.items():
        rid = trip_route[trip]
        if kind_of(routes[rid]["route_type"]) == "light rail" and len(seq) > len(longest.get(rid, [])):
            longest[rid] = seq
    out = set()
    for rid, seq in longest.items():
        pts = []
        for _, sid in sorted(seq):
            st = stops.get(sid)
            try:
                pts.append({"lat": float(st["stop_lat"]), "lng": float(st["stop_lon"])})
            except (TypeError, KeyError, ValueError):
                pass
        gaps = sorted(metres(a, b) for a, b in zip(pts, pts[1:]))
        if gaps and gaps[len(gaps) // 2] < STREETCAR_SPACING_M:
            out.add(rid)
    return out


def stations_of(entry):
    """Every rail station in one feed, as dicts with name, lat, lng, kinds, lines, agencies."""
    url = entry["urls.latest"]
    feed = zipfile.ZipFile(RemoteFile(url))
    routes = rail_routes(feed)
    if not routes:
        return []
    data, _ = fetch(url)   # trains here: get the whole feed for the timetables
    feed = zipfile.ZipFile(io.BytesIO(data))
    agencies = {a.get("agency_id", ""): a.get("agency_name", "").strip() for a in rows(feed, "agency.txt")}
    default_agency = next(iter(agencies.values()), entry["provider"])
    trip_route = {t["trip_id"]: t["route_id"] for t in rows(feed, "trips.txt") if t["route_id"] in routes}
    stop_routes = defaultdict(set)
    trip_stops = defaultdict(list)
    for st in rows(feed, "stop_times.txt"):
        route = trip_route.get(st["trip_id"])
        if route:
            stop_routes[st["stop_id"]].add(route)
            trip_stops[st["trip_id"]].append((int(st.get("stop_sequence") or 0), st["stop_id"]))
    stops = {s["stop_id"]: s for s in rows(feed, "stops.txt")}
    tram_like = streetcar_routes(routes, trip_route, trip_stops, stops)
    by_station = {}
    for stop_id, route_ids in stop_routes.items():
        stop = stops.get(stop_id)
        if not stop:
            continue
        parent = stops.get(stop.get("parent_station") or "")
        s = parent or stop
        try:
            lat, lng = float(s["stop_lat"]), float(s["stop_lon"])
        except (KeyError, ValueError):
            continue
        kinds = {kind_of(routes[rid]["route_type"]) for rid in route_ids}
        if NOT_A_STOP.search(s["stop_name"]):
            continue
        # Streetcars stop every block or two, like buses; only their real stations count.
        # Light rail stops count however they're named ("Moody Park NB" in Houston,
        # "16th & Stout" in Denver).
        if route_ids <= tram_like and not parent and not re.search(r"\b(station|stn|lrt|terminal)\b", s["stop_name"], re.I):
            continue
        key = s["stop_id"]
        st = by_station.setdefault(key, {"name": tidy(s["stop_name"]), "lat": lat, "lng": lng,
                                          "kinds": set(), "lines": set(), "agencies": set()})
        for rid in route_ids:
            route = routes[rid]
            st["kinds"].add(kind_of(route["route_type"]))
            name = line_name(route)
            if name:
                st["lines"].add(name)
            st["agencies"].add(agencies.get(route.get("agency_id", ""), default_agency) or entry["provider"])
    return list(by_station.values())


def norm(name):
    name = unicodedata.normalize("NFD", name.lower())
    name = "".join(c for c in name if not unicodedata.combining(c))   # Montréal = Montreal
    name = re.sub(r"\(free fare zone\)|\((blue|red|green|orange|brown|purple|pink|yellow)\)", " ", name)
    name = re.sub(r"\bctr\b", "center", name)
    name = re.sub(r"\b(station|stn|stat|stop|go|subway|metro|metromover|max|amtrak|rail|lrt|platform|track|underground|phl|and|"
                  r"northbound|southbound|eastbound|westbound|nb|sb|eb|wb)\b", " ", name)
    return re.sub(r"[^a-z0-9]+", " ", name).strip()


def couplet(a, b):
    """Two platforms of one station on a pair of one-way streets: "Van Buren/1st Ave" and
    "Van Buren/Central Ave", "PSU South/SW 5th & Jackson" and "PSU South/SW 6th & College",
    "Central Station Capitol" and "Central Station Rusk"."""
    if "/" in a["name"] and "/" in b["name"]:
        return norm(a["name"].split("/")[0]) == norm(b["name"].split("/")[0]) != ""
    wa, wb = a["key"].split(), b["key"].split()
    return len(wa) == len(wb) >= 2 and wa[:-1] == wb[:-1]


def metres(a, b):
    dlat = (a["lat"] - b["lat"]) * 111320
    dlng = (a["lng"] - b["lng"]) * 111320 * math.cos(math.radians(a["lat"]))
    return math.hypot(dlat, dlng)


def merge(stations):
    """One entry per station: platforms without a parent station, and the same station
    in several feeds (e.g. Union in the TTC and GO feeds), become one."""
    cells = defaultdict(list)
    merged = []
    rank = lambda s: min(KIND_ORDER.index(k) for k in s["kinds"])
    for s in sorted(stations, key=lambda s: (rank(s), -len(s["lines"]), s["name"])):
        key = norm(s["name"])
        cell = (round(s["lat"] * 100), round(s["lng"] * 100))
        near = [m for dl in (-1, 0, 1) for dg in (-1, 0, 1) for m in cells[(cell[0] + dl, cell[1] + dg)]]
        s["key"] = key
        same = next((m for m in near if metres(m, s) < 400 and (m["key"] == key or (key and (key in m["key"] or m["key"] in key)))
                     # Amtrak names stations after the city ("Montréal", "Salt Lake City").
                     or ("train" in m["kinds"] and "train" in s["kinds"] and metres(m, s) < 300)
                     or (metres(m, s) < 250 and m["agencies"] & s["agencies"] and couplet(m, s))), None)
        if same:
            for field in ("kinds", "lines", "agencies"):
                same[field] |= s[field]
            continue
        cells[cell].append(s)
        merged.append(s)
    return merged


HOSTED = "files.mobilitydatabase.org"


def recent(url, days=540):
    """True when the file at url was last changed within `days`."""
    try:
        req = urllib.request.Request(url, method="HEAD", headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=30) as res:
            changed = email.utils.parsedate_to_datetime(res.headers["Last-Modified"])
        return (datetime.datetime.now(datetime.timezone.utc) - changed).days <= days
    except Exception:
        return False


def main():
    data, _ = fetch(CATALOG_URL)
    catalog = list(csv.DictReader(io.StringIO(data.decode("utf-8"))))
    feeds = [r for r in catalog
             if r["data_type"] == "gtfs" and r["location.country_code"] in COUNTRIES
             and (r["status"] in STATUSES or r["status"] == "inactive") and r["urls.latest"]
             # The database's own copy (urls.latest) needs no key even when the agency's URL does
             # (WMATA in Washington).
             and (r.get("urls.authentication_type", "0") in ("", "0") or HOSTED in r["urls.latest"])]
    # "Inactive" feeds count only while the database's copy is recent: MARTA in Atlanta is
    # marked inactive but its copy, a few months old, still has every station.
    # Only for agencies with no current feed, so a renamed station isn't listed twice.
    current = {r["provider"] for r in feeds if r["status"] != "inactive"}
    maybe = [r for r in feeds if r["status"] == "inactive" and r["provider"] not in current]
    with ThreadPoolExecutor(max_workers=16) as pool:
        fresh = {r["id"] for r, ok in zip(maybe, pool.map(lambda r: recent(r["urls.latest"]), maybe)) if ok}
    feeds = [r for r in feeds if r["status"] != "inactive" or r["id"] in fresh]
    print(f"{len(feeds)} Canada/US timetable feeds in the catalog")

    found, used, failed = [], [], 0
    def work(entry):
        try:
            return entry, stations_of(entry), None
        except Exception as err:   # one broken feed shouldn't stop the build
            return entry, [], err
    with ThreadPoolExecutor(max_workers=12) as pool:
        for entry, stations, err in pool.map(work, feeds):
            if err:
                failed += 1
                continue
            if stations:
                found += stations
                used.append({"id": entry["id"], "provider": entry["provider"], "name": entry["name"],
                             "country": entry["location.country_code"], "licence": entry["urls.license"]})
    print(f"{len(used)} feeds run trains; {failed} feeds could not be read")

    stations = merge(found)
    if len(stations) < MIN_STATIONS:
        sys.exit(f"only {len(stations)} stations found; not replacing the transit data")

    cells = defaultdict(list)
    for s in stations:
        kind = next(k for k in KIND_ORDER if k in s["kinds"])
        lines = sorted(s["lines"], key=lambda x: (len(x), x))[:8]
        cells[(math.floor(s["lat"] / CELL) * CELL, math.floor(s["lng"] / CELL) * CELL)].append(
            [s["name"], round(s["lat"], 5), round(s["lng"], 5), kind, " · ".join(lines), " · ".join(sorted(s["agencies"]))])

    os.makedirs(os.path.join(OUT, "t"), exist_ok=True)
    for old in os.listdir(os.path.join(OUT, "t")):
        os.remove(os.path.join(OUT, "t", old))
    for (a, b), items in cells.items():
        with open(os.path.join(OUT, "t", f"{a}_{b}.json"), "w", encoding="utf-8") as f:
            json.dump(sorted(items), f, ensure_ascii=False, separators=(",", ":"))
    meta = {
        "source": "Transit agencies' GTFS timetables, found through the Mobility Database (https://mobilitydatabase.org)",
        "fields": ["name", "lat", "lng", "kind", "lines", "agencies"],
        "kinds": KIND_ORDER,
        "built": time.strftime("%Y-%m-%d"),
        "cell": CELL,
        "tiles": sorted(f"{a}_{b}" for a, b in cells),
    }
    with open(os.path.join(OUT, "meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, separators=(",", ":"))
    with open(os.path.join(OUT, "sources.json"), "w", encoding="utf-8") as f:
        json.dump(sorted(used, key=lambda u: u["provider"]), f, ensure_ascii=False, indent=1)
    counts = defaultdict(int)
    for items in cells.values():
        for item in items:
            counts[item[3]] += 1
    print(f"transit stations: {len(stations)} in {len(cells)} cells ({dict(counts)})")


if __name__ == "__main__":
    main()
