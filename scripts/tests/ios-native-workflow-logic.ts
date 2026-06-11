import assert from "node:assert/strict"
import { existsSync, readFileSync, statSync } from "node:fs"
import path from "node:path"

const repoRoot = process.cwd()
const workflowPath = path.join(repoRoot, ".github/workflows/ios-native-smoke.yml")
const ciWorkflowPath = path.join(repoRoot, ".github/workflows/ci.yml")
const xcodeProjectPath = path.join(repoRoot, "ios-swift", "CurrentNativeApp.xcodeproj", "project.pbxproj")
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
const privacyManifestPath = path.join(repoRoot, "ios-swift", "CurrentNativeApp", "Resources", "PrivacyInfo.xcprivacy")

assert.equal(existsSync(workflowPath), true, "Expected iOS native smoke workflow to exist")
assert.equal(existsSync(ciWorkflowPath), true, "Expected CI quality workflow to exist")
assert.equal(existsSync(xcodeProjectPath), true, "Expected Swift Xcode project to exist")
assert.equal(existsSync(appIconContentsPath), true, "Expected Swift app icon asset catalog to exist")
assert.equal(existsSync(appIconMarketingPath), true, "Expected Swift app marketing icon to exist")
assert.equal(existsSync(privacyManifestPath), true, "Expected Swift privacy manifest to exist")
assert.ok(statSync(appIconMarketingPath).size > 0, "Swift app marketing icon should not be empty")

const workflow = readFileSync(workflowPath, "utf8")
const ciWorkflow = readFileSync(ciWorkflowPath, "utf8")
const xcodeProject = readFileSync(xcodeProjectPath, "utf8")
const appIconContents = readFileSync(appIconContentsPath, "utf8")
const privacyManifest = readFileSync(privacyManifestPath, "utf8")

assert.match(workflow, /pull_request:/, "iOS native smoke should run for pull requests")
assert.match(workflow, /branches:\s*\n(?:\s+- .+\n)*\s+- staging\n/, "iOS native smoke should run on PRs targeting staging")
assert.match(workflow, /branches:\s*\n(?:\s+- .+\n)*\s+- main\n/, "iOS native smoke should run on PRs targeting main")
assert.match(workflow, /"ios-swift\/\*\*"/, "iOS native smoke should trigger when iOS sources change")
assert.match(workflow, /runs-on:\s*macos-latest/, "iOS native smoke should use a macOS runner")
assert.match(workflow, /working-directory:\s*ios-swift\/CurrentNativeFoundation/, "iOS native smoke should build the Swift package")
assert.match(workflow, /swift build/, "iOS native smoke should run swift build")
assert.match(workflow, /xcodebuild[\s\S]*-scheme CurrentNativeApp[\s\S]*generic\/platform=iOS Simulator/, "iOS native smoke should build the app for an iOS simulator")
assert.match(ciWorkflow, /pnpm test:mobile-client-store/, "CI quality should run the mobile client store regression")
assert.match(ciWorkflow, /pnpm test:ios-native-workflow/, "CI quality should run the iOS native workflow guard")
assert.match(appIconContents, /"idiom": "ios-marketing"/, "Swift AppIcon should include an iOS marketing icon")
assert.match(appIconContents, /"size": "1024x1024"/, "Swift AppIcon should include the required 1024x1024 icon")
assert.match(appIconContents, /"idiom": "iphone"/, "Swift AppIcon should include iPhone icons")
assert.match(appIconContents, /"idiom": "ipad"/, "Swift AppIcon should include iPad icons")
assert.match(xcodeProject, /PBXResourcesBuildPhase/, "Swift Xcode project should include a Resources build phase")
assert.match(xcodeProject, /Assets\.xcassets in Resources/, "Swift Xcode project should bundle asset catalogs")
assert.match(xcodeProject, /PrivacyInfo\.xcprivacy in Resources/, "Swift Xcode project should bundle the privacy manifest")
assert.match(xcodeProject, /StudioNativeConfig\.plist in Resources/, "Swift Xcode project should bundle the studio config plist")
assert.match(privacyManifest, /NSPrivacyTracking[\s\S]*<false\/>/, "Swift privacy manifest should explicitly declare no tracking")
assert.match(privacyManifest, /NSPrivacyAccessedAPICategoryUserDefaults/, "Swift privacy manifest should declare UserDefaults required-reason API usage")
assert.match(privacyManifest, /CA92\.1/, "Swift privacy manifest should include the UserDefaults approved reason")

console.log("iOS native workflow logic passed")
