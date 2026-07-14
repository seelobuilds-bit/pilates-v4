import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import {
  requiresRyftPaymentMethodStorage,
  resolveRyftStoredCredentialPaymentType,
} from "../../src/lib/ryft-checkout-consent"
import { assertRyftStoredCredentialContext } from "../../src/lib/ryft-payment-safety"

const root = process.cwd()
const read = (relativePath: string) => fs.readFileSync(path.join(root, relativePath), "utf8")

assert.equal(requiresRyftPaymentMethodStorage({ bookingType: "recurring" }), true)
assert.equal(requiresRyftPaymentMethodStorage({ bookingType: "pack", autoRenew: true }), true)
assert.equal(requiresRyftPaymentMethodStorage({ bookingType: "pack", autoRenew: false }), false)
assert.equal(requiresRyftPaymentMethodStorage({ bookingType: "single" }), false)
assert.equal(resolveRyftStoredCredentialPaymentType({ bookingType: "recurring" }), "Recurring")
assert.equal(resolveRyftStoredCredentialPaymentType({ bookingType: "pack", autoRenew: true }), "Unscheduled")
assert.equal(resolveRyftStoredCredentialPaymentType({ bookingType: "pack", autoRenew: false }), null)

assert.doesNotThrow(() =>
  assertRyftStoredCredentialContext("Standard", {
    kind: "one_time",
    savedCredentialUsage: "UNSCHEDULED",
  })
)
assert.throws(
  () =>
    assertRyftStoredCredentialContext("Standard", {
      kind: "one_time",
      storedCredentialUsage: "UNSCHEDULED",
      consentSource: "optional_standard_save_card",
      requiresStoredCredential: true,
    }),
  /cannot establish merchant-initiated charging authority/
)
assert.throws(
  () =>
    assertRyftStoredCredentialContext("Standard", {
      kind: "one_time",
      savedCredentialUsage: "RECURRING",
    }),
  /only existing unscheduled charging authority/
)
assert.doesNotThrow(() =>
  assertRyftStoredCredentialContext("Recurring", {
    kind: "membership",
    storedCredentialUsage: "RECURRING",
    consentSource: "membership_checkout",
    requiresStoredCredential: true,
  })
)
assert.doesNotThrow(() =>
  assertRyftStoredCredentialContext("Unscheduled", {
    kind: "auto_renew_pack",
    storedCredentialUsage: "UNSCHEDULED",
    consentSource: "pack_auto_renew_checkout",
    requiresStoredCredential: true,
  })
)
assert.throws(
  () =>
    assertRyftStoredCredentialContext("Recurring", {
      kind: "membership",
      storedCredentialUsage: "UNSCHEDULED",
      consentSource: "membership_checkout",
      requiresStoredCredential: true,
    }),
  /require explicit recurring storage consent/
)
assert.throws(
  () =>
    assertRyftStoredCredentialContext("Unscheduled", {
      kind: "auto_renew_pack",
      storedCredentialUsage: "UNSCHEDULED",
      requiresStoredCredential: true,
    }),
  /consent evidence is required/
)

const contract = read("src/components/payments/provider-checkout-contract.ts")
assert.match(contract, /paymentType: RyftControllerPaymentType/)
assert.match(contract, /paymentType: requiredRyftPaymentType\(record\)/)
assert.match(contract, /paymentType !== "Standard"[\s\S]*paymentType !== "Recurring"[\s\S]*paymentType !== "Unscheduled"/)

