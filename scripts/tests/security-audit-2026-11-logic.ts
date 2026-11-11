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
