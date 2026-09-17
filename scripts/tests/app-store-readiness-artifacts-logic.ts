import assert from "node:assert/strict"
import { existsSync, readFileSync, statSync } from "node:fs"
import path from "node:path"

const repoRoot = process.cwd()
const iosRoot = path.join(repoRoot, "ios-swift")
const releaseCatalogPath = path.join(iosRoot, "release-catalog.json")
const releaseEvidencePath = path.join(repoRoot, "docs", "swift-app-store-release-2026-08-17.md")
const privacyManifestPath = path.join(iosRoot, "CurrentNativeApp", "Resources", "PrivacyInfo.xcprivacy")
const infoPlistPath = path.join(iosRoot, "CurrentNativeApp", "Resources", "Info.plist")
const xcodeProjectPath = path.join(iosRoot, "CurrentNativeApp.xcodeproj", "project.pbxproj")
const projectSpecPath = path.join(iosRoot, "project.yml")
const generatorPath = path.join(iosRoot, "scripts", "create-studio-native-config.mjs")
const iosPreflightPath = path.join(repoRoot, "scripts", "ios-app-store-build-preflight.mjs")
const archiveScriptPath = path.join(repoRoot, "scripts", "archive-swift-app-store-release.mjs")
const uploadScriptPath = path.join(repoRoot, "scripts", "upload-app-store-build.mjs")
const appleProvisionScriptPath = path.join(repoRoot, "scripts", "apple-provision-swift-app.mjs")
const prepareReleaseScriptPath = path.join(repoRoot, "scripts", "prepare-app-store-release.mjs")
const backendPreflightPath = path.join(repoRoot, "scripts", "app-store-backend-preflight.ts")
const packageJsonPath = path.join(repoRoot, "package.json")
const supportPagePath = path.join(repoRoot, "src", "app", "support", "page.tsx")
const privacyPolicyPagePath = path.join(repoRoot, "src", "app", "privacy-policy", "page.tsx")
const termsPagePath = path.join(repoRoot, "src", "app", "terms-of-service", "page.tsx")
const dataDeletionPagePath = path.join(repoRoot, "src", "app", "data-deletion", "page.tsx")
const mobileBookRoutePath = path.join(repoRoot, "src", "app", "api", "mobile", "schedule", "book", "route.ts")
const providerConfirmationPath = path.join(repoRoot, "src", "app", "api", "mobile", "schedule", "confirm-provider-checkout", "route.ts")
const clientPlansRoutePath = path.join(repoRoot, "src", "app", "api", "mobile", "client-plans", "route.ts")
const swiftProviderTestsPath = path.join(iosRoot, "CurrentNativeFoundation", "Tests", "CurrentNativeFoundationTests", "MobileProviderCheckoutTests.swift")
const swiftPlanTestsPath = path.join(iosRoot, "CurrentNativeFoundation", "Tests", "CurrentNativeFoundationTests", "MobileClientPlanParityTests.swift")

for (const filePath of [
  releaseCatalogPath,
  releaseEvidencePath,
  privacyManifestPath,
  infoPlistPath,
  xcodeProjectPath,
  projectSpecPath,
  generatorPath,
  iosPreflightPath,
  archiveScriptPath,
  uploadScriptPath,
  appleProvisionScriptPath,
  prepareReleaseScriptPath,
  backendPreflightPath,
  packageJsonPath,
  supportPagePath,
  privacyPolicyPagePath,
  termsPagePath,
  dataDeletionPagePath,
  mobileBookRoutePath,
  providerConfirmationPath,
  clientPlansRoutePath,
  swiftProviderTestsPath,
  swiftPlanTestsPath,
]) {
  assert.equal(existsSync(filePath), true, `Expected App Store readiness artifact: ${filePath}`)
  assert.ok(statSync(filePath).size > 0, `Expected non-empty App Store readiness artifact: ${filePath}`)
}

type Release = {
  scheme: string
  bundleIdentifier: string
  marketingVersion: string
  buildNumber: string
  baseURL: string
  studioSubdomain: string
  environment: string
  teamId: string
  buildConfigPath: string
  studioConfigPath: string
  appIconContentsPath: string
  appIconMarketingPath: string
  privacyManifestPath: string
}

