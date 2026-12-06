// Offline: every hop is simulated. Run: node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { refuse, follow, verdict, MAX_HOPS, signatureFor, matchesOff } from "../core.mjs";

const OWN = "own.example.org";
const sim = (map) => async (url) => map[url] || { status: 0, error: "unreachable" };
const chain = (start, map) => follow(refuse(start), null, sim(map));

test("refuses what it must not follow, before any request", () => {
  for (const [u, code] of [
    ["javascript:alert(1)", "scheme"], ["ftp://example.com/x", "scheme"], ["WIFI:S:home;T:WPA;P:x;;", "scheme"],
    ["http://127.0.0.1/", "ip"], ["http://10.0.0.5/x", "ip"], ["http://192.168.1.1", "ip"], ["http://[::1]/", "ip"],
    ["http://2130706433/", "ip"], ["http://0x7f000001/", "ip"], ["http://0x7f.1/", "ip"],
    ["http://localhost:8787/", "port"], ["http://localhost/", "private"], ["http://router.local/", "private"],
    ["http://intranet/", "private"], ["https://db.internal/", "private"],
    ["https://example.com:8080/", "port"], ["https://" + ["user", "pw"].join(":") + "@example.com/", "invalid"], ["", "invalid"],
  ]) {
    const r = refuse(u);
    assert.equal(r.ok, false, u);
    assert.equal(r.code, code, u);
  }
});

test("refuses its own host when given one", () => {
  assert.equal(refuse("https://own.example.org/l/abc", OWN).code, "own");
  assert.equal(refuse("sub.own.example.org/q/abc", OWN).code, "own");
  assert.equal(refuse("https://own.example.org/l/abc").ok, true);
});

test("accepts public addresses and adds https:// to a bare one", () => {
  for (const u of ["https://example.com/menu", "qrco.de/abc", "http://bit.ly/x", "https://sub.example.co.uk/a?b=c"]) assert.ok(refuse(u).ok, u);
  assert.equal(refuse("qrco.de/abc").url, "https://qrco.de/abc");
});

test("a 3-hop chain that ends on a page works", async () => {
  const r = await chain("https://a.example.com/1", {
    "https://a.example.com/1": { status: 301, location: "https://b.example.com/2" },
    "https://b.example.com/2": { status: 302, location: "/3" },
    "https://b.example.com/3": { status: 307, location: "https://c.example.com/" },
    "https://c.example.com/": { status: 200 },
  });
  assert.deepEqual(r.hops.map((h) => h.status), [301, 302, 307, 200]);
  assert.equal(verdict(r).verdict, "working");
});

test("404 and timeout are dead; 403 is unsure", async () => {
  assert.equal(verdict(await chain("https://a.example.com/", { "https://a.example.com/": { status: 404 } })).verdict, "dead");
  const t = verdict(await chain("https://a.example.com/", { "https://a.example.com/": { status: 0, error: "timeout" } }));
  assert.deepEqual([t.verdict, t.reason], ["dead", "timeout"]);
  assert.equal(verdict(await chain("https://a.example.com/", { "https://a.example.com/": { status: 403 } })).verdict, "unsure");
});

test("a vendor host in the chain is named; an unknown host is not", async () => {
  let v = verdict(await chain("https://qrco.de/x", { "https://qrco.de/x": { status: 302, location: "https://shop.example.com/" }, "https://shop.example.com/": { status: 200 } }));
  assert.deepEqual([v.verdict, v.vendor, v.endsOnVendorSite], ["vendor", "QR Code Generator", false]);
  v = verdict(await chain("https://qrco.de/x", { "https://qrco.de/x": { status: 302, location: "https://www.qr-code-generator.com/deactivated" }, "https://www.qr-code-generator.com/deactivated": { status: 200 } }));
  assert.equal(v.endsOnVendorSite, true);
  v = verdict(await chain("https://unknown-qr.example.com/x", { "https://unknown-qr.example.com/x": { status: 200 } }));
  assert.deepEqual([v.vendor, v.verdict], [null, "working"]);
});

test("redirects to raw IPs or localhost are not followed", async () => {
  let r = await chain("https://a.example.com/", { "https://a.example.com/": { status: 302, location: "http://169.254.169.254/latest" } });
  assert.equal(verdict(r).verdict, "stopped");
  assert.equal(r.hops.length, 2);
  assert.equal(r.hops[1].refused, "ip");
  r = await chain("https://a.example.com/", { "https://a.example.com/": { status: 302, location: "http://localhost/" } });
  assert.equal(verdict(r).verdict, "stopped");
});

const PAGE = "<html><head><title>QRCG | QR Code unavailable</title></head><body>This QR Code is unavailable. It may be from an account that is currently deactivated or blocked.</body></html>";

test("the vendor's 'QR Code unavailable' page is recognised on its hosts only", () => {
  for (const h of ["qrco.de", "q-r.to", "l.ead.me"]) assert.ok(matchesOff(signatureFor(h), PAGE), h);
  assert.equal(signatureFor("example.com"), null);
  assert.equal(signatureFor("qr1.be"), null);
  assert.equal(matchesOff(signatureFor("qrco.de"), "<title>Our menu</title>"), false);
});

test("a 200 'unavailable' page from the vendor is dead (vendor_off)", async () => {
  let seen = null;
  const v = verdict(await follow(refuse("https://qrco.de/x"), null, async (url, o) => { seen = o.sig; return { status: 200, vendorOff: matchesOff(o.sig, PAGE) }; }));
  assert.ok(seen);
  assert.deepEqual([v.verdict, v.reason, v.offBy], ["dead", "vendor_off", "QR Code Generator"]);
  await follow(refuse("https://example.com/x"), null, async (url, o) => { seen = o.sig; return { status: 200 }; });
  assert.equal(seen, null, "no body is read on an unlisted host");
});

test(`stops after ${MAX_HOPS} hops`, async () => {
  let calls = 0;
  const v = verdict(await follow(refuse("https://loop.example.com/"), null, async () => { calls++; return { status: 302, location: "https://loop.example.com/" }; }));
  assert.equal(calls, MAX_HOPS);
  assert.deepEqual([v.verdict, v.reason], ["dead", "loop"]);
});

test("a hop function can refuse a host (DNS guard)", async () => {
  const r = await follow(refuse("https://a.example.com/"), null, async () => ({ refused: "private_address" }));
  assert.deepEqual([verdict(r).verdict, verdict(r).reason, r.hops[0].refused], ["stopped", "private_address", "private_address"]);
});
