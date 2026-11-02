// Mux makes the smaller streaming copy of each uploaded vault video (2 Nov 2026). We send it a
// short-lived link to the original in storage; it stores a 1080p-capped copy at "basic" quality
// (free to encode) with one MP4 file, and members play that MP4 through a signed link. An MP4 plays
// in every player we already ship (website <video>, Android WebView, iOS AVPlayer), so the live
// apps need no update. Nothing here runs unless the Mux keys are set.
import jwt from "jsonwebtoken"

const MUX_API = "https://api.mux.com/video/v1"
const MUX_STREAM = "https://stream.mux.com"
/** The one MP4 Mux keeps for each video: the highest it stores, which max_resolution_tier caps at 1080p. */
export const MUX_MP4_NAME = "highest.mp4"

export type MuxAssetState =
  | { state: "preparing" }
  | { state: "ready"; playbackId: string; mp4Name: string }
  | { state: "failed"; reason: string }

type MuxConfig = { tokenId: string; tokenSecret: string; signingKeyId: string; signingKey: string }

function readMuxConfig(): MuxConfig | null {
  const tokenId = process.env.MUX_TOKEN_ID?.trim()
  const tokenSecret = process.env.MUX_TOKEN_SECRET?.trim()
  const signingKeyId = process.env.MUX_SIGNING_KEY_ID?.trim()
  const signingKeyRaw = process.env.MUX_SIGNING_KEY_PRIVATE?.trim()
  if (!tokenId || !tokenSecret || !signingKeyId || !signingKeyRaw) return null
  // Mux hands out the private key base64-encoded; a pasted PEM works too.
  const signingKey = signingKeyRaw.includes("BEGIN") ? signingKeyRaw : Buffer.from(signingKeyRaw, "base64").toString("utf8")
  return { tokenId, tokenSecret, signingKeyId, signingKey }
}

export function isMuxConfigured() {
  return readMuxConfig() !== null
}

async function muxRequest(method: "GET" | "POST" | "DELETE", path: string, body?: unknown) {
  const config = readMuxConfig()
  if (!config) throw new Error("Mux is not configured")
  const response = await fetch(`${MUX_API}${path}`, {
    method,
    headers: {
      Authorization: `Basic ${Buffer.from(`${config.tokenId}:${config.tokenSecret}`).toString("base64")}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  })
  const data = await response.json().catch(() => null)
  return { status: response.status, ok: response.ok, data: data?.data ?? null, error: data?.error ?? null }
}

/** Asks Mux to fetch the original from `sourceUrl` and make the smaller copy. Returns the asset id. */
export async function createMuxAsset(input: { sourceUrl: string; lessonId: string }) {
  const result = await muxRequest("POST", "/assets", {
    inputs: [{ url: input.sourceUrl }],
    playback_policies: ["signed"],
    video_quality: "basic",
    max_resolution_tier: "1080p",
    static_renditions: [{ resolution: "highest" }],
    passthrough: input.lessonId,
  })
  const assetId = typeof result.data?.id === "string" ? result.data.id : null
  if (!result.ok || !assetId) {
    throw new Error(`Mux refused the video (${result.status}${result.error?.messages ? `: ${result.error.messages.join(" ")}` : ""})`)
  }
  return assetId
}

/** Where Mux has got to with an asset. A missing asset (404) counts as failed so the original keeps playing. */
export async function getMuxAssetState(assetId: string): Promise<MuxAssetState> {
  const result = await muxRequest("GET", `/assets/${encodeURIComponent(assetId)}`)
  if (result.status === 404) return { state: "failed", reason: "Mux no longer has this video" }
  if (!result.ok) throw new Error(`Mux check failed (${result.status})`)
  return readMuxAsset(result.data)
}

export async function deleteMuxAsset(assetId: string) {
  const result = await muxRequest("DELETE", `/assets/${encodeURIComponent(assetId)}`)
  if (!result.ok && result.status !== 404) throw new Error(`Mux delete failed (${result.status})`)
}

type MuxAssetData = {
  status?: unknown
  errors?: { messages?: unknown }
  playback_ids?: { id?: unknown; policy?: unknown }[]
  static_renditions?: { files?: { name?: unknown; status?: unknown }[] }
}

/** Turns Mux's asset details into what we need: still working, ready to play, or failed. */
export function readMuxAsset(data: MuxAssetData | null | undefined): MuxAssetState {
  if (!data) return { state: "failed", reason: "Mux sent no details" }
  if (data.status === "errored") {
    const messages = Array.isArray(data.errors?.messages) ? data.errors.messages.filter((m) => typeof m === "string") : []
    return { state: "failed", reason: messages.join(" ") || "Mux could not process the video" }
  }
  if (data.status !== "ready") return { state: "preparing" }

  const playbackId = data.playback_ids?.find((entry) => entry.policy === "signed" && typeof entry.id === "string")?.id
  if (typeof playbackId !== "string") return { state: "failed", reason: "Mux made no private playback link" }

  const mp4 = data.static_renditions?.files?.find((file) => file.name === MUX_MP4_NAME)
  if (!mp4 || mp4.status === "preparing") return { state: "preparing" }
  if (mp4.status !== "ready") return { state: "failed", reason: `Mux could not make the MP4 (${String(mp4.status)})` }
  return { state: "ready", playbackId, mp4Name: MUX_MP4_NAME }
}

/** A private link to the smaller MP4, valid for `seconds` (the same 6 hours as storage links). */
export function signMuxPlaybackUrl(playbackId: string, seconds: number) {
  const config = readMuxConfig()
  if (!config) return null
  const token = jwt.sign({ sub: playbackId, aud: "v", exp: Math.floor(Date.now() / 1000) + seconds }, config.signingKey, {
    algorithm: "RS256",
    keyid: config.signingKeyId,
  })
  return `${MUX_STREAM}/${encodeURIComponent(playbackId)}/${MUX_MP4_NAME}?token=${token}`
}
