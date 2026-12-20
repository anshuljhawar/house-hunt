"""Names for playgrounds mapped without one (tools/build_osm_places.py). Run: python3 tests/test_osm_names.py"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools"))
from build_osm_places import kind_of, name_by_place  # noqa: E402

rows = [["Elm Park", "park", 51.0, -114.0], ["Oak School", "school", 51.0005, -114.0],
        ["", "playground", 51.0006, -114.0], ["", "dog_park", 51.1, -114.0], ["Super Playground", "playground", 51.0, -114.0]]
assert [r[0] for r in name_by_place(rows)] == ["Elm Park", "Oak School", "Playground at Elm Park", "Dog park", "Super Playground"]
assert kind_of({"leisure": "playground"}) == "playground"
assert kind_of({"leisure": "playground", "access": "residents"}) is None
assert kind_of({"leisure": "playground", "access": "private"}) is None
print("ok")
