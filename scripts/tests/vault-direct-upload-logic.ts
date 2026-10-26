// Regression checks for vault uploads going straight to Supabase Storage (26 Oct 2026).
// Vercel refuses request bodies over ~4.5MB, so vault files must not be posted to /api/upload.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

/* eslint-disable @typescript-eslint/no-require-imports */
const directUpload = require("../../src/lib/direct-upload") as typeof import("../../src/lib/direct-upload")
/* eslint-enable @typescript-eslint/no-require-imports */

function readSource(path: string) {
  return readFileSync(join(process.cwd(), path), "utf8")
}

// 1. Supabase only accepts 6MB resumable chunks.
assert.equal(directUpload.RESUMABLE_CHUNK_BYTES, 6 * 1024 * 1024)

// 2. Storage refusals become plain messages.
const tooBig = directUpload.describeStorageRejection(413, "Maximum size exceeded")
assert.match(tooBig, /bigger than the storage upload limit/)
assert.equal(
  directUpload.describeStorageRejection(400, '{"statusCode":"413","error":"Payload too large","message":"The object exceeded the maximum allowed size"}'),
  tooBig
)
assert.match(directUpload.describeStorageRejection(400, "mime type video/x-msvideo is not supported"), /can't be uploaded/)
assert.match(directUpload.describeStorageRejection(500, "internal"), /storage error 500/)

// 3. Vault screens upload with uploadFileDirect, not through the 4.5MB-limited route.
for (const page of ["src/app/(dashboard)/studio/vault/page.tsx", "src/app/(dashboard)/studio/vault/[courseId]/page.tsx"]) {
  const source = readSource(page)
  assert.ok(!source.includes('fetch("/api/upload"'), `${page} must not post files to /api/upload`)
  assert.ok(source.includes("uploadFileDirect("), `${page} uploads with uploadFileDirect`)
}

// 4. The signing route keeps the upload scope rules and never hands out the service key.
const route = readSource("src/app/api/upload/direct/route.ts")
assert.ok(route.includes("if (!session?.user)"), "signed-in users only")
assert.ok(route.includes("isPathAuthorized({ path: objectPath, bucket, ...scope })"), "refreshing a token re-checks the path")
assert.ok(route.includes('!contentType.startsWith("video/") && size > NON_VIDEO_MAX_UPLOAD_BYTES'), "videos have no app size limit")
const responseBody = route.slice(route.indexOf("signedUploadUrl:"))
assert.ok(!responseBody.includes("SUPABASE_SERVICE_ROLE_KEY"), "the response never contains the service key")

console.log("vault direct upload checks passed")
