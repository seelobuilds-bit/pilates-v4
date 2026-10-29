import { NextRequest } from "next/server"
import { resolveAppVaultViewer, vaultProgressResponse } from "@/lib/vault/folder-routes"

// POST - Save how far a member got in a video, or their own tick, from the member apps
export async function POST(request: NextRequest, { params }: { params: Promise<{ videoId: string }> }) {
  const { videoId } = await params
  const resolved = await resolveAppVaultViewer(request)
  if (!resolved.ok) return resolved.response
  return vaultProgressResponse(resolved.viewer, videoId, request)
}
