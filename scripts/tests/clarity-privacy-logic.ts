import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

// Pre-release sweep, 26 Sep 2026: Microsoft Clarity records page addresses, so it must never load on
// a page whose address works like a password (receipts, client forms, review requests, membership
// payment links, reset password pages, gift claims, special offers).

const root = process.cwd()
/* eslint-disable @typescript-eslint/no-require-imports */
const privacy = require("../../src/lib/clarity-privacy") as typeof import("../../src/lib/clarity-privacy")
/* eslint-enable @typescript-eslint/no-require-imports */

const skipped: Array<[string, string]> = [
  ["/receipts/rcpt_signed_token_abc", ""],
  ["/forms/form_token_abc", ""],
  ["/review/review_token_abc", ""],
  ["/membership/arrangement/link_token_abc", ""],
  ["/reset-password", "?token=abc"],
  ["/reset-password", ""],
  ["/reformed/reset-password", "?token=abc&mode=setup&returnTo=%2Freformed%2Foffer%2FTOKEN"],
  ["/reformed/reset-password", ""],
  ["/reformed/gift/claim", "?token=abc"],
  ["/reformed/book", "?offer=SP7hjIUKy8uEAq4U3UaqG54o"],
  ["/reformed/book", "?sf_track=abc&offer=SP7hjIUKy8uEAq4U3UaqG54o"],
  ["/reformed/forgot-password", "?email=a%40b.c&returnTo=%2Freformed%2Foffer%2FSP7hjIUKy8uEAq4U3UaqG54o"],
  ["/reformed/forgot-password", "?returnTo=%2Freformed%2Fgift%2Fclaim%3Ftoken%3Dabc"],
  ["/studio/teachers/invite", "?token=invite_token"],
  ["/marketing/opt-out", "?TOKEN=abc"],
]
for (const [pathname, search] of skipped) {
  assert.equal(privacy.shouldSkipClarity(pathname, search), true, `Clarity must not load on ${pathname}${search}`)
}

const recorded: Array<[string, string]> = [
  ["/", ""],
  ["/reformed/book", ""],
  ["/reformed/book", "?promo=AUTUMN15&location=donegal"],
  ["/reformed/book", "?coffer=1"],
  ["/reformed/account", ""],
  ["/reformed/forgot-password", ""],
  ["/studio/marketing", "?tab=offers&section=codes"],
  ["/studio/reports", ""],
  ["/receipts", ""],
  ["/formsx/abc", ""],
  ["/reviews", ""],
  ["/membership", ""],
  ["/reformed/reset-passwords-guide", ""],
]
for (const [pathname, search] of recorded) {
  assert.equal(privacy.shouldSkipClarity(pathname, search), false, `Clarity still loads on ${pathname}${search}`)
}

// The inline loader in the root layout checks exactly these rules in the browser.
const script = privacy.clarityLoaderScript("w4af4j7le3")
new Function(script)
const loads = (pathname: string, search: string) => {
  let inserted = false
  const fakeDocument = {
    createElement: () => ({}),
    getElementsByTagName: () => [{ parentNode: { insertBefore: () => { inserted = true } } }],
  }
  new Function("window", "document", script)({ location: { pathname, search } }, fakeDocument)
  return inserted
}
for (const [pathname, search] of skipped) assert.equal(loads(pathname, search), false, `loader skips ${pathname}${search}`)
for (const [pathname, search] of recorded) assert.equal(loads(pathname, search), true, `loader loads on ${pathname}${search}`)
assert.match(script, /"w4af4j7le3"/)

const layout = readFileSync(join(root, "src/app/layout.tsx"), "utf8")
assert.match(layout, /\{clarityLoaderScript\("w4af4j7le3"\)\}/)
assert.doesNotMatch(layout, /clarity\.ms\/tag/, "the loader lives in clarity-privacy.ts only")

console.log("Clarity privacy logic passed")
