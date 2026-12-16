#!/usr/bin/env python3
"""Build school ratings from published test results, for every source below.

Writes public/data/schools/:
  meta.json            each source's name, licence, year and tests, plus the tile list
  t/<lat>_<lng>.json   schools in each CELL° cell (south-west corner):
                       [source, name, level, grades, lat, lng, score, pct, info, tests]

Every source is downloaded by the script itself, so this runs unattended each week.
A source that fails keeps last week's files for its area out of the build rather than
stopping it, but the build stops if no source worked at all.

The rating is not an official one. For each school it is the average share of
students meeting the standard across the tests published for it, shown out of 10,
plus where that puts the school among schools of the same level in the same
province or state. Standards differ between provinces and states, so a 7 in one
is not the same as a 7 in another; the page always says what a score compares with.

Run:  python3 tools/build_school_ratings.py      (needs: pip install openpyxl)
"""
import bisect
import csv
import io
import json
import math
import os
import re
import sys
import time
import urllib.request
import zipfile
from collections import defaultdict

import openpyxl

USER_AGENT = "HouseHunt/1.0 (+https://github.com/anshuljhawar/house-hunt)"
CELL = 2   # degrees per tile: 1° made ~1,200 files, too many beside the place tiles
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "public", "data", "schools")
# Big source files that never change are reduced once and kept here (cached between CI runs).
CACHE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".cache", "schools")


def fetch(url, tries=3):
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(req, timeout=300) as res:
                return res.read()
        except Exception:
            if attempt == tries - 1:
                raise
            time.sleep(3 * (attempt + 1))


def percent(value):
    """'59%', 59, 0.59 -> 59. Suppressed or missing results ('NA', 'SP', 'Msk', ...) -> None."""
    if value is None:
        return None
    text = str(value).strip().rstrip("%")
    try:
        number = float(text)
    except ValueError:
        return None
    if isinstance(value, float) and 0 < value <= 1:   # stored as a fraction
        number *= 100
    return round(number) if 0 <= number <= 100 else None


# ---------- Ontario ----------

ONTARIO_API = "https://data.ontario.ca/api/3/action/package_show?id=school-information-and-student-demographics"
ONTARIO_TESTS = [  # code, column header, (group, label)
    ("g3r", "Percentage of Grade 3 Students Achieving the Provincial Standard in Reading", ("Grade 3", "reading")),
    ("g3w", "Percentage of Grade 3 Students Achieving the Provincial Standard in Writing", ("Grade 3", "writing")),
    ("g3m", "Percentage of Grade 3 Students Achieving the Provincial Standard in Mathematics", ("Grade 3", "maths")),
    ("g6r", "Percentage of Grade 6 Students Achieving the Provincial Standard in Reading", ("Grade 6", "reading")),
    ("g6w", "Percentage of Grade 6 Students Achieving the Provincial Standard in Writing", ("Grade 6", "writing")),
    ("g6m", "Percentage of Grade 6 Students Achieving the Provincial Standard in Mathematics", ("Grade 6", "maths")),
    ("g9m", "Percentage of Grade 9 Students Achieving the Provincial Standard in Mathematics", ("Grade 9", "maths")),
    ("lit", "Percentage of Students That Passed the Grade 10 OSSLT on Their First Attempt", ("Grade 10", "literacy test")),
]


def tests_layout(tests):
    """[(code, …, (group, label))] -> [[group, [[label, code], …]], …] in order."""
    groups = []
    for code, *_, (group, label) in tests:
        if not groups or groups[-1][0] != group:
            groups.append([group, []])
        groups[-1][1].append([label, code])
    return groups


