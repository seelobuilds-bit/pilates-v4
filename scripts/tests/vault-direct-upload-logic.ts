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

// 3b. Reformed, 9 Nov 2026: "Uploaded", then "Choose the video file first." The Add button unlocked
// at 100% while the video's address waited on the browser reading its length, which Safari can
// never finish. The address is set the moment storage has the file; the length is optional.
{
  const editor = readSource("src/app/(dashboard)/studio/vault/[courseId]/page.tsx")
  assert.match(editor, /const timer = window\.setTimeout\(\(\) => done\(null\), timeoutMs\)/, "reading a video's length gives up instead of waiting forever")
  assert.match(editor, /progress: Math\.min\(progress, 0\.99\)/, "the bar only says Uploaded once the form has the video")
  assert.match(
    editor,
    /await uploadFileDirect\([\s\S]{0,600}\}\)\s*\/\/[^\n]*\n\s*setVideoForm\(\(current\) => \(current \? \{ \.\.\.current, videoUrl: data\.url, durationSeconds: null \}/,
    "the video's address is stored straight after the upload, before its length is known",
  )
  assert.ok(!/await durationPromise/.test(editor), "adding a video never waits on its length")
  assert.ok(!/setVideoForm\(\{ \.\.\.videoForm,/.test(editor), "form edits never overwrite the uploaded video with an older copy of the form")
}

// 4. The signing route keeps the upload scope rules and never hands out the service key.
const route = readSource("src/app/api/upload/direct/route.ts")
assert.ok(route.includes("if (!session?.user)"), "signed-in users only")
assert.ok(route.includes("isPathAuthorized({ path: objectPath, bucket, ...scope })"), "refreshing a token re-checks the path")
assert.ok(route.includes('!contentType.startsWith("video/") && size > NON_VIDEO_MAX_UPLOAD_BYTES'), "videos have no app size limit")
const responseBody = route.slice(route.indexOf("signedUploadUrl:"))
assert.ok(!responseBody.includes("SUPABASE_SERVICE_ROLE_KEY"), "the response never contains the service key")

console.log("vault direct upload checks passed")

// 5. A piece that freezes (no progress, no error) is retried from where storage got to (2 Nov 2026:
//    a 13 minute Reformed video sat at 1% because the first piece hung with nothing to notice it).
async function frozenPieceIsRetried() {
  assert.equal(directUpload.STALL_TIMEOUT_MS, 45_000)
  const realSetTimeout = global.setTimeout
  // Run the 45s stall timer and retry waits 1000x faster.
  global.setTimeout = ((fn: () => void, ms?: number) => realSetTimeout(fn, (ms ?? 0) / 1000)) as typeof setTimeout

  const requests: string[] = []
  let serverOffset = 0
  let frozeOnce = false
  class FakeXhr {
    method = ""
    status = 0
    responseText = ""
    headers: Record<string, string> = {}
    upload: { onprogress: ((event: { lengthComputable: boolean; loaded: number }) => void) | null } = { onprogress: null }
    onprogress: (() => void) | null = null
    onload: (() => void) | null = null
    onerror: (() => void) | null = null
    ontimeout: (() => void) | null = null
    onabort: (() => void) | null = null
    open(method: string) { this.method = method }
    setRequestHeader(name: string, value: string) { this.headers[name] = value }
    getResponseHeader(name: string) { return this.headers[`res:${name}`] ?? null }
    abort() { this.onabort?.() }
    respond(status: number, headers: Record<string, string> = {}) {
      this.status = status
      for (const [name, value] of Object.entries(headers)) this.headers[`res:${name}`] = value
      realSetTimeout(() => this.onload?.(), 1)
    }
    send(body: Blob | null) {
      requests.push(this.method)
      if (this.method === "POST") return this.respond(201, { Location: "https://storage.test/upload/abc" })
      if (this.method === "HEAD") return this.respond(200, { "Upload-Offset": String(serverOffset) })
      if (this.method === "PATCH") {
        if (!frozeOnce && serverOffset > 0) {
          frozeOnce = true
          this.upload.onprogress?.({ lengthComputable: true, loaded: 1024 })
          return // never answers
        }
        serverOffset += body?.size ?? 0
        this.upload.onprogress?.({ lengthComputable: true, loaded: body?.size ?? 0 })
        return this.respond(204, { "Upload-Offset": String(serverOffset) })
      }
      throw new Error(`unexpected ${this.method}`)
    }
  }
  Object.assign(global, {
    XMLHttpRequest: FakeXhr,
    window: { addEventListener() {}, removeEventListener() {} },
    fetch: async () => new Response(JSON.stringify({
      token: "t", url: null, path: "studio/s/vault/f/lessons/v.mp4", bucket: "uploads-private", visibility: "private",
      filename: "v.mp4", size: 0, type: "video/mp4", signedUploadUrl: "https://storage.test/put", resumableUploadUrl: "https://storage.test/upload",
    }), { status: 200 }),
  })

  const file = new File([new Uint8Array(directUpload.RESUMABLE_CHUNK_BYTES * 2 + 100)], "v.mp4", { type: "video/mp4" })
  const progress: number[] = []
  try {
    await directUpload.uploadFileDirect(file, { onProgress: (fraction) => progress.push(fraction) })
  } finally {
    global.setTimeout = realSetTimeout
  }
  assert.equal(serverOffset, file.size, "every byte reached storage")
  assert.ok(frozeOnce, "the second piece froze once")
  assert.deepEqual(requests, ["POST", "PATCH", "PATCH", "HEAD", "PATCH", "PATCH"], "frozen piece -> ask storage -> carry on")
  assert.equal(progress.at(-1), 1)
}

// 6. Big uploads show how much has gone up and roughly how long is left.
async function progressDetail() {
  /* eslint-disable-next-line @typescript-eslint/no-require-imports */
  const progress = require("../../src/components/ui/upload-progress") as typeof import("../../src/components/ui/upload-progress")
  assert.equal(progress.formatUploadBytes(180 * 1024 ** 2), "180 MB")
  assert.equal(progress.formatUploadBytes(1.5 * 1024 ** 3), "1.5 GB")
  assert.equal(progress.describeTimeLeft(0.01, 0, 60_000), null, "too early to guess")
  assert.equal(progress.describeTimeLeft(0.1, 0, 60_000), "about 9 min left")
  assert.equal(progress.describeTimeLeft(0.9, 0, 60_000), "less than a minute left")
  assert.equal(progress.describeTimeLeft(0.01 * 5, 0, 10 * 60_000), "about 3 hours left")
}

frozenPieceIsRetried()
  .then(progressDetail)
  .then(() => console.log("vault upload stall + progress checks passed"))
  .catch((error) => {
    console.error(error)
    process.exit(1)
  })
