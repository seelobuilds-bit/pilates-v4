// Ads, first step (29 Nov 2026): the words spoken in a clip. Claude can't listen to video, so
// the transcript comes from Mux (the video service CURRENT already uses for vault videos): we
// send it a short-lived link to the clip and it writes timed captions, at no extra charge.
// Kept apart from src/lib/vault/mux.ts on purpose, so nothing here can change vault playback.
// Nothing runs unless the four MUX_* keys are set; without them clips are tagged from stills only.
import jwt from "jsonwebtoken"
import { parseVtt, type TranscriptCue } from "./clip-logic"

// The two address overrides exist for local tests against a stand-in server.
const MUX_API = process.env.ADS_MUX_API_BASE_URL?.trim() || "https://api.mux.com/video/v1"
const MUX_STREAM = process.env.ADS_MUX_STREAM_BASE_URL?.trim() || "https://stream.mux.com"
/** Mux usually has captions within a minute or two. After this long we stop waiting. */
export const CAPTIONS_GIVE_UP_MS = 20 * 60 * 1000

type MuxConfig = { tokenId: string; tokenSecret: string; signingKeyId: string; signingKey: string }

function readMuxConfig(): MuxConfig | null {
  const tokenId = process.env.MUX_TOKEN_ID?.trim()
  const tokenSecret = process.env.MUX_TOKEN_SECRET?.trim()
  const signingKeyId = process.env.MUX_SIGNING_KEY_ID?.trim()
  const signingKeyRaw = process.env.MUX_SIGNING_KEY_PRIVATE?.trim()
  if (!tokenId || !tokenSecret || !signingKeyId || !signingKeyRaw) return null
  const signingKey = signingKeyRaw.includes("BEGIN") ? signingKeyRaw : Buffer.from(signingKeyRaw, "base64").toString("utf8")
  return { tokenId, tokenSecret, signingKeyId, signingKey }
}

export function isCaptionServiceConfigured() {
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

/** Asks Mux to fetch the clip from `sourceUrl` and write English captions for it. Returns the asset id. */
export async function startClipCaptions(input: { sourceUrl: string; clipId: string }) {
  const result = await muxRequest("POST", "/assets", {
    inputs: [{ url: input.sourceUrl, generated_subtitles: [{ language_code: "en", name: "English (auto)" }] }],
    playback_policies: ["signed"],
    video_quality: "basic",
    max_resolution_tier: "1080p",
    passthrough: `adclip:${input.clipId}`,
  })
  const assetId = typeof result.data?.id === "string" ? result.data.id : null
  if (!result.ok || !assetId) throw new Error(`Mux refused the clip (${result.status})`)
  return assetId
}

export async function deleteClipCaptionAsset(assetId: string) {
  const result = await muxRequest("DELETE", `/assets/${encodeURIComponent(assetId)}`)
  if (!result.ok && result.status !== 404) throw new Error(`Mux delete failed (${result.status})`)
}

type MuxAssetData = {
  status?: unknown
  playback_ids?: { id?: unknown; policy?: unknown }[]
  tracks?: { id?: unknown; type?: unknown; text_source?: unknown; status?: unknown }[]
}

export type CaptionState =
  | { state: "preparing" }
  | { state: "ready"; playbackId: string; trackId: string }
  | { state: "none"; reason: string }

/** Where Mux has got to with a clip's captions. Pure, so the regression test can drive it. */
export function readCaptionState(data: MuxAssetData | null | undefined): CaptionState {
  if (!data) return { state: "none", reason: "Mux sent no details" }
  if (data.status === "errored") return { state: "none", reason: "The clip could not be processed" }
  if (data.status !== "ready") return { state: "preparing" }
  const track = data.tracks?.find((entry) => entry.type === "text" && entry.text_source === "generated_vod")
  // A clip with no sound gets no captions track at all.
  if (!track) return { state: "none", reason: "No speech was found" }
  if (track.status === "errored") return { state: "none", reason: "The words could not be read" }
  if (track.status !== "ready" || typeof track.id !== "string") return { state: "preparing" }
  const playbackId = data.playback_ids?.find((entry) => entry.policy === "signed" && typeof entry.id === "string")?.id
  if (typeof playbackId !== "string") return { state: "none", reason: "Mux made no private link" }
  return { state: "ready", playbackId, trackId: track.id }
}

export async function getCaptionState(assetId: string): Promise<CaptionState> {
  const result = await muxRequest("GET", `/assets/${encodeURIComponent(assetId)}`)
  if (result.status === 404) return { state: "none", reason: "Mux no longer has this clip" }
  if (!result.ok) throw new Error(`Mux check failed (${result.status})`)
  return readCaptionState(result.data)
}

/** Downloads the finished captions through a private five-minute link and reads them into timed lines. */
export async function fetchCaptionCues(playbackId: string, trackId: string): Promise<TranscriptCue[]> {
  const config = readMuxConfig()
  if (!config) throw new Error("Mux is not configured")
  const token = jwt.sign({ sub: playbackId, aud: "v", exp: Math.floor(Date.now() / 1000) + 300 }, config.signingKey, {
    algorithm: "RS256",
    keyid: config.signingKeyId,
  })
  const response = await fetch(`${MUX_STREAM}/${encodeURIComponent(playbackId)}/text/${encodeURIComponent(trackId)}.vtt?token=${token}`, {
    signal: AbortSignal.timeout(20_000),
  })
  if (!response.ok) throw new Error(`Mux captions download failed (${response.status})`)
  return parseVtt(await response.text())
}
