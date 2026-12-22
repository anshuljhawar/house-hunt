#!/usr/bin/env python3
"""Licensed daycares from the provinces' own registers, as a small tile layer.

The open place data misses about two thirds of the daycares Google Maps lists, while each
province publishes every daycare it licenses:

    Ontario           monthly, Open Government Licence - Ontario
    Alberta           quarterly, Open Government Licence - Alberta
    Quebec            CC-BY 4.0
    Nova Scotia       Child Care Directory, Open Government Licence - Nova Scotia
    New Brunswick     licensed early learning and child care sites, Open Government Licence - New Brunswick
    British Columbia  daily, Open Government Licence - British Columbia; only the daycares
                      the ministry funds, so it adds places but never drops one (kind daycare_bc)

The United States has no current list. tools/data/us-daycares.csv.gz holds the centers in the
Department of Homeland Security's last one (HIFLD "Child Care Centers", public domain, states'
records of 2020-2022), without school, school-age and camp programs. Of 12 that only this list
had, Google Maps still showed 9 at the spot (December 2026). It only adds places, while the
provinces' lists are complete, so there the app also drops daycares no register knows
(of 12 such, 5 were right).

Only British Columbia, Nova Scotia and New Brunswick give coordinates. The others' addresses are looked up in Overture's
open address layer by house number, street and postal code. Daycares in homes are left out,
and so are programs only before and after school, except in Ontario, where they are licensed
centres at schools that Google Maps lists as daycares.

    pip install duckdb
    python tools/build_registers.py      # writes public/data/registers/
"""

import csv
import glob
import gzip
import io
import json
import math
import os
import re
import sys
import time
import unicodedata
import urllib.request
import zipfile
from collections import defaultdict
from xml.etree.ElementTree import iterparse

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
OUT = os.path.join(ROOT, "public", "data", "registers")
STAC = "https://stac.overturemaps.org/catalog.json"
USER_AGENT = "Mozilla/5.0 (compatible; open data build)"
CELL = 1
KIND, OLDER = "licensed_daycare", "daycare_2022"
# British Columbia's map lists only ministry-funded daycares (Vancouver: 12 of 25 of Google's
# were missing while it was trusted as complete, December 2026).
PARTIAL = {"BC": "daycare_bc"}
# A register with fewer daycares than this came down broken.
LEAST = {"ON": 3000, "AB": 800, "QC": 3000, "BC": 3000, "NS": 250, "NB": 600}


def fetch(url, tries=4):
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": USER_AGENT}), timeout=300) as r:
                body = r.read()
            if body:
                return body
        except OSError as e:
            print(f"  {url}: {e}", file=sys.stderr)
        time.sleep(5 * (i + 1))
    raise SystemExit(f"could not download {url}")


def resources(api, dataset, kind):
    """Links to a dataset's files of one format, newest first."""
    found = json.loads(fetch(f"{api}/api/3/action/package_show?id={dataset}"))["result"]["resources"]
    found = [r for r in found if (r.get("format") or "").upper() == kind]
    return [r["url"] for r in sorted(found, key=lambda r: released(r), reverse=True)]


MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split()


def released(r):
    """The month a file is for, from its name ("child_care_..._oct_2026.xlsx", "...-202609.csv"),
    since files are sometimes uploaded out of order."""
    name = r["url"].rsplit("/", 1)[-1].lower()
    if m := re.search(r"(20\d\d)(0[1-9]|1[0-2])", name):
        return (int(m[1]), int(m[2]))
    if m := re.search(r"(" + "|".join(MONTHS) + r")[a-z]*[_-]?(20\d\d)", name):
        return (int(m[2]), MONTHS.index(m[1]) + 1)
    return (0, 0)


def table(body):
    return list(csv.DictReader(io.StringIO(body.decode("utf-8-sig", "replace"))))


