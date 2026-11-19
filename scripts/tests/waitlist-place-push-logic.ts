import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { getStudioFeatureDefinition } from "../../src/lib/studio-features/registry"
import { resolveStudioFeatureValues } from "../../src/lib/studio-features/values"
import {
  WAITLIST_PLACE_PUSH_CATEGORY,
  WAITLIST_PLACE_PUSH_FEATURE,
  WAITLIST_PLACE_PUSH_TYPE,
  buildWaitlistPlacePush,
} from "../../src/lib/waitlist-place-push-logic"
import { routeFromPushPayload } from "../../mobile/src/lib/push-routing"

// Waiting list app notifications (Tommy, 18 Nov 2026: "if a spot opens they get notified"):
// the wording, who gets it, the studio's switch and the wiring. Nothing here touches a database,
// Apple or Expo.

const root = process.cwd()
const read = (path: string) => readFileSync(join(root, path), "utf8")

// The wording: which class and when, in the class's own time zone, and what to do next.
const winter = buildWaitlistPlacePush({
  className: "  Reformer   Beginner ",
  startTime: new Date("2026-11-25T18:00:00Z"),
  timeZone: "Europe/Dublin",
  classSessionId: "class_1",
})
assert.equal(winter.title, "A spot just opened")
assert.equal(winter.body, "Reformer Beginner, Wed 25 Nov at 6pm. First come, first served: open the app to book.")
assert.deepEqual(winter.data, { type: "waitlist_place_open", classSessionId: "class_1" })

// Summer time: 17:30 UTC is 6:30pm in Dublin. The date is the class's local date, not UTC's.
const summer = buildWaitlistPlacePush({ className: "Mat Flow", startTime: new Date("2026-07-01T17:30:00Z"), timeZone: "Europe/Dublin" })
assert.equal(summer.body, "Mat Flow, Wed 1 Jul at 6:30pm. First come, first served: open the app to book.")
assert.deepEqual(summer.data, { type: "waitlist_place_open" })
const lateNight = buildWaitlistPlacePush({ className: "Late Stretch", startTime: new Date("2026-07-01T23:30:00Z"), timeZone: "Europe/Dublin" })
assert.match(lateNight.body, /^Late Stretch, Thu 2 Jul at 12:30am\./)

// A class with no name still reads as a sentence, and nothing is cut off on the phone
// (mobile-push.ts clips titles at 80 characters and messages at 180).
assert.match(buildWaitlistPlacePush({ className: " ", startTime: new Date("2026-11-25T18:00:00Z"), timeZone: "UTC" }).body, /^your class, Wed 25 Nov at 6pm\./)
const longName = buildWaitlistPlacePush({ className: "Reformer Beginner Foundations with Props and Stretch (Ballyshannon)", startTime: new Date("2026-12-23T19:45:00Z"), timeZone: "Europe/Dublin" })
assert.ok(longName.title.length <= 80 && longName.body.length <= 180, "a long class name still fits")

// It obeys the member's own "Bookings" choice on the phone, and a tap opens their Bookings.
assert.equal(WAITLIST_PLACE_PUSH_CATEGORY, "BOOKINGS")
assert.equal(WAITLIST_PLACE_PUSH_TYPE, "waitlist_place_open")
assert.equal(routeFromPushPayload(winter.data, { role: "CLIENT" }), "/(app)/schedule")
assert.match(
  read("ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/NativePushNotifications.swift"),
  /bookingTypes: Set<String> = \[[^\]]*"waitlist_place_open"/,
  "the iPhone app opens Bookings for the same type",
)

// The studio's switch: on unless the studio (or CURRENT) turns it off. No database change needed.
const feature = getStudioFeatureDefinition(WAITLIST_PLACE_PUSH_FEATURE)
assert.ok(feature, "the switch is registered")
assert.equal(feature.type, "boolean")
assert.equal(feature.default, true)
assert.equal(resolveStudioFeatureValues([])[WAITLIST_PLACE_PUSH_FEATURE], true)
assert.equal(resolveStudioFeatureValues([{ key: WAITLIST_PLACE_PUSH_FEATURE, value: false }])[WAITLIST_PLACE_PUSH_FEATURE], false)

// Who gets it: that one member's phones only, members' phones only, active accounts only, and
// only when the studio's switch is on. A problem here never stops the email or the text.
const sender = read("src/lib/waitlist-place-push.ts")
assert.match(sender, /if \(!params\.clientId\) return/)
assert.match(sender, /if \(!\(await isStudioFeatureOn\(params\.studioId, WAITLIST_PLACE_PUSH_FEATURE\)\)\) return/)
assert.match(sender, /clientIds: \[params\.clientId\],\s+roles: \["CLIENT"\],\s+category: WAITLIST_PLACE_PUSH_CATEGORY,\s+activeClientsOnly: true,/)
assert.match(sender, /\} catch \(error\) \{\s+console\.error\(/)
assert.doesNotMatch(sender, /waitForIphones/, "nobody's cancellation waits for Apple")

// The wiring: every "a spot opened" notice goes through one function, and it sends the phone
// notification whatever the studio's email, text and chat choices are.
const email = read("src/lib/email.ts")
const notice = email.slice(email.indexOf("export async function sendWaitlistNotificationEmail"), email.indexOf("* Send booking cancellation confirmation email"))
assert.ok(notice.length > 500)
const startsAt = notice.indexOf("const appNotification = sendWaitlistPlacePush({")
const noChannel = notice.indexOf('error: "No enabled waitlist notification channel is reachable"')
assert.ok(startsAt > 0 && startsAt < noChannel, "it starts before the 'no channel' early exit")
assert.equal((notice.match(/await appNotification/g) ?? []).length, 2, "it is waited for on both ways out")

// Every route that announces a spot says which class it is.
const callers = [
  "src/lib/waitlist-open-spot-announcement.ts",
  "src/app/api/booking/[subdomain]/waitlist/route.ts",
  "src/app/api/booking/[subdomain]/waitlist/[waitlistId]/route.ts",
  "src/app/api/booking/[subdomain]/my-bookings/[bookingId]/route.ts",
  "src/app/api/mobile/schedule/cancel/route.ts",
]
for (const path of callers) {
  const source = read(path)
  // Each call, up to the last thing it passes (the old hold's end time, then the class).
  const calls = source.match(/sendWaitlistNotificationEmail\(\{[\s\S]*?expiresAt: [^\n]+\n[^\n]+\n/g) ?? []
  assert.ok(calls.length >= 1, `${path} sends the notice`)
  for (const call of calls) assert.match(call, /classSessionId: (entry|args\.promoted)\.classSession\.id,/, `${path} passes the class`)
}

// The owner's Settings page shows the switch and saves it with Features & rules.
const settingsRoute = read("src/app/api/studio/settings/route.ts")
assert.match(settingsRoute, /getStudioFeatureValue\(auth\.studioId, WAITLIST_PLACE_PUSH_FEATURE\)/)
assert.match(settingsRoute, /typeof waitlistAppNotifications === "boolean" \? waitlistAppNotifications : undefined/)
assert.match(settingsRoute, /\[\{ key: WAITLIST_PLACE_PUSH_FEATURE, value: nextWaitlistAppNotifications \}\]/)
const settingsPage = read("src/app/(dashboard)/studio/settings/page.tsx")
assert.match(settingsPage, /App notification<\/p>/)
assert.match(settingsPage, /waitlistAppNotifications: targetStudio\.waitlistAppNotifications,/)

console.log("waitlist place app notification checks passed")
