// Regression checks for the 11 Nov 2026 security overhaul. One section per finding.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

/* eslint-disable @typescript-eslint/no-require-imports */
const retired = require("../../src/lib/retired-default-passwords") as typeof import("../../src/lib/retired-default-passwords")
const enrollmentScope = require("../../src/lib/vault/enrollment-list-scope") as typeof import("../../src/lib/vault/enrollment-list-scope")
const memberLesson = require("../../src/lib/vault/member-lesson-view") as typeof import("../../src/lib/vault/member-lesson-view")
/* eslint-enable @typescript-eslint/no-require-imports */

function readSource(path: string) {
  return readFileSync(join(process.cwd(), path), "utf8")
}

// 1. "Add Client" no longer stores a shared starting password, and the old one is refused everywhere.
{
  assert.equal(retired.isRetiredDefaultClientPassword("client123"), true)
  assert.equal(retired.isRetiredDefaultClientPassword("Client123"), false, "only the exact retired password")
  assert.equal(retired.isRetiredDefaultClientPassword(["client123"]), false, "callers pass the text they compare")
  assert.equal(retired.isRetiredDefaultClientPassword(undefined), false)

  const addClient = readSource("src/app/api/studio/clients/route.ts")
  assert.ok(!addClient.includes("bcrypt"), "Add Client must not create any password")
  assert.ok(!/password:\s*tempPassword/.test(addClient))
  assert.ok(addClient.includes("withoutLoginSecrets(client)"), "the new member's row is returned without login secrets")
  assert.ok(addClient.includes('email: { equals: email, mode: "insensitive" }'), "duplicate check ignores capitals")

  const editClient = readSource("src/app/api/studio/clients/[clientId]/route.ts")
  assert.ok(editClient.includes("NextResponse.json(withoutLoginSecrets(updatedClient))"))

  // Every member sign-in refuses it, comparing the same text it gives to bcrypt.
  const webLogin = readSource("src/app/api/booking/[subdomain]/login/route.ts")
  assert.ok(webLogin.includes("isRetiredDefaultClientPassword(String(password))"))
  assert.ok(webLogin.includes("bcrypt.compare(String(password), passwordHash)"))
  const appLogin = readSource("src/app/api/mobile/auth/login/route.ts")
  assert.ok(appLogin.includes('const password = String(body?.password || "")'))
  assert.ok(appLogin.includes("isRetiredDefaultClientPassword(password)"))
  assert.ok(readSource("src/app/api/mobile/auth/view-as/route.ts").includes("isRetiredDefaultClientPassword(parsed.password)"))

  // It can't be chosen again either.
  for (const route of [
    "src/app/api/booking/[subdomain]/register/route.ts",
    "src/app/api/booking/[subdomain]/reset-password/route.ts",
    "src/app/api/booking/[subdomain]/change-password/route.ts",
    "src/app/api/booking/[subdomain]/gifts/register/route.ts",
    "src/app/api/mobile/auth/register/route.ts",
    "src/app/api/studio/clients/[clientId]/one-time-password/route.ts",
  ]) {
    assert.ok(readSource(route).includes("isRetiredDefaultClientPassword("), `${route} must refuse the retired password`)
  }
}

