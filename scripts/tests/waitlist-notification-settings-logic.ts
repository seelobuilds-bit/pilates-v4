import assert from "node:assert/strict"
import { canReachWaitlistClient } from "../../src/lib/waitlist"

function run() {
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

  console.log("waitlist notification setting checks passed")
}

run()