def ontario():
    package = json.loads(fetch(ONTARIO_API))["result"]
    def year_of(r):
        m = re.search(r"(20\d\d)_?(20)?(\d\d)", r["url"].rsplit("/", 1)[-1])
        return int(m.group(1)) if m else 0
    english = [r for r in package["resources"] if r.get("format", "").upper() == "XLSX" and r.get("language") == "english"]
    latest = max(english, key=lambda r: (year_of(r), r.get("last_modified") or ""))
    start = year_of(latest)
    year = f"{start}-{str(start + 1)[2:]}" + (" (preliminary)" if "prelim" in (latest["name"] + latest["url"]).lower() else "")
    sheet = openpyxl.load_workbook(io.BytesIO(fetch(latest["url"])), read_only=True, data_only=True).worksheets[0]
    rows = sheet.iter_rows(values_only=True)
    header = [str(h).strip() if h else "" for h in next(rows)]
    col = {name: i for i, name in enumerate(header)}
    schools = []
    for row in rows:
        lat, lng, name = row[col["Latitude"]], row[col["Longitude"]], row[col["School Name"]]
        if not name or not isinstance(lat, (int, float)) or not isinstance(lng, (int, float)):
            continue
        tests = {code: percent(row[col[title]]) for code, title, _ in ONTARIO_TESTS if title in col}
        try:
            enrolment = int(float(row[col["Enrolment"]]))
        except (TypeError, ValueError):
            enrolment = None
        lang = str(row[col["School Language"]] or "").strip()
        info = [str(row[col["Board Name"]] or "").strip(), enrolment and f"{enrolment} students", lang if lang != "English" else ""]
        schools.append({
            "name": str(name).strip(), "level": str(row[col["School Level"]] or "").strip(),
            "grades": str(row[col["Grade Range"]] or "").strip(),
            "lat": lat, "lng": lng, "info": " · ".join(x for x in info if x), "tests": tests,
            "id": str(row[col["School Number"]] or "").strip() if "School Number" in col else "",
        })
    source = {
        "label": "Ontario",
        "what": "% of students meeting the provincial standard (EQAO)",
        "by": "Ontario Ministry of Education, School information and student demographics",
        "url": "https://data.ontario.ca/dataset/school-information-and-student-demographics",
        "licence": "Open Government Licence – Ontario",
        "year": year,
        "tests": tests_layout(ONTARIO_TESTS),
    }
    return source, schools


# ---------- British Columbia ----------
# Foundation Skills Assessment (Grades 4 and 7) and the Graduation Assessments (Grades 10
# and 12), joined to the province's school list for locations. All Open Government
# Licence – British Columbia. The files report counts; the score is the share on track
# or better (FSA: on track + extending; graduation: proficient + extending).

BC_API = "https://catalogue.data.gov.bc.ca/api/3/action/package_show?id="
BC_FSA, BC_GRAD, BC_SCHOOLS = "5554165d-e365-422f-bf85-4f6e4c9167dc", "1f27036d-51eb-4730-bc20-b1869da41cf6", "95da1091-7e8c-4aa6-9c1b-5ab159ea7b42"
BC_TESTS = [
    ("g4l", "Grade 4", "literacy"), ("g4n", "Grade 4", "numeracy"),
    ("g7l", "Grade 7", "literacy"), ("g7n", "Grade 7", "numeracy"),
    ("n10", "Grade 10", "numeracy"), ("l10", "Grade 10", "literacy"), ("l12", "Grade 12", "literacy"),
]


def bc_csv(package, pick):
    """The newest CSV in a BC catalogue dataset whose file name passes `pick`."""
    resources = json.loads(fetch(BC_API + package))["result"]["resources"]
    files = sorted((r["url"] for r in resources if r.get("format", "").lower() == "csv" and pick(r["url"].rsplit("/", 1)[-1])),
                   key=lambda u: re.findall(r"20\d\d", u.rsplit("/", 1)[-1])[-1:] or ["0"])
    text = fetch(files[-1]).decode("latin-1").lstrip("﻿").lstrip("ï»¿")
    return list(csv.DictReader(io.StringIO(text)))


def count(value):
    try:
        return int(float(value))
    except (TypeError, ValueError):
        return None   # "Msk": fewer than 10, hidden for privacy


def share_on_track(writers, good, others):
    """% of writers on track or better, from counts where some may be hidden.
    `good` are the on-track groups, `others` the rest. A hidden group of fewer than 10
    is worked out from the total when possible, else counted as 4.5 if it is the only one."""
    w = count(writers)
    if not w or w < 10:
        return None
    goods, rest = [count(x) for x in good], [count(x) for x in others]
    if None not in goods:
        n = sum(goods)
    elif None not in rest:
        n = w - sum(rest)
    elif goods.count(None) == 1:
        n = sum(x for x in goods if x is not None) + 4.5
    else:
        return None
    return round(100 * n / w) if 0 <= n <= w else None


