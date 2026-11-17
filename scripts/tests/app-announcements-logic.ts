import assert from "node:assert/strict"
import { createVerify, generateKeyPairSync } from "node:crypto"
import { readFileSync } from "node:fs"
import { join } from "node:path"

// App notifications (Tommy, 17 Nov 2026: "announcements as push notifications on the app"):
// what an owner may send and how often, how many phones it reaches, the iPhone token string, the
// pass Apple asks for, what happens to Apple's answers, and the wiring. Nothing here touches a
// database, Apple or Expo.

const root = process.cwd()
const read = (path: string) => readFileSync(join(root, path), "utf8")

/* eslint-disable @typescript-eslint/no-require-imports */
const logic = require("../../src/lib/announcements-logic") as typeof import("../../src/lib/announcements-logic")
const apns = require("../../src/lib/apns") as typeof import("../../src/lib/apns")
/* eslint-enable @typescript-eslint/no-require-imports */

// What an owner may send.
assert.deepEqual(logic.parseAnnouncementForm({ title: "  New   Saturday class ", body: "9am Reformer.\nBook in the app. " }), {
  title: "New Saturday class",
  body: "9am Reformer. Book in the app.",
})
for (const [form, message] of [
  [{ title: "", body: "Hello" }, "Add a title."],
  [{ title: "Hello", body: "   " }, "Add a message."],
  [{ title: "x".repeat(logic.ANNOUNCEMENT_TITLE_MAX + 1), body: "Hello" }, `Keep the title to ${logic.ANNOUNCEMENT_TITLE_MAX} characters.`],
  [{ title: "Hello", body: "x".repeat(logic.ANNOUNCEMENT_BODY_MAX + 1) }, `Keep the message to ${logic.ANNOUNCEMENT_BODY_MAX} characters.`],
  [null, "Add a title."],
  [{ title: 5, body: ["x"] }, "Add a title."],
] as const) {
  assert.throws(() => logic.parseAnnouncementForm(form), (error: unknown) => error instanceof logic.AnnouncementInputError && error.message === message)
}
assert.ok(logic.ANNOUNCEMENT_BODY_MAX <= 180, "the message fits a notification without being cut")

// How often.
const now = new Date("2026-11-17T12:00:00Z")
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000)
const sent = (minutes: number, title = "Hello", body = "Class moved") => ({ title, body, createdAt: ago(minutes) })
assert.equal(logic.announcementSendBlock({ title: "Hello", body: "Class moved", recent: [], now }), null)
assert.match(String(logic.announcementSendBlock({ title: "Hello", body: "Class moved", recent: [sent(2)], now })), /just been sent/, "a double tap is not sent twice")
assert.equal(logic.announcementSendBlock({ title: "Hello", body: "Class moved", recent: [sent(logic.ANNOUNCEMENT_REPEAT_MINUTES + 1)], now }), null, "the same words later the same day are fine")
assert.equal(logic.announcementSendBlock({ title: "Other", body: "Class moved", recent: [sent(2)], now }), null)
const fullDay = Array.from({ length: logic.ANNOUNCEMENTS_PER_DAY }, (_, index) => sent(60 * (index + 1), `Title ${index}`))
assert.match(String(logic.announcementSendBlock({ title: "One more", body: "x", recent: fullDay, now })), /most a studio can send in a day/)
assert.equal(
  logic.announcementSendBlock({ title: "One more", body: "x", recent: [...fullDay.slice(1), sent(25 * 60, "Yesterday")], now }),
  null,
  "only the last 24 hours count"
)

// Who it reaches.
const devices = [
  { clientId: "a", expoPushToken: "ExponentPushToken[one]" },
  { clientId: "a", expoPushToken: `apns:production:com.reformedpilates.app:${"ab".repeat(32)}` },
  { clientId: "b", expoPushToken: `apns:production:com.reformedpilates.app:${"cd".repeat(32)}` },
  { clientId: "c", expoPushToken: "ExponentPushToken[two]" },
]
assert.deepEqual(logic.summarizeAnnouncementReach(devices, true), { members: 3, phones: 4, iphones: 2, androidPhones: 2, iphonesReady: true })
assert.deepEqual(
  logic.summarizeAnnouncementReach(devices, false),
  { members: 2, phones: 2, iphones: 0, androidPhones: 2, iphonesReady: false },
  "with no Apple push key, iPhones are not promised"
)

