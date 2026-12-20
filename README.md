# qr-redirect-check

Part of QR codes and short, which makes QR codes and short links that keep redirecting and that you can repoint without reprinting: https://grain64.com/qrcodesandshort/

Is a printed QR code or short link still working? Many "dynamic" QR codes point at a vendor's
redirect server, and the vendor can switch them off when a trial or subscription ends. This tool
follows the code's address hop by hop and tells you whether it still reaches a page, and which
vendor's server sits in the middle.

**Only have a photo of the code?** Check it in your browser, nothing to install:
https://grain64.com/qrcodesandshort/check

## Run it

Node 18 or later, no dependencies. From a clone of this repository:

```
node check.mjs https://qrco.de/abc
```

```
 1. qrco.de  200  (vendor 'unavailable' page)

Dead: the code does not reach a working page. (the vendor's page says the code is unavailable)
Vendor: QR Code Generator.
Only have a photo of the code? Check it in a browser: https://grain64.com/qrcodesandshort/check
```

Verdicts: `working`, `vendor` (works, but runs through a vendor's server), `dead`, `unsure` (the
site refused automated checks) and `stopped`. Exit code 0 works, 1 dead, 2 anything else.
Add `--json` for machine-readable output.

## What it will not follow

Only `http` and `https`; no raw IP addresses, localhost, private names, or names that resolve to
private addresses; 5 seconds per hop; at most 10 hops. Page text is read only on a listed vendor
host, up to 64 KB, to spot that vendor's "unavailable" page.

## The vendor list

[`vendor-domains.json`](vendor-domains.json): each vendor redirect host, the vendor's own page that
names it, the date it was seen, and the text of the vendor's "this code is unavailable" page where
one was recorded. A host is listed only with a source. Know another? Open an issue with the
vendor's page that names it.

## Tests

`node --test` (offline: every request is simulated).

Apache-2.0. The same code runs the browser check at https://grain64.com/qrcodesandshort/check.
