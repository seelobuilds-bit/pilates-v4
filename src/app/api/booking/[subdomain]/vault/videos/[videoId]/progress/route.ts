import { NextRequest } from "next/server"
import { resolveWebVaultViewer, vaultProgressResponse } from "@/lib/vault/folder-routes"

// POST - Save how far a member got in a video, or their own tick
export async function POST(request: NextRequest, { params }: { params: Promise<{ subdomain: string; videoId: string }> }) {
  const { subdomain, videoId } = await params
  const resolved = await resolveWebVaultViewer(request, subdomain)
  if (!resolved.ok) return resolved.response
  return vaultProgressResponse(resolved.viewer, videoId, request)
}
