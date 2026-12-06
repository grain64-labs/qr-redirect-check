// Follows the address a QR code or short link holds, hop by hop, and says whether it still works
// and which dynamic-QR vendor controls it. Runs in Node 18+ and in Cloudflare Workers (the same file
// serves https://qrcodesandshort.grain64.com/check).
// Rules: http/https only; raw IPs, localhost and private names refused before any fetch and at every
// hop; 5 s per hop; 10 hops. Bodies are not read, except up to 64 KB of a 200 page on a listed
// vendor host, matched against that vendor's recorded "code unavailable" text and then dropped.
import DATA from "./vendors.mjs";

export const VENDORS = DATA.domains.map((d) => ({ host: d.host, name: d.vendor, site: d.vendorSite }));
// A vendor's own "this code is switched off" page: hosts that share the same signatures are grouped.
export const OFF_SIGNATURES = DATA.domains.filter((d) => d.unavailable).reduce((acc, d) => {
  const key = d.unavailable.signatures.join("\n");
  const g = acc.find((s) => s.text.join("\n") === key);
  if (g) g.hosts.push(d.host); else acc.push({ hosts: [d.host], text: [...d.unavailable.signatures] });
  return acc;
}, []);
export const PEEK_BYTES = 65536;
export const MAX_HOPS = 10;
export const HOP_TIMEOUT_MS = 5000;
export const UA = "QRcodesandshort-check/1.0 (+https://qrcodesandshort.grain64.com/check)";

const under = (host, d) => host === d || host.endsWith("." + d);
export const vendorOf = (host) => VENDORS.find((v) => under(host, v.host)) || null;

// Returns { ok, url, host } or { ok:false, code, error }. Runs before any fetch and on every redirect target.
// ownHost (optional): a host of your own to refuse, so a checker never calls itself.
export function refuse(raw, ownHost) {
  const bad = (code, error) => ({ ok: false, code, error });
  if (typeof raw !== "string" || !raw.trim()) return bad("invalid", "Paste the address the code holds, or pick a picture of the code.");
  let s = raw.trim();
  if (s.length > 2048) return bad("too_long", "That address is longer than 2,048 characters, so we can't follow it.");
  const scheme = (s.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/) || [])[1];
  if (scheme && !/^https?$/i.test(scheme)) return bad("scheme", "This code doesn't hold a web address (it starts with \"" + scheme.toLowerCase() + ":\"), so there is no link to follow.");
  if (!scheme) s = "https://" + s.replace(/^\/+/, "");
  let u;
  try { u = new URL(s); } catch { return bad("invalid", "That isn't a web address we can follow."); }
  if (!/^https?:$/.test(u.protocol)) return bad("scheme", "Only web addresses (http:// or https://) can be followed.");
  if (u.username || u.password) return bad("invalid", "We don't follow addresses that carry a user name or password.");
  if (u.port && !["80", "443"].includes(u.port)) return bad("port", "We only follow addresses on the normal web ports.");
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith("[") || host.includes(":") || /^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host) || /^[0-9.x]+$/i.test(host)) {
    return bad("ip", "We don't follow raw IP addresses, only website names.");
  }
  if (host === "localhost" || !host.includes(".") || /\.(local|localhost|internal|lan|home|intranet|corp|test|invalid|example)$/.test(host)) {
    return bad("private", "That address points at a private network, not a public website, so we don't follow it.");
  }
  const own = (ownHost || "").toLowerCase();
  if (own && under(host, own)) {
    return bad("own", "That address is one of ours. Open it from your account to see where it goes.");
  }
  return { ok: true, url: u.toString(), host };
}

export const signatureFor = (host) => OFF_SIGNATURES.find((s) => s.hosts.some((h) => under(host, h))) || null;
export const matchesOff = (sig, text) => !!sig && sig.text.some((t) => text.toLowerCase().includes(t.toLowerCase()));

