import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

// Email links that arrive with the click tracker's tail stuck on (live 3-7 Dec 2026) are sent on to
// the real page; real pages are never caught. Uses the same path matcher Next uses for redirects.

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { pathToRegexp, compile } = require("next/dist/compiled/path-to-regexp") as {
  pathToRegexp: (path: string, keys?: Array<{ name: string | number }>) => RegExp
  compile: (path: string) => (params: Record<string, unknown>) => string
}
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { emailClickTrackingTailRedirects } = require("../../src/lib/email-click-tracking-tail") as typeof import("../../src/lib/email-click-tracking-tail")

const rules = emailClickTrackingTailRedirects()

function redirectFor(path: string) {
  for (const rule of rules) {
    const keys: Array<{ name: string | number }> = []
    const match = pathToRegexp(rule.source, keys).exec(path)
    if (!match) continue
    const params: Record<string, unknown> = {}
    keys.forEach((key, index) => {
      const value = match[index + 1]
      params[key.name] = key.name === "path" && value !== undefined ? value.split("/") : value
    })
    return compile(rule.destination)(params)
  }
  return null
}

const TAIL_A = "/1/010201a24116da6a-f0fdc036-dc42-462d-89fb-6b997f3ddf4a-000000/PrdIUHQT1HpaSFC6A55_f2CGLps7nAF_nzQcNcUhloI=452"
const TAIL_B = "/1/010201a23bfef12f-ccb7aab8-21af-4523-b6b6-f05f4bcbe248-000000/Bly70xSibXt_YLQ1XkE_2PqJF_ZWtA45oG9LKRrBrXQ=452"
const TAIL_C = "/1/010201a2509c0bed-fd39545f-641d-4edd-8a6f-f2461c26e532-000000/sQrSsWfZHeHBjo2IBL0wpogR65OyEVdUH7njRlfEBeg=452"
const RECEIPT = "/receipts/cHJvdmlkZXJfbWVtYmVyc2hpcF80YThhN2M4YmU2MjMyZDk2NGFhOGIwNDBiZWM4NTAyMg.uH4ZwaNkNT51YiQayVa3FUENeeaOgEIz"

// The broken addresses seen live.
assert.equal(redirectFor(`/reformed/book${TAIL_A}`), "/reformed/book")
assert.equal(redirectFor(`/reformed/book${TAIL_B}`), "/reformed/book")
assert.equal(redirectFor(`${RECEIPT}${TAIL_C}`), RECEIPT, "a receipt link keeps its whole token")
// Deeper pages and the home page.
assert.equal(redirectFor(`/riverflow/account/bookings${TAIL_A}`), "/riverflow/account/bookings")
assert.equal(redirectFor(TAIL_A), "/")

// Real pages are never caught.
for (const path of [
  "/reformed/book",
  "/reformed",
  RECEIPT,
  "/r/EMMACAY2",
  "/reformed/book/1",
  "/reformed/book/1/abc/def=452",
  "/reformed/book/1/010201a24116da6a-f0fdc036-dc42-462d-89fb-6b997f3ddf4a-000000",
  `/reformed/book${TAIL_A}/more`,
  "/api/booking/reformed/data",
]) {
  assert.equal(redirectFor(path), null, `${path} must not redirect`)
}

// Wired into the site's redirects.
const config = readFileSync(join(process.cwd(), "next.config.ts"), "utf8")
assert.match(config, /\.\.\.emailClickTrackingTailRedirects\(\)/)

console.log("PASS: Email click-tracking tail (broken email links go to the real page, real pages untouched)")