const releaseCatalog = JSON.parse(readFileSync(releaseCatalogPath, "utf8")) as {
  schemaVersion: number
  releases: Record<string, Release>
}
assert.equal(releaseCatalog.schemaVersion, 1)
assert.deepEqual(Object.keys(releaseCatalog.releases).sort(), ["reformed", "riverflow"])

for (const [studio, release] of Object.entries(releaseCatalog.releases)) {
  assert.equal(release.environment, "production", `${studio} must be production locked`)
  assert.equal(release.baseURL, "https://www.thecurrent.app", `${studio} must use the production CURRENT backend`)
  assert.equal(release.studioSubdomain, studio, `${studio} must use its exact tenant`)
  assert.equal(release.teamId, "QD4897N7DH", `${studio} must use the production Apple team`)
  assert.match(release.bundleIdentifier, /^com\.[a-z0-9.-]+\.app$/)
  assert.match(release.marketingVersion, /^\d+\.\d+\.\d+$/)
  assert.match(release.buildNumber, /^[1-9]\d*$/)

  for (const relativePath of [
    release.buildConfigPath,
    release.studioConfigPath,
    release.appIconContentsPath,
    release.appIconMarketingPath,
    release.privacyManifestPath,
  ]) {
    const filePath = path.join(iosRoot, relativePath)
    assert.equal(existsSync(filePath), true, `Expected ${studio} release artifact: ${filePath}`)
    assert.ok(statSync(filePath).size > 0, `Expected non-empty ${studio} release artifact: ${filePath}`)
  }

  const buildConfig = readFileSync(path.join(iosRoot, release.buildConfigPath), "utf8")
  const runtimeConfig = readFileSync(path.join(iosRoot, release.studioConfigPath), "utf8")
  const iconContents = readFileSync(path.join(iosRoot, release.appIconContentsPath), "utf8")
  assert.match(buildConfig, new RegExp(`PRODUCT_BUNDLE_IDENTIFIER\\s*=\\s*${release.bundleIdentifier.replaceAll(".", "\\.")}`))
  assert.match(buildConfig, /CURRENT_STUDIO_RELEASE_ENVIRONMENT\s*=\s*production/)
  assert.match(buildConfig, new RegExp(`MARKETING_VERSION\\s*=\\s*${release.marketingVersion.replaceAll(".", "\\.")}`))
  assert.match(buildConfig, new RegExp(`CURRENT_PROJECT_VERSION\\s*=\\s*${release.buildNumber}`))
  assert.match(runtimeConfig, /<key>Environment<\/key>[\s\S]*<string>production<\/string>/)
  assert.match(runtimeConfig, /<key>BaseURL<\/key>[\s\S]*<string>https:\/\/www\.thecurrent\.app<\/string>/)
  assert.match(runtimeConfig, new RegExp(`<key>StudioSubdomain<\\/key>[\\s\\S]*<string>${studio}<\\/string>`))
  assert.match(iconContents, /"idiom"\s*:\s*"ios-marketing"/)
  assert.match(iconContents, /"size"\s*:\s*"1024x1024"/)
}

const privacyManifest = readFileSync(privacyManifestPath, "utf8")
const projectSpec = readFileSync(projectSpecPath, "utf8")
const xcodeProject = readFileSync(xcodeProjectPath, "utf8")
const generator = readFileSync(generatorPath, "utf8")
const iosPreflight = readFileSync(iosPreflightPath, "utf8")
const archiveScript = readFileSync(archiveScriptPath, "utf8")
const uploadScript = readFileSync(uploadScriptPath, "utf8")
const appleProvisionScript = readFileSync(appleProvisionScriptPath, "utf8")
const prepareReleaseScript = readFileSync(prepareReleaseScriptPath, "utf8")
const backendPreflight = readFileSync(backendPreflightPath, "utf8")
const packageJson = readFileSync(packageJsonPath, "utf8")
const mobileBookRoute = readFileSync(mobileBookRoutePath, "utf8")
const providerConfirmation = readFileSync(providerConfirmationPath, "utf8")
const clientPlansRoute = readFileSync(clientPlansRoutePath, "utf8")
const releaseEvidence = readFileSync(releaseEvidencePath, "utf8")
const infoPlist = readFileSync(infoPlistPath, "utf8")

