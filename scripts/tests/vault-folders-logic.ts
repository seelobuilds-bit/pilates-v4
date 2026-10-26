// Vault video folders (26 Oct 2026): free and paid videos, ticks, watch share, video links and
// the guard rails around them (no buy links in the apps, member routes open to the demo cookie).
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

/* eslint-disable @typescript-eslint/no-require-imports */
const logic = require("../../src/lib/vault/folder-logic") as typeof import("../../src/lib/vault/folder-logic")
const returns = require("../../src/lib/gift-claim-return") as typeof import("../../src/lib/gift-claim-return")
const demo = require("../../src/lib/demo-read-only") as typeof import("../../src/lib/demo-read-only")
/* eslint-enable @typescript-eslint/no-require-imports */

function readSource(path: string) {
  return readFileSync(join(process.cwd(), path), "utf8")
}

const now = new Date("2026-10-26T12:00:00Z")
const folder = { id: "folder_1", pricingType: "SUBSCRIPTION", audience: "CLIENTS", includeInSubscription: true }
const freeVideo = { isPreview: true }
const paidVideo = { isPreview: false }
const member = { signedIn: true, subscribedAudiences: new Set<string>(), paidCourseIds: new Set<string>() }
const subscriber = { ...member, subscribedAudiences: new Set(["CLIENTS"]) }

// 1. Free videos need a login only; paid videos need the Vault subscription.
assert.equal(logic.vaultVideoAccess(folder, freeVideo, logic.SIGNED_OUT_VAULT_VIEWER), "login")
assert.equal(logic.vaultVideoAccess(folder, paidVideo, logic.SIGNED_OUT_VAULT_VIEWER), "locked")
assert.equal(logic.vaultVideoAccess(folder, freeVideo, member), "watch")
assert.equal(logic.vaultVideoAccess(folder, paidVideo, member), "locked")
assert.equal(logic.vaultVideoAccess(folder, paidVideo, subscriber), "watch")
assert.equal(
  logic.vaultVideoAccess({ ...folder, includeInSubscription: false }, paidVideo, subscriber),
  "locked",
  "a folder the subscription doesn't cover keeps its paid videos locked"
)
assert.equal(
  logic.vaultVideoAccess(folder, paidVideo, { ...member, subscribedAudiences: new Set(["TEACHERS"]) }),
  "locked",
  "a teachers' plan doesn't open members' videos"
)
assert.equal(logic.vaultVideoAccess({ ...folder, pricingType: "FREE" }, paidVideo, member), "watch", "old free courses stay free")
const legacy = { ...folder, pricingType: "ONE_TIME", includeInSubscription: false }
assert.equal(logic.isLegacyPaidVaultCourse(legacy), true)
assert.equal(logic.vaultVideoAccess(legacy, paidVideo, member), "locked")
assert.equal(logic.vaultVideoAccess(legacy, paidVideo, { ...member, paidCourseIds: new Set(["folder_1"]) }), "watch")

// 2. Watch share only grows; skipping ahead is the player's job, the server caps at the length.
assert.equal(logic.vaultWatchPercent(30, 600), 5)
assert.equal(logic.vaultWatchPercent(599, 600), 100)
assert.equal(logic.vaultWatchPercent(10, null), 0)
let progress = logic.mergeVaultProgress(null, { position: 60, furthest: 60, duration: 600 }, 600, now)
assert.deepEqual(progress, { watchedSeconds: 60, lastPosition: 60, watchedPercent: 10, isCompleted: false, completedAt: null })
progress = logic.mergeVaultProgress(progress, { position: 20, furthest: 20 }, 600, now)
assert.equal(progress.watchedPercent, 10, "a shorter viewing never lowers the share")
assert.equal(progress.lastPosition, 20)
progress = logic.mergeVaultProgress(progress, { position: 598, furthest: 560 }, 600, now)
assert.equal(progress.watchedPercent, 93)
assert.equal(progress.isCompleted, true, "watching 90% ticks the video")
assert.equal(progress.lastPosition, 0, "a finished video starts from the beginning next time")
progress = logic.setVaultProgressDone(progress, false, now)
assert.equal(progress.isCompleted, false)
assert.equal(progress.watchedPercent, 93, "un-ticking keeps the watch share")
progress = logic.mergeVaultProgress(progress, { position: 30, furthest: 30 }, 600, now)
assert.equal(progress.isCompleted, false, "an un-ticked video stays un-ticked until it's watched through again")
progress = logic.mergeVaultProgress(progress, { position: 99999, furthest: 99999, duration: 99999 }, 600, now)
assert.equal(progress.watchedSeconds, 600, "reports can't go past the video's length")
assert.equal(logic.mergeVaultProgress(null, { position: 50, furthest: 50, duration: 100 }, null, now).watchedPercent, 50, "the player's length counts until the video has one")
assert.equal(logic.normalizeVaultVideoDuration("612.4"), 612)
assert.equal(logic.normalizeVaultVideoDuration(0), null)
assert.equal(logic.normalizeVaultVideoDuration(7 * 60 * 60), null)

