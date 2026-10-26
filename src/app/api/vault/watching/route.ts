import { NextResponse } from "next/server"
import { requireVaultOwnerStudio } from "@/lib/vault/owner-access"
import { getOwnerVaultWatching } from "@/lib/vault/folders"

// GET - Who watched which videos, and how much, for the owner's Watching tab
export async function GET() {
  const owner = await requireVaultOwnerStudio()
  if ("error" in owner) return owner.error
  return NextResponse.json(await getOwnerVaultWatching(owner.studioId))
}