def sheet(body):
    """The rows of a workbook's first sheet, as dicts by its first row."""
    ns = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
    book = zipfile.ZipFile(io.BytesIO(body))
    text = lambda el: "".join(t.text or "" for t in el.iter(ns + "t"))
    strings = [text(el) for _, el in iterparse(book.open("xl/sharedStrings.xml")) if el.tag == ns + "si"]
    head, rows = None, []
    for _, el in iterparse(book.open("xl/worksheets/sheet1.xml")):
        if el.tag != ns + "row":
            continue
        row = {}
        for c in el:
            v = c.find(ns + "v")
            value = text(c) if v is None else strings[int(v.text)] if c.get("t") == "s" else v.text
            row[re.match(r"[A-Z]+", c.get("r"))[0]] = value or ""
        if head is None:
            head = row
        else:
            rows.append({name: row.get(col, "") for col, name in head.items()})
        el.clear()
    return rows


# Each gives (name, address, postal code, lat, lng); no coordinates means look the address up.
def ontario():
    for r in sheet(fetch(resources("https://data.ontario.ca", "licensed-child-care-facilities-in-ontario", "XLSX")[0])):
        # Programs before and after school too: Google Maps lists them as daycares (Mississauga:
        # 5 of 10 it showed that the site missed were PLASP sites at schools, December 2026).
        if r["Program Type Desc"] == "Child Care Centre" and r["Licence Status"] == "Active":
            yield r["Child Care Site Name"], f"{r['Street Number']} {r['Street Name']} {r['Street Type']}", r["Postal Code"], None, None


def alberta():
    for r in table(fetch(resources("https://open.alberta.ca", "e4ecb4fa-28b5-4abb-8c32-b2a76d2a6ee0", "CSV")[0])):
        if r["Type_of_Program"] == "Facility Based" and "TRUE" in (r["Day_Care"], r["Preschool"]):
            yield r["Program_Name"], r["Program_Address"], r["Postal_Code"], None, None


def quebec():
    for r in table(fetch(resources("https://www.donneesquebec.ca/recherche", "be36f85e-e419-4978-9c34-cb5795622595", "CSV")[0])):
        if r["TYPE"] in ("CPE", "GARD"):
            yield r["NOM"], r["ADRESSE"], r["CODE_POSTAL_COMPO"], None, None


def nova_scotia():
    # The province's Child Care Directory, with coordinates; not family homes or school-age only.
    for r in json.loads(fetch("https://data.novascotia.ca/resource/3j9v-yimg.json?$limit=50000")):
        if r.get("family_home") == "Yes" or "Yes" not in (r.get("prog_full_day"), r.get("prog_part_day")):
            continue
        at = (r.get("georeference") or {}).get("coordinates")
        yield r.get("facility_name") or "", r.get("address") or "", r.get("postal") or "", at[1] if at else None, at[0] if at else None


def new_brunswick():
    # Licensed early learning and child care sites, with coordinates; not homes.
    for r in json.loads(fetch("https://gnb.socrata.com/resource/46xa-wxhc.json?$limit=50000")):
        if r.get("facility_type") == "Home" or not r.get("latitude"):
            continue
        code = (re.findall(r"[A-Z]\d[A-Z] ?\d[A-Z]\d", r.get("civic_address") or "") or [""])[-1]
        yield r.get("facility_name") or "", f"{r.get('civic_number') or ''} {r.get('street_name') or ''}".strip(), code, float(r["latitude"]), float(r["longitude"])


def british_columbia():
    young, older = ("SRVC_UNDER36_YN", "SRVC_30MOS_5YRS_YN", "SRVC_LICPRE_YN"), ("SRVC_OOS_KINDER_YN", "SRVC_OOS_GR1_AGE12_YN")
    links = resources("https://catalogue.data.gov.bc.ca", "4cc207cc-ff03-44f8-8c5f-415af5224646", "CSV")
    for r in table(fetch(links[0])):
        only_older = any(r[k] == "Y" for k in older) and not any(r[k] == "Y" for k in young)
        if r["SERVICE_TYPE_CD"] == "Licensed Group" and r["IS_DUPLICATE"] != "Y" and not only_older and r["LATITUDE"]:
            yield r["NAME"], r["ADDRESS_1"], r["POSTAL_CODE"], float(r["LATITUDE"]), float(r["LONGITUDE"])


