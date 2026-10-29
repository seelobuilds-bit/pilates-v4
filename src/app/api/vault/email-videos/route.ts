import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { buildStudioUrl } from "@/lib/studio-links"
import { listVaultVideosForEmail } from "@/lib/vault/folders"
import { requireVaultOwnerStudio } from "@/lib/vault/owner-access"

// GET - The studio's member videos with their watch links, for "Insert video link" in marketing emails
export async function GET() {
  const owner = await requireVaultOwnerStudio()
  if ("error" in owner) return owner.error
  const [studio, folders] = await Promise.all([
    db.studio.findUnique({ where: { id: owner.studioId }, select: { subdomain: true } }),
    listVaultVideosForEmail(owner.studioId),
  ])
  if (!studio) return NextResponse.json({ videos: [] })
  return NextResponse.json({
    videos: folders.flatMap((folder) =>
      folder.videos.map((video) => ({
        id: video.id,
        title: video.title,
        durationSeconds: video.durationSeconds,
        isFree: video.isFree,
        folderTitle: folder.title,
        folderThumbnailUrl: folder.thumbnailUrl,
        url: buildStudioUrl({ subdomain: studio.subdomain, path: `/vault/watch/${video.id}` }),
      }))
    ),
  })
}
