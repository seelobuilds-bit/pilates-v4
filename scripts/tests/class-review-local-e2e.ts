import assert from "node:assert/strict"
import { readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import bcrypt from "bcryptjs"
import { encode } from "next-auth/jwt"
import type { Booking, Client } from "@prisma/client"
import { db } from "../../src/lib/db"
import { processDueAutomationJobs, resyncReviewRequestAutomationJobsForClient } from "../../src/lib/automation-jobs"
import { buildMarketingEmailHtml, buildPlainTextFromMarketingEmailBuilder, createMarketingEmailBuilderDocument } from "../../src/lib/marketing-message-preview"

const base = process.env.TEST_BASE_URL!
const work = process.env.QA_WORK_DIR!
for (const key of ["DATABASE_URL", "DIRECT_URL", "TEST_BASE_URL", "RESEND_BASE_URL"]) {
  assert.equal(new URL(process.env[key]!).hostname, "127.0.0.1", `${key} must be an isolated loopback service`)
}
assert.equal(process.env.RESEND_API_KEY, "re_local_capture_only")
const results: { name: string; passed: boolean; error?: string }[] = []
async function check(name: string, run: () => Promise<void>) {
  try { await run(); results.push({ name, passed: true }); console.log(`PASS ${name}`) }
  catch (error) { results.push({ name, passed: false, error: String(error) }); console.error(`FAIL ${name}: ${error}`) }
}
async function request(route: string, method = "GET", body?: unknown, cookie = "", status = 200) {
  const response = await fetch(`${base}${route}`, {
    method,
    headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const data = await response.json()
  assert.equal(response.status, status, `${method} ${route}: ${JSON.stringify(data)}`)
  return data
}
const emails = () => JSON.parse(readFileSync(path.join(work, "emails.json"), "utf8")) as { to: string[]; subject: string; html: string; text: string }[]
const day = 86400000

async function main() {
  const password = await bcrypt.hash("LocalReviewQA!123", 10)
  async function studio(suffix: string) {
    const owner = await db.user.create({ data: { email: `owner-${suffix}@example.test`, password, firstName: "Test", lastName: "Owner", role: "OWNER" } })
    const studio = await db.studio.create({ data: { name: `Local QA ${suffix}`, subdomain: `local-qa-${suffix}`, ownerId: owner.id, timezone: "Europe/Dublin", appConfig: { create: { reviewAutoPublishMinRating: 5 } } } })
    const user = await db.user.create({ data: { email: `teacher-${suffix}@example.test`, password, firstName: "Jamie", lastName: suffix, role: "TEACHER" } })
    const teacher = await db.teacher.create({ data: { studioId: studio.id, userId: user.id, specialties: ["Pilates"] } })
    const location = await db.location.create({ data: { studioId: studio.id, name: "Test Room", address: "1 Test Street", city: "Test", state: "Test", zipCode: "TEST", timezone: "Europe/Dublin" } })
    const beginner = await db.classType.create({ data: { studioId: studio.id, name: "Beginner", price: 20, duration: 50, capacity: 6 } })
    const intermediate = await db.classType.create({ data: { studioId: studio.id, name: "Intermediate", price: 30, duration: 60, capacity: 12 } })
    const token = (role: string, id: string) => encode({ secret: process.env.NEXTAUTH_SECRET!, token: { id, sub: id, role, studioId: studio.id, studioName: studio.name, firstName: "Test", lastName: "Owner", email: owner.email, teacherId: role === "TEACHER" ? teacher.id : null }, maxAge: 3600 })
    return { studio, owner, teacher, location, beginner, intermediate, cookie: `next-auth.session-token=${await token("OWNER", owner.id)}`, teacherCookie: `next-auth.session-token=${await token("TEACHER", user.id)}` }
  }
  const a = await studio("alpha")
  const b = await studio("beta")
  const now = Date.now()
  const makeSession = (owner: typeof a, offset: number, group: string | null, notes?: string) => db.classSession.create({ data: { studioId: owner.studio.id, teacherId: owner.teacher.id, locationId: owner.location.id, classTypeId: owner.beginner.id, startTime: new Date(now + offset * day), endTime: new Date(now + offset * day + 50 * 60000), capacity: 6, timezone: "Europe/Dublin", recurringGroupId: group, notes } })
  const series = "deliberately-shared-group-key"
  const [past, first, second, cancelled, standalone, foreign] = await Promise.all([
    makeSession(a, -1, series), makeSession(a, 1, series), makeSession(a, 8, series),
    makeSession(a, 15, series, "Class cancelled by studio"), makeSession(a, 2, null), makeSession(b, 1, series),
  ])
  const client = await db.client.create({ data: { studioId: a.studio.id, firstName: "Casey", lastName: "Booked", email: "booked@example.test", credits: 7 } })
  await db.booking.create({ data: { studioId: a.studio.id, classSessionId: first.id, clientId: client.id, status: "CONFIRMED", paidAmount: 20, cashPaidAmountMinor: 2000 } })
  const bookingsBefore = await db.booking.findMany({ orderBy: { id: "asc" } })
  const route = (id: string) => `/api/studio/schedule/${id}/class-type`
  await check("Owner can change a booked single class without changing bookings, capacity, duration or credits", async () => {
    const response = await request(route(first.id), "PATCH", { classTypeId: a.intermediate.id, scope: "single" }, a.cookie)
    assert.equal(response.updated, 1)
    const changed = await db.classSession.findUniqueOrThrow({ where: { id: first.id } })
    assert.equal(changed.classTypeId, a.intermediate.id)
    assert.equal(changed.capacity, 6)
    assert.equal(changed.startTime.getTime(), first.startTime.getTime())
    assert.equal(changed.endTime.getTime(), first.endTime.getTime())
    assert.equal(changed.teacherId, first.teacherId)
    assert.equal(changed.locationId, first.locationId)
    assert.equal((await db.classSession.findUniqueOrThrow({ where: { id: second.id } })).classTypeId, a.beginner.id)
    assert.deepEqual(await db.booking.findMany({ orderBy: { id: "asc" } }), bookingsBefore)
    assert.equal((await db.client.findUniqueOrThrow({ where: { id: client.id } })).credits, 7)
    assert.equal(emails().length, 0)
  })
  await check("Series update covers all upcoming dates and excludes past, cancelled, unlinked and other-studio classes", async () => {
    const response = await request(route(second.id), "PATCH", { classTypeId: a.intermediate.id, scope: "future" }, a.cookie)
    assert.equal(response.updated, 2)
    for (const target of [first, second]) assert.equal((await db.classSession.findUniqueOrThrow({ where: { id: target.id } })).classTypeId, a.intermediate.id)
    for (const target of [past, cancelled, standalone, foreign]) assert.equal((await db.classSession.findUniqueOrThrow({ where: { id: target.id } })).classTypeId, target.classTypeId)
    assert.deepEqual(await db.booking.findMany({ orderBy: { id: "asc" } }), bookingsBefore)
  })
  await check("Class changes reject anonymous, teacher, cross-studio, inactive, malformed and invalid series requests", async () => {
    const data = { classTypeId: a.intermediate.id, scope: "single" }
    await request(route(first.id), "PATCH", data, "", 401)
    await request(route(first.id), "PATCH", data, a.teacherCookie, 401)
    await request(route(first.id), "PATCH", data, b.cookie, 404)
    await request(route(first.id), "PATCH", { ...data, classTypeId: b.intermediate.id }, a.cookie, 400)
    const inactive = await db.classType.create({ data: { studioId: a.studio.id, name: "Archived", price: 20, isActive: false } })
    await request(route(first.id), "PATCH", { ...data, classTypeId: inactive.id }, a.cookie, 400)
    await request(route(first.id), "PATCH", { ...data, scope: "all-studios" }, a.cookie, 400)
    await request(route(first.id), "PATCH", { ...data, classTypeId: 42 }, a.cookie, 400)
    await request(route(standalone.id), "PATCH", { ...data, scope: "future" }, a.cookie, 400)
    await request(route(cancelled.id), "PATCH", data, a.cookie, 409)
  })

  // Five clients reach their fifth completed class with the same teacher.
  // One has no email consent and must never reach the captured inbox.
  const reviewClients: { client: Client; booking: Booking }[] = []
  for (const name of ["Published", "Moderated", "Rejected", "Browser", "NoConsent"]) {
    const reviewClient = await db.client.create({ data: { studioId: a.studio.id, firstName: name, lastName: "Customer", email: `${name.toLowerCase()}@example.test`, marketingEmailOptIn: name !== "NoConsent" } })
    let finalBooking
    for (let index = 0; index < 5; index++) {
      const session = await makeSession(a, -10 + index, null)
      finalBooking = await db.booking.create({ data: { studioId: a.studio.id, clientId: reviewClient.id, classSessionId: session.id, status: index === 4 ? "CONFIRMED" : "COMPLETED" } })
    }
    reviewClients.push({ client: reviewClient, booking: finalBooking! })
  }
  const builder = createMarketingEmailBuilderDocument({ body: "Hi {firstName}, please review your class at {studioName}." })
  builder.blocks = [
    { id: "copy", type: "text", content: "Hi {firstName}, please review {className} at {studioName} on {date} at {time}." },
    { id: "review", type: "button", label: "Review your instructor", url: "{{reviewLink}}" },
  ]
  const body = buildPlainTextFromMarketingEmailBuilder(builder)
  const htmlBody = buildMarketingEmailHtml({ subject: "Review {className}", body, builder, branding: { studioName: a.studio.name }, renderMode: "template" })
  const { automation } = await request("/api/studio/automations", "POST", {
    name: "Local review request", trigger: "REVIEW_REQUEST", reviewRequestFrequency: 5, stopOnBooking: false,
    steps: [{ id: "step-1", order: 0, channel: "EMAIL", subject: "Review {className}", body, htmlBody, delayMinutes: 1 }],
  }, a.cookie)
  assert.equal(automation.status, "DRAFT")
  const savedSteps = await db.automationStep.findMany({ where: { automationId: automation.id }, orderBy: { stepOrder: "asc" } })
  await request(`/api/studio/automations/${automation.id}`, "PATCH", { status: "ACTIVE" }, a.cookie)
  await check("The on/off switch activates and pauses a saved review automation without rewriting its email", async () => {
    await request(`/api/studio/automations/${automation.id}`, "PATCH", { status: "PAUSED" }, a.cookie)
    await request(`/api/studio/automations/${automation.id}`, "PATCH", { status: "ACTIVE" }, a.cookie)
    assert.deepEqual(await db.automationStep.findMany({ where: { automationId: automation.id }, orderBy: { stepOrder: "asc" } }), savedSteps)
  })
  await check("Four completed classes do not request a review", async () => { assert.equal(await db.teacherReview.count(), 0) })
  for (const item of reviewClients) await request(`/api/studio/schedule/${item.booking.classSessionId}/bookings/${item.booking.id}`, "PATCH", { status: "COMPLETED" }, a.cookie)
  await check("Attendance completion generates a unique personal review link at the fifth class", async () => {
    assert.equal(await db.teacherReview.count(), 5)
    assert.equal(await db.automationJob.count({ where: { trigger: "REVIEW_REQUEST" } }), 5)
    const jobs = await db.automationJob.findMany()
    const links = jobs.map((job) => JSON.parse(job.templateVars).reviewLink)
    assert.equal(new Set(links).size, 5)
    assert.ok(links.every((link) => link.startsWith(`${base}/review/`)))
  })
  await check("Review delivery uses the real email adapter with a local inbox and honours consent", async () => {
    const outcome = await processDueAutomationJobs(50)
    assert.equal(outcome.sent, 4)
    assert.equal(outcome.skipped, 1)
    assert.equal(outcome.failed, 0)
    assert.equal(emails().length, 4)
    assert.ok(emails().every((email) => !email.to.includes("noconsent@example.test")))
  })
  await check("Review button, customer name, class and studio render correctly in the delivered email", async () => {
    for (const email of emails()) {
      assert.match(email.html, new RegExp(`href="${base}/review/[a-f0-9]+"`))
      assert.doesNotMatch(email.subject + email.text + email.html.replace(/<!--[^]*?-->/g, ""), /\{\{?\w+\}?\}/)
      assert.doesNotMatch(email.html, /studio\.example/)
      assert.ok(email.text.includes(`at ${a.studio.name} on `), "Studio name appears in the message copy")
      assert.doesNotMatch(email.text, /on\s+at\s*\./, "Class date and time must not be blank")
    }
  })
  await check("Rerunning attendance/review scheduling and the sender never sends duplicates", async () => {
    for (const item of reviewClients) await resyncReviewRequestAutomationJobsForClient(a.studio.id, item.client.id)
    await processDueAutomationJobs(50)
    assert.equal(emails().length, 4)
    assert.equal(await db.teacherReview.count(), 5)
  })
  const reviews = await db.teacherReview.findMany({ include: { client: true } })
  const byName = (name: string) => reviews.find((review) => review.client.firstName === name)!
  await check("Personal review link loads the correct studio, instructor and attended class without signing in", async () => {
    const data = await request(`/api/reviews/${byName("Published").reviewToken}`)
    assert.equal(data.studio.name, a.studio.name)
    assert.equal(data.teacher.name, "Jamie alpha")
    assert.equal(data.classSession.className, "Beginner")
    await request("/api/reviews/invalid-token", "GET", undefined, "", 404)
  })
  await check("Invalid ratings are rejected and five-star submission publishes exactly once", async () => {
    const url = `/api/reviews/${byName("Published").reviewToken}`
    await request(url, "POST", { rating: 0 }, "", 400)
    await request(url, "POST", { rating: 6 }, "", 400)
    const result = await request(url, "POST", { rating: 5, comment: "Excellent local test class" })
    assert.equal(result.autoPublished, true)
    assert.equal(result.review.status, "APPROVED")
    await request(url, "POST", { rating: 1, comment: "Overwrite attempt" }, "", 400)
    assert.equal((await db.teacherReview.findUniqueOrThrow({ where: { id: byName("Published").id } })).rating, 5)
  })
  await check("Lower ratings await moderation; only this studio’s owner can approve or reject", async () => {
    const url = `/api/studio/teachers/${a.teacher.id}/reviews`
    for (const name of ["Moderated", "Rejected"]) {
      const result = await request(`/api/reviews/${byName(name).reviewToken}`, "POST", { rating: 3, comment: `${name} local feedback` })
      assert.equal(result.review.status, "SUBMITTED")
      assert.equal(result.review.publishedAt, null)
    }
    await request(url, "PATCH", { reviewId: byName("Moderated").id, action: "approve" }, b.cookie, 404)
    await request(url, "PATCH", { reviewId: byName("Moderated").id, action: "approve" }, a.cookie)
    await request(url, "PATCH", { reviewId: byName("Rejected").id, action: "reject" }, a.cookie)
    assert.equal((await db.teacherReview.findUniqueOrThrow({ where: { id: byName("Moderated").id } })).status, "APPROVED")
    assert.equal((await db.teacherReview.findUniqueOrThrow({ where: { id: byName("Rejected").id } })).status, "REJECTED")
    const listing = await request(url, "GET", undefined, a.cookie)
    assert.equal(listing.reviews.filter((review: { status: string }) => review.status === "APPROVED").length, 2)
    const profile = await request(`/api/studio/teachers/${a.teacher.id}`, "GET", undefined, a.cookie)
    assert.ok(profile.extendedStats.recentReviews.some((review: { comment: string }) => review.comment === "Excellent local test class"))
    assert.ok(!profile.extendedStats.recentReviews.some((review: { comment: string }) => review.comment === "Rejected local feedback"))
  })
  writeFileSync(path.join(work, "browser-fixture.json"), JSON.stringify({
    base, inbox: process.env.RESEND_BASE_URL, ownerEmail: a.owner.email, password: "LocalReviewQA!123",
    classUrl: `${base}/studio/schedule/${first.id}`, beginnerId: a.beginner.id, teacherId: a.teacher.id,
    reviewUrl: `${base}/review/${byName("Browser").reviewToken}`,
  }, null, 2))
  await check("Two simultaneous submissions accept exactly one review", async () => {
    const review = byName("NoConsent")
    const responses = await Promise.all(["First", "Second"].map((comment) => fetch(`${base}/api/reviews/${review.reviewToken}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rating: 4, comment }),
    })))
    assert.deepEqual(responses.map((response) => response.status).sort(), [200, 400])
    assert.equal((await db.teacherReview.findUniqueOrThrow({ where: { id: review.id } })).status, "SUBMITTED")
  })
  writeFileSync(path.join(work, "results.json"), JSON.stringify(results, null, 2))
  assert.ok(results.every((result) => result.passed), "One or more local E2E checks failed")
}

main().catch((error) => { console.error(error); process.exitCode = 1 }).finally(async () => { await db.$disconnect() })
