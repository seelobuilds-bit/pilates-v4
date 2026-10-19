// Regression checks for the 19 Oct 2026 security audit fixes. One section per finding.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

// Secrets must be set before the token modules load (mobile-auth reads them at import).
process.env.JWT_SECRET = "security-audit-test-jwt-secret"
delete process.env.MOBILE_JWT_SECRET

/* eslint-disable @typescript-eslint/no-require-imports */
const jwt = require("jsonwebtoken") as typeof import("jsonwebtoken")
const staffReset = require("../../src/lib/staff-reset-token") as typeof import("../../src/lib/staff-reset-token")
const optOut = require("../../src/lib/marketing/opt-out") as typeof import("../../src/lib/marketing/opt-out")
const tokenPayloads = require("../../src/lib/login-token-payloads") as typeof import("../../src/lib/login-token-payloads")
const mobileAuth = require("../../src/lib/mobile-auth") as typeof import("../../src/lib/mobile-auth")
const teacherInvite = require("../../src/lib/teacher-invite") as typeof import("../../src/lib/teacher-invite")
const teacherSelect = require("../../src/lib/teacher-public-select") as typeof import("../../src/lib/teacher-public-select")
const classFlows = require("../../src/lib/class-flows/content-update") as typeof import("../../src/lib/class-flows/content-update")
const mediaHeaders = require("../../src/lib/media-response-headers") as typeof import("../../src/lib/media-response-headers")
const teacherSession = require("../../src/lib/teacher-session-access") as typeof import("../../src/lib/teacher-session-access")
const loginLimits = require("../../src/lib/login-attempt-limits") as typeof import("../../src/lib/login-attempt-limits")
/* eslint-enable @typescript-eslint/no-require-imports */

function readSource(path: string) {
  return readFileSync(join(process.cwd(), path), "utf8")
}

function count(source: string, needle: string) {
  return source.split(needle).length - 1
}

const FULL_USER_INCLUDE = /user:\s*true/

// 1. Staff password reset: only a plain token string is looked up, and tokens are stored hashed.
{
  assert.equal(staffReset.parseStaffResetToken({ not: "" }), null, "an object must never be used as a token")
  assert.equal(staffReset.parseStaffResetToken(["a".repeat(64)]), null)
  assert.equal(staffReset.parseStaffResetToken(""), null)
  assert.equal(staffReset.parseStaffResetToken("abc"), null)
  assert.equal(staffReset.parseStaffResetToken(`sha256:${"a".repeat(64)}`), null, "a stored hash is not a token")
  assert.equal(staffReset.parseStaffResetToken(` ${"A".repeat(64)} `), "a".repeat(64))

  const { token, storedToken } = staffReset.createStaffResetToken()
  assert.match(token, /^[a-f0-9]{64}$/)
  assert.ok(storedToken.startsWith("sha256:"))
  assert.notEqual(storedToken, token)
  assert.equal(storedToken, staffReset.hashStaffResetToken(token))
  assert.deepEqual(staffReset.staffResetTokenLookupValues(token), [storedToken, token], "old raw links still work until they expire")

  // Knowing a stored hash must not open the link: its hex part looks like a token but matches neither form.
  const hexPart = storedToken.slice("sha256:".length)
  assert.ok(!staffReset.staffResetTokenLookupValues(hexPart).includes(storedToken))

  const resetRoute = readSource("src/app/api/auth/reset-password/route.ts")
  assert.ok(resetRoute.includes("parseStaffResetToken(rawToken)"))
  assert.ok(resetRoute.includes("resetToken: { in: staffResetTokenLookupValues(token) }"))
  assert.ok(!/resetToken:\s*token\b/.test(resetRoute), "the raw body token must not reach the query")
  assert.ok(resetRoute.includes('...(mode === "setup" ? { email: user.email } : {})'), "a normal reset no longer returns the email")

  for (const writer of [
    "src/app/api/auth/forgot-password/route.ts",
    "src/app/api/hq/users/route.ts",
    "src/app/api/hq/studios/route.ts",
    "src/app/api/hq/sales/leads/[leadId]/convert/route.ts",
    "src/app/api/studio/teachers/route.ts",
  ]) {
    const source = readSource(writer)
    assert.ok(source.includes("createStaffResetToken()"), `${writer} must create hashed staff tokens`)
    assert.ok(!/resetToken:\s*(setupToken|resetToken)\b/.test(source), `${writer} must store only the hashed token`)
  }
  assert.ok(readSource("src/lib/reformed-launch-emails.ts").includes("resetToken: hashStaffResetToken(token)"))
}

