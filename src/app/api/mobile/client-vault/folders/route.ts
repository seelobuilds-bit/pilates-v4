import { NextRequest } from "next/server"
import { resolveAppVaultViewer, vaultFolderListResponse } from "@/lib/vault/folder-routes"

// GET - The studio's video folders for the member apps, with the member's ticks
export async function GET(request: NextRequest) {
  const resolved = await resolveAppVaultViewer(request)
  if (!resolved.ok) return resolved.response
  return vaultFolderListResponse(resolved.viewer)
}