// The iPhone token string.
const hex = "0a1b2c3d".repeat(8)
assert.deepEqual(apns.parseApnsPushToken(` apns:production:com.reformedpilates.app:${hex} `), {
  raw: `apns:production:com.reformedpilates.app:${hex}`,
  environment: "production",
  topic: "com.reformedpilates.app",
  deviceToken: hex,
})
assert.equal(apns.parseApnsPushToken(`apns:sandbox:com.riverflowpilates.app:${hex}`)?.environment, "sandbox")
for (const bad of [
  "ExponentPushToken[abc]",
  `apns:staging:com.reformedpilates.app:${hex}`,
  `apns:production:com.reformedpilates.app:${hex.toUpperCase()}`,
  `apns:production:com.reformedpilates.app:${hex.slice(0, 10)}`,
  `apns:production:../../evil:${hex}`,
  `apns:production:com.reformedpilates.app:${hex}/../x`,
  "",
  null,
]) {
  assert.equal(apns.parseApnsPushToken(bad), null, `${bad} is not an iPhone token`)
}

// The Apple push key settings.
assert.equal(apns.loadApnsCredentials({}), null)
assert.equal(apns.loadApnsCredentials({ APNS_KEY_ID: "ABC", APNS_TEAM_ID: "TEAM", APNS_PRIVATE_KEY: "not a key" }), null)
const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" })
const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString()
const credentials = apns.loadApnsCredentials({ APNS_KEY_ID: " KEY1234567 ", APNS_TEAM_ID: "QD4897N7DH", APNS_PRIVATE_KEY: pem.replace(/\n/g, "\\n") })
assert.ok(credentials, "a key pasted with \\n for line breaks still works")
assert.equal(credentials!.keyId, "KEY1234567")

// The pass Apple asks for: ES256, signed by the key, says who we are and when.
const pass = apns.createApnsProviderToken(credentials!, now)
const [headerPart, claimsPart, signaturePart] = pass.split(".")
assert.deepEqual(JSON.parse(Buffer.from(headerPart, "base64url").toString()), { alg: "ES256", kid: "KEY1234567" })
assert.deepEqual(JSON.parse(Buffer.from(claimsPart, "base64url").toString()), { iss: "QD4897N7DH", iat: Math.floor(now.getTime() / 1000) })
const verifier = createVerify("SHA256")
verifier.update(`${headerPart}.${claimsPart}`)
assert.equal(verifier.verify({ key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signaturePart, "base64url")), true)
assert.equal(Buffer.from(signaturePart, "base64url").length, 64, "the raw r|s signature Apple expects")

// What Apple is sent.
assert.deepEqual(apns.buildApnsPayload({ title: "Hello", body: "Class moved", data: { type: "studio_announcement", announcementId: "a1", aps: "ignored" } }), {
  type: "studio_announcement",
  announcementId: "a1",
  aps: { alert: { title: "Hello", body: "Class moved" }, sound: "default" },
})

// Apple's answers.
assert.equal(apns.isApnsTokenGone({ status: 410, reason: "Unregistered" }), true)
assert.equal(apns.isApnsTokenGone({ status: 400, reason: "BadDeviceToken" }), true)
assert.equal(apns.isApnsTokenGone({ status: 400, reason: "DeviceTokenNotForTopic" }), true)
assert.equal(apns.isApnsTokenGone({ status: 400, reason: "PayloadTooLarge" }), false)
assert.equal(apns.isApnsTokenGone({ status: 503, reason: null }), false)
assert.equal(apns.isApnsTokenGone({ status: 0, reason: "Timeout" }), false, "a phone we couldn't reach keeps its registration")

