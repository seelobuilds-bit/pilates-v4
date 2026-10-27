// Shared request handling for the member-facing vault folder routes: the website
// (/api/booking/[subdomain]/vault/...) and the apps (/api/mobile/client-vault/...).
// Neither route family acts as a studio login: members only.

import { NextResponse } from "next/server"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import {
  getMemberVaultFolder,
  getMemberVideoPlayback,
  listMemberVaultFolders,
  recordMemberVideoProgress,
  studioSellsVaultToMembers,
  type VaultProgressUpdate,
} from "./folders"
import { VAULT_PROGRESS_REPORT_SECONDS, VAULT_WATCHED_TO_END_PERCENT } from "./folder-logic"

export type VaultFolderViewer = { studioId: string; subdomain: string; clientId: string | null; surface: "web" | "app" }

type ViewerResult = { ok: true; viewer: VaultFolderViewer } | { ok: false; response: NextResponse }

/** Website: anyone may browse; a valid member login for this studio adds their ticks and playback. */
export async function resolveWebVaultViewer(request: Request, subdomain: string): Promise<ViewerResult> {
  const studio = await db.studio.findUnique({ where: { subdomain }, select: { id: true, subdomain: true } })
  if (!studio) return { ok: false, response: NextResponse.json({ error: "Studio not found" }, { status: 404 }) }
  const gate = await requireStudioFeatureGate(studio.id, "vaultEnabled", "Vault")
  if (gate) return { ok: false, response: gate }
  const decoded = await verifyClientTokenFromRequest(request, subdomain)
  const clientId = decoded && decoded.studioId === studio.id ? decoded.clientId : null
  return { ok: true, viewer: { studioId: studio.id, subdomain: studio.subdomain, clientId, surface: "web" } }
}

/** Apps: a member's app login is required. */
export async function resolveAppVaultViewer(request: Request): Promise<ViewerResult> {
  const auth = await resolveMobileStudioAuthContext(request.headers.get("authorization"))
  if (!auth.ok) {
    const error = auth.reason === "missing_token" ? "Missing bearer token" : auth.reason === "invalid_token" ? "Invalid token" : "Studio not found"
    return { ok: false, response: NextResponse.json({ error }, { status: 401 }) }
  }
  if (auth.decoded.role !== "CLIENT") {
    return { ok: false, response: NextResponse.json({ error: "Vault videos are for member accounts" }, { status: 403 }) }
  }
  const gate = await requireStudioFeatureGate(auth.studio.id, "vaultEnabled", "Vault")
  if (gate) return { ok: false, response: gate }
  const clientId = auth.decoded.clientId || auth.decoded.sub
  const client = await db.client.findFirst({ where: { id: clientId, studioId: auth.studio.id, isActive: true }, select: { id: true } })
  if (!client) return { ok: false, response: NextResponse.json({ error: "Client not found" }, { status: 404 }) }
  return { ok: true, viewer: { studioId: auth.studio.id, subdomain: auth.studio.subdomain, clientId: client.id, surface: "app" } }
}

/**
 * Where a locked video's Join button goes: the website's existing Vault subscription checkout
 * on the member account page. Only on the website: the app stores don't allow apps to send
 * people elsewhere to buy video subscriptions, so the apps show the lock without a button.
 */
async function joinUrlFor(viewer: VaultFolderViewer) {
  if (viewer.surface !== "web") return null
  return (await studioSellsVaultToMembers(viewer.studioId)) ? `/${viewer.subdomain}/account?tab=subscriptions` : null
}

const playerSettings = {
  reportEverySeconds: VAULT_PROGRESS_REPORT_SECONDS,
  watchedToEndPercent: VAULT_WATCHED_TO_END_PERCENT,
}

export async function vaultFolderListResponse(viewer: VaultFolderViewer) {
  const [result, joinUrl] = await Promise.all([listMemberVaultFolders(viewer.studioId, viewer.clientId), joinUrlFor(viewer)])
  return NextResponse.json({ ...result, joinUrl }, { headers: { "Cache-Control": "private, no-store" } })
}

export async function vaultFolderResponse(viewer: VaultFolderViewer, slugOrId: string) {
  const [result, joinUrl] = await Promise.all([getMemberVaultFolder(viewer.studioId, viewer.clientId, slugOrId), joinUrlFor(viewer)])
  if (!result) return NextResponse.json({ error: "Folder not found" }, { status: 404 })
  return NextResponse.json({ ...result, joinUrl, player: playerSettings }, { headers: { "Cache-Control": "private, no-store" } })
}

export async function vaultPlaybackResponse(viewer: VaultFolderViewer, videoId: string) {
  if (!viewer.clientId) return NextResponse.json({ error: "Log in to watch this video." }, { status: 401 })
  const result = await getMemberVideoPlayback(viewer.studioId, viewer.clientId, videoId)
  if (result.status === "not_found") return NextResponse.json({ error: "Video not found" }, { status: 404 })
  if (result.status === "locked") return NextResponse.json({ error: "This video is for Vault subscribers." }, { status: 403 })
  if (result.status !== "ok") {
    return NextResponse.json({ error: "This video can't be played right now. Please try again shortly." }, { status: 503 })
  }
  return NextResponse.json({ playback: result.playback }, { headers: { "Cache-Control": "private, no-store" } })
}

/** Body: a player report `{ position, furthest, duration }`, or a tick `{ done: true | false }`. */
export function parseVaultProgressBody(body: unknown): VaultProgressUpdate | null {
  if (!body || typeof body !== "object") return null
  const value = body as Record<string, unknown>
  if (typeof value.done === "boolean") return { kind: "done", done: value.done }
  if (value.furthest === undefined && value.position === undefined) return null
  return { kind: "report", report: { position: value.position, furthest: value.furthest, duration: value.duration } }
}

export async function vaultProgressResponse(viewer: VaultFolderViewer, videoId: string, request: Request) {
  if (!viewer.clientId) return NextResponse.json({ error: "Log in to save your progress." }, { status: 401 })
  // Players send their last report as a beacon when the page closes, which arrives as plain text.
  const text = await request.text().catch(() => "")
  let body: unknown = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = null
  }
  const update = parseVaultProgressBody(body)
  if (!update) return NextResponse.json({ error: "Nothing to save." }, { status: 400 })
  const result = await recordMemberVideoProgress(viewer.studioId, viewer.clientId, videoId, update)
  if (result.status === "not_found") return NextResponse.json({ error: "Video not found" }, { status: 404 })
  if (result.status === "locked") return NextResponse.json({ error: "This video is for Vault subscribers." }, { status: 403 })
  if (result.status === "not_tracked") return NextResponse.json({ saved: false })
  return NextResponse.json({ saved: true, ...result.progress })
}
