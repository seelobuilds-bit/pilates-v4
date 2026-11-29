// Regression checks for class-flow video uploads and playback (4 Nov 2026).
// Phone videos are 50MB to 1GB: Vercel refuses request bodies over ~4.5MB (and limits
// function responses too), so uploads go straight to storage and players get signed links.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

/* eslint-disable @typescript-eslint/no-require-imports */
const logic = require("../../src/lib/class-flows/media-link-logic") as typeof import("../../src/lib/class-flows/media-link-logic")
/* eslint-enable @typescript-eslint/no-require-imports */

function readSource(path: string) {
  return readFileSync(join(process.cwd(), path), "utf8")
}

const studioId = "studio_abc"
const bucket = "uploads-private"
const saved = `/api/media?bucket=${bucket}&path=${encodeURIComponent(`studio/${studioId}/videos/1-roll-up.mov`)}`

// 1. Only private uploads in the studio's own folder are signed.
assert.deepEqual(logic.classFlowStorageObject(saved, studioId, bucket), { bucket, path: `studio/${studioId}/videos/1-roll-up.mov` })
assert.equal(logic.classFlowStorageObject(saved, "studio_other", bucket), null, "another studio's file")
assert.equal(logic.classFlowStorageObject(`/api/media?bucket=uploads&path=studio/${studioId}/a.mp4`, studioId, bucket), null, "wrong bucket")
assert.equal(logic.classFlowStorageObject(`/api/media?bucket=${bucket}&path=studio/${studioId}/../x/a.mp4`, studioId, bucket), null, "path tricks")
assert.equal(logic.classFlowStorageObject("https://www.youtube.com/watch?v=abc", studioId, bucket), null, "YouTube stays as it is")
assert.equal(logic.classFlowStorageObject(null, studioId, bucket), null)
assert.equal(logic.classFlowStorageObject(saved, "", bucket), null)

// 2. The apps get full addresses.
assert.equal(logic.absoluteClassFlowUrl("/uploads/a.pdf", "https://www.thecurrent.app"), "https://www.thecurrent.app/uploads/a.pdf")
assert.equal(logic.absoluteClassFlowUrl("https://vimeo.com/1", "https://www.thecurrent.app"), "https://vimeo.com/1")
assert.equal(logic.absoluteClassFlowUrl("//evil.example/a", "https://www.thecurrent.app"), "//evil.example/a")
assert.equal(logic.absoluteClassFlowUrl(null, "https://www.thecurrent.app"), null)

// 3. Class-flow upload screens send files straight to storage, never through /api/upload.
// Since the 29 Nov 2026 redesign the drop zone and the player are shared pieces in
// src/components/class-flows, so each page is read together with them.
const sharedPieces = ["media-field.tsx", "player.tsx", "content-form-dialog.tsx", "thumbnail.tsx"]
  .map((file) => readSource(`src/components/class-flows/${file}`))
  .join("\n")
assert.ok(!sharedPieces.includes('"/api/upload"') && !sharedPieces.includes("uploadEndpoint"), "shared class-flow pieces must not post files to /api/upload")
assert.ok(sharedPieces.includes('accept="video/*"'), "the shared drop zone lets phones record a video")
assert.ok(sharedPieces.includes("playbackVideoUrl ||"), "the shared player plays the signed link")
for (const page of ["src/app/(dashboard)/teacher/class-flows/page.tsx", "src/components/studio/class-flows-admin-view.tsx"]) {
  const source = readSource(page)
  assert.ok(!source.includes('"/api/upload"') && !source.includes("uploadEndpoint"), `${page} must not post files to /api/upload`)
  assert.ok(source.includes("uploadFileDirect("), `${page} uploads with uploadFileDirect`)
  assert.ok(source.includes("<ClassFlowContentFormDialog"), `${page} uses the shared form with the drop zone`)
  assert.ok(source.includes("<ClassFlowPlayer"), `${page} plays with the shared player`)
}

// 4. Every class-flow read route hands out signed links.
for (const route of [
  "src/app/api/class-flows/route.ts",
  "src/app/api/class-flows/[contentId]/route.ts",
  "src/app/api/studio/class-flows/admin/route.ts",
]) {
  assert.ok(readSource(route).includes("withClassFlowPlaybackLinks("), `${route} adds playback links`)
}
for (const route of ["src/app/api/mobile/class-flows/route.ts", "src/app/api/mobile/class-flows/[contentId]/route.ts"]) {
  assert.ok(readSource(route).includes("withClassFlowAppLinks("), `${route} gives the apps signed links`)
}

console.log("class-flow media upload checks passed")
