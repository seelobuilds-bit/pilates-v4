import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const repoRoot = process.cwd()

function read(relativePath: string) {
  return readFileSync(join(repoRoot, relativePath), "utf8")
}

const route = read("src/app/api/mobile/schedule/[sessionId]/bookings/[bookingId]/route.ts")
assert.match(route, /z\.enum\(\["CONFIRMED", "COMPLETED", "NO_SHOW"\]\)/)
assert.match(route, /decoded\.actorType !== "USER" \|\| decoded\.role === "CLIENT"/)
assert.match(route, /studioId: studio\.id/)
assert.match(route, /decoded\.role === "TEACHER"[\s\S]*classSession: \{ teacherId: decoded\.teacherId!/)
assert.match(route, /status: \{ in: MUTABLE_ATTENDANCE_STATUSES \}/)
assert.match(route, /db\.booking\.updateMany\(/)
assert.match(route, /status: booking\.status/)
assert.match(route, /mutation\.count !== 1/)
assert.match(route, /resyncReviewRequestAutomationJobsForClient\(booking\.studioId, booking\.clientId\)/)

const detailRoute = read("src/app/api/mobile/schedule/[sessionId]/route.ts")
assert.match(detailRoute, /recentBookings: session\.bookings\.map/)
assert.doesNotMatch(detailRoute, /recentBookings: session\.bookings\.slice/)

const nativeClient = read("ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/NativeFeatureClient.swift")
assert.match(nativeClient, /func updateAttendance\(/)
assert.match(nativeClient, /\/api\/mobile\/schedule\/\\\(sessionId\)\/bookings\/\\\(bookingId\)/)
assert.match(nativeClient, /method: "PATCH"/)
assert.match(nativeClient, /AttendanceUpdatePayload\(status: status\)/)

const nativeStore = read("ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/NativeLiveScreenStores.swift")
assert.match(nativeStore, /func updateAttendance\(bookingId: String, status: String\) async/)
assert.match(nativeStore, /mutatingBookingId = bookingId/)
assert.match(nativeStore, /client\.updateAttendance\(/)
assert.match(nativeStore, /response = try await client\.fetchScheduleDetail/)

const nativeScreens = read("ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/NativeLiveRootScreens.swift")
assert.match(nativeScreens, /role: \.owner/)
assert.match(nativeScreens, /role: \.teacher/)
assert.match(nativeScreens, /ForEach\(recentBookings\)/)
assert.doesNotMatch(nativeScreens, /ForEach\(recentBookings\.prefix/)
assert.match(nativeScreens, /title: "Check in"/)
assert.match(nativeScreens, /title: "No show"/)
assert.match(nativeScreens, /title: "Reset"/)
assert.match(nativeScreens, /await store\.updateAttendance\(bookingId: booking\.id, status: status\)/)

console.log("Mobile owner and teacher attendance parity checks passed")