SMALL = {"de", "du", "des", "la", "le", "les", "et", "a", "à", "au", "aux", "of", "the", "and", "for", "en", "d", "l"}


def tidy(name):
    """"CENTRE DE LA PETITE ENFANCE \"LES P'TITS FLOTS\" INC." -> "CPE Les P'tits Flots"."""
    name = re.sub(r"\s+", " ", name.replace('"', " ").replace("“", " ").replace("”", " ")).strip(" .,")
    name = re.sub(r"[\s,]+(inc|ltd|ltée|limited|corp|corporation|incorporated)\.?$", "", name, flags=re.I).strip(" .,")
    if name.isupper():
        words = name.lower().split(" ")
        name = " ".join(w if i and w in SMALL else re.sub(r"^([^\w]*(?:[dl]['’])?)(\w)", lambda m: m[1].capitalize() + m[2].upper(), w) for i, w in enumerate(words))
    name = re.sub(r"(?<=\w)['’]S\b", "'s", name)
    name = re.sub(r"\b(ymca|ywca|cpe|plasp|ubc|sfu|ii|iii)\b", lambda m: m[0].upper(), name, flags=re.I)
    # "Mini Peak - Group Child Care (Under 36 Months)": one licence per age group.
    name = re.sub(r"[\s–-]*(\bgroup (child ?care|day ?care))?\s*\([^)]*(months|years|yrs|\bage|gdc|multi)[^)]*\)\s*$", "", name, flags=re.I) or name
    return re.sub(r"^Centre de la petite enfance\b", "CPE", name, flags=re.I)


def words(text):
    text = unicodedata.normalize("NFD", text.lower())
    return re.findall(r"[a-z]+|\d+[a-z]?", "".join(c for c in text if not unicodedata.combining(c)))


def metres(a, b):
    return math.hypot((a[0] - b[0]) * 111320, (a[1] - b[1]) * 111320 * math.cos(math.radians(a[0])))


def numbers(address):
    """The house numbers an address may mean: "12-340 Main Street" is 340, or 12."""
    return {w for w in words(address) if w[0].isdigit()}


# Words for a kind of street, which the two sources shorten differently ("AVE", "Avenue").
WAYS = set("st street rue ave av avenue rd road dr drive blvd boulevard boul cres crescent ct court way pl place ln lane "
           "ter terrace cir circle hwy highway pky pkwy parkway trail tr ch chem chemin route gate sq square e w n s east west north south est ouest nord sud "
           "nw ne sw se northwest northeast southwest southeast".split())
AVENUE, STREET = {"ave", "av", "avenue"}, {"st", "street"}


def same_street(name, full):
    """Whether an address's words name this street. "106 St" is not "106 Ave"."""
    own = set(words(name))
    named = own - WAYS
    if not named or not named <= full:
        return False
    if all(w[0].isdigit() for w in named):
        return not (own & AVENUE and full & STREET and not full & AVENUE) and not (own & STREET and full & AVENUE and not full & STREET)
    return True


