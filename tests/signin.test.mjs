// The Worker's sign-in check (Firebase ID tokens) and the free-search counter.
import test from "node:test";
import assert from "node:assert";
import { verifyIdToken, searchAllowance, forgetOldSearches } from "../worker/index.js";

const PROJECT = "house-hunt-test";
const alg = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
const b64 = (bytes) => Buffer.from(bytes).toString("base64url");

async function signer() {
  const pair = await crypto.subtle.generateKey({ ...alg, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ["sign", "verify"]);
  const jwk = { ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
  const sign = async (claims, header = { alg: "RS256", kid: "k1" }) => {
    const body = `${b64(JSON.stringify(header))}.${b64(JSON.stringify(claims))}`;
    return `${body}.${b64(await crypto.subtle.sign(alg, pair.privateKey, new TextEncoder().encode(body)))}`;
  };
  return { keys: [jwk], sign };
}

const now = 1_800_000_000;
const good = { aud: PROJECT, iss: `https://securetoken.google.com/${PROJECT}`, sub: "user1", iat: now - 60, exp: now + 3000 };

test("a valid token gives the user id; wrong project, expiry, key or signature give null", async () => {
  const { keys, sign } = await signer();
  assert.strictEqual(await verifyIdToken(await sign(good), PROJECT, keys, now), "user1");
  assert.strictEqual(await verifyIdToken(await sign({ ...good, aud: "other" }), PROJECT, keys, now), null);
  assert.strictEqual(await verifyIdToken(await sign({ ...good, iss: "https://evil" }), PROJECT, keys, now), null);
  assert.strictEqual(await verifyIdToken(await sign({ ...good, exp: now - 1 }), PROJECT, keys, now), null);
  assert.strictEqual(await verifyIdToken(await sign(good, { alg: "RS256", kid: "nope" }), PROJECT, keys, now), null);
  assert.strictEqual(await verifyIdToken(await sign(good, { alg: "none", kid: "k1" }), PROJECT, keys, now), null);
  const other = await signer();
  assert.strictEqual(await verifyIdToken(await other.sign(good), PROJECT, keys, now), null);
  assert.strictEqual(await verifyIdToken("garbage", PROJECT, keys, now), null);
});

const memory = () => {
  const m = new Map();
  return {
    m,
    get: async (k) => m.get(k),
    put: async (k, v) => { m.set(k, v); },
    delete: async (keys) => { for (const k of [].concat(keys)) m.delete(k); },
    list: async ({ prefix = "" } = {}) => new Map([...m].filter(([k]) => k.startsWith(prefix))),
  };
};

test("five different places are free, repeats don't count, the sixth is refused", async () => {
  const s = memory();
  for (let i = 1; i <= 5; i++) assert.deepStrictEqual(await searchAllowance(s, "a", "ip1", `p${i}`, now), { ok: true, left: 5 - i });
  assert.deepStrictEqual(await searchAllowance(s, "a", "ip1", "p3", now), { ok: true, left: 0 });
  assert.deepStrictEqual(await searchAllowance(s, "a", "ip1", "p6", now), { ok: false, left: 0 });
});

test("a network gets 20 places in 30 days, whatever the browser", async () => {
  const s = memory();
  for (let i = 0; i < 20; i++) assert.ok((await searchAllowance(s, `v${Math.floor(i / 5)}`, "ip1", `p${i}`, now)).ok);
  assert.strictEqual((await searchAllowance(s, "fresh", "ip1", "p99", now)).ok, false);
  assert.strictEqual((await searchAllowance(s, "fresh", "ip1", "p0", now)).ok, true);        // already seen here
  assert.strictEqual((await searchAllowance(s, "fresh", "ip1", "p98", now + 31 * 86400e3)).ok, true);
});

test("the counter keeps only hashes, never the address, IP or browser id", async () => {
  const s = memory();
  await searchAllowance(s, "browser-123456", "203.0.113.7", "43.6453,-79.3806", now);
  const stored = JSON.stringify([...s.m]);
  for (const secret of ["browser-123456", "203.0.113.7", "43.6453", "-79.3806"]) assert.ok(!stored.includes(secret), secret);
});

test("browsers and networks with no search for 30 days are deleted, old unhashed records too", async () => {
  const s = memory();
  await s.put("v:old-browser", ["43.1,-79.1"]);
  await s.put("ip:203.0.113.7", [{ place: "43.1,-79.1", at: now }]);
  await searchAllowance(s, "a", "ip1", "p1", now);
  await searchAllowance(s, "b", "ip2", "p2", now + 20 * 86400e3);
  await forgetOldSearches(s, now + 31 * 86400e3);
  const keys = [...s.m.keys()].filter((k) => k !== "salt");
  assert.strictEqual(keys.length, 2);   // only b's browser and network are left
  assert.ok(keys.every((k) => k.startsWith("vh:") || k.startsWith("nh:")));
  // a browser forgotten after 30 days starts again
  assert.strictEqual((await searchAllowance(s, "a", "ip1", "p9", now + 31 * 86400e3)).left, 4);
});
