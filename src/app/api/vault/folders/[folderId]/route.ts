import { NextRequest, NextResponse } from "next/server"
import { requireVaultOwnerStudio } from "@/lib/vault/owner-access"
import { deleteOwnerVaultFolder, getOwnerVaultFolder, updateOwnerVaultFolder } from "@/lib/vault/folders"

type Params = { params: Promise<{ folderId: string }> }

// GET - One folder with its videos and their watch numbers
export async function GET(_request: NextRequest, { params }: Params) {
  const { folderId } = await params
  const owner = await requireVaultOwnerStudio()
  if ("error" in owner) return owner.error
  const result = await getOwnerVaultFolder(owner.studioId, folderId)
  if (!result) return NextResponse.json({ error: "Folder not found" }, { status: 404 })
  return NextResponse.json(result)
}

// PATCH - Rename, describe, change the cover or show/hide: { title?, description?, thumbnailUrl?, isPublished? }
export async function PATCH(request: NextRequest, { params }: Params) {
  const { folderId } = await params
  const owner = await requireVaultOwnerStudio()
  if ("error" in owner) return owner.error
  const body = await request.json().catch(() => ({}))
  const result = await updateOwnerVaultFolder(owner.studioId, folderId, body || {})
  if (result.status === "not_found") return NextResponse.json({ error: "Folder not found" }, { status: 404 })
  if (result.status === "invalid") return NextResponse.json({ error: result.error }, { status: 400 })
  return NextResponse.json({ ok: true })
}

// DELETE - The folder, its videos and everyone's watch history (not folders people paid for)
export async function DELETE(_request: NextRequest, { params }: Params) {
  const { folderId } = await params
  const owner = await requireVaultOwnerStudio()
  if ("error" in owner) return owner.error
  const result = await deleteOwnerVaultFolder(owner.studioId, folderId)
  if (result.status === "not_found") return NextResponse.json({ error: "Folder not found" }, { status: 404 })
  if (result.status === "invalid") return NextResponse.json({ error: result.error }, { status: 409 })
  return NextResponse.json({ ok: true })
}
