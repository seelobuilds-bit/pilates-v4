import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  deriveRyftAccountState,
  getRyftAccountCountry,
  getRyftBusinessName,
  isValidRyftAccountId,
} from "../../src/lib/ryft-account-state"

const active = {
  id: "ac_3fe8398f-8cdb-43a3-9be2-806c4f84c327",
  entityType: "Business",
  business: { name: "Flow Pilates Ltd", registeredAddress: { country: "gb" } },
  verification: { status: "Verified" },
  capabilities: {
    visaPayments: { status: "Enabled", requested: true },
    mastercardPayments: { status: "Enabled", requested: true },
  },
}

assert.deepEqual(deriveRyftAccountState(active, { hasValidPayoutMethod: true }), {
  status: "ACTIVE",
  chargesEnabled: true,
  payoutsEnabled: true,
  detailsSubmitted: true,
  onboardingComplete: true,
  capabilities: active.capabilities,
  verificationStatus: "Verified",
})
assert.equal(getRyftBusinessName(active), "Flow Pilates Ltd")
assert.equal(getRyftAccountCountry(active), "GB")

const required = deriveRyftAccountState({
  id: active.id,
  verification: { status: "Required" },
  capabilities: { visaPayments: { status: "Pending" } },
})
assert.equal(required.status, "ACTION_REQUIRED")
assert.equal(required.detailsSubmitted, false)

const restricted = deriveRyftAccountState({
  id: active.id,
  entityType: "Business",
  verification: { status: "Verified" },
  capabilities: { visaPayments: { status: "Disabled" } },
})
assert.equal(restricted.status, "RESTRICTED")
assert.equal(restricted.chargesEnabled, false)

const noBank = deriveRyftAccountState(active)
assert.equal(noBank.status, "ACTIVE")
assert.equal(noBank.payoutsEnabled, false)
assert.equal(noBank.onboardingComplete, false)

const inPersonOnly = deriveRyftAccountState({
  id: active.id,
  entityType: "Business",
  verification: { status: "Verified" },
  capabilities: { inPersonPayments: { status: "Enabled" } },
})
assert.equal(inPersonOnly.chargesEnabled, false)
assert.equal(inPersonOnly.status, "RESTRICTED")

assert.equal(deriveRyftAccountState(active, { disabled: true }).status, "DISABLED")
assert.equal(isValidRyftAccountId(active.id), true)
assert.equal(isValidRyftAccountId("pending_123"), false)

const accountService = readFileSync(
  join(process.cwd(), "src/lib/ryft-account-service.ts"),
  "utf8"
)
assert.match(
  accountService,
  /currencyChanged[\s\S]*payoutsEnabled: false, onboardingComplete: false/,
  "changing a financial currency boundary must disable charging until payout-method revalidation"
)
assert.match(
  accountService,
  /locationId,[\s\S]*currency,[\s\S]*disabledAt: null[\s\S]*This location and currency already have a Ryft account/,
  "ambiguous duplicate location/currency routing assignments must be rejected"
)

console.log("ryft account state logic passed")
