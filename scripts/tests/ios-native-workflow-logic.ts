import assert from "node:assert/strict"
import { existsSync, readFileSync, statSync } from "node:fs"
import path from "node:path"

const repoRoot = process.cwd()
const workflowPath = path.join(repoRoot, ".github/workflows/ios-native-smoke.yml")
const ciWorkflowPath = path.join(repoRoot, ".github/workflows/ci.yml")
const xcodeProjectPath = path.join(repoRoot, "ios-swift", "CurrentNativeApp.xcodeproj", "project.pbxproj")
const releaseCatalogPath = path.join(repoRoot, "ios-swift", "release-catalog.json")
const privacyManifestPath = path.join(repoRoot, "ios-swift", "CurrentNativeApp", "Resources", "PrivacyInfo.xcprivacy")
const provisionScriptPath = path.join(repoRoot, "scripts", "apple-provision-swift-app.mjs")
const archiveScriptPath = path.join(repoRoot, "scripts", "archive-swift-app-store-release.mjs")

assert.equal(existsSync(workflowPath), true, "Expected iOS native smoke workflow to exist")
assert.equal(existsSync(ciWorkflowPath), true, "Expected CI quality workflow to exist")
assert.equal(existsSync(xcodeProjectPath), true, "Expected Swift Xcode project to exist")
assert.equal(existsSync(releaseCatalogPath), true, "Expected Swift release catalog to exist")
assert.equal(existsSync(privacyManifestPath), true, "Expected Swift privacy manifest to exist")

const workflow = readFileSync(workflowPath, "utf8")
const ciWorkflow = readFileSync(ciWorkflowPath, "utf8")
const xcodeProject = readFileSync(xcodeProjectPath, "utf8")
const releaseCatalog = JSON.parse(readFileSync(releaseCatalogPath, "utf8")) as {
  releases: Record<string, {
    scheme: string
    appIconContentsPath: string
    appIconMarketingPath: string
    applePayMerchantIdentifier: string
    applePayCountryCodesByCurrency: Record<string, string>
    entitlementsPath: string
    buildConfigPath: string
    studioConfigPath: string
  }>
}
const privacyManifest = readFileSync(privacyManifestPath, "utf8")
const provisionScript = readFileSync(provisionScriptPath, "utf8")
const archiveScript = readFileSync(archiveScriptPath, "utf8")

