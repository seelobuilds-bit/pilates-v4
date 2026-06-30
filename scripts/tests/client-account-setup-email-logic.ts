import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"

const repoRoot = process.cwd()

function readSource(file: string) {
  return readFileSync(path.join(repoRoot, file), "utf8")
}

const helper = readSource("src/lib/client-account-setup-email.ts")
assert.match(helper, /CLIENT_ACCOUNT_SETUP_LINK_TTL_HOURS = 30 \* 24/, "setup links should last 30 days")
assert.match(helper, /mode=setup/, "setup links should open the client password setup flow")
assert.match(helper, /Set your password using this secure link within 30 days/, "email copy should mention 30 days")
assert.match(helper, /sendStudioEmailToClient/, "setup emails should be sent through tracked studio client email")

const route = readSource("src/app/api/studio/clients/account-setup/route.ts")
assert.match(route, /requireOwnerStudioAccess/, "route should be owner-only")
assert.match(route, /OR: \[\{ password: null \}, \{ password: "" \}\]/, "list should only include unactivated clients")
assert.match(route, /client\.password/, "send should refuse clients who already activated")
assert.match(route, /resetTokenExpiry: expiresAt/, "send should save a fresh token expiry")
assert.match(route, /LaunchEmailRecipientStatus\.BLOCKED/, "blocked sends should be surfaced")
assert.match(route, /launchEmailAuditRun\.create/, "owner sends should leave a launch audit trail")

const settingsPage = readSource("src/app/(dashboard)/studio/settings/page.tsx")
assert.match(settingsPage, /Client Account Access/, "settings page should expose the account setup panel")
assert.match(settingsPage, /\/api\/studio\/clients\/account-setup/, "settings page should call the setup API")
assert.match(settingsPage, /Send Link/, "settings page should provide an explicit send action")

console.log("Client account setup email logic passed")
