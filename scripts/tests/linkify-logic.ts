import assert from "node:assert/strict"
import { describeLink, linkifyText, shortenLinksInText, toSafeHref } from "../../src/lib/linkify"

// balance push (29 Nov 2026): inbox messages showed huge raw web addresses. They now show as
// short clickable labels. The stored message is never changed.

const join = (text: string) =>
  linkifyText(text)
    .map((segment) => segment.text)
    .join("")
const links = (text: string) => linkifyText(text).filter((segment) => segment.kind === "link")

// --- Joining the pieces always gives the original text back ---------------------------------
for (const sample of [
  "",
  "No links here at all.",
  "Set up your account: https://www.thecurrent.app/reformed/account/setup?token=abc123def456ghi789&email=a%40b.ie",
  "See www.balancestudios.ie/book, then reply.",
  "(details at https://example.com/a_(b))",
  "Two: https://a.ie/x and http://b.com/y.",
  "Click [Book now](https://balancestudios.ie/book?x=1) please",
  "javascript:alert(1) and data:text/html,hi",
]) {
  assert.equal(join(sample), sample, `round trip: ${sample}`)
}
assert.deepEqual(linkifyText(null), [])
assert.deepEqual(linkifyText(undefined), [])

// --- Friendly labels -------------------------------------------------------------------------
assert.equal(describeLink("https://www.balancestudios.ie/book?utm_source=x"), "balancestudios.ie › book")
assert.equal(describeLink("https://balancestudios.ie/"), "balancestudios.ie")
assert.equal(describeLink("https://balancestudios.ie/classes/reformer-beginners"), "balancestudios.ie › classes", "the first part of the path")
// CURRENT's own pages get plain names.
assert.equal(describeLink("https://www.thecurrent.app/reformed/account/setup?token=abc123def456ghi789"), "Account set-up link")
assert.equal(describeLink("https://www.thecurrent.app/balance/book/class/cmhz3k9v40000abcdxyz12345?link=x"), "Booking link")
assert.equal(describeLink("https://www.thecurrent.app/balance/reset-password?token=x"), "Password reset link")
assert.equal(describeLink("https://pay.thecurrent.app/balance/checkout/abc"), "Payment link")
assert.equal(describeLink("https://www.thecurrent.app/balance/q/abc123"), "QR code link")
assert.equal(describeLink("https://www.thecurrent.app/balance/account"), "Your account")
assert.equal(describeLink("https://www.thecurrent.app/balance"), "thecurrent.app › balance")
assert.equal(describeLink("https://thecurrent.app.evil.example/book"), "thecurrent.app.evil.example › book", "look-alike sites keep their real name")
assert.equal(describeLink("https://links.notify.thecurrent.app/CL0/https:%2F%2Fwww.thecurrent.app%2Freformed/1/0102019a2b3c4d5e/abc="), "links.notify.thecurrent.app", "tracking links show the host only")
assert.equal(describeLink("https://example.com/cmhz3k9v40000abcdxyz12345"), "example.com", "ids are left out")
assert.equal(describeLink("https://example.com/terms.html"), "example.com › terms")
assert.ok(describeLink("https://a-very-long-sub-domain-name.for-a-studio-website.example.com/page").length <= 40, "labels stay short")

// --- Only http and https become links --------------------------------------------------------
assert.equal(toSafeHref("javascript:alert(1)"), null)
assert.equal(toSafeHref("data:text/html,hi"), null)
assert.equal(toSafeHref("ftp://files.example.com"), null)
assert.equal(toSafeHref("https://user:pass@example.com"), null, "addresses with a login in them are not linked")
assert.equal(toSafeHref("https://localhost"), null, "needs a real domain")
assert.equal(toSafeHref("www.balancestudios.ie"), "https://www.balancestudios.ie/", "www. addresses open over https")
assert.equal(links("javascript:alert(1) and data:text/html,hi").length, 0)
assert.equal(links("[Click](javascript:alert(1))").length, 0, "a markdown link must be http(s)")

// --- Punctuation around an address -----------------------------------------------------------
{
  const [link] = links("See www.balancestudios.ie/book, then reply.")
  assert.ok(link && link.kind === "link")
  assert.equal(link.text, "www.balancestudios.ie/book")
  assert.equal(link.href, "https://www.balancestudios.ie/book")
}
{
  const found = links("Two: https://a.ie/x and http://b.com/y.")
  assert.equal(found.length, 2)
  assert.equal(found[1].text, "http://b.com/y", "full stop after an address is not part of it")
}
{
  const [link] = links("(details at https://example.com/a_(b))")
  assert.ok(link && link.kind === "link")
  assert.equal(link.text, "https://example.com/a_(b)", "balanced brackets stay, the closing one of the sentence goes")
}

// --- [label](address) ------------------------------------------------------------------------
{
  const [link] = links("Click [Book now](https://balancestudios.ie/book?x=1) please")
  assert.ok(link && link.kind === "link")
  assert.equal(link.label, "Book now")
  assert.equal(link.href, "https://balancestudios.ie/book?x=1")
}

// --- One-line previews -----------------------------------------------------------------------
assert.equal(
  shortenLinksInText("Set up your account: https://www.thecurrent.app/reformed/account/setup?token=abc123def456ghi789 thanks"),
  "Set up your account: Account set-up link thanks"
)
assert.equal(shortenLinksInText("Plain text"), "Plain text")

console.log("linkify logic: all checks passed")
