import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { CLASS_CANCELLED_BY_STUDIO_MARKER } from "../../src/lib/class-capacity"
import { canAnnounceOpenSpot, canReachWaitlistClient, countActiveWaitlistHolds } from "../../src/lib/waitlist"

async function run() {
  assert.equal(
    canReachWaitlistClient(null, { email: "client@example.com", phone: null }),
    true,
    "email is the default reachable waitlist channel",
  )

  assert.equal(
    canReachWaitlistClient({ waitlistEmailEnabled: false }, { email: "client@example.com", phone: null }),
    false,
    "disabling email removes email-only waitlist reachability",
  )

  assert.equal(
    canReachWaitlistClient(
      { waitlistEmailEnabled: false, waitlistSmsEnabled: true },
      { email: "", phone: "+15555550123" },
    ),
    true,
    "SMS-enabled studios can reach clients with a phone number",
  )

  assert.equal(
    canReachWaitlistClient(
      { waitlistEmailEnabled: false, waitlistSmsEnabled: true },
      { email: "", phone: "   " },
    ),
    false,
    "SMS reachability requires a non-empty phone number",
  )

  assert.equal(
    canReachWaitlistClient(
      { waitlistEmailEnabled: false, waitlistSmsEnabled: false, waitlistChatEnabled: true },
      { email: "", phone: null },
    ),
    true,
    "internal chat can keep a waitlist client reachable without email or SMS",
  )

  assert.equal(
    canReachWaitlistClient(
      { waitlistEmailEnabled: true, waitlistSmsEnabled: false, waitlistChatEnabled: false },
      { email: "   ", phone: "+15555550123" },
    ),
    false,
    "disabled SMS is ignored even when a phone number exists",
  )

  assert.equal(
    await countActiveWaitlistHolds({} as never, "class_123"),
    0,
    "waitlist notifications no longer reserve exclusive claim holds",
  )

  const now = new Date("2026-09-29T12:00:00Z")
  assert.equal(
    canAnnounceOpenSpot({ startTime: new Date("2026-09-29T18:00:00Z"), notes: null }, now),
    true,
    "a spot in a class still to come is announced",
  )
  assert.equal(
    canAnnounceOpenSpot({ startTime: new Date("2026-08-12T18:00:00Z"), notes: null }, now),
    false,
    "a spot in a class that has already happened is never announced",
  )
  assert.equal(
    canAnnounceOpenSpot({ startTime: now, notes: null }, now),
    false,
    "a class starting right now is too late to announce",
  )
  assert.equal(
    canAnnounceOpenSpot({ startTime: new Date("2026-09-30T09:00:00Z"), notes: `${CLASS_CANCELLED_BY_STUDIO_MARKER}: teacher unwell` }, now),
    false,
    "a class the studio cancelled is never announced",
  )
  assert.match(
    readFileSync(join(process.cwd(), "src/lib/waitlist.ts"), "utf8"),
    /availability\.spotsLeft <= 0 \|\| !canAnnounceOpenSpot\(availability, now\)/,
    "every route that announces a spot goes through the start-time check",
  )
  assert.match(
    readFileSync(join(process.cwd(), "src/app/api/booking/[subdomain]/waitlist/route.ts"), "utf8"),
    /status: \{ in: \["WAITING", "NOTIFIED"\] \},\s+classSession: \{ startTime: \{ gt: new Date\(\) \} \},/,
    "opening the account page only re-checks waitlists for classes still to come",
  )

  console.log("waitlist notification setting checks passed")
}

void run()
