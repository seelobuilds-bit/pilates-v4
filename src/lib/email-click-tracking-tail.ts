// Email click tracking (Resend, on since 21 Sep 2026) sends each link through
// links.notify.thecurrent.app/CL0/<link>/1/<email id>/<signature>=<n>. Now and then a click arrives
// with that tracking tail still stuck on the end of our own address, e.g.
//   /reformed/book/1/010201a24116da6a-f0fdc036-dc42-462d-89fb-6b997f3ddf4a-000000/PrdIUHQT1H…=452
// which is a "page not found" (seen live 3-7 Dec on reminder and receipt links). These rules send
// such a click on to the address the email meant, so the member lands where they should.
//
// The tail is matched exactly (a "1" segment, the email provider's message id, a signature ending in
// "=<number>"), so no real page of ours can be caught by it.

// The provider's message id: 16 hex characters (region + send time), a UUID, and a 6-digit counter.
export const EMAIL_TRACKING_MESSAGE_ID = "0[0-9a-f]{15}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-[0-9]{6}"
// The link signature: URL-safe base64, padding, then "=<number>".
export const EMAIL_TRACKING_SIGNATURE = "[A-Za-z0-9_-]{16,}=+[0-9]+"

export function emailClickTrackingTailRedirects() {
  const tail = `/1/:trackingMessageId(${EMAIL_TRACKING_MESSAGE_ID})/:trackingSignature(${EMAIL_TRACKING_SIGNATURE})`
  return [
    // A link to a page: drop the tail, keep the page (and any query string, which Next carries over).
    { source: `/:path+${tail}`, destination: "/:path+", permanent: false },
    // A link to the home page.
    { source: tail, destination: "/", permanent: false },
  ]
}
