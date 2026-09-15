import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const root = process.cwd()
const bootstrap = readFileSync(join(root, "src/lib/studio-app-bootstrap.ts"), "utf8")
const mobileTypes = readFileSync(join(root, "mobile/src/types/mobile.ts"), "utf8")
const mobileProfile = readFileSync(join(root, "mobile/app/(app)/profile.tsx"), "utf8")
const webAccountPage = readFileSync(join(root, "src/app/(booking)/[subdomain]/account/page.tsx"), "utf8")
const mobileAccountRoute = readFileSync(join(root, "src/app/api/mobile/account/route.ts"), "utf8")
const webAccountRoute = readFileSync(join(root, "src/app/api/booking/[subdomain]/account/route.ts"), "utf8")
const deletionService = readFileSync(join(root, "src/lib/client-account-deletion.ts"), "utf8")
const swiftBootstrap = readFileSync(
  join(root, "ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/StudioAppBootstrap.swift"),
  "utf8",
)
const swiftProfile = readFileSync(
  join(root, "ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/NativeLiveRootScreens.swift"),
  "utf8",
)
const swiftFeatureClient = readFileSync(
  join(root, "ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/NativeFeatureClient.swift"),
  "utf8",
)
const swiftTests = readFileSync(
  join(root, "ios-swift/CurrentNativeFoundation/Tests/CurrentNativeFoundationTests/FeatureAvailabilityTests.swift"),
  "utf8",
)

assert.match(
  bootstrap,
  /accountDeletionUrl: `\$\{bookingBase\}\/account\?source=mobile&intent=deletion-request`/,
  "shared studio app bootstrap should expose a mobile account-deletion handoff URL",
)

assert.match(
  mobileTypes,
  /accountDeletionUrl\?: string \| null/,
  "React Native bootstrap link type should accept accountDeletionUrl",
)

assert.match(mobileProfile, /mobileApi\.deleteAccount\(token\)/, "React Native should delete the signed-in account directly")
assert.match(mobileProfile, /Delete (your )?account( permanently)?\?/, "React Native should confirm destructive deletion")
assert.doesNotMatch(mobileProfile, /handleAccountDeletionRequest|openingDeletionRequest/, "React Native must not hand deletion off to email or a website")

for (const field of ["supportEmail", "supportUrl", "privacyPolicyUrl", "termsUrl"]) {
  assert.match(
    mobileProfile,
    new RegExp(`app\\?\\.${field}`),
    `React Native profile should surface ${field} from bootstrap app metadata`,
  )
}

assert.match(
  mobileProfile,
  /Text style=\{styles\.sectionTitle\}>Help & policies<\/Text>/,
  "React Native profile should render a help and policies section",
)

assert.match(
  webAccountPage,
  /searchParams\.get\("source"\)[\s\S]*searchParams\.get\("intent"\)/,
  "web account page should read the mobile deletion handoff query parameters",
)

assert.match(
  webAccountPage,
  /requestSource === "mobile" && accountIntent === "deletion-request"/,
  "web account page should only show the deletion panel for the mobile deletion-request handoff",
)

assert.match(
  webAccountPage,
  /fetch\(`\/api\/booking\/\$\{subdomain\}\/account`[\s\S]*method: "DELETE"/,
  "web account page should delete the signed-in account directly",
)

assert.doesNotMatch(webAccountPage, /ACCOUNT_DELETION_SUPPORT_EMAIL|accountDeletionMailto/, "web deletion must not require email support")
assert.match(mobileAccountRoute, /deleteClientAccount/, "mobile deletion route should use the shared deletion service")
assert.match(webAccountRoute, /deleteClientAccount/, "web deletion route should use the shared deletion service")
assert.match(deletionService, /isActive: false/, "deletion should revoke account access")
assert.match(deletionService, /password: null/, "deletion should remove the password credential")
assert.match(deletionService, /marketingEmailOptIn: false[\s\S]*marketingSmsOptIn: false/, "deletion should withdraw marketing consent")
assert.match(deletionService, /mobilePushDevice\.deleteMany/, "deletion should remove mobile push devices")
assert.match(deletionService, /storedPaymentMandate\.updateMany[\s\S]*status: "REVOKED"/, "deletion should revoke stored-payment authority")

assert.match(
  swiftBootstrap,
  /public let accountDeletionUrl: String\?/,
  "Swift AppLinks should decode accountDeletionUrl as an optional field",
)

assert.match(
  swiftProfile,
  /profile\.delete-account[\s\S]*Delete account permanently\?/,
  "Swift live profile should expose direct account deletion with confirmation",
)
assert.doesNotMatch(swiftProfile, /web-account-deletion/, "Swift profile must not hand account deletion off to a website")
assert.match(swiftFeatureClient, /\/api\/mobile\/account[\s\S]*method: "DELETE"/, "Swift client should call the direct mobile deletion endpoint")

assert.match(
  swiftTests,
  /testAppLinksDecodeLegacyPayloadWithOptionalDeletionUrl[\s\S]*XCTAssertNil\(links\.accountDeletionUrl\)/,
  "Swift tests should keep AppLinks backwards-compatible when accountDeletionUrl is absent",
)

console.log("mobile compliance link checks passed")