// 2. Vault enrolment list: "mine", or the owner's own studio. Never wider.
{
  const owner = { id: "u1", role: "OWNER", studioId: "studio-a", teacherId: null }
  for (const param of [null, undefined, "", "0", "false", "x", "TRUE", "1"]) {
    const scope = enrollmentScope.resolveVaultEnrollmentListScope({ myEnrollmentsParam: param, user: owner })
    assert.ok(scope.ok && !scope.mine, `"${param}" is the studio view`)
    assert.deepEqual(scope.where, { course: { studioId: "studio-a" } }, `"${param}" must stay inside the owner's studio`)
  }
  const mine = enrollmentScope.resolveVaultEnrollmentListScope({
    myEnrollmentsParam: "true",
    user: { id: "u2", role: "TEACHER", studioId: "studio-a", teacherId: "t2" },
  })
  assert.ok(mine.ok && mine.mine)
  assert.deepEqual(mine.where, { OR: [{ teacherId: "t2" }, { userId: "u2" }] })

  const teacher = enrollmentScope.resolveVaultEnrollmentListScope({
    myEnrollmentsParam: "0",
    user: { id: "u2", role: "TEACHER", studioId: "studio-a", teacherId: "t2" },
  })
  assert.ok(!teacher.ok && teacher.status === 403, "a teacher has no studio view")
  const hq = enrollmentScope.resolveVaultEnrollmentListScope({ myEnrollmentsParam: null, user: { id: "u3", role: "HQ_ADMIN", studioId: null } })
  assert.ok(!hq.ok && hq.status === 401)
  assert.ok(!enrollmentScope.resolveVaultEnrollmentListScope({ myEnrollmentsParam: "true", user: null }).ok)

  const route = readSource("src/app/api/vault/enrollments/route.ts")
  assert.ok(route.includes("resolveVaultEnrollmentListScope("))
  assert.ok(!route.includes("!myEnrollments"), "the old truthiness test must be gone")
  assert.ok(route.includes("{ id: courseId, studioId: scope.studioId }"), "a named course must be the owner's own")
}

// 3. Vault course routes: owner or creator only, and section/video ids tied to the course.
{
  /* eslint-disable-next-line @typescript-eslint/no-require-imports */
  const editor = require("../../src/lib/vault/course-editor-rules") as typeof import("../../src/lib/vault/course-editor-rules")
  const course = { studioId: "studio-a", creatorId: "t1" }
  assert.equal(editor.canEditVaultCourse({ role: "OWNER", studioId: "studio-a" }, course), true)
  assert.equal(editor.canEditVaultCourse({ role: "OWNER", studioId: "studio-b" }, course), false, "another studio's owner")
  assert.equal(editor.canEditVaultCourse({ role: "TEACHER", studioId: "studio-a", teacherId: "t1" }, course), true, "the creator")
  assert.equal(editor.canEditVaultCourse({ role: "TEACHER", studioId: "studio-a", teacherId: "t2" }, course), false, "another teacher")
  assert.equal(editor.canEditVaultCourse({ role: "TEACHER", studioId: "studio-a", teacherId: null }, { studioId: "studio-a", creatorId: null }), false)
  assert.equal(editor.canEditVaultCourse({ role: "SALES_AGENT", studioId: "studio-a" }, course), false)
  assert.equal(editor.canEditVaultCourse(null, course), false)

  assert.equal(editor.isVaultId("abc"), true)
  assert.equal(editor.isVaultId({ not: "" }), false, "an object is never an id")
  assert.equal(editor.isVaultId(""), false)
  assert.deepEqual(editor.vaultLessonInCourseWhere("l1", "c1"), { id: "l1", module: { courseId: "c1" } })
  assert.deepEqual(editor.vaultModuleInCourseWhere("m1", "c1"), { id: "m1", courseId: "c1" })
  assert.deepEqual(editor.parseVaultOrderList([{ id: "a", order: 0 }, { id: "b", order: 1 }]), [{ id: "a", order: 0 }, { id: "b", order: 1 }])
  assert.equal(editor.parseVaultOrderList([{ id: { not: "" }, order: 0 }]), null)
  assert.equal(editor.parseVaultOrderList([{ id: "a", order: -1 }]), null)
  assert.equal(editor.parseVaultOrderList("x"), null)

  const lessons = readSource("src/app/api/vault/courses/[courseId]/modules/[moduleId]/lessons/route.ts")
  const moduleRoute = readSource("src/app/api/vault/courses/[courseId]/modules/[moduleId]/route.ts")
  const modules = readSource("src/app/api/vault/courses/[courseId]/modules/route.ts")
  const courseRoute = readSource("src/app/api/vault/courses/[courseId]/route.ts")
  for (const [name, source] of Object.entries({ lessons, moduleRoute })) {
    assert.ok(!source.includes("requireOwnedVaultCourse"), `${name}: the studio-only check is replaced`)
    assert.ok(!/where:\s*\{\s*id:\s*(lessonId|moduleId|l\.id|m\.id)\s*\}/.test(source), `${name}: no write by a bare id from the request`)
  }
  assert.equal(lessons.split("requireVaultCourseEditor(courseId, session.user)").length - 1, 3, "create, edit and delete")
  assert.equal(lessons.split("vaultLessonInCourseWhere(").length - 1, 3, "reorder, edit and delete look the video up inside the course")
  assert.ok(lessons.includes("vaultModuleInCourseWhere(moduleId, courseId)"), "a new video goes into one of the course's sections")
  assert.equal(moduleRoute.split("vaultModuleInCourseWhere(moduleId, courseId)").length - 1, 2)
  assert.equal(modules.split("requireVaultCourseEditor(courseId, session.user)").length - 1, 2)
  assert.ok(modules.includes("vaultModuleInCourseWhere(m.id, courseId)"))
  assert.equal(courseRoute.split("requireVaultCourseEditor(courseId, session.user)").length - 1, 2, "edit and delete a course")
}