assert.match(workflow, /pull_request:/, "iOS native smoke should run for pull requests")
assert.match(workflow, /branches:\s*\n(?:\s+- .+\n)*\s+- staging\n/, "iOS native smoke should run on PRs targeting staging")
assert.match(workflow, /branches:\s*\n(?:\s+- .+\n)*\s+- main\n/, "iOS native smoke should run on PRs targeting main")
assert.match(workflow, /"ios-swift\/\*\*"/, "iOS native smoke should trigger when iOS sources change")
assert.match(workflow, /runs-on:\s*macos-latest/, "iOS native smoke should use a macOS runner")
assert.match(workflow, /working-directory:\s*ios-swift\/CurrentNativeFoundation/, "iOS native smoke should build the Swift package")
assert.match(workflow, /swift build/, "iOS native smoke should run swift build")
assert.match(workflow, /ReformedNativeApp/, "iOS native smoke should build Reformed")
assert.match(workflow, /RiverflowNativeApp/, "iOS native smoke should build Riverflow")
assert.match(workflow, /generic\/platform=iOS Simulator/, "iOS native smoke should build for an iOS simulator")
assert.match(workflow, /CODE_SIGNING_ALLOWED=NO/, "iOS native smoke should not require signing")
assert.match(ciWorkflow, /pnpm test:mobile-client-store/, "CI quality should run the mobile client store regression")
assert.match(ciWorkflow, /pnpm test:ios-native-workflow/, "CI quality should run the iOS native workflow guard")
assert.deepEqual(Object.keys(releaseCatalog.releases).sort(), ["reformed", "riverflow"])
for (const [studio, release] of Object.entries(releaseCatalog.releases)) {
  const appIconContentsPath = path.join(repoRoot, "ios-swift", release.appIconContentsPath)
  const appIconMarketingPath = path.join(repoRoot, "ios-swift", release.appIconMarketingPath)
  const entitlementsPath = path.join(repoRoot, "ios-swift", release.entitlementsPath)
  const buildConfigPath = path.join(repoRoot, "ios-swift", release.buildConfigPath)
  const studioConfigPath = path.join(repoRoot, "ios-swift", release.studioConfigPath)
  assert.equal(existsSync(appIconContentsPath), true, `Expected ${studio} AppIcon catalog`)
  assert.equal(existsSync(appIconMarketingPath), true, `Expected ${studio} marketing icon`)
  assert.equal(existsSync(entitlementsPath), true, `Expected ${studio} Apple Pay entitlements`)
  assert.ok(statSync(appIconMarketingPath).size > 0, `${studio} marketing icon should not be empty`)
  const appIconContents = readFileSync(appIconContentsPath, "utf8")
  assert.match(appIconContents, /"idiom"\s*:\s*"ios-marketing"/, `${studio} should include an iOS marketing icon`)
  assert.match(appIconContents, /"size"\s*:\s*"1024x1024"/, `${studio} should include the 1024x1024 icon`)
  assert.match(appIconContents, /"idiom"\s*:\s*"iphone"/, `${studio} should include iPhone icons`)
  assert.match(appIconContents, /"idiom"\s*:\s*"ipad"/, `${studio} should include iPad icons`)
  assert.match(release.applePayMerchantIdentifier, /^merchant\./, `${studio} should declare an Apple merchant ID`)
  assert.equal(release.applePayCountryCodesByCurrency.EUR, "IE", `${studio} should route EUR Apple Pay through Ireland`)
  assert.equal(release.applePayCountryCodesByCurrency.GBP, "GB", `${studio} should route GBP Apple Pay through the UK`)
  const entitlements = readFileSync(entitlementsPath, "utf8")
  assert.match(entitlements, new RegExp(release.applePayMerchantIdentifier.replaceAll(".", "\\.")), `${studio} entitlement should use its merchant ID`)
  const buildConfig = readFileSync(buildConfigPath, "utf8")
  assert.match(buildConfig, new RegExp(`CODE_SIGN_ENTITLEMENTS\\s*=\\s*${release.entitlementsPath.replaceAll(".", "\\.")}`), `${studio} should sign with its Apple Pay entitlements`)
  const studioConfig = readFileSync(studioConfigPath, "utf8")
  assert.match(studioConfig, new RegExp(release.applePayMerchantIdentifier.replaceAll(".", "\\.")), `${studio} runtime config should use its merchant ID`)
}
assert.match(xcodeProject, /PBXResourcesBuildPhase/, "Swift Xcode project should include a Resources build phase")
assert.match(xcodeProject, /Assets\.xcassets in Resources/, "Swift Xcode project should bundle asset catalogs")
assert.match(xcodeProject, /PrivacyInfo\.xcprivacy in Resources/, "Swift Xcode project should bundle the privacy manifest")
assert.match(xcodeProject, /StudioNativeConfig\.plist in Resources/, "Swift Xcode project should bundle the studio config plist")
assert.match(xcodeProject, /ReformedNativeApp/, "Xcode project should contain the Reformed target")
assert.match(xcodeProject, /RiverflowNativeApp/, "Xcode project should contain the Riverflow target")
assert.match(privacyManifest, /NSPrivacyTracking[\s\S]*<false\/>/, "Swift privacy manifest should explicitly declare no tracking")
assert.match(privacyManifest, /NSPrivacyAccessedAPICategoryUserDefaults/, "Swift privacy manifest should declare UserDefaults required-reason API usage")
assert.match(privacyManifest, /CA92\.1/, "Swift privacy manifest should include the UserDefaults approved reason")
assert.match(provisionScript, /entitlements\?\.\["com\.apple\.developer\.in-app-payments"\]/, "Provisioning should read Apple Pay from the complete entitlement dictionary")
assert.match(archiveScript, /profileEntitlements\?\.\["com\.apple\.developer\.in-app-payments"\]/, "Archiving should verify the exact Apple Pay merchant entitlement")
assert.match(archiveScript, /"Signing",[\s\S]*studioKey,[\s\S]*`\$\{studioKey\}-app-store\.mobileprovision`/, "Both studios should archive with their regenerated Apple Pay profiles")

console.log("iOS native workflow logic passed")
