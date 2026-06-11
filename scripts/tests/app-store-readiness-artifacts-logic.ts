import assert from "node:assert/strict"
import { existsSync, readFileSync, statSync } from "node:fs"
import path from "node:path"

const repoRoot = process.cwd()
const readinessAuditPath = path.join(repoRoot, "docs", "app-store-readiness-2026-06-04.md")
const submissionPackagePath = path.join(repoRoot, "docs", "app-store-submission-package-2026-06-04.md")
const reformedSubmissionPath = path.join(repoRoot, "docs", "app-store-reformed-submission-2026-06-04.md")
const privacyManifestPath = path.join(repoRoot, "ios-swift", "CurrentNativeApp", "Resources", "PrivacyInfo.xcprivacy")
const packageJsonPath = path.join(repoRoot, "package.json")
const backendPreflightPath = path.join(repoRoot, "scripts", "app-store-backend-preflight.ts")
const configPrepPath = path.join(repoRoot, "scripts", "prepare-app-store-studio-config.ts")
const iosPreflightPath = path.join(repoRoot, "scripts", "ios-app-store-build-preflight.mjs")
const expoPreflightPath = path.join(repoRoot, "scripts", "expo-app-store-preflight.mjs")
const readinessReportPath = path.join(repoRoot, "scripts", "app-store-readiness-report.mjs")
const reformedReviewSeedPath = path.join(repoRoot, "scripts", "seed-reformed-apple-review.ts")
const iosBuildConfigPath = path.join(repoRoot, "ios-swift", "CurrentNativeApp", "Config", "StudioNativeBuild.xcconfig")
const iosConfigGeneratorPath = path.join(repoRoot, "ios-swift", "scripts", "create-studio-native-config.mjs")
const supportPagePath = path.join(repoRoot, "src", "app", "support", "page.tsx")
const privacyPolicyPagePath = path.join(repoRoot, "src", "app", "privacy-policy", "page.tsx")
const termsPagePath = path.join(repoRoot, "src", "app", "terms-of-service", "page.tsx")
const dataDeletionPagePath = path.join(repoRoot, "src", "app", "data-deletion", "page.tsx")
const appIconContentsPath = path.join(
  repoRoot,
  "ios-swift",
  "CurrentNativeApp",
  "Resources",
  "Assets.xcassets",
  "AppIcon.appiconset",
  "Contents.json",
)
const appIconMarketingPath = path.join(
  repoRoot,
  "ios-swift",
  "CurrentNativeApp",
  "Resources",
  "Assets.xcassets",
  "AppIcon.appiconset",
  "icon-1024.png",
)

for (const filePath of [
  readinessAuditPath,
  submissionPackagePath,
  reformedSubmissionPath,
  privacyManifestPath,
  packageJsonPath,
  backendPreflightPath,
  configPrepPath,
  iosPreflightPath,
  expoPreflightPath,
  readinessReportPath,
  reformedReviewSeedPath,
  iosBuildConfigPath,
  iosConfigGeneratorPath,
  supportPagePath,
  privacyPolicyPagePath,
  termsPagePath,
  dataDeletionPagePath,
  appIconContentsPath,
  appIconMarketingPath,
]) {
  assert.equal(existsSync(filePath), true, `Expected App Store readiness artifact to exist: ${filePath}`)
  assert.ok(statSync(filePath).size > 0, `Expected App Store readiness artifact to be non-empty: ${filePath}`)
}

const readinessAudit = readFileSync(readinessAuditPath, "utf8")
const submissionPackage = readFileSync(submissionPackagePath, "utf8")
const reformedSubmission = readFileSync(reformedSubmissionPath, "utf8")
const privacyManifest = readFileSync(privacyManifestPath, "utf8")
const packageJson = readFileSync(packageJsonPath, "utf8")
const backendPreflight = readFileSync(backendPreflightPath, "utf8")
const configPrep = readFileSync(configPrepPath, "utf8")
const iosPreflight = readFileSync(iosPreflightPath, "utf8")
const expoPreflight = readFileSync(expoPreflightPath, "utf8")
const readinessReport = readFileSync(readinessReportPath, "utf8")
const iosBuildConfig = readFileSync(iosBuildConfigPath, "utf8")
const iosConfigGenerator = readFileSync(iosConfigGeneratorPath, "utf8")
const supportPage = readFileSync(supportPagePath, "utf8")
const privacyPolicyPage = readFileSync(privacyPolicyPagePath, "utf8")
const termsPage = readFileSync(termsPagePath, "utf8")
const dataDeletionPage = readFileSync(dataDeletionPagePath, "utf8")
const appIconContents = readFileSync(appIconContentsPath, "utf8")

