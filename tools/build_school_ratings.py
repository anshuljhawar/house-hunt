#!/usr/bin/env python3
"""Build public/data/ontario-schools.json from Ontario's open school dataset.

Source: "School information and student demographics", Ontario Ministry of
Education, https://data.ontario.ca/dataset/school-information-and-student-demographics
(Open Government Licence - Ontario). Download the latest English .xlsx and run:

    python3 tools/build_school_ratings.py path/to/sif_data.xlsx "2024-25 (preliminary)"

Needs openpyxl (pip install openpyxl).

The rating is not an official one. For each school it is the average share of
students meeting the provincial standard across the EQAO results published for
that school (Grade 3 and 6 reading, writing and maths; Grade 9 maths; Grade 10
literacy test), shown out of 10, plus where that puts the school among Ontario
schools of the same level.
"""
import bisect
import json
import os
import sys

import openpyxl

TESTS = [  # short code, column header
    ("g3r", "Percentage of Grade 3 Students Achieving the Provincial Standard in Reading"),
    ("g3w", "Percentage of Grade 3 Students Achieving the Provincial Standard in Writing"),
    ("g3m", "Percentage of Grade 3 Students Achieving the Provincial Standard in Mathematics"),
    ("g6r", "Percentage of Grade 6 Students Achieving the Provincial Standard in Reading"),
    ("g6w", "Percentage of Grade 6 Students Achieving the Provincial Standard in Writing"),
    ("g6m", "Percentage of Grade 6 Students Achieving the Provincial Standard in Mathematics"),
    ("g9m", "Percentage of Grade 9 Students Achieving the Provincial Standard in Mathematics"),
    ("lit", "Percentage of Students That Passed the Grade 10 OSSLT on Their First Attempt"),
]
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "public", "data", "ontario-schools.json")


def percent(value):
    """'59%' -> 59. Suppressed or missing results ('NA', 'SP', 'N/R', ...) -> None."""
    if value is None:
        return None
    text = str(value).strip().rstrip("%")
    try:
        number = float(text)
    except ValueError:
        return None
    if isinstance(value, float) and value <= 1:   # stored as a fraction
        number *= 100
    return round(number) if 0 <= number <= 100 else None


def main(path, year):
    sheet = openpyxl.load_workbook(path, read_only=True, data_only=True).worksheets[0]
    rows = sheet.iter_rows(values_only=True)
    header = [str(h).strip() if h else "" for h in next(rows)]
    col = {name: i for i, name in enumerate(header)}

    schools = []
    for row in rows:
        lat, lng = row[col["Latitude"]], row[col["Longitude"]]
        name = row[col["School Name"]]
        if not name or not isinstance(lat, (int, float)) or not isinstance(lng, (int, float)):
            continue
        tests = {code: percent(row[col[title]]) for code, title in TESTS}
        scores = [v for v in tests.values() if v is not None]
        try:
            enrolment = int(float(row[col["Enrolment"]]))
        except (TypeError, ValueError):
            enrolment = None
        schools.append({
            "name": str(name).strip(),
            "board": str(row[col["Board Name"]] or "").strip(),
            "level": str(row[col["School Level"]] or "").strip(),
            "grades": str(row[col["Grade Range"]] or "").strip(),
            "lang": str(row[col["School Language"]] or "").strip(),
            "lat": round(lat, 5), "lng": round(lng, 5),
            "enrolment": enrolment,
            "tests": tests,
            "avg": sum(scores) / len(scores) if scores else None,
        })

    # Where each school stands among rated schools of the same level (0-100, higher is better).
    for level in {s["level"] for s in schools}:
        rated = sorted(s["avg"] for s in schools if s["level"] == level and s["avg"] is not None)
        for s in schools:
            if s["level"] == level and s["avg"] is not None:
                s["pct"] = round(100 * bisect.bisect_left(rated, s["avg"]) / len(rated))

    fields = ["name", "board", "level", "grades", "lang", "lat", "lng", "enrolment", "score", "pct"] + [c for c, _ in TESTS]
    table = []
    for s in schools:
        score = round(s["avg"] / 10, 1) if s["avg"] is not None else None
        table.append([s["name"], s["board"], s["level"], s["grades"], s["lang"], s["lat"], s["lng"],
                      s["enrolment"], score, s.get("pct")] + [s["tests"][c] for c, _ in TESTS])

    payload = {
        "source": "School information and student demographics, Ontario Ministry of Education",
        "url": "https://data.ontario.ca/dataset/school-information-and-student-demographics",
        "licence": "Open Government Licence - Ontario",
        "year": year,
        "fields": fields,
        "schools": table,
    }
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
    rated = sum(1 for s in schools if s["avg"] is not None)
    print(f"{len(schools)} schools, {rated} with a rating -> {os.path.normpath(OUT)} ({os.path.getsize(OUT) // 1024} KB)")


if __name__ == "__main__":
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2])
