// tools/clean_branch_copies.py drops the stray pin of a place whose name says which branch
// it is, and leaves small chains, ties and unsure pairs alone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("a branch-named place pinned twice keeps its confident pin", () => {
  const dir = mkdtempSync(join(tmpdir(), "branches-"));
  mkdirSync(join(dir, "places", "t"), { recursive: true });
  const rows = [
    ["Altima Dental Centre at First Canadian Place", 0, 43.6493, -79.3823, 100],
    ["Altima Dental Centre at First Canadian Place", 0, 43.7057, -79.5159, 85],   // 12 km off: dropped
    ["La Maison Simons", 0, 43.5940, -79.6440, 100],                               // two real stores: kept
    ["La Maison Simons", 0, 43.7255, -79.4522, 77],
    ["Fair Grounds Organic Cafe - Port Credit", 0, 43.5924, -79.5416, 100],         // a tie: both kept
    ["Fair Grounds Organic Cafe - Port Credit", 0, 43.5790, -79.5617, 100],
    ["Einstein Orthopedics at Elkins Park", 0, 40.0731, -75.1051, 62],              // neither sure: both kept
    ["Einstein Orthopedics at Elkins Park", 0, 39.9500, -75.1600, 80],
    ["LensCrafters at Macy's", 0, 42.3005, -71.3870, 77],                           // every Macy's: kept
    ["LensCrafters at Macy's", 0, 42.3600, -71.0600, 100],
    ["Clinic - ABA Therapy for Autism", 0, 30.0000, -97.0000, 77],                  // not a branch: kept
    ["Clinic - ABA Therapy for Autism", 0, 30.1000, -97.0000, 99],
  ];
  const tile = join(dir, "places", "t", "0_43_-80.json");
  writeFileSync(tile, JSON.stringify(rows));
  execFileSync("python3", ["tools/clean_branch_copies.py"], { env: { ...process.env, HOUSE_HUNT_DATA: dir }, stdio: "pipe" });
  const kept = JSON.parse(readFileSync(tile, "utf8"));
  assert.equal(kept.length, rows.length - 1);
  assert.ok(!kept.some((r) => r[0].startsWith("Altima") && r[4] === 85));
});