for (const requiredUrl of [
  "https://developer.apple.com/app-store/review/guidelines/",
  "https://developer.apple.com/help/app-store-connect/reference/app-information/app-information",
  "https://developer.apple.com/help/app-store-connect/manage-app-information/manage-app-privacy",
  "https://developer.apple.com/help/app-store-connect/reference/app-information/platform-version-information",
  "https://developer.apple.com/help/app-store-connect/manage-app-information/upload-app-previews-and-screenshots",
]) {
  assert.match(
    `${readinessAudit}\n${submissionPackage}`,
    new RegExp(requiredUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
    `Expected App Store readiness docs to reference ${requiredUrl}`,
  )
}

for (const requiredSection of [
  "App Store Connect Field Map",
  "Store Copy Draft",
  "App Review Notes Draft",
  "App Privacy Draft",
  "Screenshot Capture Plan",
  "End-to-End Verification Matrix",
  "Remaining Inputs Required From Charlie",
]) {
  assert.match(submissionPackage, new RegExp(`## ${requiredSection}`), `Expected submission package section: ${requiredSection}`)
}

for (const requiredPhrase of [
  "Owner account",
  "Teacher account",
  "Client account",
  "Privacy Policy URL",
  "Support URL",
  "Account deletion",
  "Push notifications",
  "Purchase History",
  "User Content",
  "Device ID or device token",
  "pnpm qa:app-store-preflight",
]) {
  assert.match(submissionPackage, new RegExp(requiredPhrase), `Expected submission package to cover: ${requiredPhrase}`)
}

assert.match(privacyManifest, /NSPrivacyTracking[\s\S]*<false\/>/, "Native privacy manifest should declare no tracking")
assert.match(privacyManifest, /NSPrivacyCollectedDataTypeEmailAddress/, "Native privacy manifest should declare email collection")
assert.match(privacyManifest, /NSPrivacyCollectedDataTypePurchaseHistory/, "Native privacy manifest should declare purchase history")
assert.match(packageJson, /"qa:app-store-preflight"/, "package.json should expose the App Store backend preflight command")
assert.match(packageJson, /"qa:app-store-config:prepare"/, "package.json should expose the App Store config prep command")
assert.match(packageJson, /"qa:ios-app-store-preflight"/, "package.json should expose the native iOS App Store preflight command")
assert.match(packageJson, /"qa:expo-app-store-preflight"/, "package.json should expose the Expo App Store preflight command")
assert.match(packageJson, /"qa:app-store-readiness-report"/, "package.json should expose the consolidated App Store readiness report command")
assert.match(packageJson, /"seed:app-store:reformed-review"/, "package.json should expose the Reformed review tenant seed command")
assert.match(backendPreflight, /locationScopedCreditsEnabled/, "Backend preflight should verify location-scoped credit schema")
assert.match(backendPreflight, /privacyPolicyUrl/, "Backend preflight should verify privacy policy metadata")
assert.match(backendPreflight, /APP_STORE_PREFLIGHT_BASE_URL/, "Backend preflight should require the App Review backend URL")
assert.match(backendPreflight, /APP_STORE_REVIEW_OWNER_EMAIL/, "Backend preflight should check owner reviewer account env")
assert.match(backendPreflight, /APP_STORE_REVIEW_TEACHER_EMAIL/, "Backend preflight should check teacher reviewer account env")
assert.match(backendPreflight, /APP_STORE_REVIEW_CLIENT_EMAIL/, "Backend preflight should check client reviewer account env")
assert.match(backendPreflight, /bcrypt\.compare/, "Backend preflight should verify reviewer passwords when provided")
assert.match(backendPreflight, /api\/public\/studios/, "Backend preflight should check deployed public app-config endpoint")
assert.match(backendPreflight, /checkReachableUrl/, "Backend preflight should verify public URL reachability")
assert.match(backendPreflight, /accountDeletionUrl/, "Backend preflight should verify account deletion URL reachability")
assert.match(configPrep, /--apply/, "Config prep should require an explicit apply flag for database writes")
assert.match(configPrep, /supportUrl/, "Config prep should populate support URL")
assert.match(configPrep, /privacyPolicyUrl/, "Config prep should populate privacy policy URL")
assert.match(configPrep, /termsUrl/, "Config prep should populate terms URL")
assert.match(iosBuildConfig, /MARKETING_VERSION\s*=\s*1\.0\.0/, "Native build config should define the App Store marketing version")
assert.match(iosBuildConfig, /CURRENT_PROJECT_VERSION\s*=\s*[1-9]\d*/, "Native build config should define a positive App Store build number")
assert.match(iosConfigGenerator, /iosMarketingVersion/, "Native config generator should preserve manifest marketing version")
assert.match(iosConfigGenerator, /iosBuildNumber/, "Native config generator should preserve manifest build number")
assert.match(iosPreflight, /Release/, "Native iOS preflight should build the Release configuration")
assert.match(iosPreflight, /CFBundleShortVersionString/, "Native iOS preflight should verify the built marketing version")
assert.match(iosPreflight, /CFBundleVersion/, "Native iOS preflight should verify the built build number")
assert.match(iosPreflight, /PrivacyInfo\.xcprivacy/, "Native iOS preflight should verify the built privacy manifest")
assert.match(iosPreflight, /StudioNativeConfig\.plist/, "Native iOS preflight should verify the built studio config")
assert.match(expoPreflight, /"expo", "config"/, "Expo preflight should inspect the resolved Expo config")
assert.match(expoPreflight, /APP_STORE_MOBILE_EXPO_PROJECT_ID/, "Expo preflight should verify the Expo project ID needed for push/TestFlight")
assert.match(expoPreflight, /usesNonExemptEncryption|ITSAppUsesNonExemptEncryption/, "Expo preflight should verify export compliance metadata")
assert.match(expoPreflight, /App Store target/, "Expo preflight should verify target bundle and studio identity")
assert.match(expoPreflight, /expo-notifications/, "Expo preflight should verify notification configuration")
assert.match(expoPreflight, /iPad screenshots/, "Expo preflight should warn when tablet support requires screenshot planning")
assert.match(readinessReport, /test:app-store-readiness/, "Readiness report should run the artifact guard")
assert.match(readinessReport, /test:mobile-compliance-links/, "Readiness report should run the mobile compliance guard")
assert.match(readinessReport, /qa:ios-app-store-preflight/, "Readiness report should run the Swift native preflight")
assert.match(readinessReport, /qa:expo-app-store-preflight/, "Readiness report should run the Expo preflight")
assert.match(readinessReport, /qa:app-store-preflight/, "Readiness report should optionally run the backend preflight")
assert.match(readinessReport, /External Gates Still Needed/, "Readiness report should list external gates")
assert.match(reformedReviewSeedPath, /seed-reformed-apple-review\.ts/, "Reformed review seed path should be stable")
assert.match(reformedSubmission, /Reformed Pilates/, "Reformed submission doc should cover the final app name")
assert.match(reformedSubmission, /com\.reformedpilates\.app/, "Reformed submission doc should cover the final bundle ID")
assert.match(reformedSubmission, /039490c7-07d7-4df8-89d5-b3afe03d2d50/, "Reformed submission doc should cover the fresh Expo project ID")
assert.match(reformedSubmission, /K2U5GT7P3F/, "Reformed submission doc should cover the Apple Bundle ID resource")
assert.match(reformedSubmission, /Book and manage classes/, "Reformed submission doc should use an App Store subtitle under 30 characters")
assert.match(reformedSubmission, /seed:app-store:reformed-review/, "Reformed submission doc should describe the review tenant seed command")
assert.match(supportPage, /support@thecurrent\.app/, "Public support page should include real contact information")
assert.match(privacyPolicyPage, /push tokens/, "Privacy policy should disclose push token processing")
assert.match(privacyPolicyPage, /Stripe/, "Privacy policy should disclose payment processing")
assert.match(privacyPolicyPage, /Microsoft Clarity/, "Privacy policy should disclose web analytics")
assert.match(privacyPolicyPage, /support@thecurrent\.app/, "Privacy policy should include support contact")
assert.match(privacyPolicyPage, /do not sell personal data/, "Privacy policy should state data is not sold")
assert.match(termsPage, /Stripe-connected studio accounts/, "Terms should describe payment provider handling")
assert.match(termsPage, /support@thecurrent\.app/, "Terms should include support contact")
assert.match(dataDeletionPage, /support@thecurrent\.app/, "Data deletion page should include deletion contact")
assert.match(dataDeletionPage, /legal, security, payment, tax, dispute, safety, booking, or audit obligations/, "Data deletion page should disclose retention limits")
assert.match(appIconContents, /"idiom": "ios-marketing"/, "Native AppIcon should include iOS marketing icon")
assert.match(appIconContents, /"size": "1024x1024"/, "Native AppIcon should include 1024x1024 icon")

console.log("App Store readiness artifact checks passed")