// 2. Marketing opt-out links: their own key, never a member or app login; old links still opt out.
{
  const fresh = optOut.createMarketingOptOutToken({ studioId: "studio_1", clientId: "client_1", channel: "EMAIL" })
  assert.ok(fresh)
  assert.equal(optOut.verifyMarketingOptOutToken(fresh)?.clientId, "client_1")
  assert.throws(() => jwt.verify(fresh!, process.env.JWT_SECRET!), "new opt-out links aren't signed with the login secret")

  const legacy = jwt.sign(
    { studioId: "studio_1", clientId: "client_1", channel: "SMS", purpose: "marketing-opt-out" },
    process.env.JWT_SECRET!,
    { expiresIn: "365d" }
  )
  assert.equal(optOut.verifyMarketingOptOutToken(legacy)?.channel, "SMS", "links already sent keep working")
  assert.equal(tokenPayloads.isClientLoginPayload(jwt.verify(legacy, process.env.JWT_SECRET!)), false)
  assert.equal(mobileAuth.verifyMobileToken(legacy), null)
  assert.equal(optOut.verifyMarketingOptOutToken(jwt.sign({ studioId: "s", clientId: "c", channel: "EMAIL" }, process.env.JWT_SECRET!)), null)

  const memberLogin = jwt.sign({ clientId: "client_1", studioId: "studio_1", email: "a@b.test" }, process.env.JWT_SECRET!)
  assert.equal(tokenPayloads.isClientLoginPayload(jwt.verify(memberLogin, process.env.JWT_SECRET!)), true)
  assert.equal(tokenPayloads.isClientLoginPayload({ clientId: "", studioId: "s" }), false)
  assert.equal(tokenPayloads.isClientLoginPayload(null), false)

  const appLogin = mobileAuth.signMobileToken({
    sub: "client_1",
    actorType: "CLIENT",
    role: "CLIENT",
    studioId: "studio_1",
    studioSubdomain: "demo",
    email: "a@b.test",
    firstName: "A",
    lastName: "B",
    teacherId: null,
    clientId: "client_1",
  })
  assert.equal(mobileAuth.verifyMobileToken(appLogin!)?.sub, "client_1")

  assert.ok(readSource("src/lib/client-auth.ts").includes("isClientLoginPayload(decoded)"))
}

