// Offline: DNS and requests are simulated. Run: node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { isPrivateAddress, guardedHop, run } from "../check.mjs";

test("private, loopback and link-local addresses are recognised", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.0.10", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1",
    "::1", "::", "fe80::1", "fd00::1", "fc00::2", "::ffff:127.0.0.1", "::ffff:10.0.0.1"]) assert.equal(isPrivateAddress(ip), true, ip);
  for (const ip of ["8.8.8.8", "1.1.1.1", "172.32.0.1", "100.128.0.1", "2606:4700::6810:84e5", "2a00:1450:4007:80c::200e"]) assert.equal(isPrivateAddress(ip), false, ip);
});

test("a public name that resolves to a private address is not requested", async () => {
  let requested = false;
  const r = await guardedHop("https://evil.example.com/", { host: "evil.example.com" }, async () => [{ address: "93.184.216.34" }, { address: "127.0.0.1" }], async () => { requested = true; return { status: 200 }; });
  assert.deepEqual(r, { refused: "private_address" });
  assert.equal(requested, false);
});

test("a public address is requested; a name that does not resolve is unreachable", async () => {
  assert.deepEqual(await guardedHop("https://ok.example.com/", { host: "ok.example.com" }, async () => [{ address: "93.184.216.34" }], async () => ({ status: 200 })), { status: 200 });
  assert.deepEqual(await guardedHop("https://nx.example.com/", { host: "nx.example.com" }, async () => { throw new Error("ENOTFOUND"); }), { status: 0, error: "unreachable" });
});

const capture = () => { const lines = []; return { out: (s) => lines.push(s), text: () => lines.join("\n") }; };

test("prints the hops and the verdict, exit 0 when it works", async () => {
  const c = capture();
  const map = { "https://qrco.de/x": { status: 302, location: "https://shop.example.com/" }, "https://shop.example.com/": { status: 200 } };
  const code = await run(["qrco.de/x"], c.out, { fetchHop: async (u) => map[u] });
  assert.equal(code, 0);
  assert.match(c.text(), /1\. qrco\.de {2}302/);
  assert.match(c.text(), /2\. shop\.example\.com {2}200/);
  assert.match(c.text(), /Vendor: QR Code Generator/);
  assert.match(c.text(), /https:\/\/grain64\.com\/qrcodesandshort\/check/);
});

test("exit 1 when dead, 2 when refused, --json gives the verdict", async () => {
  const c = capture();
  assert.equal(await run(["https://a.example.com/", "--json"], c.out, { fetchHop: async () => ({ status: 404 }) }), 1);
  assert.equal(JSON.parse(c.text()).verdict, "dead");
  const d = capture();
  assert.equal(await run(["http://127.0.0.1/"], d.out), 2);
  assert.match(d.text(), /Not followed \(ip\)/);
  assert.equal(await run([], capture().out), 2);
});
