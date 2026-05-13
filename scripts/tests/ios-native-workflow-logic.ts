import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"

const repoRoot = process.cwd()
const workflowPath = path.join(repoRoot, ".github/workflows/ios-native-smoke.yml")
const ciWorkflowPath = path.join(repoRoot, ".github/workflows/ci.yml")

assert.equal(existsSync(workflowPath), true, "Expected iOS native smoke workflow to exist")
assert.equal(existsSync(ciWorkflowPath), true, "Expected CI quality workflow to exist")

const workflow = readFileSync(workflowPath, "utf8")
const ciWorkflow = readFileSync(ciWorkflowPath, "utf8")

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

console.log("iOS native workflow logic passed")