// 3. Teacher invites and invoices: no takeover of existing logins, no login data in responses.
{
  const decide = teacherInvite.decideTeacherInviteForExistingUser
  assert.deepEqual(decide(null, "studio_1"), { ok: true, needsSetupLink: true })
  for (const role of ["OWNER", "HQ_ADMIN", "SALES_AGENT"]) {
    const decision = decide({ role, password: "hash", teacher: null }, "studio_1")
    assert.equal(decision.ok, false, `${role} logins must never be attached as teachers`)
  }
  assert.equal(decide({ role: "TEACHER", password: "hash", teacher: { studioId: "studio_2" } }, "studio_1").ok, false)
  assert.deepEqual(
    decide({ role: "TEACHER", password: "hash", teacher: { studioId: "studio_1" } }, "studio_1"),
    { ok: false, status: 400, error: "Teacher already exists at this studio" }
  )
  assert.deepEqual(decide({ role: "TEACHER", password: "hash", teacher: null }, "studio_1"), { ok: true, needsSetupLink: false })
  assert.deepEqual(decide({ role: "TEACHER", password: "", teacher: null }, "studio_1"), { ok: true, needsSetupLink: true })

  const teachersRoute = readSource("src/app/api/studio/teachers/route.ts")
  assert.ok(teachersRoute.includes("decideTeacherInviteForExistingUser(existingUser, auth.studioId)"))
  assert.ok(!teachersRoute.includes("Invite link:"), "invite links must not be written to the server logs")

  const invoices = readSource("src/app/api/studio/teachers/[teacherId]/invoices/route.ts")
  assert.ok(!FULL_USER_INCLUDE.test(invoices))
  assert.ok(invoices.includes("where: { id: teacherId, studioId: session.user.studioId }"), "invoice teacher must be in the owner's studio")
  const invoice = readSource("src/app/api/studio/teachers/[teacherId]/invoices/[invoiceId]/route.ts")
  assert.ok(!FULL_USER_INCLUDE.test(invoice))
  assert.ok(!invoice.includes("studio: true"))

  for (const path of [
    "src/lib/reporting/entity-loaders.ts",
    "src/app/api/booking/[subdomain]/my-bookings/route.ts",
    "src/app/api/booking/[subdomain]/waitlist/[waitlistId]/route.ts",
  ]) {
    assert.ok(!/teacher:\s*\{\s*include:\s*\{\s*user:\s*true/.test(readSource(path)), `${path} must not return full teacher logins`)
  }
  assert.ok(readSource("src/lib/reporting/entity-loaders.ts").includes("withoutLoginSecrets(clientRow)"))

  const publicUser = teacherSelect.publicTeacherSelect.user.select as Record<string, unknown>
  assert.deepEqual(Object.keys(publicUser).sort(), ["firstName", "lastName"])
  assert.ok(!("payrollHourlyRate" in teacherSelect.publicTeacherSelect))
  assert.ok(!("password" in teacherSelect.studioTeacherContactSelect.user.select))
  assert.deepEqual(
    teacherSelect.withoutLoginSecrets({ id: "c1", password: "hash", resetToken: "tok", email: "a@b.test" }),
    { id: "c1", email: "a@b.test" }
  )
}

// 4. Class-flow saves accept only the item's own fields.
{
  const picked = classFlows.pickClassFlowContentUpdate({
    id: "content_1",
    title: "Footwork",
    createdByTeacher: { update: { user: { update: { role: "HQ_ADMIN" } } } },
    category: { update: { studioId: "other" } },
    progress: { deleteMany: {} },
    createdByTeacherId: "teacher_x",
    tags: ["core", 7],
    duration: 12.4,
    inspirationTimestampSeconds: -5,
    type: "SCRIPT",
    difficulty: "ADVANCED",
    isPublished: "yes",
  })
  assert.deepEqual(picked, {
    title: "Footwork",
    tags: ["core"],
    duration: 12,
    inspirationTimestampSeconds: 0,
    difficulty: "ADVANCED",
  })

  const ownerForm = classFlows.pickClassFlowContentUpdate({
    title: "T",
    description: "D",
    type: "VIDEO",
    difficulty: "BEGINNER",
    categoryId: "cat_1",
    videoUrl: "https://example.test/v",
    pdfUrl: "",
    thumbnailUrl: null,
    duration: 0,
    tags: [],
    isPublished: true,
    isFeatured: false,
    order: 3,
    articleContent: null,
    inspirationTimestampSeconds: null,
  })
  assert.equal(Object.keys(ownerForm).length, 15, "every field the editors send is still saved")

  const route = readSource("src/app/api/studio/class-flows/content/route.ts")
  assert.ok(route.includes("pickClassFlowContentUpdate(body)"))
  assert.ok(!route.includes("...updateData"))
  assert.equal(count(route, "canChangeClassFlowContent(session.user, existing)"), 2, "edit and delete check who added the item")

  const canChange = classFlows.canChangeClassFlowContent
  assert.equal(canChange({ role: "OWNER", teacherId: null }, { createdByTeacherId: "t2" }), true)
  assert.equal(canChange({ role: "TEACHER", teacherId: "t1" }, { createdByTeacherId: "t1" }), true)
  assert.equal(canChange({ role: "TEACHER", teacherId: "t1" }, { createdByTeacherId: "t2" }), false)
  assert.equal(canChange({ role: "TEACHER", teacherId: "t1" }, { createdByTeacherId: null }), false, "owner's items are the owner's")
  assert.equal(canChange({ role: "TEACHER", teacherId: null }, { createdByTeacherId: null }), false)
}

// 5. Uploaded files can't run as pages on our address.
{
  const svg = mediaHeaders.buildPrivateMediaSecurityHeaders("image/svg+xml", "hq/website-copy/x/logos/1-logo.svg")
  assert.equal(svg["x-content-type-options"], "nosniff")
  assert.equal(svg["content-security-policy"], "sandbox; default-src 'none'")
  assert.equal(svg["content-disposition"], "attachment; filename*=UTF-8''1-logo.svg")
  assert.equal(svg["cache-control"], "private, no-store")

  const html = mediaHeaders.buildPrivateMediaSecurityHeaders("text/html; charset=utf-8", "studio/s1/page.html")
  assert.ok(html["content-disposition"].startsWith("attachment"))
  assert.equal(mediaHeaders.buildPrivateMediaSecurityHeaders(null, "a/b")["content-disposition"].startsWith("attachment"), true)

  const png = mediaHeaders.buildPrivateMediaSecurityHeaders("image/png", "studio/s1/a.png")
  assert.equal(png["content-disposition"], "inline")
  assert.equal(png["content-security-policy"], "sandbox; default-src 'none'")
  const pdf = mediaHeaders.buildPrivateMediaSecurityHeaders("application/pdf", "studio/s1/waiver.pdf")
  assert.equal(pdf["content-disposition"], "inline", "PDFs still open in the browser")
  assert.equal(pdf["content-security-policy"], undefined)
  assert.equal(mediaHeaders.buildPrivateMediaSecurityHeaders("video/mp4", "v.mp4")["content-disposition"], "inline")

  const mediaRoute = readSource("src/app/api/media/route.ts")
  assert.ok(mediaRoute.includes("buildPrivateMediaSecurityHeaders("))
  assert.ok(!mediaRoute.includes('"cache-control",'), "the stored cache setting is no longer passed through")

  const upload = readSource("src/app/api/website-copy/upload/route.ts")
  assert.ok(!upload.includes("image/svg+xml"))
  assert.ok(upload.includes("if (!file.type || !allowedTypes.has(file.type))"))
  assert.ok(upload.includes('if (!request.headers.get("origin") || !isSameOriginPost(request))'))
}

// 6. App payments are owner-only (role check is the only change in these payment routes).
{
  const list = readSource("src/app/api/mobile/payments/route.ts")
  const detail = readSource("src/app/api/mobile/payments/[paymentId]/route.ts")
  assert.equal(count(list, 'if (decoded.role !== "OWNER") {'), 2, "GET and POST are owner-only")
  assert.equal(count(detail, 'if (decoded.role !== "OWNER") {'), 1)
  assert.ok(!list.includes('["OWNER", "TEACHER"]') && !detail.includes('["OWNER", "TEACHER"]'))
}

// 7. Removed or deactivated teachers lose access at once.
{
  const check = teacherSession.isActiveTeacherSession
  assert.equal(check({ role: "OWNER", teacherId: null }, null), true)
  assert.equal(check({ role: "TEACHER", teacherId: null }, null), false, "a teacher session with no teacher id is refused")
  assert.equal(check({ role: "TEACHER", teacherId: "t1", studioId: "s1" }, null), false, "deactivated or deleted teacher")
  assert.equal(check({ role: "TEACHER", teacherId: "t1", studioId: "s1" }, { id: "t1", studioId: "s1" }), true)
  assert.equal(check({ role: "TEACHER", teacherId: "t1", studioId: "s1" }, { id: "t1", studioId: "s2" }), false)

  assert.ok(readSource("src/lib/auth.ts").includes("if (!user.teacher?.isActive) {"))
  assert.ok(readSource("src/lib/session.ts").includes("isActiveTeacherSession(session.user, teacher)"))
  assert.ok(readSource("src/app/api/mobile/auth/login/route.ts").includes("user.teacher.isActive"))
  const mobileContext = readSource("src/lib/mobile-auth-context.ts")
  assert.ok(mobileContext.includes('auth.decoded.role === "TEACHER"') && mobileContext.includes("isActive: true"))

  assert.ok(readSource("src/app/api/support/conversations/route.ts").includes('(role === "TEACHER" && !teacherId) || !userId'))
  for (const path of [
    "src/app/api/support/conversations/[id]/route.ts",
    "src/app/api/support/conversations/[id]/messages/route.ts",
  ]) {
    const source = readSource(path)
    assert.ok(source.includes("Boolean(teacherId) && conversation.teacherId === teacherId"), path)
    assert.ok(source.includes("Boolean(userId) && conversation.userId === userId"), path)
  }
}

// 8. Course library and affiliate data stay inside each studio, without teacher pay.
{
  const courses = readSource("src/app/api/vault/courses/route.ts")
  assert.ok(!courses.includes("!scopedStudioId && !myEnrolled"), "?myEnrolled no longer lists every studio")
  assert.ok(courses.includes("const where: Record<string, unknown> = { studioId: scopedStudioId }"))
  for (const path of [
    "src/app/api/vault/courses/route.ts",
    "src/app/api/vault/courses/[courseId]/route.ts",
    "src/app/api/vault/enrollments/route.ts",
    "src/app/api/vault/subscription/chat/route.ts",
    "src/app/api/vault/affiliates/route.ts",
    "src/app/api/booking/[subdomain]/community-chat/route.ts",
    "src/app/api/class-flows/route.ts",
    "src/app/api/class-flows/[contentId]/route.ts",
    "src/app/api/studio/class-flows/admin/route.ts",
    "src/app/api/studio/class-flows/content/route.ts",
  ]) {
    const source = readSource(path)
    assert.ok(!/(teacher|creator|createdByTeacher):\s*\{\s*include:\s*\{\s*user:/.test(source), `${path} must not return full teacher rows (pay rates)`)
  }
  const modules = readSource("src/app/api/vault/courses/[courseId]/modules/route.ts")
  const modulesGet = modules.slice(modules.indexOf("export async function GET"), modules.indexOf("export async function POST"))
  assert.ok(modulesGet.includes("if (!session?.user?.studioId)"))
  assert.ok(modulesGet.includes("where: { id: courseId, studioId: session.user.studioId }"))
  const affiliates = readSource("src/app/api/vault/affiliates/route.ts")
  assert.ok(affiliates.includes("course: { studioId: session.user.studioId },"))
  assert.ok(affiliates.includes("where: { id: courseId, studioId: session.user.studioId }"))
}

// 9. Public owner sign-up is closed.
{
  const register = readSource("src/app/api/auth/register/route.ts")
  assert.ok(register.includes("status: 410"))
  assert.ok(!register.includes("db.user.create"))
  assert.ok(!readSource("src/app/(auth)/register/page.tsx").includes("/api/auth/register"))
}

// 10. Shared password-guessing limit: counted before the password check, tight per email+address.
{
  const keys = loginLimits.loginAttemptKeys({ email: " Jane@Studio.test ", ip: "203.0.113.9" })
  assert.equal(keys.length, 3)
  const [pair, account, address] = keys
  assert.ok(pair.key.startsWith("login:pair:") && account.key.startsWith("login:acct:"))
  assert.ok(keys.every(({ key }) => !key.toLowerCase().includes("jane")), "emails are stored hashed")
  assert.equal(pair.limit, loginLimits.PAIR_ATTEMPT_LIMIT)
  assert.equal(account.limit, loginLimits.ACCOUNT_ATTEMPT_LIMIT)
  assert.deepEqual(address, { key: "login:ip:203.0.113.9", limit: loginLimits.IP_ATTEMPT_LIMIT })
  assert.ok(loginLimits.PAIR_ATTEMPT_LIMIT < loginLimits.ACCOUNT_ATTEMPT_LIMIT, "guessing from elsewhere can't easily lock the owner out")

  const elsewhere = loginLimits.loginAttemptKeys({ email: "jane@studio.test", ip: "198.51.100.77" })
  assert.notEqual(elsewhere[0].key, pair.key, "each address has its own tight count")
  assert.equal(elsewhere[1].key, account.key)
  const unknown = loginLimits.loginAttemptKeys({ email: "a@b.test", ip: "unknown" })
  assert.equal(unknown.length, 2, "no address: still limited per email")

  const over = (key: string, attempts: number) => loginLimits.isOverLoginLimit([{ key, attempts }], keys)
  assert.equal(over(pair.key, loginLimits.PAIR_ATTEMPT_LIMIT), false, "the 10th attempt is still allowed")
  assert.equal(over(pair.key, loginLimits.PAIR_ATTEMPT_LIMIT + 1), true)
  assert.equal(over(account.key, loginLimits.PAIR_ATTEMPT_LIMIT + 1), false)
  assert.equal(over(account.key, loginLimits.ACCOUNT_ATTEMPT_LIMIT + 1), true)
  assert.equal(over(address.key, loginLimits.IP_ATTEMPT_LIMIT + 1), true)

  assert.equal(loginLimits.loginRequestIp(new Headers({ "x-forwarded-for": "198.51.100.4, 10.0.0.1" })), "198.51.100.4")
  assert.equal(loginLimits.loginRequestIp({ "x-forwarded-for": "198.51.100.5" }), "198.51.100.5")
  assert.equal(loginLimits.loginRequestIp(undefined), null)

  for (const path of [
    "src/lib/auth.ts",
    "src/app/api/booking/[subdomain]/login/route.ts",
    "src/app/api/mobile/auth/login/route.ts",
  ]) {
    const source = readSource(path)
    const counted = source.indexOf("registerLoginAttempt(attemptKeys)")
    assert.ok(counted > 0, `${path} counts the attempt`)
    assert.ok(counted < source.indexOf("bcrypt.compare("), `${path} counts before checking the password`)
    assert.ok(source.includes("recordLoginSuccess(attemptKeys)"), `${path} gives a correct password its attempt back`)
  }
  const auth = readSource("src/lib/auth.ts")
  assert.ok(
    auth.indexOf("throw new Error(LOGIN_RATE_LIMITED_ERROR)") < auth.indexOf("try {"),
    "the limit error is thrown outside the try that turns errors into a plain failed login"
  )
  assert.ok(
    auth.indexOf("if (!user.teacher?.isActive)") < auth.indexOf("recordLoginSuccess(attemptKeys)"),
    "a deactivated teacher's correct password doesn't clear the count"
  )
  const guard = readSource("src/lib/login-attempt-guard.ts")
  assert.ok(guard.includes('RETURNING "key", "attempts"'), "each count is one atomic statement")
  const sql = readSource("prisma/sql/add_login_attempt_limits.sql")
  assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS "LoginAttemptBucket"') && sql.includes('"attempts" INTEGER'))
  assert.ok(sql.includes("ENABLE ROW LEVEL SECURITY") && sql.includes("FROM anon, authenticated"))
}

console.log("Security audit (19 Oct 2026) regression checks passed.")