async function peek(res) {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const dec = new TextDecoder();
  let text = "", n = 0;
  try {
    while (n < PEEK_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      const part = value.subarray(0, PEEK_BYTES - n);
      n += part.length; text += dec.decode(part, { stream: true });
    }
  } catch {}
  try { await reader.cancel(); } catch {}
  return text;
}

// One request, redirects not followed. opts.sig: the vendor signature to look for when this hop answers 200.
export async function hop(url, opts = {}) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), HOP_TIMEOUT_MS);
  try {
    const res = await fetch(url, { method: "GET", redirect: "manual", signal: ac.signal, headers: { "user-agent": UA, accept: "text/html,*/*;q=0.8" } });
    const location = res.headers.get("location");
    if (opts.sig && res.status === 200) return { status: res.status, location, vendorOff: matchesOff(opts.sig, await peek(res)) };
    try { await res.body?.cancel(); } catch {}
    return { status: res.status, location };
  } catch (err) {
    return { status: 0, error: err && err.name === "AbortError" ? "timeout" : "unreachable" };
  } finally {
    clearTimeout(timer);
  }
}

// Follows up to MAX_HOPS. `fetchHop(url, { sig, host })` is injectable (tests, or a DNS check before
// each request); it may return { refused: code } to stop without a request.
export async function follow(start, ownHost, fetchHop = hop) {
  const hops = [];
  let url = start.url, host = start.host, stop = null;
  for (let i = 0; i < MAX_HOPS; i++) {
    const r = await fetchHop(url, { sig: signatureFor(host), host });
    if (r.refused) { stop = "refused:" + r.refused; hops.push({ host, status: null, refused: r.refused }); break; }
    const h = { host, status: r.status };
    if (r.error) h.error = r.error;
    if (r.vendorOff) h.vendorOff = true;
    hops.push(h);
    if (r.status >= 300 && r.status < 400 && r.location) {
      let next;
      try { next = new URL(r.location, url).toString(); } catch { stop = "bad_location"; break; }
      const v = refuse(next, ownHost);
      if (!v.ok) { stop = "refused:" + v.code; hops.push({ host: "(not followed)", status: null, refused: v.code }); break; }
      url = v.url; host = v.host;
      if (i === MAX_HOPS - 1) stop = "too_many";
      continue;
    }
    break;
  }
  return { hops, finalUrl: url, finalHost: host, stop };
}

// working | vendor (works, but a vendor's host sits in the middle) | dead | unsure | stopped
export function verdict(res) {
  const first = res.hops[0], last = [...res.hops].reverse().find((h) => !h.refused) || first;
  const vendor = vendorOf(first.host);
  const out = { vendor: vendor ? vendor.name : null, endsOnVendorSite: false };
  if (vendor && (under(res.finalHost, vendor.site) || under(res.finalHost, vendor.host)) && res.hops.length > 1) out.endsOnVendorSite = true;
  if (res.stop === "too_many") return { ...out, verdict: "dead", reason: "loop" };
  if (res.stop && res.stop.startsWith("refused:")) return { ...out, verdict: "stopped", reason: res.stop.slice(8) };
  if (res.stop === "bad_location") return { ...out, verdict: "dead", reason: "bad_redirect" };
  const s = last.status;
  if (s === 0) return { ...out, verdict: "dead", reason: last.error || "unreachable" };
  if (s === 401 || s === 403 || s === 429 || s === 999) return { ...out, verdict: "unsure", reason: "refused_checker" };
  if (s >= 400) return { ...out, verdict: "dead", reason: "status" };
  if (s >= 300) return { ...out, verdict: "dead", reason: "bad_redirect" };
  if (last.vendorOff) return { ...out, verdict: "dead", reason: "vendor_off", offBy: (vendorOf(last.host) || vendor || {}).name || null };
  return { ...out, verdict: vendor ? "vendor" : "working", reason: null };
}
