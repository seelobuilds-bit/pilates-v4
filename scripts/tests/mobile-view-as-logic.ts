import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  MOBILE_VIEW_AS_TOKEN_TTL_SECONDS,
  canStartMobileViewAs,
  isMobileViewAsSession,
  parseMobileViewAsRequest,
} from "../../src/lib/mobile-view-as"

// Owner "View as" in the apps (15 Oct 2026 call with Reformed): only an owner's own login can open a
// teacher or member view, the view is an ordinary short login with that account's permissions, and it
// can't delete the account, move the owner's push notifications or open another view.

const repoRoot = process.cwd()
function read(relativePath: string) {
  return readFileSync(join(repoRoot, relativePath), "utf8")
}

// Request parsing
assert.deepEqual(parseMobileViewAsRequest({ view: "client" }), { ok: true, view: "CLIENT", email: null, password: null })
assert.deepEqual(parseMobileViewAsRequest({ view: "TEACHER", email: " Amelia@Demo.com ", password: "pw" }), {
  ok: true,
  view: "TEACHER",
  email: "amelia@demo.com",
  password: "pw",
})
assert.equal(parseMobileViewAsRequest({ view: "OWNER" }).ok, false)
assert.equal(parseMobileViewAsRequest(null).ok, false)
assert.equal(parseMobileViewAsRequest({ view: "CLIENT", email: "a@b.com" }).ok, false, "email without password")
assert.equal(parseMobileViewAsRequest({ view: "CLIENT", password: "pw" }).ok, false, "password without email")

// Who may open a view
assert.equal(canStartMobileViewAs({ actorType: "USER", role: "OWNER" }), true)
assert.equal(canStartMobileViewAs({ actorType: "USER", role: "OWNER", viewAsOwnerId: null }), true)
assert.equal(canStartMobileViewAs({ actorType: "USER", role: "TEACHER" }), false)
assert.equal(canStartMobileViewAs({ actorType: "CLIENT", role: "CLIENT" }), false)
assert.equal(canStartMobileViewAs({ actorType: "USER", role: "OWNER", viewAsOwnerId: "owner_1" }), false, "a view can't open another view")
assert.equal(isMobileViewAsSession({ viewAsOwnerId: "owner_1" }), true)
assert.equal(isMobileViewAsSession({ viewAsOwnerId: null }), false)
assert.equal(isMobileViewAsSession({}), false)
assert.ok(MOBILE_VIEW_AS_TOKEN_TTL_SECONDS <= 60 * 60 * 12, "view logins are short-lived")

// The route: owner check against the database, the owner's own member account or a real login, short tokens
const route = read("src/app/api/mobile/auth/view-as/route.ts")
assert.match(route, /canStartMobileViewAs\(auth\.decoded\)/)
assert.match(route, /where: \{ id: auth\.studio\.id, ownerId: auth\.decoded\.sub \}/)
assert.match(route, /registerLoginAttempt\(attemptKeys\)/)
assert.match(route, /user\?\.role === "TEACHER" && user\.teacher\?\.studioId === studio\.id && user\.teacher\.isActive/)
assert.match(route, /studioId: studio\.id,\s*isActive: true,\s*email: \{ equals: memberEmail, mode: "insensitive" \}/)
assert.match(route, /isTemporaryClientPasswordHash/)
assert.match(route, /viewAsOwnerId: studio\.owner\.id/)
assert.equal((route.match(/expiresInSeconds: MOBILE_VIEW_AS_TOKEN_TTL_SECONDS/g) || []).length, 2)
// Wrong details for the other account must not look like the owner's own login expiring.
assert.match(route, /function wrongDetails\(\)[\s\S]*status: 403/)
assert.doesNotMatch(route, /role: "OWNER",\s*studioId/, "never signs an owner token")

// Guards on what a view login can do
assert.match(read("src/app/api/mobile/account/route.ts"), /isMobileViewAsSession\(auth\.decoded\)[\s\S]*VIEW_AS_SESSION/)
assert.match(read("src/app/api/mobile/push/register/route.ts"), /isMobileViewAsSession\(decoded\)[\s\S]*skipped: "view_as"/)
assert.match(read("src/app/api/mobile/push/unregister/route.ts"), /isMobileViewAsSession\(decoded\)[\s\S]*skipped: "view_as"/)
assert.match(read("src/lib/mobile-auth.ts"), /viewAsOwnerId\?: string \| null/)

// iPhone app: only the owner's own login is saved; views live in memory and reopen as the owner
const iosStores = read("ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/NativeAppStores.swift")
const startViewing = iosStores.slice(iosStores.indexOf("public func startViewing"), iosStores.indexOf("public func stopViewing"))
assert.ok(startViewing.length > 0)
assert.doesNotMatch(startViewing, /defaults\.set/, "a view login is never saved on the phone")
assert.match(startViewing, /guard ownerSession == nil, role == \.owner/)
assert.match(iosStores, /\.id\(sessionStore\.token\)/)
const iosProfile = read("ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/NativeLiveRootScreens.swift")
assert.match(iosProfile, /if role == \.client, context != nil, viewSwitch\?\.isViewingAs != true \{/, "no account deletion from a view")
assert.match(read("ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/NativeViewSwitch.swift"), /"\/api\/mobile\/auth\/view-as"/)

// Android app: same rules
const androidAuth = read("mobile/src/context/auth-context.tsx")
const androidSwitch = androidAuth.slice(androidAuth.indexOf("const switchView = useCallback"), androidAuth.indexOf("// While the owner looks at another side"))
assert.ok(androidSwitch.length > 0)
assert.doesNotMatch(androidSwitch, /persistToken/, "a view login is never saved on the phone")
assert.match(androidAuth, /if \(!token \|\| !pushEnabled \|\| !pushPreferenceReady \|\| ownerSession\) return/, "no push registration while viewing")
assert.match(androidAuth, /if \(ownerSessionRef\.current\) \{[\s\S]*restoreOwnerSession\(\)[\s\S]*return[\s\S]*\}\s*void clearSession\(\)/, "an expired view returns to the owner")
const androidProfile = read("mobile/app/(app)/profile.tsx")
assert.match(androidProfile, /\{!isOwner && !viewingAs \? \(/, "no account deletion from a view or for owners")
assert.match(read("mobile/src/lib/api.ts"), /"\/api\/mobile\/auth\/view-as"/)

console.log("Mobile owner view switch checks passed")
