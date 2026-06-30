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
assert.match(helper, /bypassOutboundCommunicationLock: true/, "account access emails should bypass marketing outbound locks")

const emailHelper = readSource("src/lib/email.ts")
assert.match(emailHelper, /bypassOutboundCommunicationLock/, "email helper should support explicit transactional lock bypass")

const route = readSource("src/app/api/studio/clients/account-setup/route.ts")
assert.match(route, /requireOwnerStudioAccess/, "route should be owner-only")
assert.match(route, /OR: \[\{ password: null \}, \{ password: "" \}\]/, "list should only include unactivated clients")
assert.match(route, /Select the client profile before sending/, "send should require an explicit client profile selection")
assert.doesNotMatch(route, /This client has already activated their account/, "send should allow setup links for profiles with passwords")
assert.match(route, /id: clientId/, "send should target the selected client id")
assert.match(route, /id: \{ not: client\.id \}/, "send should reject emails already attached to another profile")
assert.match(route, /data: \{ email, resetToken: token, resetTokenExpiry: expiresAt \}/, "send should update the selected profile email before sending")
assert.match(route, /resetTokenExpiry: expiresAt/, "send should save a fresh token expiry")
assert.match(route, /LaunchEmailRecipientStatus\.BLOCKED/, "blocked sends should be surfaced")
assert.match(route, /launchEmailAuditRun\.create/, "owner sends should leave a launch audit trail")
assert.match(route, /emailUpdated: emailChanged/, "audit metadata should record corrected profile emails")

const settingsPage = readSource("src/app/(dashboard)/studio/settings/page.tsx")
assert.match(settingsPage, /Client Account Access/, "settings page should expose the account setup panel")
assert.match(settingsPage, /\/api\/studio\/clients\/search\?search=/, "settings page should search the client base")
assert.match(settingsPage, /\/api\/studio\/clients\/account-setup/, "settings page should call the setup API")
assert.match(settingsPage, /selectedClientAccountSetupClient\.id/, "settings page should send the selected profile id")
assert.match(settingsPage, /Current profile email/, "settings page should show which profile email will be updated")
assert.match(settingsPage, /Password on file/, "settings page should avoid treating password presence as confirmed activation")
assert.match(settingsPage, /You can still send a fresh setup link/, "settings page should allow overriding password-on-file state")
assert.match(settingsPage, /Send Link/, "settings page should provide an explicit send action")

const searchRoute = readSource("src/app/api/studio/clients/search/route.ts")
assert.match(searchRoute, /hasPassword: Boolean\(password\)/, "client search should return activation status without exposing hashes")

const clientAccountPage = readSource("src/app/(booking)/[subdomain]/account/page.tsx")
assert.match(clientAccountPage, /sm:hidden[\s\S]*Forgot password\?/, "mobile account login should show a visible forgot-password link below the password field")
assert.match(clientAccountPage, /requiresPasswordReset[\s\S]*router\.push\(data\.redirectTo\)/, "client login should route temporary passwords into the password setup flow")

const oneTimePasswordHelper = readSource("src/lib/client-one-time-password.ts")
assert.match(oneTimePasswordHelper, /TEMPORARY_CLIENT_PASSWORD_PREFIX/, "one-time passwords should be explicitly marked as temporary")
assert.match(oneTimePasswordHelper, /CLIENT_ONE_TIME_PASSWORD_TTL_HOURS = 24/, "one-time passwords should expire quickly")

const oneTimePasswordRoute = readSource("src/app/api/studio/clients/[clientId]/one-time-password/route.ts")
assert.match(oneTimePasswordRoute, /session\.user\.role !== "OWNER"/, "one-time password route should be owner-only")
assert.match(oneTimePasswordRoute, /markClientPasswordTemporary\(passwordHash\)/, "one-time password route should not store a permanent client password")
assert.match(oneTimePasswordRoute, /resetTokenExpiry: expiresAt/, "one-time password route should set a reset expiry")
assert.match(oneTimePasswordRoute, /oneTimePassword/, "one-time password route should return the generated password once")

const bookingLoginRoute = readSource("src/app/api/booking/[subdomain]/login/route.ts")
assert.match(bookingLoginRoute, /isTemporaryClientPasswordHash/, "booking login should detect temporary client passwords")
assert.match(bookingLoginRoute, /requiresPasswordReset: true/, "booking login should force temporary password users to set a new password")
assert.match(bookingLoginRoute, /encodeURIComponent\(client\.resetToken\)/, "booking login should redirect with the temporary reset token")
assert.match(bookingLoginRoute, /data: \{ password: null \}/, "booking login should consume the one-time password after a valid use")

const mobileLoginRoute = readSource("src/app/api/mobile/auth/login/route.ts")
assert.match(mobileLoginRoute, /requiresPasswordReset: true/, "mobile login should reject temporary passwords until a new password is set")

const clientProfilePage = readSource("src/app/(dashboard)/studio/clients/[clientId]/page.tsx")
assert.match(clientProfilePage, /One-time password/, "client profile should expose the one-time password control")
assert.match(clientProfilePage, /\/one-time-password/, "client profile should call the one-time password API")

console.log("Client account setup email logic passed")
