import { NextRequest, NextResponse } from "next/server"
import { requireVaultOwnerStudio } from "@/lib/vault/owner-access"
import { deleteOwnerVaultVideo, updateOwnerVaultVideo } from "@/lib/vault/folders"

type Params = { params: Promise<{ folderId: string; videoId: string }> }

// PATCH - Edit a video: { title?, description?, videoUrl?, durationSeconds?, isFree?, isVisible? }
export async function PATCH(request: NextRequest, { params }: Params) {
  const { folderId, videoId } = await params
  const owner = await requireVaultOwnerStudio()
  if ("error" in owner) return owner.error
  const body = await request.json().catch(() => ({}))
  const result = await updateOwnerVaultVideo(owner.studioId, folderId, videoId, body || {})
  if (result.status === "not_found") return NextResponse.json({ error: "Video not found" }, { status: 404 })
  if (result.status === "invalid") return NextResponse.json({ error: result.error }, { status: 400 })
  return NextResponse.json({ ok: true })
}

// DELETE - Remove a video and everyone's progress on it
export async function DELETE(_request: NextRequest, { params }: Params) {
  const { folderId, videoId } = await params
  const owner = await requireVaultOwnerStudio()
  if ("error" in owner) return owner.error
  const result = await deleteOwnerVaultVideo(owner.studioId, folderId, videoId)
  if (result.status === "not_found") return NextResponse.json({ error: "Video not found" }, { status: 404 })
  return NextResponse.json({ ok: true })
}
