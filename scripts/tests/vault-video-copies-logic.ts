// Regression checks for smaller vault video copies made by Mux (2 Nov 2026). No real Mux or
// database calls: Mux is a fake fetch and the database parts are checked in the source.
import assert from "node:assert/strict"
import { generateKeyPairSync } from "node:crypto"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import jwt from "jsonwebtoken"

const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
process.env.MUX_TOKEN_ID = "token-id"
process.env.MUX_TOKEN_SECRET = "token-secret"
process.env.MUX_SIGNING_KEY_ID = "signing-key-id"
process.env.MUX_SIGNING_KEY_PRIVATE = Buffer.from(privateKey.export({ type: "pkcs1", format: "pem" }).toString()).toString("base64")

/* eslint-disable @typescript-eslint/no-require-imports */
const mux = require("../../src/lib/vault/mux") as typeof import("../../src/lib/vault/mux")
const copies = require("../../src/lib/vault/video-copy-logic") as typeof import("../../src/lib/vault/video-copy-logic")
const registry = require("../../src/lib/studio-features/registry") as typeof import("../../src/lib/studio-features/registry")
/* eslint-enable @typescript-eslint/no-require-imports */

function readSource(path: string) {
  return readFileSync(join(process.cwd(), path), "utf8")
}

const studioId = "studio_abc"
const upload = `/api/media?bucket=uploads-private&path=${encodeURIComponent(`studio/${studioId}/vault/f1/lessons/1-class.mp4`)}`
const video = (fields: Partial<import("../../src/lib/vault/video-copy-logic").VaultVideoCopyFields> = {}) => ({
  id: "lesson_1",
  videoUrl: upload,
  muxAssetId: null,
  muxPlaybackId: null,
  muxStatus: null,
  muxSourceUrl: null,
  muxCheckedAt: null,
  ...fields,
})