def bc_level(text):
    t = text.lower()
    return "Elementary" if "elementary" in t else "Middle" if "middle" in t else "Secondary" if "secondary" in t else text or "School"


def british_columbia():
    places = {r["MINCODE"]: r for r in bc_csv(BC_SCHOOLS, lambda n: n.startswith("bc_k12_schools"))}
    fsa = [r for r in bc_csv(BC_FSA, lambda n: "foundational" in n and "residents" in n)
           if r["DATA_LEVEL"] == "School Level" and r["SUB_POPULATION"] == "All Students"]
    fsa_year = max(r["SCHOOL_YEAR"] for r in fsa)
    grad = [r for r in bc_csv(BC_GRAD, lambda n: "proficiency" in n)
            if r["DATA_LEVEL"] == "School Level" and r["SUB_POPULATION"] == "All Students"]
    grad_year = max(r["SCHOOL_YEAR"] for r in grad)
    results = defaultdict(dict)
    for r in fsa:
        if r["SCHOOL_YEAR"] != fsa_year:
            continue
        code = f"g{int(r['GRADE'])}{'l' if r['FSA_SKILL_CODE'].lower().startswith('lit') else 'n'}"
        results[r["SCHOOL_NUMBER"]][code] = share_on_track(
            r["NUMBER_WRITERS"], [r["NUMBER_ONTRACK"], r["NUMBER_EXTENDING"]], [r["NUMBER_EMERGING"], r["NUMBER_UNKNOWN"]])
    grad_codes = {"numeracy assessment 10": "n10", "literacy assessment 10": "l10", "literacy assessment 12": "l12"}
    for r in grad:
        code = grad_codes.get(r["GRADUATION_ASSESSMENT"].lower())
        if r["SCHOOL_YEAR"] != grad_year or not code or results[r["SCHOOL_NUMBER"]].get(code) is not None:
            continue   # the English and French versions: keep the first with a result
        results[r["SCHOOL_NUMBER"]][code] = share_on_track(
            r["NUMBER_WRITERS"], [r["NUMBER_PROFICIENT"], r["NUMBER_EXTENDING"]], [r["NUMBER_EMERGING"], r["NUMBER_DEVELOPING"]])
    schools = []
    for mincode, place in places.items():
        try:
            lat, lng = float(place["LATITUDE"]), float(place["LONGITUDE"])
        except ValueError:
            continue
        if "standard" not in place.get("FACILITY_TYPE", "standard").lower():
            continue   # distance learning, youth custody and the like
        info = [place["DISTRICT_NAME"] if place["PUBLIC_OR_INDEPENDENT"].lower().startswith("public") else "Independent school",
                "French immersion" if place.get("HAS_EARLY_FRENCH_IMMERSION") == "YES" else ""]
        tests = results.get(mincode, {})
        level = bc_level(place["SCHOOL_EDUCATION_LEVEL"])
        fsa = any(tests.get(k) is not None for k in ("g4l", "g4n", "g7l", "g7n"))
        grad = any(tests.get(k) is not None for k in ("n10", "l10", "l12"))
        if grad and not fsa:
            level = "Secondary"   # only graduation results, e.g. an "Elementary Secondary" school
        elif fsa and not grad and level == "Secondary":
            level = "Elementary"
        schools.append({"name": place["SCHOOL_NAME"].strip(), "level": level, "grades": "",
                        "lat": lat, "lng": lng, "info": " · ".join(x for x in info if x), "tests": tests, "id": mincode})
    years = sorted({fsa_year, grad_year})
    source = {
        "label": "BC",
        "what": "% of students on track or better on the Foundation Skills Assessment and graduation assessments",
        "by": "BC Ministry of Education and Child Care open data",
        "url": "https://catalogue.data.gov.bc.ca/dataset/bc-schools-foundation-skills-assessment-fsa-",
        "licence": "Open Government Licence – British Columbia",
        "year": " and ".join(y.replace("/20", "-") for y in years),
        "tests": tests_layout([(c, (g, l)) for c, g, l in BC_TESTS]),
    }
    return source, schools