// 3. Owner numbers.
assert.deepEqual(logic.summarizeVaultVideoWatching([]), { people: 0, finished: 0, averagePercent: null })
assert.deepEqual(
  logic.summarizeVaultVideoWatching([
    { watchedPercent: 95, watchedSeconds: 570 },
    { watchedPercent: 10, watchedSeconds: 60 },
    { watchedPercent: 0, watchedSeconds: 0 },
  ]),
  { people: 2, finished: 1, averagePercent: 53 }
)
const people = logic.summarizeVaultWatchingByPerson([
  { clientId: "a", lessonId: "v1", watchedPercent: 95, watchedSeconds: 1, updatedAt: new Date("2026-10-20") },
  { clientId: "a", lessonId: "v2", watchedPercent: 15, watchedSeconds: 1, updatedAt: new Date("2026-10-25") },
  { clientId: "b", lessonId: "v1", watchedPercent: 40, watchedSeconds: 1, updatedAt: new Date("2026-10-21") },
])
assert.deepEqual(people.map((person) => [person.clientId, person.started, person.finished, person.averagePercent, person.lastLessonId]), [
  ["a", 2, 1, 55, "v2"],
  ["b", 1, 0, 40, "v1"],
])

// 4. Where videos live.
assert.deepEqual(logic.classifyVaultVideoUrl("/api/media?bucket=uploads-private&path=studio%2Fs1%2Fvault%2Fc1%2Flessons%2Fa.mp4"), {
  kind: "storage",
  bucket: "uploads-private",
  path: "studio/s1/vault/c1/lessons/a.mp4",
  visibility: "private",
  url: "/api/media?bucket=uploads-private&path=studio%2Fs1%2Fvault%2Fc1%2Flessons%2Fa.mp4",
})
assert.deepEqual(logic.classifyVaultVideoUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), { kind: "youtube", videoId: "dQw4w9WgXcQ" })
assert.deepEqual(logic.classifyVaultVideoUrl("https://youtu.be/dQw4w9WgXcQ?t=3"), { kind: "youtube", videoId: "dQw4w9WgXcQ" })
assert.deepEqual(logic.classifyVaultVideoUrl("https://vimeo.com/123456789"), { kind: "vimeo", videoId: "123456789" })
assert.equal(logic.classifyVaultVideoUrl("https://cdn.example.com/a.mp4")?.kind, "file")
assert.equal(logic.classifyVaultVideoUrl("javascript:alert(1)"), null)
assert.equal(logic.classifyVaultVideoUrl(""), null)
assert.equal(logic.embedPlaybackFor({ kind: "youtube", videoId: "dQw4w9WgXcQ" })?.trackable, false)
assert.equal(logic.vaultFolderSlugBase("Beginner Pilates — Week 1!"), "beginner-pilates-week-1")
assert.equal(logic.vaultFolderSlugBase("???"), "folder")

// 4b. Only the studio's own uploads are ever signed or saved (review 26 Oct: the storage key could
// otherwise sign another studio's private file).
const own = { bucket: "uploads-private", path: "studio/s1/vault/c1/lessons/a.mp4", visibility: "private" as const }
assert.equal(logic.isStudioStorageObject(own, "s1"), true)
assert.equal(logic.isStudioStorageObject(own, "s2"), false, "another studio's file")
assert.equal(logic.isStudioStorageObject({ ...own, path: "hq/u1/a.mp4" }, "s1"), false, "HQ files")
assert.equal(logic.isStudioStorageObject({ ...own, path: "studio/s1/../s2/a.mp4" }, "s1"), false, "no climbing out of the folder")
assert.equal(logic.isStudioStorageObject({ ...own, bucket: "other-bucket" }, "s1"), false, "only the app's own buckets")
assert.equal(logic.isStudioStorageObject({ bucket: "uploads", path: "studio/s1/a.mp4", visibility: "public" }, "s1"), true)

