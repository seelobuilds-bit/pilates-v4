import { NextRequest } from "next/server"
import { resolveWebVaultViewer, vaultFolderListResponse } from "@/lib/vault/folder-routes"

// GET - The studio's video folders for the member website, with the member's ticks when logged in
export async function GET(request: NextRequest, { params }: { params: Promise<{ subdomain: string }> }) {
  const { subdomain } = await params
  const resolved = await resolveWebVaultViewer(request, subdomain)
  if (!resolved.ok) return resolved.response
  return vaultFolderListResponse(resolved.viewer)
}