# ---------- Alberta ----------
# Provincial Achievement Tests (Grades 6 and 9), % of writers at the acceptable standard
# (Open Government Licence – Alberta). The school list has addresses but no coordinates,
# so locations come from Statistics Canada's Open Database of Educational Facilities
# (Open Government Licence – Canada), which carries Alberta's school codes.

AB_PAT = "https://www.alberta.ca/system/files/custom_downloaded_images/ed-pat-multiyear-sch-list.xlsx"
ODEF_ZIP = "https://www150.statcan.gc.ca/n1/pub/37-26-0001/2022001/ODEF_v2.1.zip"
AB_TESTS = [  # code, group, label, course names (English first, then French versions)
    ("e6", "Grade 6", "English", ["English Lang Arts & Lit 6"]),
    ("m6", "Grade 6", "maths", ["Mathematics 6", "Mathematics 6 (Fr)"]),
    ("s6", "Grade 6", "science", ["Science 6", "Science 6 (Fr)"]),
    ("o6", "Grade 6", "social studies", ["Social Studies 6", "Social Studies (Fr) 6"]),
    ("e9", "Grade 9", "English", ["English Language Arts 9"]),
    ("m9", "Grade 9", "maths", ["Mathematics 9", "Mathematics 9 (Fr)"]),
    ("s9", "Grade 9", "science", ["Science 9", "Science 9 (Fr)"]),
    ("o9", "Grade 9", "social studies", ["Social Studies 9", "Social Studies (Fr) 9"]),
]


def odef_places(province):
    archive = zipfile.ZipFile(io.BytesIO(fetch(ODEF_ZIP)))
    name = next(n for n in archive.namelist() if n.lower().endswith(".csv") and "odef" in n.lower().rsplit("/", 1)[-1])
    rows = csv.DictReader(io.TextIOWrapper(archive.open(name), "latin-1"))
    return {r["Source_ID"].strip().lstrip("0"): r for r in rows if r["Prov_Terr"] == province}


def alberta():
    places = odef_places("AB")
    sheet = openpyxl.load_workbook(io.BytesIO(fetch(AB_PAT)), read_only=True, data_only=True).worksheets[0]
    rows = sheet.iter_rows(values_only=True)
    header = [str(h).strip() if h else "" for h in next(rows)]
    col = {h: i for i, h in enumerate(header)}
    data = [r for r in rows if r and r[col["School Code"]]]
    years = sorted({int(h[:4]) for h in header if re.match(r"^20\d\d Sch % Acc of Writing$", h)})
    # The newest year with results for most schools (a cancelled sitting can leave one thin).
    def filled(y):
        return sum(1 for r in data if percent(r[col[f"{y} Sch % Acc of Writing"]]) is not None)
    year = max(years, key=lambda y: (filled(y) > 0.5 * max(filled(x) for x in years), y))
    course_code = {name: code for code, _, _, names in AB_TESTS for name in names}
    schools = {}
    for r in data:
        code = course_code.get(r[col["Course Name"]])
        if not code:
            continue
        sid = str(r[col["School Code"]]).strip().lstrip("0")
        s = schools.setdefault(sid, {"name": str(r[col["School Name"]]).strip(), "authority": str(r[col["Authority Name"]] or "").strip(), "tests": {}})
        value = percent(r[col[f"{year} Sch % Acc of Writing"]])
        if value is not None and s["tests"].get(code) is None:
            s["tests"][code] = value
    out, missing = [], 0
    for sid, s in schools.items():
        place = places.get(sid)
        if not place:
            missing += 1
            continue
        try:
            lat, lng = float(place["Latitude"]), float(place["Longitude"])
        except ValueError:
            continue
        level = "Elementary" if any(k.endswith("6") for k in s["tests"]) else "Junior high"
        out.append({"name": s["name"], "level": level, "grades": "", "lat": lat, "lng": lng, "id": sid,
                    "info": s["authority"], "tests": s["tests"]})
    print(f"AB: {missing} schools with results have no location in Statistics Canada's list")
    source = {
        "label": "Alberta",
        "what": "% of students writing who met the acceptable standard on Provincial Achievement Tests",
        "by": "Alberta Education open data; school locations from Statistics Canada",
        "url": "https://open.alberta.ca/dataset/achievement-exam-results-school",
        "licence": "Open Government Licence – Alberta; Open Government Licence – Canada",
        "year": f"{year - 1}-{str(year)[2:]}",
        "tests": tests_layout([(c, (g, l)) for c, g, l, _ in AB_TESTS]),
    }
    return source, out


