import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"

const repoRoot = process.cwd()

function readSource(file: string) {
  const absolutePath = path.join(repoRoot, file)
  assert.equal(existsSync(absolutePath), true, `Expected ${file} to exist`)
  return readFileSync(absolutePath, "utf8")
}

const studioChargeRoute = readSource("src/app/api/studio/stripe/charge/route.ts")
const mobilePaymentsRoute = readSource("src/app/api/mobile/payments/route.ts")
const clientStorePurchaseRoute = readSource("src/app/api/studio/clients/[clientId]/store-purchases/route.ts")
const studioPaymentsPage = readSource("src/app/(dashboard)/studio/payments/page.tsx")

assert.match(
  studioChargeRoute,
  /origin:\s*"TAP_TO_PAY"[\s\S]*collectionMethod:\s*"TAP_TO_PAY"[\s\S]*cardPresent:\s*false/,
  "Dashboard in-person collection placeholders should not be marked card-present until a real SDK collection succeeds"
)

assert.match(
  mobilePaymentsRoute,
  /route\.purpose === "CARD_PRESENT"[\s\S]*available\.has\("TERMINAL"\)/,
  "Mobile Tap to Pay must require an exact card-present route with a verified terminal capability"
)
assert.match(
  mobilePaymentsRoute,
  /CARD_PRESENT_PRESENTATION_UNAVAILABLE/,
  "Mobile Tap to Pay must fail closed until a real provider terminal presentation exists"
)
assert.doesNotMatch(
  mobilePaymentsRoute,
  /origin:\s*"TAP_TO_PAY"[\s\S]*collectionMethod:\s*"TAP_TO_PAY"[\s\S]*cardPresent:\s*false/,
  "Mobile must not create a fake payment record for an uncollected card-present charge"
)

assert.doesNotMatch(
  clientStorePurchaseRoute,
  /cardPresent:\s*collectionMethod\s*===\s*"TAP_TO_PAY"/,
  "Client store in-store collection placeholders should not infer true card-present collection from the requested method"
)
assert.match(
  clientStorePurchaseRoute,
  /collectionMethod,[\s\S]*cardPresent:\s*false/,
  "Client store in-store collection placeholders should remain non-card-present until provider reconciliation exists"
)

assert.doesNotMatch(
  studioPaymentsPage,
  /Start tap to pay|Tap to pay started|Instructor tap-to-pay|Tap to pay in person/,
  "Dashboard copy should avoid presenting placeholder records as true native Tap to Pay"
)
assert.doesNotMatch(
  `${studioChargeRoute}\n${mobilePaymentsRoute}`,
  /In-person tap to pay/,
  "Pending placeholder payment descriptions should avoid claiming true Tap to Pay collection"
)

console.log("Tap-to-pay placeholder logic passed")