assert.match(privacyManifest, /NSPrivacyTracking[\s\S]*<false\/>/)
assert.match(privacyManifest, /NSPrivacyCollectedDataTypeEmailAddress/)
assert.match(privacyManifest, /NSPrivacyCollectedDataTypePhoneNumber/)
assert.match(privacyManifest, /NSPrivacyCollectedDataTypeFitness/)
assert.match(privacyManifest, /NSPrivacyCollectedDataTypePaymentInfo/)
assert.match(privacyManifest, /NSPrivacyCollectedDataTypeDeviceID/)
assert.match(privacyManifest, /NSPrivacyCollectedDataTypePurchaseHistory/)
assert.match(infoPlist, /<key>UIUserInterfaceStyle<\/key>[\s\S]*<string>Light<\/string>/)
assert.match(projectSpec, /ReformedNativeApp/)
assert.match(projectSpec, /RiverflowNativeApp/)
assert.match(xcodeProject, /PBXResourcesBuildPhase/)
assert.match(xcodeProject, /PrivacyInfo\.xcprivacy in Resources/)
assert.match(xcodeProject, /StudioNativeConfig\.plist in Resources/)
assert.match(generator, /Production iOS configuration must use https:\/\/www\.thecurrent\.app/)
assert.match(generator, /reformed or riverflow/)
assert.match(generator, /CURRENT_PROVISIONING_PROFILE_SPECIFIER/)
assert.match(iosPreflight, /CFBundleShortVersionString/)
assert.match(iosPreflight, /UIUserInterfaceStyle/)
assert.match(iosPreflight, /StudioNativeConfig\.plist/)
assert.match(iosPreflight, /Marketing icon is opaque 1024x1024/)
assert.match(archiveScript, /--upload/)
assert.match(archiveScript, /PROVISIONING_PROFILE_SPECIFIER/)
assert.match(uploadScript, /sourceFileChecksums/)
assert.match(uploadScript, /com\.apple\.ipa/)
assert.match(uploadScript, /--commit-only/)
assert.match(uploadScript, /Expect:/)
assert.match(appleProvisionScript, /IOS_APP_STORE/)
assert.match(appleProvisionScript, /--studio reformed\|riverflow/)
assert.match(prepareReleaseScript, /REUSED protected App Review demo access from an existing Apple version/)
assert.match(prepareReleaseScript, /delete versionMetadata\.whatsNew/)
assert.match(backendPreflight, /APP_STORE_REVIEW_CLIENT_EMAIL/)
assert.match(backendPreflight, /accountDeletionUrl/)
assert.match(packageJson, /"qa:ios-app-store-preflight:reformed"/)
assert.match(packageJson, /"qa:ios-app-store-preflight:riverflow"/)
assert.match(packageJson, /"release:ios:archive:reformed"/)
assert.match(packageJson, /"release:ios:archive:riverflow"/)
assert.match(packageJson, /"release:ios:upload"/)

assert.match(mobileBookRoute, /requireProviderCheckout/)
assert.match(mobileBookRoute, /recurringConsent/)
assert.match(mobileBookRoute, /paymentAttemptId/)
assert.match(providerConfirmation, /MANUAL_REVIEW/)
assert.match(providerConfirmation, /Do not try to pay again/)
assert.match(clientPlansRoute, /remainingCredits/)
assert.match(clientPlansRoute, /currentIntervalCreditAllowance/)
assert.match(clientPlansRoute, /billingFailureMessage/)

for (const phrase of [
  "Reformed 1.0.3 (28)",
  "Reformed 1.0.4 (31)",
  "Riverflow 1.0.0 (6)",
  "native Stripe PaymentSheet checkout",
  "replay of the same provider operation",
  "No live payment route",
  "com.reformedpilates.app",
  "com.riverflowpilates.app",
]) {
  assert.ok(releaseEvidence.includes(phrase), `Release evidence should include: ${phrase}`)
}

for (const pagePath of [supportPagePath, privacyPolicyPagePath, termsPagePath, dataDeletionPagePath]) {
  assert.match(readFileSync(pagePath, "utf8"), /support@thecurrent\.app/)
}
assert.match(readFileSync(privacyPolicyPagePath, "utf8"), /Stripe/)

// Google Play rejects the Data safety deletion link unless the page names the listed apps and developer.
for (const listedEntity of [/Reformed Pilates Studio/, /Riverflow/, /Pv Sunsolutions Limited/]) {
  assert.match(readFileSync(dataDeletionPagePath, "utf8"), listedEntity)
}

console.log("Dual Swift App Store readiness artifact checks passed")
