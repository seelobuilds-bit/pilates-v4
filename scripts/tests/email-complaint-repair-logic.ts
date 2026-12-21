import assert from "node:assert/strict"
import {
  repairAfterComplaint,
  type ComplaintRepairDeps,
  type ComplaintRepairEvent,
  type StoredEmail,
  type Suppression,
} from "../../src/lib/email-complaint-repair"

// A junk click must never cut a member off from password resets and booking emails.

function fakeDeps(input: { suppression?: Suppression | null; offer?: boolean; email?: StoredEmail | null; removeOk?: boolean }) {
  const calls = { offersOff: [] as string[], removed: [] as string[], resent: [] as string[], looked: [] as string[] }
  const deps: ComplaintRepairDeps = {
    async findSuppression(address) {
      calls.looked.push(address)
      return input.suppression === undefined ? null : input.suppression
    },
    async removeSuppression(id) {
      calls.removed.push(id)
      return input.removeOk ?? true
    },
    async switchOffOffers(address) {
      calls.offersOff.push(address)
      return 1
    },
    async isOfferEmail() {
      return input.offer ?? false
    },
    async loadEmail() {
      return input.email === undefined
        ? { from: "Reformed <hello@notify.thecurrent.app>", to: ["member@example.com"], subject: "Reset your password", html: "<p>Reset</p>", text: "Reset", replyTo: null }
        : input.email
    },
    async sendAgain(_email, originalEmailId) {
      calls.resent.push(originalEmailId)
      return true
    },
  }
  return { deps, calls }
}

const complaint: Suppression = { id: "sup_1", email: "Member@Example.com", origin: "complaint" }
const bounce: Suppression = { id: "sup_2", email: "member@example.com", origin: "bounce" }

function event(type: string, tags: Record<string, string> = {}): ComplaintRepairEvent {
  return { type, emailId: "em_1", recipients: [" Member@Example.com "], tags }
}

async function main() {
  // 1. A password reset dropped because of an old junk click: offers off, block lifted, sent again once.
  {
    const { deps, calls } = fakeDeps({ suppression: complaint })
    const result = await repairAfterComplaint(event("email.suppressed"), deps)
    assert.deepEqual(result, [{ address: "member@example.com", action: "unblocked_and_resent" }])
    assert.deepEqual(calls.offersOff, ["member@example.com"])
    assert.deepEqual(calls.removed, ["sup_1"])
    assert.deepEqual(calls.resent, ["em_1"])
  }

  // 2. A dropped offer (campaign tag) is not sent again, but the block still comes off.
  {
    const { deps, calls } = fakeDeps({ suppression: complaint })
    const result = await repairAfterComplaint(event("email.suppressed", { kind: "campaign" }), deps)
    assert.equal(result[0].action, "unblocked")
    assert.deepEqual(calls.removed, ["sup_1"])
    assert.deepEqual(calls.resent, [])
  }

  // 3. A dropped offer automation (e.g. "Want cheaper classes?") is not sent again.
  {
    const { deps, calls } = fakeDeps({ suppression: complaint, offer: true })
    const result = await repairAfterComplaint(event("email.suppressed"), deps)
    assert.equal(result[0].action, "unblocked")
    assert.deepEqual(calls.resent, [])
  }

  // 4. An email we already sent again is never sent a third time.
  {
    const { deps, calls } = fakeDeps({ suppression: complaint })
    const result = await repairAfterComplaint(event("email.suppressed", { repair: "1" }), deps)
    assert.equal(result[0].action, "unblocked")
    assert.deepEqual(calls.resent, [])
  }

  // 5. A bounce (address doesn't exist) stays blocked: nothing removed, nothing sent, offers untouched.
  {
    const { deps, calls } = fakeDeps({ suppression: bounce })
    const result = await repairAfterComplaint(event("email.suppressed"), deps)
    assert.equal(result[0].action, "left_blocked_bounce")
    assert.deepEqual(calls.removed, [])
    assert.deepEqual(calls.resent, [])
    assert.deepEqual(calls.offersOff, [])
  }

  // 6. The junk click itself: offers off at once; block lifted if the provider already added it.
  {
    const { deps, calls } = fakeDeps({ suppression: complaint })
    const result = await repairAfterComplaint(event("email.complained"), deps)
    assert.equal(result[0].action, "unblocked")
    assert.deepEqual(calls.offersOff, ["member@example.com"])
    assert.deepEqual(calls.removed, ["sup_1"])
    assert.deepEqual(calls.resent, [])
  }
  {
    const { deps, calls } = fakeDeps({ suppression: null })
    const result = await repairAfterComplaint(event("email.complained"), deps)
    assert.equal(result[0].action, "offers_off")
    assert.deepEqual(calls.removed, [])
  }

  // 7. If the block can't be removed, nothing is sent again (it would only be dropped).
  {
    const { deps, calls } = fakeDeps({ suppression: complaint, removeOk: false })
    const result = await repairAfterComplaint(event("email.suppressed"), deps)
    assert.equal(result[0].action, "none")
    assert.deepEqual(calls.resent, [])
  }

  // 8. Other events never touch anything.
  {
    const { deps, calls } = fakeDeps({ suppression: complaint })
    assert.deepEqual(await repairAfterComplaint(event("email.delivered"), deps), [])
    assert.deepEqual(calls.looked, [])
  }

  // 9. A stored email we can't read back is not sent half-empty.
  {
    const { deps, calls } = fakeDeps({ suppression: complaint, email: null })
    const result = await repairAfterComplaint(event("email.suppressed"), deps)
    assert.equal(result[0].action, "unblocked")
    assert.deepEqual(calls.resent, [])
  }

  console.log("email complaint repair logic: 10 checks passed")
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
