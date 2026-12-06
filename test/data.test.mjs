// The evidence file is well formed and vendors.mjs was rebuilt from it. Run: node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { render } from "../build.mjs";

const text = readFileSync(new URL("../vendor-domains.json", import.meta.url), "utf8");
const data = JSON.parse(text);

test("vendors.mjs matches vendor-domains.json (run node build.mjs after editing the JSON)", () => {
  assert.equal(readFileSync(new URL("../vendors.mjs", import.meta.url), "utf8"), render(text));
});

test("every domain names its vendor, a source page and the date it was seen", () => {
  const hosts = new Set();
  for (const d of data.domains) {
    assert.match(d.host, /^[a-z0-9-]+(\.[a-z0-9-]+)+$/, d.host);
    assert.ok(!hosts.has(d.host), "duplicate " + d.host); hosts.add(d.host);
    assert.ok(d.vendor && d.vendorSite, d.host);
    assert.match(d.source, /^https:\/\//, d.host);
    assert.match(d.seen, /^\d{4}-\d{2}-\d{2}$/, d.host);
    if (d.unavailable) {
      assert.ok(Array.isArray(d.unavailable.signatures) && d.unavailable.signatures.length, d.host);
      assert.match(d.unavailable.seenAt, /^https:\/\//, d.host);
      assert.match(d.unavailable.seen, /^\d{4}-\d{2}-\d{2}$/, d.host);
    }
  }
});