// 4. A member or visitor never gets the server-only video-copy details, and nothing of a locked video.
{
  const lesson = {
    id: "l1", title: "Paid", isPreview: false, videoUrl: "/api/media?path=studio/s/vault/a.mp4", pdfUrl: "x.pdf",
    textContent: "secret", quizContent: "quiz", resources: [{ url: "r" }],
    muxAssetId: "a", muxPlaybackId: "p", muxStatus: "ready", muxSourceUrl: "/api/media?path=studio/s/vault/a.mp4", muxCheckedAt: new Date(),
  }
  const locked = memberLesson.toMemberVaultLesson(lesson, { locked: true }) as Record<string, unknown>
  assert.ok(!Object.keys(locked).some((key) => key.startsWith("mux")), "no video-copy field leaves the server")
  assert.equal(locked.videoUrl, null)
  assert.equal(locked.pdfUrl, null)
  assert.equal(locked.textContent, null)
  assert.equal(locked.quizContent, null)
  assert.deepEqual(locked.resources, [])
  assert.equal(locked.title, "Paid", "the title still shows on the sales page")
  assert.ok(!JSON.stringify(locked).includes("a.mp4"), "the stored file's address is gone")

  const unlocked = memberLesson.toMemberVaultLesson(lesson, { locked: false }) as Record<string, unknown>
  assert.ok(!Object.keys(unlocked).some((key) => key.startsWith("mux")))
  assert.equal(unlocked.videoUrl, lesson.videoUrl, "a member who has access still gets the video")
  assert.equal(lesson.muxSourceUrl, "/api/media?path=studio/s/vault/a.mp4", "the stored row is not changed")

  const courseRoute = readSource("src/app/api/vault/courses/[courseId]/route.ts")
  assert.ok(courseRoute.includes("const responseCourse = hasStudioStaffScope"))
  assert.ok(courseRoute.includes("toMemberVaultLesson(lesson, { locked: !hasProtectedContentAccess && !lesson.isPreview })"))
}

console.log("Security overhaul (11 Nov 2026) regression checks passed.")

