import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

function read(relativePath: string) {
  return readFileSync(join(process.cwd(), relativePath), "utf8")
}

function componentInvocation(source: string, componentName: string) {
  const start = source.indexOf(`<${componentName}`)
  assert.ok(start >= 0, `${componentName} invocation should exist`)
  const end = source.indexOf("/>", start)
  assert.ok(end > start, `${componentName} invocation should be self-closing`)
  return source.slice(start, end + 2)
}

function functionBody(source: string, functionName: string, nextMarker: string) {
  const start = source.indexOf(`function ${functionName}`)
  assert.ok(start >= 0, `${functionName} should exist`)
  const end = source.indexOf(nextMarker, start)
  assert.ok(end > start, `${functionName} should end before ${nextMarker}`)
  return source.slice(start, end)
}

const selector = read("src/components/booking/booking-plan-selector.tsx")
const checkoutPanel = read("src/components/booking/booking-checkout-panel.tsx")
const bookingPage = read("src/app/(booking)/[subdomain]/book/page.tsx")
const embedPage = read("src/app/(booking)/[subdomain]/embed/page.tsx")

const pageSources = [
  ["hosted booking", bookingPage],
  ["embedded booking", embedPage],
] as const

const pageCreditProps = pageSources.map(([label, source]) => {
  const checkoutInvocation = componentInvocation(source, "BookingCheckoutPanel")
  const match = checkoutInvocation.match(
    /([A-Za-z][A-Za-z0-9]*(?:Credit|credit)[A-Za-z0-9]*)=\{[^}]*canUseAnyMembershipCredit[^}]*\}/,
  )
  assert.ok(
    match?.[1],
    `${label} should pass the exact applicable-credit decision into the shared checkout panel`,
  )

  assert.match(
    source,
    /const canUseAnyMembershipCredit\s*=\s*allSelectedCreditSlotsRequirePayment\s*&&\s*!futureMembershipCreditSelection\.requiresSeparateBooking\s*&&\s*\(selectedLocationCredits > 0 \|\| Boolean\(selectedFutureMembershipPlan\)\)/,
    `${label} should only advertise selected-location credits or one safe future membership period`,
  )
  assert.match(
    source,
    /currentCredits: number[\s\S]*if \(input\.currentCredits > 0\)[\s\S]*currentCredits: selectedLocationCredits/,
    `${label} should only offer a future membership credit after current credits are exhausted`,
  )

  const priceFunction = functionBody(
    source,
    "calculateCheckoutPriceFor",
    "function calculatePrice",
  )
  assert.match(
    priceFunction,
    /const shouldApplySingleCredits\s*=\s*mode === "single"\s*&&\s*\(bookingType === "single"\s*\?\s*effectiveUseCredit\s*:\s*canUseAnyMembershipCredit\s*\)/,
    `${label} should preview safe future credits for a multi-class schedule before Single is selected`,
  )
  assert.doesNotMatch(
    priceFunction.slice(
      priceFunction.indexOf("const shouldApplySingleCredits"),
      priceFunction.indexOf("if (mode === \"single\"")
    ),
    /selectedScheduleSlots\.length === 0/,
    `${label} must not hide a safe future-credit price preview merely because several schedule classes are selected`,
  )

  return match[1]
})

assert.equal(
  pageCreditProps[0],
  pageCreditProps[1],
  "hosted and embedded booking should use the same shared credit-availability prop",
)

const creditAvailabilityProp = pageCreditProps[0]
assert.ok(creditAvailabilityProp, "credit availability prop should be resolved")

const selectorInvocation = componentInvocation(checkoutPanel, "BookingPlanSelector")
assert.ok(
  selectorInvocation.includes(`${creditAvailabilityProp}={${creditAvailabilityProp}}`),
  "the checkout panel should forward applicable-credit availability unchanged to the plan selector",
)

assert.match(
  selector,
  /"Use Credits"/,
  "the single-booking choice should clearly say Use Credits when applicable credits are available",
)

const singleHeadlineStart = selector.indexOf("const singleHeadline")
const singleDescriptionStart = selector.indexOf("const singleDescription", singleHeadlineStart)
assert.ok(
  singleHeadlineStart >= 0 && singleDescriptionStart > singleHeadlineStart,
  "single-booking headline calculation should exist",
)
const singleHeadline = selector.slice(singleHeadlineStart, singleDescriptionStart)
const creditGuardedOutsideHeadline = new RegExp(
  `const\\s+[A-Za-z0-9]*UseCredits[A-Za-z0-9]*\\s*=\\s*!creditsOnly\\s*&&\\s*${creditAvailabilityProp}`,
).test(selector)
assert.ok(
  (singleHeadline.indexOf("creditsOnly") >= 0 &&
    singleHeadline.indexOf("creditsOnly") < singleHeadline.indexOf('"Use Credits"')) ||
    creditGuardedOutsideHeadline,
  "buy-credits checkout must keep its Single Credit purchase copy instead of being relabelled Use Credits",
)

assert.ok(
  selector.split(creditAvailabilityProp).length - 1 >= 2,
  "the plan selector should declare and use the forwarded credit-availability prop",
)

const singleChoiceStart = selector.indexOf(
  '{flow.enabledModes.includes("single") && selectedSingleOffer',
)
const recurringChoiceStart = selector.indexOf(
  '{flow.enabledModes.includes("recurring")',
  singleChoiceStart,
)
assert.ok(
  singleChoiceStart >= 0 && recurringChoiceStart > singleChoiceStart,
  "single choice block should exist before recurring choices",
)
const singleChoice = selector.slice(singleChoiceStart, recurringChoiceStart)
assert.match(
  singleChoice,
  /onChoose\(\{\s*mode: "single",\s*offerId: selectedSingleOffer\.id,?\s*\}\)/,
  "Use Credits must remain the existing single booking mode with the same selected offer",
)
assert.doesNotMatch(
  singleChoice,
  /mode:\s*"credits?"/,
  "the copy change must not introduce a separate credit booking mode",
)

console.log("Booking credit option label logic passed")