async function testSending() {
  const token = (suffix: string, environment = "production") => apns.parseApnsPushToken(`apns:${environment}:com.reformedpilates.app:${suffix.repeat(32)}`)!
  const tokens = [token("aa"), token("bb"), token("cc", "sandbox"), token("dd"), token("ee")]
  const seen: Array<{ environment: string; deviceToken: string; headers: Record<string, string>; body: string }> = []
  const answers: Record<string, { status: number; reason: string | null }> = {
    aa: { status: 200, reason: null },
    bb: { status: 410, reason: "Unregistered" },
    cc: { status: 200, reason: null },
    dd: { status: 400, reason: "BadDeviceToken" },
  }
  const result = await apns.sendApnsNotifications(tokens, { title: "Hello", body: "Class moved", data: { type: "studio_announcement" } }, {
    credentials,
    now,
    transport: async (request) => {
      seen.push(request)
      const answer = answers[request.deviceToken.slice(0, 2)]
      if (!answer) throw new Error("connection dropped")
      return answer
    },
  })
  assert.deepEqual(
    { sent: result.sent, failed: result.failed, skipped: result.skipped },
    { sent: 2, failed: 3, skipped: false },
    "two phones reached; a dropped connection is a failure, never a crash"
  )
  assert.deepEqual(result.goneTokens.sort(), [tokens[1].raw, tokens[3].raw].sort(), "only phones Apple says are gone are switched off")
  assert.equal(seen.length, 5)
  assert.equal(seen.find((request) => request.deviceToken.startsWith("cc"))?.environment, "sandbox", "test builds go to Apple's test service")
  const first = seen[0]
  assert.match(first.headers.authorization, /^bearer [\w-]+\.[\w-]+\.[\w-]+$/)
  assert.equal(first.headers["apns-topic"], "com.reformedpilates.app")
  assert.equal(first.headers["apns-push-type"], "alert")
  assert.equal(JSON.parse(first.body).aps.alert.title, "Hello")
  assert.equal(new Set(seen.map((request) => request.headers.authorization)).size, 1, "one pass is reused for the whole send")

  let tried = 0
  const noKey = await apns.sendApnsNotifications(tokens, { title: "Hello", body: "x" }, { credentials: null, transport: async () => { tried += 1; return { status: 200, reason: null } } })
  assert.deepEqual(noKey, { sent: 0, failed: 0, goneTokens: [], skipped: true }, "with no Apple push key nothing is tried and nothing counts as failed")
  assert.equal(tried, 0)
  assert.deepEqual(await apns.sendApnsNotifications([], { title: "Hello", body: "x" }, { credentials }), { sent: 0, failed: 0, goneTokens: [], skipped: false })
}

// Wiring.
const push = read("src/lib/mobile-push.ts")
assert.match(push, /const \{ expo: tokens, apns: iphoneTokens \} = splitPushTokens\(/, "one sender for both kinds of phone")
assert.match(push, /if \(!apple\.skipped\) \{[\s\S]{0,260}for \(const gone of apple\.goneTokens\) invalidTokens\.add\(gone\)/, "phones Apple says are gone are switched off like Expo's")
assert.match(push, /else if \(!token\.startsWith\("apns:"\)\) expo\.push\(token\)/, "a broken iPhone string is never handed to Expo")
const server = read("src/lib/announcements.ts")
assert.match(server, /where: \{ studioId, isEnabled: true, role: "CLIENT" \}/, "only members' phones are counted")
assert.match(server, /roles: \["CLIENT"\]/, "and only members' phones get it")
assert.match(server, /const blocked = announcementSendBlock\(/)
assert.match(server, /db\.studioAnnouncement\s*\.update\([\s\S]{0,200}\.catch\(/, "a failed tally never fails the send")
const route = read("src/app/api/studio/announcements/route.ts")
assert.match(route, /session\.user\.role !== "OWNER"/, "owners only")
assert.match(route, /requireStudioFeatureGate\(session\.user\.studioId, "marketingEnabled", "Marketing"\)/)
assert.match(route, /if \(reach\.phones === 0\)/, "nothing is recorded when there is nobody to send to")
assert.match(route, /status: 429/)
assert.match(route, /isMissingAnnouncementTable\(error\)\) return schemaPending\(\)/, "works before the database update, with a plain message")
const page = read("src/components/studio/app-announcements.tsx")
assert.match(page, /It can&apos;t be taken back once it&apos;s sent\./, "sending asks first, on the page")
assert.doesNotMatch(page, /window\.confirm|confirm\(/, "no browser pop-up")
assert.match(read("src/app/(dashboard)/studio/marketing/page.tsx"), /<TabsContent value="app-notifications">\s*<AppAnnouncements \/>/)
const sql = read("prisma/sql/add_studio_announcements.sql")
assert.match(sql, /CREATE TABLE IF NOT EXISTS "StudioAnnouncement"/)
assert.match(sql, /ALTER TABLE public\."StudioAnnouncement" ENABLE ROW LEVEL SECURITY/)
assert.match(sql, /REVOKE ALL PRIVILEGES ON TABLE public\."StudioAnnouncement" FROM anon, authenticated/)
assert.match(read("prisma/schema.prisma"), /model StudioAnnouncement \{/)
// The key never reaches a log line.
assert.doesNotMatch(read("src/lib/apns.ts"), /console\.\w+\([^)]*(privateKey|authorization|deviceToken)/)

testSending().then(
  () => console.log("PASS: App notifications logic (form, limits, reach, iPhone token, Apple pass, answers, sending and wiring)"),
  (error) => {
    console.error(error)
    process.exit(1)
  }
)
