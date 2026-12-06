#!/usr/bin/env node
// node check.mjs <url> [--json]
// Prints every hop of the redirect chain and a verdict. Exit code: 0 works, 1 dead, 2 unsure or not followed.
import { lookup } from "node:dns/promises";
import { fileURLToPath } from "node:url";
import { refuse, follow, verdict, hop, MAX_HOPS, HOP_TIMEOUT_MS } from "./core.mjs";

// Private, loopback, link-local, shared, multicast and reserved ranges. A laptop can reach its own
// network, so the CLI also refuses public names that resolve into these ranges, before each request.
export function isPrivateAddress(ip) {
  ip = String(ip).toLowerCase();
  const m = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (m) ip = m[1];
  const v4 = ip.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (v4) {
    const [a, b, c] = [Number(v4[1]), Number(v4[2]), Number(v4[3])];
    return a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 192 && b === 0 && (c === 0 || c === 2)) ||
      (a === 198 && (b === 18 || b === 19)) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113);
  }
  if (ip === "::" || ip === "::1") return true;
  return /^(fc|fd|fe[89ab]|ff)/.test(ip) || ip.startsWith("::ffff:") || ip.startsWith("64:ff9b:");
}

export async function guardedHop(url, opts = {}, resolve = lookup, request = hop) {
  try {
    const addrs = await resolve(opts.host || new URL(url).hostname, { all: true });
    if (!addrs.length) return { status: 0, error: "unreachable" };
    if (addrs.some((a) => isPrivateAddress(a.address))) return { refused: "private_address" };
  } catch {
    return { status: 0, error: "unreachable" };
  }
  return request(url, opts);
}

const SAY = {
  working: "Works: the code reaches a page.",
  vendor: "Works today, but every scan passes through the vendor's server: if the subscription ends, the vendor can switch it off.",
  dead: "Dead: the code does not reach a working page.",
  unsure: "Unsure: the last site refused automated checks. Open it on a phone to be sure.",
  stopped: "Not followed: the chain points somewhere this checker does not go.",
};
const REASON = {
  loop: `more than ${MAX_HOPS} redirects`, timeout: `no answer within ${HOP_TIMEOUT_MS / 1000} s`, unreachable: "the site could not be reached",
  status: "the last page answered with an error", bad_redirect: "a redirect points nowhere", vendor_off: "the vendor's page says the code is unavailable",
  refused_checker: "the site refused the checker", private_address: "the name resolves to a private address",
};

export async function run(argv, out = console.log, deps = {}) {
  const json = argv.includes("--json");
  const raw = argv.find((a) => !a.startsWith("--"));
  if (!raw) { out("Usage: node check.mjs <url> [--json]\nExample: node check.mjs https://qrco.de/abc"); return 2; }
  const start = refuse(raw);
  if (!start.ok) { json ? out(JSON.stringify({ verdict: "stopped", reason: start.code, error: start.error })) : out(`Not followed (${start.code}): ${start.error}`); return 2; }
  const res = await follow(start, null, deps.fetchHop || guardedHop);
  const v = verdict(res);
  if (json) out(JSON.stringify({ url: start.url, hops: res.hops, finalUrl: res.finalUrl, ...v }, null, 2));
  else {
    res.hops.forEach((h, i) => out(`${String(i + 1).padStart(2)}. ${h.host}  ${h.refused ? "not followed (" + h.refused + ")" : h.status ? h.status : h.error || "no answer"}${h.vendorOff ? "  (vendor 'unavailable' page)" : ""}`));
    out("");
    out(SAY[v.verdict] + (v.reason ? ` (${REASON[v.reason] || v.reason})` : ""));
    if (v.vendor) out(`Vendor: ${v.vendor}${v.endsOnVendorSite ? ", and the chain ends on the vendor's own site" : ""}.`);
    out("Only have a photo of the code? Check it in a browser: https://qrcodesandshort.grain64.com/check");
  }
  return v.verdict === "dead" ? 1 : v.verdict === "working" || v.verdict === "vendor" ? 0 : 2;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === (await import("node:fs")).realpathSync(process.argv[1])) {
  process.exitCode = await run(process.argv.slice(2));
}
