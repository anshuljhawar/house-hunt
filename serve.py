#!/usr/bin/env python3
"""Serve this folder locally, telling the browser never to cache, so edits show up on reload."""
import http.server
import os
import sys

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 4317


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


if __name__ == "__main__":
    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    with http.server.ThreadingHTTPServer(("127.0.0.1", PORT), NoCacheHandler) as server:
        print(f"House Hunt running at http://localhost:{PORT}")
        server.serve_forever()