const checkout = read("src/components/payments/provider-payment-checkout.tsx")
assert.match(checkout, /const paymentType = session\.paymentType/)
assert.match(checkout, /const storageConsentRequired = paymentType !== "Standard"/)
assert.match(checkout, /Required card-on-file consent/)
assert.match(checkout, /type="checkbox"[\s\S]*?required[\s\S]*?checked=\{storageConsentAccepted\}/)
assert.match(checkout, /if \(requirePaymentMethodStorage && !storageConsentAccepted\)/)
assert.match(checkout, /beforePaymentAttempt=\{handleBeforePaymentAttempt\}/)
assert.match(checkout, /paymentType=\{paymentType\}/)
assert.match(checkout, /!requirePaymentMethodStorage \? \([\s\S]*?<ApplePay[\s\S]*?<GooglePay/)
assert.doesNotMatch(
  checkout,
  /onClick=\{!requirePaymentMethodStorage && chargeSavedPaymentMethod/,
  "an MIT shortcut must not repin the Payment while its original CIT form remains mounted"
)
assert.doesNotMatch(checkout, /allowPaymentMethodStorage/)
assert.doesNotMatch(checkout, /ryftPaymentType/)
assert.doesNotMatch(checkout, /allowStorage/)
assert.doesNotMatch(checkout, /customerPaymentMethods/)
assert.doesNotMatch(checkout, /defaultCheckboxState/)

for (const page of [
  "src/app/(booking)/[subdomain]/book/page.tsx",
  "src/app/(booking)/[subdomain]/embed/page.tsx",
  "src/app/(booking)/[subdomain]/account/page.tsx",
  "src/app/(booking)/[subdomain]/vault/[slug]/page.tsx",
  "src/app/(booking)/[subdomain]/store/cart/page.tsx",
]) {
  const source = read(page)
  assert.doesNotMatch(source, /allowPaymentMethodStorage/)
  assert.doesNotMatch(source, /ryftPaymentType/)
  assert.doesNotMatch(source, /requirePaymentMethodStorage=/)
}

const booking = read("src/app/api/booking/[subdomain]/create-payment-intent/route.ts")
assert.match(
  booking,
  /verifyClientTokenFromRequest[\s\S]*!decodedClient[\s\S]*isActive: true[\s\S]*const canUseStoredPaymentMethod = true/,
  "saved methods may only be considered after an active authenticated client is resolved"
)
assert.match(booking, /storedCredentialUsage:[\s\S]*bookingType === "pack" && autoRenew \? "UNSCHEDULED" : undefined/)
assert.match(
  booking,
  /savedCredentialUsage:[\s\S]{0,220}bookingType === "pack" && autoRenew[\s\S]{0,120}canUseStoredPaymentMethod[\s\S]{0,80}"UNSCHEDULED"/,
  "a one-time authenticated checkout may consume only existing unscheduled authority"
)
assert.match(booking, /paymentType:[\s\S]*bookingType === "pack" && autoRenew \? "Unscheduled" : "Standard"/)

const credits = read("src/app/api/booking/[subdomain]/create-credit-purchase-intent/route.ts")
assert.match(credits, /bookingType === "recurring"[\s\S]*\? "RECURRING"[\s\S]*bookingType === "pack" && autoRenew[\s\S]*\? "UNSCHEDULED"/)
assert.match(credits, /savedCredentialUsage:[\s\S]*bookingType === "recurring" \|\| \(bookingType === "pack" && autoRenew\)[\s\S]*\? undefined[\s\S]*: "UNSCHEDULED"/)
assert.match(credits, /paymentType:[\s\S]*bookingType === "recurring"[\s\S]*\? "Recurring"[\s\S]*bookingType === "pack" && autoRenew[\s\S]*\? "Unscheduled"[\s\S]*: "Standard"/)

const vault = read("src/app/api/booking/[subdomain]/vault/courses/[courseId]/payment-session/route.ts")
assert.match(vault, /storedCredentialUsage:[\s\S]*course\.pricingType === "SUBSCRIPTION" \? "RECURRING" : undefined/)
assert.match(vault, /consentSource:[\s\S]*"vault_course_subscription_checkout"/)
assert.match(vault, /paymentType: course\.pricingType === "SUBSCRIPTION" \? "Recurring" : "Standard"/)
assert.match(vault, /paymentType: checkout\.paymentType/)

const service = read("src/lib/ryft-payment-service.ts")
assert.match(service, /if \(!usage \|\| input\.context\.requiresStoredCredential !== true\) return null/)
assert.match(service, /input\.session\.paymentType !== expectedPaymentType/)
assert.match(service, /usage: checkoutContext\.savedCredentialUsage \|\| null/)
assert.match(service, /context\.savedCredentialUsage !== "UNSCHEDULED"/)

console.log("ryft required storage consent logic passed")
