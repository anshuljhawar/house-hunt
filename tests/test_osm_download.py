"""OpenStreetMap downloads: IPv4 first, and a failure when most downloads fail. Run: python3 tests/test_osm_download.py"""
import os
import socket
import sys
import tempfile
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools"))
import build_osm_places as b  # noqa: E402

v6 = (socket.AF_INET6, socket.SOCK_STREAM, 6, "", ("::1", 443, 0, 0))
v4 = (socket.AF_INET, socket.SOCK_STREAM, 6, "", ("127.0.0.1", 443))
with mock.patch.object(b, "_getaddrinfo", return_value=[v6, v4]):
    assert socket.getaddrinfo("example.org", 443)[0][0] == socket.AF_INET

b.CACHE = tempfile.mkdtemp()
with mock.patch.object(b, "download", return_value=False), mock.patch.object(b, "readable", return_value=True):
    try:
        b.refresh(["CA-AB", "CA-BC"], 2)
        raise AssertionError("every download failing should stop the run")
    except SystemExit as e:
        assert "2 of 2 downloads failed" in str(e)
print("ok")