def locate(address, code, known):
    """Where an address is: its house number on its street within its postal code or the code's
    district (the first three characters); else between the nearest numbers on that street
    (schools and churches often have no address point); else a code's middle if it is small."""
    nums, full = numbers(address), set(words(address))
    rural = code[1:2] == "0"   # a rural district spans many towns with the same street names
    best, score, streets = None, 0, defaultdict(list)
    for number, name, lat, lng, its in known.get(code[:3], []):
        if rural and its != code:
            continue
        n = (words(number) or [""])[0]
        # A numbered street ("10404 111 STREET") has its number as its name.
        match = same_street(name, full) and set(words(name)) - WAYS != {n}
        if match and number.isdigit():
            streets[name.lower()].append((int(number), lat, lng, its == code))
        if n not in nums or not (match or its == code):
            continue
        s = 1 + 10 * match + 5 * (its == code) + len(set(words(name)) & full) / 10
        if s > score:
            best, score = (lat, lng), s
    if best:
        return best
    options = []
    for houses in streets.values():
        for want in (int(n) for n in nums if n.isdigit()):
            below, above = [h for h in houses if h[0] <= want], [h for h in houses if h[0] >= want]
            lo, hi = max(below, default=None), min(above, default=None)
            local = any(h[3] for h in houses)
            if lo and hi and (gap := metres(lo[1:3], hi[1:3])) < 600:
                part = (want - lo[0]) / ((hi[0] - lo[0]) or 1)
                options.append((not local, gap, (lo[1] + part * (hi[1] - lo[1]), lo[2] + part * (hi[2] - lo[2]))))
            elif (end := lo or hi) and not (lo and hi) and abs(end[0] - want) <= 30:
                options.append((not local, 600, end[1:3]))
    if options:
        return min(options)[2]
    same = [k for k in known.get(code[:3], []) if k[4] == code]
    if same:
        mid = (sum(k[2] for k in same) / len(same), sum(k[3] for k in same) / len(same))
        if max(metres(mid, k[2:4]) for k in same) < 200:
            return mid
    return None


def addresses(wanted):
    """{postal district: [(number, street, lat, lng, postal code)]} from Overture's newest
    release: every address in the wanted postal codes, and those in their districts on a
    wanted street. `wanted` has (postal code, address) pairs."""
    import duckdb
    release = json.loads(fetch(STAC))["latest"]
    con = duckdb.connect()
    con.execute("INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2';")
    con.execute("CREATE TABLE codes (code VARCHAR); CREATE TABLE streets (street VARCHAR)")
    con.executemany("INSERT INTO codes VALUES (?)", [(c,) for c in sorted({c for c, _ in wanted if c})])
    con.executemany("INSERT INTO streets VALUES (?)", [(x,) for x in sorted({f"{c[:3]} {w}" for c, a in wanted for w in set(words(a)) - WAYS})])
    found = defaultdict(list)
    for code, number, street, lat, lng in con.execute(f"""
            WITH a AS (SELECT upper(replace(postcode, ' ', '')) code, lower(number) number, street, bbox.ymin lat, bbox.xmin lng
                FROM read_parquet('s3://overturemaps-us-west-2/release/{release}/theme=addresses/type=address/*', hive_partitioning=1)
                WHERE country = 'CA' AND postcode IS NOT NULL AND bbox.xmin BETWEEN -141 AND -52 AND bbox.ymin BETWEEN 41 AND 70)
            SELECT code, number, street, lat, lng FROM a WHERE code IN (SELECT code FROM codes)
            UNION
            SELECT code, number, street, lat, lng FROM
                (SELECT *, unnest(regexp_split_to_array(lower(strip_accents(street)), '[^a-z0-9]+')) word FROM a)
                WHERE code[1:3] || ' ' || word IN (SELECT street FROM streets)""").fetchall():
        found[code[:3]].append((number or "", street or "", lat, lng, code))
    return found


def same_names(wanted):
    """{name: [(lat, lng)]} of the daycares in the open place data with one of these names,
    for licences whose address isn't found."""
    places = os.path.join(ROOT, "public", "data", "places")
    if not os.path.exists(os.path.join(places, "meta.json")):
        return {}
    with open(os.path.join(places, "meta.json"), encoding="utf-8") as f:
        cats = json.load(f)["cats"]
    daycare = {i for i, c in enumerate(cats) if c in ("child_care_and_day_care", "day_care_preschool", "preschool", "montessori_school")}
    found = defaultdict(list)
    for path in glob.glob(os.path.join(places, "t", "*.json")):
        with open(path, encoding="utf-8") as f:
            for name, cat, lat, lng, *_ in json.load(f):
                if cat in daycare and (key := " ".join(words(name))) in wanted:
                    found[key].append((lat, lng))
    return found