// 5. "Set a password" from a video link comes back to that video, on that studio only.
assert.equal(returns.normalizeClientAuthReturnTo("/reformed/vault/watch/cmvpf7r8z0005fmdju8ai27wo", "reformed"), "/reformed/vault/watch/cmvpf7r8z0005fmdju8ai27wo")
assert.equal(returns.normalizeClientAuthReturnTo("/other/vault/watch/cmvpf7r8z0005fmdju8ai27wo", "reformed"), null)
assert.equal(returns.normalizeClientAuthReturnTo("//evil.example/vault/watch/abcdefgh", "reformed"), null)
assert.equal(returns.normalizeClientAuthReturnTo("/reformed/vault/stretching", "reformed"), null)

// 6. Guard rails.
assert.ok(demo.isDemoReadOnlyExemptApiPath("/api/booking/reformed/vault/videos/v1/progress"), "members can save progress with a demo cookie in their browser")
const routes = readSource("src/lib/vault/folder-routes.ts")
assert.match(routes, /if \(viewer\.surface !== "web"\) return null/, "the apps never get a Join link")
assert.match(routes, /account\?tab=subscriptions/, "the website's Join button opens the existing Vault subscription checkout")
for (const file of [
  "mobile/src/components/vault/client-vault-folder.tsx",
  "mobile/src/components/vault/client-vault-folders.tsx",
  "ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/NativeVaultFolderScreens.swift",
]) {
  const source = readSource(file)
  assert.doesNotMatch(source, /joinUrl\b(?!.*null)|tab=subscriptions|Join the Vault/, `${file} must not link out to buy the subscription`)
}
const folders = readSource("src/lib/vault/folders.ts")
assert.match(folders, /if \(isLegacyPaidVaultCourse\(course\)\) return null/, "watching an old paid course's free video must not block buying it")
assert.match(folders, /vaultVideoAccess\(video\.module\.course, video, viewer\) !== "watch"\) return \{ status: "locked" \}/, "playback links only for videos the member may watch")

assert.match(folders, /if \(!isStudioStorageObject\(source, studioId\)\) return \{ status: "unavailable" \}/, "playback signs only this studio's uploads")
assert.match(folders, /source\.kind === "storage" && !isStudioStorageObject\(source, studioId\)/, "owners can't save another studio's file as a video")
assert.doesNotMatch(folders, /module: \{ isPublished: true/, "old courses' modules were never published, so members must not filter on them")
assert.doesNotMatch(folders, /updateMany\(\{ where: \{ id: video\.id, videoDuration: null \}/, "members never set a video's length")

// Skipping ahead must not count as watching: every player only moves "furthest" while playing on
// from the furthest point reached, starting from what the member had already watched.
const webPlayer = readSource("src/components/vault/vault-video-player.tsx")
assert.match(webPlayer, /lastTimeRef\.current <= furthestRef\.current \+ 3/)
assert.match(webPlayer, /furthestRef\.current = Math\.max\(0, watchedSeconds\)/)
const appPlayer = readSource("mobile/src/components/vault/vault-video-player.tsx")
assert.match(appPlayer, /last<=furthest\+3/)
assert.match(appPlayer, /furthest=\$\{Math\.max\(0, Number\(watchedSeconds\)/)
const iosPlayer = readSource("ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/NativeVaultFolderScreens.swift")
assert.match(iosPlayer, /lastTime <= furthest \+ 3/)
assert.match(iosPlayer, /furthest = Double\(max\(watchedSeconds, 0\)\)/)

// The old app course route (still used by live app versions) needs a real subscription for subscription courses.
assert.match(readSource("src/app/api/mobile/client-vault/[courseId]/route.ts"), /if \(audiences\.length > 0\) \{\s*accessWhere\.push/)

console.log("vault folders logic checks passed")
