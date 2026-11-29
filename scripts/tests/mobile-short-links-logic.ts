import assert from "node:assert/strict"
import { describeLink, shortLinkSegments, toSafeHref } from "../../mobile/src/lib/short-links"

// The Android app's copy of the inbox link rules must give the same answers as the web inbox
// (scripts/tests/linkify-logic.ts) and the iPhone app (MemberLinkifyTests.swift).
const links = (text: string) => shortLinkSegments(text).filter((segment) => segment.kind === "link")
const join = (text: string) => shortLinkSegments(text).map((segment) => segment.text).join("")

assert.deepEqual(shortLinkSegments(null), [])
assert.equal(describeLink("https://www.balancestudios.ie/book?utm_source=x"), "balancestudios.ie › book")
assert.equal(describeLink("https://balancestudios.ie/"), "balancestudios.ie")
assert.equal(describeLink("https://balancestudios.ie/classes/reformer-beginners"), "balancestudios.ie › classes")
assert.equal(describeLink("https://www.thecurrent.app/reformed/account/setup?token=abc123def456ghi789"), "Account set-up link")
assert.equal(describeLink("https://www.thecurrent.app/balance/book/class/cmhz3k9v40000abcdxyz12345?link=x"), "Booking link")
assert.equal(describeLink("https://www.thecurrent.app/balance/reset-password?token=x"), "Password reset link")
assert.equal(describeLink("https://pay.thecurrent.app/balance/checkout/abc"), "Payment link")
assert.equal(describeLink("https://www.thecurrent.app/balance/q/abc123"), "QR code link")
assert.equal(describeLink("https://www.thecurrent.app/balance/account"), "Your account")
assert.equal(describeLink("https://www.thecurrent.app/balance"), "thecurrent.app › balance")
assert.equal(describeLink("https://thecurrent.app.evil.example/book"), "thecurrent.app.evil.example › book")
assert.equal(describeLink("https://example.com/cmhz3k9v40000abcdxyz12345"), "example.com")
assert.equal(describeLink("https://example.com/terms.html"), "example.com › terms")
assert.ok(describeLink("https://a-very-long-sub-domain-name.for-a-studio-website.example.com/page").length <= 40)

assert.equal(toSafeHref("javascript:alert(1)"), null)
assert.equal(toSafeHref("data:text/html,hi"), null)
assert.equal(toSafeHref("ftp://files.example.com"), null)
assert.equal(toSafeHref("https://user:pass@example.com"), null)
assert.equal(toSafeHref("https://localhost"), null)
assert.equal(toSafeHref("www.balancestudios.ie"), "https://www.balancestudios.ie")
assert.equal(links("javascript:alert(1) and data:text/html,hi").length, 0)
assert.equal(links("[Click](javascript:alert(1))").length, 0)

const sample = "See www.balancestudios.ie/book, then http://a.com/x and http://b.com/y. Also (https://example.com/a_(b)) and [Book now](https://balancestudios.ie/book?x=1)!"
assert.equal(join(sample), sample)
assert.deepEqual(links(sample).map((segment) => segment.text), [
  "www.balancestudios.ie/book",
  "http://a.com/x",
  "http://b.com/y",
  "https://example.com/a_(b)",
  "[Book now](https://balancestudios.ie/book?x=1)",
])
const last = links(sample).at(-1)
assert.ok(last && last.kind === "link")
assert.equal(last.label, "Book now")
assert.equal(last.href, "https://balancestudios.ie/book?x=1")

console.log("PASS: the Android inbox's short link labels match the web inbox rules")
