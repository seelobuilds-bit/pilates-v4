import assert from "node:assert/strict"
import fs from "node:fs"

const loginRoute = fs.readFileSync("src/app/api/booking/[subdomain]/login/route.ts", "utf8")
const mobileLoginRoute = fs.readFileSync("src/app/api/mobile/auth/login/route.ts", "utf8")
const resetRoute = fs.readFileSync("src/app/api/booking/[subdomain]/reset-password/route.ts", "utf8")
const forgotRoute = fs.readFileSync("src/app/api/booking/[subdomain]/forgot-password/route.ts", "utf8")
const resetPage = fs.readFileSync("src/app/(booking)/[subdomain]/reset-password/page.tsx", "utf8")
const accountPage = fs.readFileSync("src/app/(booking)/[subdomain]/account/page.tsx", "utf8")
const changePasswordRoute = fs.readFileSync(
  "src/app/api/booking/[subdomain]/change-password/route.ts",
  "utf8"
)
const passwordSettings = fs.readFileSync(
  "src/components/booking/client-password-settings.tsx",
  "utf8"
)

const temporaryPasswordBlock = loginRoute.slice(
  loginRoute.indexOf("if (hasTemporaryPassword)"),
  loginRoute.indexOf("let creditSummary")
)
assert.ok(temporaryPasswordBlock.includes("requiresPasswordReset: true"))
assert.equal(
  temporaryPasswordBlock.includes("data: { password: null }"),
  false,
  "Temporary-password login must remain retryable until permanent password setup succeeds"
)

const mobileTemporaryPasswordBlock = mobileLoginRoute.slice(
  mobileLoginRoute.indexOf("if (hasTemporaryPassword)"),
  mobileLoginRoute.indexOf("const token = signMobileToken", mobileLoginRoute.indexOf("if (hasTemporaryPassword)"))
)
assert.ok(mobileTemporaryPasswordBlock.includes("requiresPasswordReset: true"))
assert.equal(
  mobileTemporaryPasswordBlock.includes("data: { password: null }"),
  false,
  "Mobile temporary-password login must also remain retryable until setup succeeds"
)

const sessionPreparationIndex = resetRoute.indexOf("const sessionToken")
const passwordUpdateIndex = resetRoute.indexOf("await db.client.update")
const cookieFailureGuardIndex = resetRoute.indexOf("catch (sessionError)")
assert.ok(sessionPreparationIndex >= 0 && sessionPreparationIndex < passwordUpdateIndex)
assert.ok(cookieFailureGuardIndex > passwordUpdateIndex)
assert.match(resetRoute, /RESET_TOKEN_INVALID/)
assert.match(resetRoute, /const sessionToken = isJWTConfigured\(\)/)
assert.match(resetRoute, /requiresSignIn: !sessionToken/)
assert.match(forgotRoute, /buildStudioUrl\(\{/)
assert.match(forgotRoute, /path: "\/reset-password"/)
assert.match(resetPage, /res\.json\(\)\.catch\(\(\) => null\)/)

assert.match(changePasswordRoute, /verifyClientTokenFromRequest\(request, subdomain\)/)
assert.match(changePasswordRoute, /isSameOriginPost\(request\)/)
assert.match(changePasswordRoute, /bcrypt\.compare\(currentPassword, currentHash\)/)
assert.match(changePasswordRoute, /resetToken: null[\s\S]{0,80}resetTokenExpiry: null/)
assert.match(passwordSettings, /Current Password/)
assert.match(passwordSettings, /Change Password/)

const profileTabIndex = accountPage.indexOf('<TabsContent value="profile">')
const passwordSettingsIndex = accountPage.indexOf("<ClientPasswordSettings")
assert.ok(
  profileTabIndex >= 0 && passwordSettingsIndex > profileTabIndex,
  "Signed-in customers should be able to change their password from the Profile tab"
)

console.log("Client password recovery logic passed.")
