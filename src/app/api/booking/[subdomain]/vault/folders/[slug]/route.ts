import { NextRequest } from "next/server"
import { resolveWebVaultViewer, vaultFolderResponse } from "@/lib/vault/folder-routes"

// GET - One folder's videos with the member's ticks, watch share and what each video needs to play
export async function GET(request: NextRequest, { params }: { params: Promise<{ subdomain: string; slug: string }> }) {
  const { subdomain, slug } = await params
  const resolved = await resolveWebVaultViewer(request, subdomain)
  if (!resolved.ok) return resolved.response
  return vaultFolderResponse(resolved.viewer, slug)
}