# ---------- United States ----------
# School results on state tests, 2021-22, from the US Department of Education's EDFacts
# collection, as mirrored by the Education Data Center (free for non-commercial use with
# credit; ed.gov no longer offers these files). Locations: NCES EDGE public school
# geocodes (public domain). Each state sets its own standard, so schools are only
# compared within their state.

US_RESULTS = {
    "m": "https://storage.googleapis.com/edc-education-exports/edfacts/EDFacts_2022_School_math.csv",
    "r": "https://storage.googleapis.com/edc-education-exports/edfacts/EDFacts_2022_School_ela.csv",
}
US_YEAR = "2021-22"
US_GEOCODES = "https://nces.ed.gov/programs/edge/data/EDGE_GEOCODE_PUBLICSCH_2425.zip"
STATE_NAMES = {
    "AL": "Alabama", "AK": "Alaska", "AZ": "Arizona", "AR": "Arkansas", "CA": "California", "CO": "Colorado",
    "CT": "Connecticut", "DE": "Delaware", "DC": "DC", "FL": "Florida", "GA": "Georgia", "HI": "Hawaii", "ID": "Idaho",
    "IL": "Illinois", "IN": "Indiana", "IA": "Iowa", "KS": "Kansas", "KY": "Kentucky", "LA": "Louisiana", "ME": "Maine",
    "MD": "Maryland", "MA": "Massachusetts", "MI": "Michigan", "MN": "Minnesota", "MS": "Mississippi", "MO": "Missouri",
    "MT": "Montana", "NE": "Nebraska", "NV": "Nevada", "NH": "New Hampshire", "NJ": "New Jersey", "NM": "New Mexico",
    "NY": "New York", "NC": "North Carolina", "ND": "North Dakota", "OH": "Ohio", "OK": "Oklahoma", "OR": "Oregon",
    "PA": "Pennsylvania", "RI": "Rhode Island", "SC": "South Carolina", "SD": "South Dakota", "TN": "Tennessee",
    "TX": "Texas", "UT": "Utah", "VT": "Vermont", "VA": "Virginia", "WA": "Washington", "WV": "West Virginia",
    "WI": "Wisconsin", "WY": "Wyoming",
}


def us_percent(text):
    """'23%' -> 23, '25-29%' -> 27, '<=5%' -> 2.5, '>=95%' -> 97.5, '<50%' -> 25. 'S', '' -> None."""
    t = text.strip().rstrip("%").replace("GE", ">=").replace("LE", "<=").replace("GT", ">").replace("LT", "<")
    try:
        if t.startswith(("<=", "<")):
            return float(t.lstrip("<=")) / 2
        if t.startswith((">=", ">")):
            return (float(t.lstrip(">=")) + 100) / 2
        if "-" in t:
            low, high = (float(x) for x in t.split("-", 1))
            return (low + high) / 2
        return float(t)
    except ValueError:
        return None


