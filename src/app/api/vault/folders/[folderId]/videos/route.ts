import { NextRequest, NextResponse } from "next/server"
import { requireVaultOwnerStudio } from "@/lib/vault/owner-access"
import { addOwnerVaultVideo, reorderOwnerVaultVideos } from "@/lib/vault/folders"

type Params = { params: Promise<{ folderId: string }> }

// POST - Add an uploaded video: { title, description?, videoUrl, durationSeconds?, isFree, isVisible? }
export async function POST(request: NextRequest, { params }: Params) {
  const { folderId } = await params
  const owner = await requireVaultOwnerStudio()
  if ("error" in owner) return owner.error
  const body = await request.json().catch(() => ({}))
  const result = await addOwnerVaultVideo(owner.studioId, folderId, body || {})
  if (result.status === "not_found") return NextResponse.json({ error: "Folder not found" }, { status: 404 })
  if (result.status === "invalid") return NextResponse.json({ error: result.error }, { status: 400 })
  return NextResponse.json({ videoId: result.videoId }, { status: 201 })
}

// PATCH - Put the folder's videos in a new order: { order: [videoId, ...] }
export async function PATCH(request: NextRequest, { params }: Params) {
  const { folderId } = await params
  const owner = await requireVaultOwnerStudio()
  if ("error" in owner) return owner.error
  const body = await request.json().catch(() => ({}))
  const result = await reorderOwnerVaultVideos(owner.studioId, folderId, body?.order)
  if (result.status === "not_found") return NextResponse.json({ error: "Folder not found" }, { status: 404 })
  if (result.status === "invalid") return NextResponse.json({ error: result.error }, { status: 409 })
  return NextResponse.json({ ok: true })
}
