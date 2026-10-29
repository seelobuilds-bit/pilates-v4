import { NextRequest } from "next/server"
import { resolveAppVaultViewer, vaultFolderResponse } from "@/lib/vault/folder-routes"

// GET - One folder's videos for the member apps
export async function GET(request: NextRequest, { params }: { params: Promise<{ folderId: string }> }) {
  const { folderId } = await params
  const resolved = await resolveAppVaultViewer(request)
  if (!resolved.ok) return resolved.response
  return vaultFolderResponse(resolved.viewer, folderId)
}