def us_results():
    """{nces id: {"m": %, "r": %, "grades": set}} for all students, from the two big files.
    Reduced once into the cache, since the source files are fixed and 1 GB together."""
    cached = os.path.join(CACHE, f"us-{US_YEAR}.json")
    if os.path.exists(cached):
        with open(cached, encoding="utf-8") as f:
            return json.load(f)
    schools = {}
    for subject, url in US_RESULTS.items():
        whole, by_grade = {}, defaultdict(list)
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=600) as res:
            for row in csv.DictReader(io.TextIOWrapper(res, "utf-8", errors="replace")):
                if row["Subgroup"] != "All Students in School" or row["Population"] != "All Students":
                    continue
                sid = row["NCESSCHID"].strip().zfill(12)
                grade = row["AgeGrade"].strip()
                s = schools.setdefault(sid, {"grades": []})
                if grade != "All Grades" and grade not in s["grades"]:
                    s["grades"].append(grade)
                value = us_percent(row["ProficientOrAbove_percent"])
                if value is None:
                    continue
                if grade == "All Grades":
                    whole[sid] = value
                else:
                    try:
                        weight = max(1, int(row["Denominator"]))
                    except ValueError:
                        weight = 1
                    by_grade[sid].append((value, weight))
        for sid, s in schools.items():
            if sid in whole:
                s[subject] = round(whole[sid])
            elif by_grade.get(sid):   # no all-grades row (CA, TX, NY, …): weight the grades by size
                total = sum(w for _, w in by_grade[sid])
                s[subject] = round(sum(v * w for v, w in by_grade[sid]) / total)
        print(f"US {subject}: {len(whole)} schools with an all-grades result, {len(by_grade)} by grade")
    os.makedirs(CACHE, exist_ok=True)
    with open(cached, "w", encoding="utf-8") as f:
        json.dump(schools, f, separators=(",", ":"))
    return schools


KEEP_UPPER = {"PS", "IS", "MS", "HS", "JHS", "ES", "CS", "STEM", "STEAM", "KIPP", "YES", "IDEA", "II", "III", "IV", "VI", "VII",
              "VIII", "IX", "XI", "XII", "JR", "SR", "NYC", "LA", "DC", "USA", "US", "MLK", "AP", "IB", "PK", "K8", "K12", "ACE", "ASPIRA"}
SMALL = {"a", "an", "and", "at", "for", "in", "of", "on", "the", "to", "de", "la", "del", "y"}


def tidy_name(name):
    """'SOUTHSIDE PREPARATORY ACADEMY' -> 'Southside Preparatory Academy'; keeps 'PS 42', 'KIPP'."""
    if not name.isupper():
        return name
    words = []
    for i, w in enumerate(name.split()):
        core = re.sub(r"[^A-Z0-9]", "", w)
        if core in KEEP_UPPER or re.fullmatch(r"[A-Z]?\d+[A-Z]*", core or "x"):
            words.append(w)
        elif i and w.lower() in SMALL:
            words.append(w.lower())
        else:
            words.append(re.sub(r"[A-Za-z]+", lambda m: m.group(0).capitalize(), w.lower(), count=1)
                         if "'" not in w else
                         "'".join(x.capitalize() for x in w.lower().split("'")) if len(w.split("'")[0]) == 1 else w.capitalize())
    return " ".join(words)


def us_level(grades):
    g = set(grades)
    if g & {"HS", "9", "10", "11", "12"} and not g & {"3", "4", "5", "6", "7", "8"}:
        return "High"
    if g & {"6", "7", "8"} and not g & {"3", "4"}:
        return "Middle"
    return "Elementary" if g else "School"


def united_states():
    results = us_results()
    archive = zipfile.ZipFile(io.BytesIO(fetch(US_GEOCODES)))
    name = next(n for n in archive.namelist() if n.upper().endswith(".TXT"))
    by_state = defaultdict(list)
    for line in io.TextIOWrapper(archive.open(name), "latin-1"):
        f = line.rstrip("\n").split("|")
        if len(f) < 14:
            continue
        sid, school, city, state = f[0].strip(), f[2].strip(), f[5].strip(), f[6].strip()
        if state not in STATE_NAMES:
            continue
        try:
            lat, lng = float(f[12]), float(f[13])
        except ValueError:
            continue
        r = results.get(sid, {})
        tests = {k: r[k] for k in ("m", "r") if r.get(k) is not None}
        if len(tests) < 2:
            tests = {}   # rate only schools with both maths and reading
        by_state[state].append({"name": tidy_name(school), "level": us_level(r.get("grades", [])), "grades": "",
                                "lat": lat, "lng": lng, "info": tidy_name(city), "tests": tests, "id": sid})
    out = []
    for state, schools in sorted(by_state.items()):
        source = {
            "label": STATE_NAMES[state],
            "what": f"% of students proficient on {STATE_NAMES[state]}'s state tests (maths and reading)",
            "by": "US Department of Education (EDFacts), via the Education Data Center (www.eddatacenter.org); locations from NCES",
            "url": "https://www.zelma.ai/edfacts",
            "licence": "EDFacts: US federal data. Education Data Center: free for non-commercial use with credit. NCES EDGE: public domain",
            "year": US_YEAR,
            "tests": [["State tests", [["maths", "m"], ["reading", "r"]]]],
        }
        out.append((f"US-{state}", source, schools))
    return out


