import { NextRequest } from "next/server"
import { resolveWebVaultViewer, vaultPlaybackResponse } from "@/lib/vault/folder-routes"

// GET - A short-lived address to play one video, for a logged-in member allowed to watch it
export async function GET(request: NextRequest, { params }: { params: Promise<{ subdomain: string; videoId: string }> }) {
  const { subdomain, videoId } = await params
  const resolved = await resolveWebVaultViewer(request, subdomain)
  if (!resolved.ok) return resolved.response
  return vaultPlaybackResponse(resolved.viewer, videoId)
}
