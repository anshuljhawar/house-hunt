"""Names and addresses in tools/build_registers.py. Run: python3 tests/test_registers.py"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools"))
from build_registers import locate, tidy  # noqa: E402

assert tidy('CENTRE DE LA PETITE ENFANCE "LES P\'TITS FLOTS" INC.') == "CPE les P'tits Flots", tidy('CENTRE DE LA PETITE ENFANCE "LES P\'TITS FLOTS" INC.')
assert tidy("Children'S House Ymca") == "Children's House YMCA"
assert tidy("Mini Peak - Group Child Care (Under 36 Months)") == "Mini Peak"

known = {"T6J": [("4103", "106 ST NW", 53.480, -113.50, "T6J2S3"), ("4115", "106 ST NW", 53.481, -113.50, "T6J2S3"),
                 ("4109", "106 AVE NW", 53.550, -113.40, "T6J9Z9")],
         "K0G": [("29", "Main ST", 44.6, -76.3, "K0G1A0")]}
lat, lng = locate("4109 106 STREET", "T6J2S3", known)   # between its neighbours, not on 106 Avenue
assert abs(lat - 53.4805) < 1e-6 and lng == -113.50
assert locate("29 Main Street", "K0G1E0", known) is None   # another village's Main Street
print("ok")
