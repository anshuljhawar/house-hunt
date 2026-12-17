// The Worker's usage-event intake keeps only well-formed, small events.
import test from "node:test";
import assert from "node:assert";
import { cleanEvent, deviceOf } from "../worker/index.js";

const V = "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0";

test("a normal event keeps its fields, and the referrer becomes a host", () => {
  const ev = cleanEvent({ event: "page_view", visitor: V, session: V, path: "/", referrer: "https://www.google.com/search?q=x", detail: { shared: false } });
  assert.deepStrictEqual(ev, { event: "page_view", visitor: V, session: V, detail: '{"shared":false}', path: "/", referrer: "www.google.com" });
});

test("bad names, IDs and bodies are refused", () => {
  assert.strictEqual(cleanEvent(null), null);
  assert.strictEqual(cleanEvent({ event: "Page View", visitor: V }), null);
  assert.strictEqual(cleanEvent({ event: "house", visitor: "x" }), null);
  assert.strictEqual(cleanEvent({ event: "house", visitor: V, session: "<script>" }).session, null);
});

test("details are trimmed to short plain values", () => {
  const ev = cleanEvent({ event: "house", visitor: V, detail: { address: "a".repeat(500), n: 3, nested: { x: 1 }, "bad key": 1, ok: true } });
  const d = JSON.parse(ev.detail);
  assert.strictEqual(d.address.length, 200);
  assert.deepStrictEqual(Object.keys(d), ["address", "n", "ok"]);
});

test("device, browser and system are read from the User-Agent", () => {
  assert.deepStrictEqual(deviceOf("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"), { device: "phone", browser: "Safari", os: "iOS" });
  assert.deepStrictEqual(deviceOf("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"), { device: "desktop", browser: "Chrome", os: "macOS" });
  assert.deepStrictEqual(deviceOf("Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"), { device: "tablet", browser: "Chrome", os: "Android" });
});
