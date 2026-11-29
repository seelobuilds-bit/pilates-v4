import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  buildSignInPath,
  isDashboardPath,
  isSessionCookieName,
  returnPathForRole,
  safeReturnPath,
} from "../../src/lib/sign-in-return"

// Polish round 2 (29 Nov 2026): an owner or teacher whose sign-in has ended goes to the sign-in
// page, then back to the page they wanted. Charlie landed on an empty /studio page instead.

// --- Only pages inside the dashboards are ever followed --------------------------------------------
for (const good of ["/studio", "/studio/schedule?view=day&date=2026-12-01", "/teacher/schedule", "/hq/studios", "/sales"]) {
  assert.equal(safeReturnPath(good), good, `${good} is a page we can go back to`)
}
for (const bad of [
  "https://example.com/studio",
  "//example.com/studio",
  "/\\example.com",
  "studio/schedule",
  "/studios",
  "/studio-evil",
  "/login",
  "/api/studio/settings",
  "/demo",
  "/studio\nSet-Cookie: x=1",
  "",
  null,
  undefined,
  42,
  `/studio/${"a".repeat(2100)}`,
]) {
  assert.equal(safeReturnPath(bad), null, `${String(bad).slice(0, 40)} is never followed`)
}

// --- ... and only inside the dashboard that person may open ----------------------------------------
assert.equal(returnPathForRole("/studio/clients", "OWNER"), "/studio/clients")
assert.equal(returnPathForRole("/teacher/schedule", "TEACHER"), "/teacher/schedule")
assert.equal(returnPathForRole("/studio/clients", "TEACHER"), null, "a teacher is not sent to an owner page")
assert.equal(returnPathForRole("/hq/studios", "OWNER"), null)
assert.equal(returnPathForRole("/studio", "CLIENT"), null)
assert.equal(returnPathForRole("/studio", null), null)

// --- The sign-in address -----------------------------------------------------------------------------
assert.equal(buildSignInPath(), "/login")
assert.equal(buildSignInPath({ returnTo: "/studio/schedule?view=day" }), "/login?callbackUrl=%2Fstudio%2Fschedule%3Fview%3Dday")
assert.equal(buildSignInPath({ returnTo: "https://example.com" }), "/login", "an outside address is dropped")
assert.equal(buildSignInPath({ ended: true, returnTo: "/studio" }), "/login?ended=1&callbackUrl=%2Fstudio")

assert.ok(isDashboardPath("/studio") && isDashboardPath("/teacher/x") && !isDashboardPath("/studios") && !isDashboardPath("/"))

// --- "Signed in" means next-auth's cookie is there (plain, secure, or split into parts) ------------
for (const name of ["next-auth.session-token", "__Secure-next-auth.session-token", "__Secure-next-auth.session-token.0", "next-auth.session-token.1"]) {
  assert.ok(isSessionCookieName(name), name)
}
for (const name of ["next-auth.csrf-token", "__Host-next-auth.csrf-token", "next-auth.callback-url", "session-token", "xnext-auth.session-token"]) {
  assert.ok(!isSessionCookieName(name), name)
}

// --- The pieces are wired up -------------------------------------------------------------------------
const middleware = readFileSync("middleware.ts", "utf8")
for (const area of ["/studio/:path*", "/teacher/:path*", "/hq/:path*", "/sales/:path*", "/api/:path*"]) {
  assert.ok(middleware.includes(`"${area}"`), `the middleware watches ${area}`)
}
// The middleware never sends a signed-in person away: it only looks for "no cookie at all", so a
// sign-in it cannot read can never trap someone in a loop. The server pages make the real checks.
assert.ok(middleware.includes("isSessionCookieName(cookie.name)"))

const layout = readFileSync("src/app/(dashboard)/layout.tsx", "utf8")
assert.ok(layout.includes("redirect(await signInPathForCurrentPage())"), "signed out: to sign-in, with the way back")
assert.ok(
  layout.includes("studioShellContext?.studioMissing && !session.user.isDemoSession") &&
    layout.includes("signInPathForCurrentPage({ ended: true })"),
  "a sign-in for a studio that is gone counts as signed out"
)

const postLogin = readFileSync("src/app/post-login/page.tsx", "utf8")
assert.ok(postLogin.includes("returnPathForRole("), "after signing in: back to the page, checked against the role")
const login = readFileSync("src/app/(auth)/login/page.tsx", "utf8")
assert.ok(login.includes("safeReturnPath(params.get(SIGN_IN_RETURN_PARAM))"))

console.log("sign-in return logic passed")