async function main() {
  // 1. Mux's asset details: only "ready" with a private playback id and a finished MP4 plays.
  assert.deepEqual(mux.readMuxAsset({ status: "preparing" }), { state: "preparing" })
  assert.deepEqual(
    mux.readMuxAsset({ status: "ready", playback_ids: [{ id: "pb1", policy: "signed" }], static_renditions: { files: [{ name: "highest.mp4", status: "preparing" }] } }),
    { state: "preparing" },
    "the HLS stream can be ready before the MP4"
  )
  assert.deepEqual(
    mux.readMuxAsset({ status: "ready", playback_ids: [{ id: "pb1", policy: "signed" }], static_renditions: { files: [{ name: "highest.mp4", status: "ready" }] } }),
    { state: "ready", playbackId: "pb1", mp4Name: "highest.mp4" }
  )
  assert.equal(mux.readMuxAsset({ status: "ready", playback_ids: [{ id: "pb1", policy: "public" }] }).state, "failed", "never a public copy")
  assert.equal(mux.readMuxAsset({ status: "errored", errors: { messages: ["bad file"] } }).state, "failed")
  assert.equal(
    mux.readMuxAsset({ status: "ready", playback_ids: [{ id: "pb1", policy: "signed" }], static_renditions: { files: [{ name: "highest.mp4", status: "skipped" }] } }).state,
    "failed"
  )

  // 2. The request: private, basic quality (free to encode), capped at 1080p, one MP4.
  let sent: { url: string; init: RequestInit } | null = null
  const realFetch = global.fetch
  global.fetch = (async (url: string, init: RequestInit) => {
    sent = { url, init }
    return new Response(JSON.stringify({ data: { id: "asset_1", status: "preparing" } }), { status: 201 })
  }) as typeof fetch
  assert.equal(await mux.createMuxAsset({ sourceUrl: "https://storage.test/signed", lessonId: "lesson_1" }), "asset_1")
  global.fetch = realFetch
  assert.ok(sent)
  const request = sent as { url: string; init: RequestInit }
  assert.equal(request.url, "https://api.mux.com/video/v1/assets")
  assert.equal((request.init.headers as Record<string, string>).Authorization, `Basic ${Buffer.from("token-id:token-secret").toString("base64")}`)
  assert.deepEqual(JSON.parse(String(request.init.body)), {
    inputs: [{ url: "https://storage.test/signed" }],
    playback_policies: ["signed"],
    video_quality: "basic",
    max_resolution_tier: "1080p",
    static_renditions: [{ resolution: "highest" }],
    passthrough: "lesson_1",
  })

  // 3. Members' links are signed for this one video and expire.
  const link = mux.signMuxPlaybackUrl("pb1", 6 * 60 * 60)
  assert.ok(link)
  const parsed = new URL(link)
  assert.equal(`${parsed.origin}${parsed.pathname}`, "https://stream.mux.com/pb1/highest.mp4")
  assert.deepEqual([...parsed.searchParams.keys()], ["token"], "only the token, as Mux requires")
  const claims = jwt.verify(parsed.searchParams.get("token")!, publicKey.export({ type: "spki", format: "pem" }).toString(), { algorithms: ["RS256"] }) as jwt.JwtPayload
  assert.equal(claims.sub, "pb1")
  assert.equal(claims.aud, "v")
  assert.ok(claims.exp! > Date.now() / 1000 + 5 * 60 * 60)
  assert.equal((jwt.decode(parsed.searchParams.get("token")!, { complete: true }) as jwt.Jwt).header.kid, "signing-key-id")

  // 4. What the cron does with each video.
  const now = new Date("2026-11-02T12:00:00Z")
  assert.equal(copies.vaultVideoCopyStep(video(), studioId, now), "send", "never copied")
  assert.equal(copies.vaultVideoCopyStep(video({ muxSourceUrl: "/api/media?old", muxStatus: "ready" }), studioId, now), "send", "file replaced")
  assert.equal(copies.vaultVideoCopyStep(video({ muxSourceUrl: upload, muxStatus: "sent" }), studioId, now), "check")
  assert.equal(copies.vaultVideoCopyStep(video({ muxSourceUrl: upload, muxStatus: "ready" }), studioId, now), "none")
  assert.equal(copies.vaultVideoCopyStep(video({ muxSourceUrl: upload, muxStatus: "failed" }), studioId, now), "none", "a failed copy is not retried forever")
  assert.equal(copies.vaultVideoCopyStep(video({ muxSourceUrl: upload, muxStatus: "sending", muxCheckedAt: new Date(now.getTime() - 5 * 60 * 1000) }), studioId, now), "none")
  assert.equal(copies.vaultVideoCopyStep(video({ muxSourceUrl: upload, muxStatus: "sending", muxCheckedAt: new Date(now.getTime() - 60 * 60 * 1000) }), studioId, now), "retry")
  assert.equal(copies.vaultVideoCopyStep(video({ videoUrl: "https://www.youtube.com/watch?v=abc" }), studioId, now), "none", "YouTube plays as it is")
  const otherStudio = `/api/media?bucket=uploads-private&path=${encodeURIComponent("studio/other/vault/f1/lessons/1.mp4")}`
  assert.equal(copies.vaultVideoCopyStep(video({ videoUrl: otherStudio }), studioId, now), "none", "never another studio's file")

  // 5. Owner labels.
  assert.equal(copies.vaultVideoCopyLabel(video({ muxSourceUrl: upload, muxStatus: "ready" }), false), null, "switch off: no label")
  assert.equal(copies.vaultVideoCopyLabel(video({ muxSourceUrl: upload, muxStatus: "sent" }), true), "making")
  assert.equal(copies.vaultVideoCopyLabel(video({ muxSourceUrl: upload, muxStatus: "ready" }), true), "ready")
  assert.equal(copies.vaultVideoCopyLabel(video({ muxSourceUrl: upload, muxStatus: "failed" }), true), "failed")
  assert.equal(copies.vaultVideoCopyLabel(video({ muxSourceUrl: "/api/media?old", muxStatus: "ready" }), true), null, "old file's copy is ignored")

  // 6. The switch exists, is off by default, and lives under The Vault.
  const feature = registry.getStudioFeatureDefinition(copies.SMALLER_VIDEOS_SWITCH)
  assert.ok(feature && feature.type === "boolean" && feature.default === false && feature.area === "vault")
  registry.validateStudioFeatureRegistry()

  // 7. Wiring: members get the copy first and the original otherwise; saves send; deletes clean up.
  const folders = readSource("src/lib/vault/folders.ts")
  const playback = folders.slice(folders.indexOf("export async function getMemberVideoPlayback"), folders.indexOf("export async function recordMemberVideoProgress"))
  assert.ok(playback.indexOf("isStudioStorageObject(source, studioId)") < playback.indexOf("memberCopyPlayback(studioId, video)"), "studio check before the copy")
  assert.ok(playback.indexOf("memberCopyPlayback(studioId, video)") < playback.indexOf("signStorageObject("), "copy before the original")
  assert.ok(folders.includes("await sendVaultVideoForCopy(studioId, video.id)\n  return { status: \"ok\" as const, videoId: video.id }"), "new videos are sent")
  assert.ok(folders.includes("if (data.videoUrl) await sendVaultVideoForCopy(studioId, video.id)"), "replaced files are sent")
  assert.ok(folders.includes("await forgetVaultVideoCopy(video.muxAssetId)"), "deleted videos drop their copy")
  assert.ok(folders.includes("for (const copy of copies) await forgetVaultVideoCopy(copy.muxAssetId)"), "deleted folders drop their copies")
  const copySource = readSource("src/lib/vault/video-copies.ts")
  assert.ok(copySource.includes('if (!isMuxConfigured() || !(await isSwitchOn(studioId))) return null'), "switch off = originals")
  assert.ok(readSource("vercel.json").includes('"path": "/api/cron/vault-videos"'), "the cron is scheduled")
  assert.ok(readSource("src/app/api/cron/vault-videos/route.ts").includes("isCronSecretAuthorization"), "the cron needs the cron secret")

  console.log("vault video copies checks passed")
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