// 5. Set-up-script passwords (head office, demo studio, review studio) never open any account.
{
  // The shared member default is still covered, and the list is checked by exact text.
  assert.equal(retired.isRetiredPassword("client123"), true)
  assert.equal(retired.isRetiredPassword("client123 "), false)
  assert.equal(retired.isRetiredPassword(""), false)
  assert.equal(retired.isRetiredPassword(null), false)
  // Every fixed password written in the set-up scripts is on the list.
  const seedFiles = [
    "prisma/seed.ts",
    "scripts/seed-demo-studio.ts",
    "scripts/seed-reformed-apple-review.ts",
    "prisma/seed-synthetic-studios.ts",
  ]
  let seen = 0
  for (const file of seedFiles) {
    const src = readSource(file)
    for (const pattern of [
      /bcrypt\.hash\(\s*"([^"]+)"/g,
      /PASSWORD\s*=\s*"([^"]+)"/g,
      /(?:password|Password)\s*=\s*process\.env\.[A-Z_]+\s*\|\|\s*"([^"]+)"/g,
      /(?:const|let)\s+\w*[Pp]assword\w*\s*=\s*"([^"]+)"/g,
    ]) {
      for (const match of src.matchAll(pattern)) {
        seen += 1
        assert.equal(retired.isRetiredPassword(match[1]), true, `a fixed password in ${file} must be retired`)
      }
    }
  }
  assert.ok(seen >= 8, "the set-up scripts' fixed passwords were found")

  // Staff sign-in on the web, in the app, in switch view and for HQ support access refuses them.
  assert.ok(readSource("src/lib/auth.ts").includes("isRetiredPassword(credentials.password)"))
  assert.ok(readSource("src/app/api/mobile/auth/login/route.ts").includes("!isRetiredPassword(password) && (await bcrypt.compare(password, user.password))"))
  assert.ok(readSource("src/app/api/mobile/auth/view-as/route.ts").includes("!user.password || isRetiredDefaultClientPassword(parsed.password) || !(await bcrypt.compare(parsed.password, user.password))"))
  assert.ok(readSource("src/app/api/hq/studios/[studioId]/support-access/route.ts").includes("isRetiredPassword(password)"))
  // And a staff member can't pick one when resetting.
  assert.ok(readSource("src/app/api/auth/reset-password/route.ts").includes("isRetiredPassword(password)"))
}