def main():
    rows, wanted = {}, set()
    for prov, read in (("ON", ontario), ("AB", alberta), ("QC", quebec), ("BC", british_columbia), ("NS", nova_scotia), ("NB", new_brunswick)):
        seen = {}
        for name, address, code, lat, lng in read():   # Alberta has a row per inspection
            code = re.sub(r"\W", "", code).upper()
            seen.setdefault((tidy(name).lower(), code), (tidy(name), address, code, lat, lng))
        rows[prov] = list(seen.values())
        wanted |= {(r[2], r[1]) for r in rows[prov]}
        if len(rows[prov]) < LEAST[prov]:
            raise SystemExit(f"{prov}: only {len(rows[prov])} daycares; not writing")
    known = addresses(wanted)
    named = same_names({" ".join(words(r[0])) for list_ in rows.values() for r in list_})
    cells, counts = defaultdict(list), {}
    for prov, list_ in rows.items():
        placed = 0
        for name, address, code, lat, lng in list_:
            at = locate(address, code, known)
            if not at and (near := known.get(code[:3])):   # the open data's place of that name, in the district
                mid = (sum(k[2] for k in near) / len(near), sum(k[3] for k in near) / len(near))
                at = next((p for p in named.get(" ".join(words(name)), []) if metres(p, mid) < (30000 if code[1:2] == "0" else 6000)), None)
            # Given coordinates win, unless they are nowhere near a town address.
            if lat is not None and not (at and code[1:2] != "0" and metres(at, (lat, lng)) > 5000):
                at = (lat, lng)
            if not at or not name:
                if "--lost" in sys.argv:
                    print("  not found:", prov, name, "|", address, code)
                continue
            placed += 1
            cells[(math.floor(at[0] / CELL) * CELL, math.floor(at[1] / CELL) * CELL)].append([name, PARTIAL.get(prov, KIND), round(at[0], 5), round(at[1], 5)])
        counts[prov] = placed
        print(f"{prov}: {placed} of {len(list_)} daycares placed")
        if placed < 0.85 * len(list_):
            raise SystemExit(f"{prov}: too many addresses not found; not writing")
    with gzip.open(os.path.join(ROOT, "tools", "data", "us-daycares.csv.gz"), "rt", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            lat, lng = float(r["lat"]), float(r["lng"])
            cells[(math.floor(lat / CELL) * CELL, math.floor(lng / CELL) * CELL)].append([tidy(r["name"]), OLDER, lat, lng])
            counts["US"] = counts.get("US", 0) + 1
    os.makedirs(os.path.join(OUT, "t"), exist_ok=True)
    for old in os.listdir(os.path.join(OUT, "t")):
        os.remove(os.path.join(OUT, "t", old))
    for (a, b), items in cells.items():
        with open(os.path.join(OUT, "t", f"{a}_{b}.json"), "w", encoding="utf-8") as f:
            json.dump(items, f, ensure_ascii=False, separators=(",", ":"))
    with open(os.path.join(OUT, "meta.json"), "w", encoding="utf-8") as f:
        json.dump({"cell": CELL, "fields": ["name", "kind", "lat", "lng"], "tiles": sorted(f"{a}_{b}" for a, b in cells),
                   "counts": counts, "built": time.strftime("%Y-%m-%d"),
                   "licence": "Open Government Licences of Ontario, Alberta, British Columbia, Nova Scotia and New Brunswick; Quebec CC-BY 4.0; US public domain; addresses: Overture Maps Foundation"},
                  f, separators=(",", ":"))


if __name__ == "__main__":
    main()