SOURCES = {"ON": ontario, "BC": british_columbia, "AB": alberta, "US": united_states}


# ---------- shared ----------

def finish(code, source, schools):
    """Average score and percentile within this source and level; rows for the tiles."""
    for s in schools:
        values = [v for v in s["tests"].values() if v is not None]
        s["avg"] = sum(values) / len(values) if values else None
    for level in {s["level"] for s in schools}:
        rated = sorted(s["avg"] for s in schools if s["level"] == level and s["avg"] is not None)
        for s in schools:
            if s["level"] == level and s["avg"] is not None:
                s["pct"] = round(100 * bisect.bisect_left(rated, s["avg"]) / len(rated))
    rows = []
    for s in schools:
        tests = {k: v for k, v in s["tests"].items() if v is not None}
        score = round(s["avg"] / 10, 1) if s["avg"] is not None else None
        rows.append([code, s["name"], s["level"], s["grades"], round(s["lat"], 5), round(s["lng"], 5),
                     score, s.get("pct"), s["info"], tests, s.get("id", "")])
    rated = sum(1 for s in schools if s["avg"] is not None)
    if not code.startswith("US-") or code == "US-NY":
        print(f"{code} ({source['label']}, {source['year']}): {len(schools)} schools, {rated} rated")
    return rows


def main(only=None):
    meta_sources, rows = {}, []
    for code, build in SOURCES.items():
        if only and code not in only:
            continue
        try:
            built = build()
        except Exception as err:   # one source failing shouldn't stop the others
            print(f"{code}: failed ({err})", file=sys.stderr)
            continue
        # A source is one area, or a list of (code, source, schools) for several (US states).
        for sub, source, schools in built if isinstance(built, list) else [(code, *built)]:
            meta_sources[sub] = source
            rows += finish(sub, source, schools)
    if not rows:
        sys.exit("no school data could be built")
    if only:   # a partial run keeps the other sources' schools from the last build
        try:
            with open(os.path.join(OUT, "meta.json"), encoding="utf-8") as f:
                old = json.load(f)
            built = set(meta_sources)
            for code, source in old["sources"].items():
                if code not in built and code.split("-")[0] not in only:
                    meta_sources[code] = source
            for tile in old["tiles"]:
                with open(os.path.join(OUT, "t", f"{tile}.json"), encoding="utf-8") as f:
                    rows += [r for r in json.load(f) if r[0] in meta_sources and r[0] not in built]
        except FileNotFoundError:
            pass

    cells = defaultdict(list)
    for r in rows:
        cells[(math.floor(r[4] / CELL) * CELL, math.floor(r[5] / CELL) * CELL)].append(r)
    os.makedirs(os.path.join(OUT, "t"), exist_ok=True)
    for old in os.listdir(os.path.join(OUT, "t")):
        os.remove(os.path.join(OUT, "t", old))
    for (a, b), items in cells.items():
        with open(os.path.join(OUT, "t", f"{a}_{b}.json"), "w", encoding="utf-8") as f:
            json.dump(sorted(items, key=lambda r: r[1]), f, ensure_ascii=False, separators=(",", ":"))
    meta = {
        "fields": ["source", "name", "level", "grades", "lat", "lng", "score", "pct", "info", "tests", "id"],
        "sources": meta_sources,
        "built": time.strftime("%Y-%m-%d"),
        "cell": CELL,
        "tiles": sorted(f"{a}_{b}" for a, b in cells),
    }
    with open(os.path.join(OUT, "meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, separators=(",", ":"))
    size = sum(os.path.getsize(os.path.join(OUT, "t", n)) for n in os.listdir(os.path.join(OUT, "t")))
    print(f"{len(rows)} schools in {len(cells)} cells, {size // 1024} KB")


if __name__ == "__main__":
    main(set(sys.argv[1:]) or None)
