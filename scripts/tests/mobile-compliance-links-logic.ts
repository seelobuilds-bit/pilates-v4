import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const root = process.cwd()
const bootstrap = readFileSync(join(root, "src/lib/studio-app-bootstrap.ts"), "utf8")
const mobileTypes = readFileSync(join(root, "mobile/src/types/mobile.ts"), "utf8")
const mobileProfile = readFileSync(join(root, "mobile/app/(app)/profile.tsx"), "utf8")
const webAccountPage = readFileSync(join(root, "src/app/(booking)/[subdomain]/account/page.tsx"), "utf8")
const swiftBootstrap = readFileSync(
  join(root, "ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/StudioAppBootstrap.swift"),
  "utf8",
)
const swiftProfile = readFileSync(
  join(root, "ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/NativeLiveRootScreens.swift"),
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

assert.match(
  mobileProfile,
  /bootstrap\?\.links\?\.accountDeletionUrl/,
  "React Native profile should prefer the server-provided account deletion URL",
)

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
  /Account deletion request[\s\S]*\/data-deletion/,
  "web account page should expose a clear deletion request panel with the data deletion policy",
)

assert.match(
  webAccountPage,
  /mailto:\$\{ACCOUNT_DELETION_SUPPORT_EMAIL\}/,
  "web account page should provide a prefilled mailto deletion request handoff",
)

assert.match(
  swiftBootstrap,
  /public let accountDeletionUrl: String\?/,
  "Swift AppLinks should decode accountDeletionUrl as an optional field",
)

assert.match(
  swiftProfile,
  /web-account-deletion[\s\S]*Account deletion request/,
  "Swift live profile should expose an explicit account deletion handoff",
)

assert.match(
  swiftTests,
  /testAppLinksDecodeLegacyPayloadWithOptionalDeletionUrl[\s\S]*XCTAssertNil\(links\.accountDeletionUrl\)/,
  "Swift tests should keep AppLinks backwards-compatible when accountDeletionUrl is absent",
)

console.log("mobile compliance link checks passed")
