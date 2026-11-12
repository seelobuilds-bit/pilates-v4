import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { buildEmailLinkClickKey } from "../../src/lib/marketing/email-link-click-key"
import { describeTrackedLink, normalizeTrackedLink } from "../../src/lib/marketing/email-link-clicks-logic"

// --- the stored link never carries a per-recipient token ------------------------

assert.equal(
  normalizeTrackedLink("https://www.thecurrent.app/reformed/book?client=abc123&sig=deadbeef#top"),
  "https://www.thecurrent.app/reformed/book",
  "query string and fragment are dropped"
)
assert.equal(
  normalizeTrackedLink("https://www.thecurrent.app/unsubscribe?token=SECRET"),
  "https://www.thecurrent.app/unsubscribe",
  "an unsubscribe token is never stored"
)
assert.equal(
  normalizeTrackedLink("https://WWW.TheCurrent.app/reformed/"),
  "https://www.thecurrent.app/reformed",
  "host case and a trailing slash do not split one link into two"
)
assert.equal(normalizeTrackedLink("https://reformed.example/"), "https://reformed.example", "a bare site is kept")
assert.equal(normalizeTrackedLink("  https://example.com/a  "), "https://example.com/a")
for (const bad of ["", "   ", "not a link", "mailto:hello@example.com", "javascript:alert(1)", null, undefined, 42]) {
  assert.equal(normalizeTrackedLink(bad), null, `not a web link: ${String(bad)}`)
}

// Personal refer a friend links (/r/CODE, Nov 2026): every member's own link counts as one link,
// and the code (which starts with the member's first name) is never stored. Only on the app itself.
const app = { appBaseUrl: "https://www.thecurrent.app" }
assert.equal(normalizeTrackedLink("https://www.thecurrent.app/r/MARY7K2Q", app), "https://www.thecurrent.app/r")
assert.equal(normalizeTrackedLink("https://thecurrent.app/r/JOHN2345/", app), "https://thecurrent.app/r", "with or without www")
assert.equal(normalizeTrackedLink("https://www.thecurrent.app/r/MARY7K2Q"), "https://www.thecurrent.app/r/MARY7K2Q", "without the app address nothing is grouped")
assert.equal(normalizeTrackedLink("https://www.reddit.com/r/pilates", app), "https://www.reddit.com/r/pilates", "another site's /r/ link is left alone")
assert.equal(normalizeTrackedLink("https://www.thecurrent.app/reformed/book", app), "https://www.thecurrent.app/reformed/book")
assert.equal(describeTrackedLink("https://www.thecurrent.app/r"), "Personal refer a friend links (each member's own)")

assert.equal(describeTrackedLink("https://www.thecurrent.app/reformed/book"), "www.thecurrent.app/reformed/book")
assert.equal(describeTrackedLink("https://reformed.example"), "reformed.example")
assert.equal(describeTrackedLink("garbage"), "garbage")

// --- a repeated webhook stores one row ------------------------------------------

const at = new Date("2026-09-21T10:00:00.000Z")
const key = buildEmailLinkClickKey({ emailId: "em_1", link: "https://example.com/a", clickedAt: at })
assert.match(key, /^[a-f0-9]{64}$/)
assert.equal(key, buildEmailLinkClickKey({ emailId: "em_1", link: "https://example.com/a", clickedAt: new Date(at) }))
assert.notEqual(key, buildEmailLinkClickKey({ emailId: "em_2", link: "https://example.com/a", clickedAt: at }))
assert.notEqual(key, buildEmailLinkClickKey({ emailId: "em_1", link: "https://example.com/b", clickedAt: at }))
assert.notEqual(
  key,
  buildEmailLinkClickKey({ emailId: "em_1", link: "https://example.com/a", clickedAt: new Date(at.getTime() + 1000) }),
  "a second, later click on the same link is its own row"
)

// --- wiring guards ----------------------------------------------------------------

const root = join(__dirname, "../..")
const handler = readFileSync(join(root, "src/lib/resend-outbound-events.ts"), "utf8")
const store = readFileSync(join(root, "src/lib/marketing/email-link-clicks.ts"), "utf8")
const browserSafe = readFileSync(join(root, "src/lib/marketing/email-link-clicks-logic.ts"), "utf8")

const transactionEnd = handler.lastIndexOf("return { handled: true, campaignId: delivery.campaignId }")
const recordCall = handler.indexOf("await recordEmailLinkClick(")
assert.ok(
  transactionEnd > 0 && recordCall > transactionEnd,
  "the click is stored after the webhook transaction, so a storage problem cannot roll back opens or deliveries"
)
assert.ok(!/tx\.emailLinkClick/.test(handler), "the click table is never written inside the webhook transaction")
assert.match(
  store,
  /try \{[\s\S]*db\.emailLinkClick\.createMany\([\s\S]*skipDuplicates: true[\s\S]*\} catch \(error\) \{[\s\S]*return false/,
  "storing a click is idempotent and swallows errors (for example the table not existing yet)"
)
assert.match(
  store,
  /FROM "EmailLinkClick"[\s\S]*\} catch \(error\) \{[\s\S]*return \[\]/,
  "reading the summary returns an empty list when the table is missing"
)
assert.match(store, /const link = normalizeTrackedLink\(params\.link, \{ appBaseUrl: getAppBaseUrl\(\) \}\)\s*\n\s*if \(!link\) return false/)
assert.ok(!/ipAddress|userAgent/i.test(store + handler), "the clicker's IP address and device are not stored")
assert.ok(!/node:|from "crypto"|@\/lib\/db/.test(browserSafe), "the helpers the pages import stay browser-safe")

const sql = readFileSync(join(root, "prisma/sql/add_email_link_clicks.sql"), "utf8")
assert.match(sql, /CREATE TABLE IF NOT EXISTS "EmailLinkClick"/)
assert.match(sql, /ENABLE ROW LEVEL SECURITY/)
assert.match(sql, /REVOKE ALL PRIVILEGES ON TABLE public\."EmailLinkClick" FROM anon, authenticated/)

console.log("email link clicks logic: ok")