// 6. Checkout always needs the member's own sign-in (S4 / BK-1, BK-3); the shop never edits members
//    (S15 / BK-2); "forgot password" works while a set-up link is pending (TOK-14); exact email
//    matching (TOK-5).
{
  const intent = readSource("src/app/api/booking/[subdomain]/create-payment-intent/route.ts")
  assert.match(intent, /const decoded = await verifyClientTokenFromRequest\(request, subdomain\)\n    if \(!decoded\) \{\n      return NextResponse\.json\(\n        \{ error: CLIENT_SIGN_IN_REQUIRED_MESSAGE, code: "CLIENT_SESSION_REQUIRED" \},\n        \{ status: 401 \}/)
  assert.ok(!/email: clientEmail,\n\s+studioId: studio\.id/.test(intent), "no member is looked up by a typed email")
  assert.ok(!intent.includes("db.client.create("), "checkout never creates a member")

  const oldCheckout = readSource("src/app/api/booking/[subdomain]/checkout/route.ts")
  assert.match(oldCheckout, /if \(OLD_GUEST_CHECKOUT_RETIRED\) \{\n\s+return NextResponse\.json\([\s\S]{0,200}status: 410/)
  assert.ok(oldCheckout.includes("const OLD_GUEST_CHECKOUT_RETIRED = true"))

  const store = readSource("src/app/api/booking/[subdomain]/store/checkout/route.ts")
  assert.equal((store.match(/update: \{\},/g) || []).length, 2, "both shop upserts leave an existing member alone")
  assert.ok(!/client\.upsert\([\s\S]{0,600}isActive: true/.test(store), "the shop never switches a removed member back on")

  /* eslint-disable @typescript-eslint/no-require-imports */
  const publicSecurity = require("../../src/lib/public-request-security") as typeof import("../../src/lib/public-request-security")
  const exact = require("../../src/lib/exact-email-match") as typeof import("../../src/lib/exact-email-match")
  /* eslint-enable @typescript-eslint/no-require-imports */
  const now = Date.UTC(2026, 10, 11, 12)
  assert.equal(publicSecurity.shouldSendPasswordResetEmail(new Date(now + 29 * 24 * 3600_000), now), true, "a pending 30-day set-up link no longer blocks the reset email")
  assert.equal(publicSecurity.shouldSendPasswordResetEmail(new Date(now + 7 * 24 * 3600_000), now), true, "nor a 7-day staff set-up link")
  assert.equal(publicSecurity.shouldSendPasswordResetEmail(new Date(now + 55 * 60_000), now), false, "a reset sent 5 minutes ago still waits")
  assert.equal(publicSecurity.shouldSendPasswordResetEmail(new Date(now + 45 * 60_000), now), true, "after the 10-minute cooldown it sends again")
  assert.equal(publicSecurity.shouldSendPasswordResetEmail(null, now), true)

  assert.equal(exact.normalizeTypedEmail(" Jane.Doe@Example.com "), "jane.doe@example.com")
  for (const bad of ["j%@gmail.com", "%", "a\\b@x.com", "no-at-sign", "", null, ["a@b.c"]]) {
    assert.equal(exact.normalizeTypedEmail(bad), null, `${String(bad)} is not looked up`)
  }
  const rows = [{ email: "johnxdoe@x.com" }, { email: "John_Doe@X.com" }]
  assert.deepEqual(exact.pickExactEmailMatch(rows, "john_doe@x.com"), rows[1], "underscore is a letter, not a wildcard")
  assert.equal(exact.pickExactEmailMatch([{ email: "johnxdoe@x.com" }], "john_doe@x.com"), null)
  for (const route of ["src/app/api/booking/[subdomain]/login/route.ts", "src/app/api/booking/[subdomain]/forgot-password/route.ts"]) {
    const source = readSource(route)
    assert.ok(source.includes("pickExactEmailMatch(") && source.includes("normalizeTypedEmail("), `${route} matches the exact email`)
  }
}

// 7. Quick closes (batch 3): demo writes, set-up links in the inbox, staff time off, video-preview
//    proxy, file deletes, private files, email preview, shop data.
{
  const middleware = readSource("middleware.ts")
  assert.match(middleware, /pathname === "\/api\/demo" \|\| pathname\.startsWith\("\/api\/demo\/"\)[\s\S]{0,120}status: 403/, "S14: every /api/demo write is refused")
  assert.ok(middleware.indexOf('pathname.startsWith("/api/demo/")') < middleware.indexOf("isDemoReadOnlyExemptApiPath(request.nextUrl.pathname)"), "S14: before any exemption")

  /* eslint-disable @typescript-eslint/no-require-imports */
  const email = require("../../src/lib/password-link-redaction") as typeof import("../../src/lib/password-link-redaction")
  /* eslint-enable @typescript-eslint/no-require-imports */
  assert.equal(email.hidePasswordLinkTokens("https://x/reformed/reset-password?token=abc123&mode=setup"), "https://x/reformed/reset-password?token=hidden&mode=setup")
  assert.equal(email.hidePasswordLinkTokens('<a href="https://x/reset-password?mode=setup&amp;token=dead">'), '<a href="https://x/reset-password?mode=setup&amp;token=hidden">')
  assert.equal(email.hidePasswordLinkTokens("Book at https://x/reformed/book?token=keep"), "Book at https://x/reformed/book?token=keep", "S7: other links are untouched")
  const emailSource = readSource("src/lib/email.ts")
  assert.ok(emailSource.includes("body: hidePasswordLinkTokens(body),") && emailSource.includes("htmlBody: htmlBody ? hidePasswordLinkTokens(htmlBody) : null,"), "S7: the stored conversation copy hides the link")

  assert.match(readSource("src/app/api/mobile/time-off/route.ts"), /if \(decoded\.role !== "OWNER" && decoded\.role !== "TEACHER"\) \{\n\s+return NextResponse\.json\(\{ error: "Not allowed" \}, \{ status: 403 \}\)/, "S9: members can't read staff time off")

  const proxy = readSource("src/app/api/social-media/trending/video/route.ts")
  assert.ok(proxy.includes('redirect: "manual"') && proxy.includes("!isAllowedVideoUrl(next)"), "S10: every redirect hop is re-checked")
  assert.ok(proxy.includes('{ error: "Not a video" }, { status: 415 }'), "S10: only videos are served")
  for (const header of ['"x-content-type-options", "nosniff"', `"content-security-policy", "sandbox; default-src 'none'"`]) {
    assert.ok(proxy.includes(header), `S10: ${header}`)
  }

  const upload = readSource("src/app/api/upload/route.ts")
  assert.match(upload, /export async function DELETE[\s\S]{0,400}session\.user\.role !== "OWNER" && session\.user\.role !== "HQ_ADMIN"/, "S13: only owners delete files")
  assert.ok(upload.includes('objectPath.includes("/forms/")'), "S13: signed forms are never deleted")

  const media = readSource("src/app/api/media/route.ts")
  assert.ok(media.includes("verifyActiveClientTokenValue(") && !media.includes("verifyClientTokenValue("), "S12: a removed member's sign-in opens nothing")
  assert.ok(media.includes("if (!memberMayReadPrivatePath(path, ownerId)) return false"), "S12: members only reach Vault files")

  const preview = readSource("src/app/(dashboard)/studio/settings/emails/page.tsx")
  assert.equal((preview.match(/sandbox=""\n\s+srcDoc=\{getPreviewHtml/g) || []).length, 2, "S11: both email previews are sandboxed")
  for (const file of ["src/app/(dashboard)/studio/settings/emails/page.tsx", "src/app/(dashboard)/studio/marketing/campaigns/[campaignId]/page.tsx", "src/components/studio/marketing-message-composer.tsx"]) {
    const source = readSource(file)
    const frames = source.split("<iframe").slice(1)
    for (const frame of frames) {
      if (frame.slice(0, 400).includes("srcDoc=")) assert.ok(frame.slice(0, 400).includes('sandbox=""'), `S11: every srcDoc frame in ${file} is sandboxed`)
    }
  }

  const store = readSource("src/app/api/store/route.ts")
  assert.match(store, /export async function GET\(\) \{[\s\S]{0,400}session\.user\.role !== "OWNER"/, "S16: shop settings are owner-only")
  assert.ok(store.includes("teacher: { select: publicTeacherSelect }"), "S16: never a teacher's pay fields")
  assert.ok(!/connections: \{\n\s+orderBy/.test(store) && !/accessToken: true|refreshToken: true/.test(store), "S16: never connection tokens")
}

// 19 Nov 2026 safety check: a pack or recurring booking prices every class it carries, so a free
// class listed first cannot take paid classes through without payment.
{
  const book = readSource("src/app/api/booking/[subdomain]/book/route.ts")
  assert.ok(book.includes("orderedClassSessions.slice(1).map((session) =>"), "every further class in the request is priced")
  assert.ok(book.includes("bookingType: resolvedBookingType,\n                flow: resolveClassBookingFlowForLocation({"), "priced under the requested booking type and the class's own settings")
  assert.match(
    book,
    /if \(furtherClassPrices\.some\(\(price\) => price > 0\)\) \{\s*throw new Error\("Payment required"\)/,
    "a paid further class stops the no-payment booking"
  )
  assert.ok(
    book.indexOf("furtherClassPrices.some((price) => price > 0)") < book.indexOf("const existingBooking = await tx.booking.findFirst"),
    "and it stops it before any booking is written"
  )

  /* eslint-disable @typescript-eslint/no-require-imports */
  const flowConfig = require("../../src/lib/booking-flow-config") as typeof import("../../src/lib/booking-flow-config")
  /* eslint-enable @typescript-eslint/no-require-imports */
  const flow = flowConfig.resolveClassBookingFlowForLocation({ studioConfig: null, classOverride: null, locationId: "loc", locationName: "Studio" })
  for (const bookingType of ["pack", "recurring"] as const) {
    assert.equal(flowConfig.calculateBookingFlowPrice({ basePrice: 0, bookingType, flow }), 0, `a free class is free as a ${bookingType} booking`)
    assert.ok(flowConfig.calculateBookingFlowPrice({ basePrice: 20, bookingType, flow }) > 0, `a paid class still costs money as a ${bookingType} booking`)
  }
}
