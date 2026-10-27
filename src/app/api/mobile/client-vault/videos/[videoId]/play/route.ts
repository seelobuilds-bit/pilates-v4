import { NextRequest } from "next/server"
import { resolveAppVaultViewer, vaultPlaybackResponse } from "@/lib/vault/folder-routes"

// GET - A short-lived address to play one video in the member apps
export async function GET(request: NextRequest, { params }: { params: Promise<{ videoId: string }> }) {
  const { videoId } = await params
  const resolved = await resolveAppVaultViewer(request)
  if (!resolved.ok) return resolved.response
  return vaultPlaybackResponse(resolved.viewer, videoId)
}
