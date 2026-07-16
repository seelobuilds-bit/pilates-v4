import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { resolveMembershipRemainingCredits } from "../../src/app/api/booking/[subdomain]/my-subscriptions/membership-credit-projection"

const now = new Date("2026-07-13T12:00:00.000Z")
const plan = {
  creditsPerInterval: 8,
  creditsUsedInInterval: 3,
  currentIntervalStart: new Date("2026-07-01T00:00:00.000Z"),
  currentIntervalEnd: new Date("2026-08-01T00:00:00.000Z"),
}

function membershipPayment(
  status: string,
  refunds: Array<{ amountMinor: number; currency: string; status: string }> = []
) {
  return {
    amount: 11_000,
    currency: "gbp",
    status,
    refunds,
  }
}

assert.equal(
  resolveMembershipRemainingCredits({
    plan,
    currentGrants: [{
      status: "ACTIVE",
      remainingCredits: 4,
      startsAt: new Date("2026-07-01T00:00:00.000Z"),
      expiresAt: new Date("2026-08-01T00:00:00.000Z"),
      payment: membershipPayment("SUCCEEDED"),
    }],
    now,
  }),
  4,
  "a linked active current-period grant should override a stale plan usage counter"
)

assert.equal(
  resolveMembershipRemainingCredits({ plan, currentGrants: [], now }),
  5,
  "legacy plans without a linked grant should retain the counter-based fallback"
)

assert.equal(
  resolveMembershipRemainingCredits({
    plan,
    currentGrants: [{
      status: "USED",
      remainingCredits: 0,
      startsAt: new Date("2026-07-01T00:00:00.000Z"),
      expiresAt: new Date("2026-08-01T00:00:00.000Z"),
      payment: membershipPayment("SUCCEEDED"),
    }],
    now,
  }),
  0,
  "a fully used current grant must not fall back and resurrect plan credits"
)

assert.equal(
  resolveMembershipRemainingCredits({
    plan,
    currentGrants: [{
      status: "ACTIVE",
      remainingCredits: 4,
      startsAt: new Date("2026-07-01T00:00:00.000Z"),
      expiresAt: new Date("2026-08-01T00:00:00.000Z"),
      payment: membershipPayment("REFUNDED"),
    }],
    now,
  }),
  0,
  "a fully refunded payment must make its linked membership grant display zero"
)

assert.equal(
  resolveMembershipRemainingCredits({
    plan,
    currentGrants: [
      {
        status: "ACTIVE",
        remainingCredits: 4,
        startsAt: new Date("2026-07-01T00:00:00.000Z"),
        expiresAt: new Date("2026-08-01T00:00:00.000Z"),
        payment: membershipPayment("REFUNDED"),
      },
      {
        status: "ACTIVE",
        remainingCredits: 3,
        startsAt: new Date("2026-07-01T00:00:00.000Z"),
        expiresAt: new Date("2026-08-01T00:00:00.000Z"),
        payment: membershipPayment("SUCCEEDED"),
      },
    ],
    now,
  }),
  3,
  "a refunded same-period attempt must not hide its valid replacement grant"
)

assert.equal(
  resolveMembershipRemainingCredits({
    plan,
    currentGrants: [{
      status: "ACTIVE",
      remainingCredits: 4,
      startsAt: new Date("2026-07-01T00:00:00.000Z"),
      expiresAt: new Date("2026-08-01T00:00:00.000Z"),
      payment: membershipPayment("PENDING"),
    }],
    now,
  }),
  0,
  "an unsettled payment must not expose membership credits"
)

assert.equal(
  resolveMembershipRemainingCredits({
    plan,
    currentGrants: [{
      status: "ACTIVE",
      remainingCredits: 4,
      startsAt: new Date("2026-07-01T00:00:00.000Z"),
      expiresAt: new Date("2026-08-01T00:00:00.000Z"),
      payment: membershipPayment("SUCCEEDED", [
        { amountMinor: 11_000, currency: "gbp", status: "PENDING" },
      ]),
    }],
    now,
  }),
  0,
  "a pending refund must not be advertised while booking correctly keeps the credit unavailable"
)

assert.equal(
  resolveMembershipRemainingCredits({
    plan,
    currentGrants: [{
      status: "ACTIVE",
      remainingCredits: 4,
      startsAt: new Date("2026-07-01T00:00:00.000Z"),
      expiresAt: new Date("2026-08-01T00:00:00.000Z"),
      payment: membershipPayment("SUCCEEDED", [
        { amountMinor: 11_000, currency: "gbp", status: "SUCCEEDED" },
      ]),
    }],
    now,
  }),
  0,
  "a succeeded full refund must hide credits even while Payment.status still lags at SUCCEEDED"
)

