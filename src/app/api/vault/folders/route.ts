import { NextRequest, NextResponse } from "next/server"
import { requireVaultOwnerStudio } from "@/lib/vault/owner-access"
import { createOwnerVaultFolder, listOwnerVaultFolders } from "@/lib/vault/folders"

// GET - Every video folder of the owner's studio
export async function GET() {
  const owner = await requireVaultOwnerStudio()
  if ("error" in owner) return owner.error
  return NextResponse.json({ folders: await listOwnerVaultFolders(owner.studioId) })
}

// POST - A new folder: { title, description?, thumbnailUrl?, isPublished? }
export async function POST(request: NextRequest) {
  const owner = await requireVaultOwnerStudio()
  if ("error" in owner) return owner.error
  const body = await request.json().catch(() => ({}))
  const result = await createOwnerVaultFolder(owner.studioId, body || {})
  if (result.status === "invalid") return NextResponse.json({ error: result.error }, { status: 400 })
  return NextResponse.json({ folderId: result.folderId }, { status: 201 })
}