assert.equal(
  resolveMembershipRemainingCredits({
    plan,
    currentGrants: [{
      status: "ACTIVE",
      remainingCredits: 4,
      startsAt: new Date("2026-07-01T00:00:00.000Z"),
      expiresAt: new Date("2026-08-01T00:00:00.000Z"),
      payment: membershipPayment("PARTIALLY_REFUNDED", [
        { amountMinor: 5_000, currency: "gbp", status: "SUCCEEDED" },
      ]),
    }],
    now,
  }),
  4,
  "a succeeded partial refund must leave the remaining membership entitlement eligible"
)

assert.equal(
  resolveMembershipRemainingCredits({
    plan,
    currentGrants: [{
      status: "ACTIVE",
      remainingCredits: 4,
      startsAt: new Date("2026-07-01T00:00:00.000Z"),
      expiresAt: new Date("2026-08-01T00:00:00.000Z"),
      payment: membershipPayment("PARTIALLY_REFUNDED", [
        { amountMinor: 5_000, currency: "usd", status: "SUCCEEDED" },
      ]),
    }],
    now,
  }),
  0,
  "mismatched refund currency must fail closed instead of advertising ambiguous value"
)

assert.equal(
  resolveMembershipRemainingCredits({
    plan,
    currentGrants: [{
      status: "ACTIVE",
      remainingCredits: 4,
      startsAt: new Date("2026-07-01T00:00:00.000Z"),
      expiresAt: new Date("2026-08-01T00:00:00.000Z"),
      payment: null,
    }],
    now,
  }),
  4,
  "a legacy linked grant without a payment relation should remain authoritative"
)

assert.equal(
  resolveMembershipRemainingCredits({
    plan,
    currentGrants: [{
      status: "ACTIVE",
      remainingCredits: 2,
      startsAt: new Date("2026-06-01T00:00:00.000Z"),
      expiresAt: new Date("2026-07-01T00:00:00.000Z"),
      payment: membershipPayment("SUCCEEDED"),
    }],
    now,
  }),
  5,
  "an older linked grant outside the current interval should use the legacy fallback"
)

const root = process.cwd()
const routeSource = readFileSync(
  join(root, "src/app/api/booking/[subdomain]/my-subscriptions/route.ts"),
  "utf8"
)
const accountSource = readFileSync(
  join(root, "src/app/(booking)/[subdomain]/account/page.tsx"),
  "utf8"
)
const mobilePlansSource = readFileSync(
  join(root, "src/app/api/mobile/client-plans/route.ts"),
  "utf8"
)

assert.match(
  routeSource,
  /clientBookingPlanId: plan\.id[\s\S]*kind: "MEMBERSHIP"/,
  "membership projection should only read grants linked to the displayed plan"
)
assert.match(
  routeSource,
  /resolveMembershipRemainingCredits\([\s\S]*currentGrants: currentMembershipGrants/,
  "the subscriptions API should project membership balance through the grant-aware resolver"
)
assert.match(
  routeSource,
  /payment:\s*\{[\s\S]*amount: true[\s\S]*currency: true[\s\S]*refunds:\s*\{[\s\S]*SUCCEEDED[\s\S]*REQUESTING[\s\S]*PENDING[\s\S]*REQUIRES_ACTION[\s\S]*amountMinor: true[\s\S]*currency: true/,
  "the subscriptions API should load payment totals plus succeeded and in-flight refund evidence"
)
assert.match(
  routeSource,
  /wasPlanRevokedForFullRefund[\s\S]*existingBookingPlan[\s\S]*continue[\s\S]*clientBookingPlan\.upsert/,
  "legacy Stripe sync must not reactivate a plan stopped by a fully refunded purchase"
)
assert.match(
  accountSource,
  /plan\.remainingCredits \?\? Math\.max\(0, plan\.creditsPerInterval - \(plan\.creditsUsedInInterval \|\| 0\)\)/,
  "the account card should prefer the API's grant-backed remaining count with a legacy UI fallback"
)
assert.match(
  accountSource,
  /client\.creditSnapshot\.totalUsableCredits/,
  "the aggregate account credit card should use the canonical usable-credit snapshot"
)
assert.match(
  mobilePlansSource,
  /creditGrants:[\s\S]*payment:\s*\{[\s\S]*amount: true[\s\S]*currency: true[\s\S]*refunds:\s*\{[\s\S]*SUCCEEDED[\s\S]*REQUESTING[\s\S]*PENDING[\s\S]*REQUIRES_ACTION[\s\S]*amountMinor: true[\s\S]*currency: true/,
  "the mobile plan API must load the same full-refund-lag evidence as web"
)
assert.match(
  mobilePlansSource,
  /remainingCredits:[\s\S]*resolveMembershipRemainingCredits\([\s\S]*currentGrants: creditGrants/,
  "the mobile plan API must expose the same authoritative membership balance as web"
)

console.log("Membership credit display logic passed")
