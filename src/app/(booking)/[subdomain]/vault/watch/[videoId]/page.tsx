import { redirect } from "next/navigation"
import { db } from "@/lib/db"
import { findMemberVideoFolderSlug } from "@/lib/vault/folders"

// Video links in marketing emails point here, so a link keeps working when a folder is renamed.
export default async function VaultWatchVideoPage({ params }: { params: Promise<{ subdomain: string; videoId: string }> }) {
  const { subdomain, videoId } = await params
  const studio = await db.studio.findUnique({ where: { subdomain }, select: { id: true } })
  const slug = studio ? await findMemberVideoFolderSlug(studio.id, videoId) : null
  if (!slug) redirect(`/${encodeURIComponent(subdomain)}/vault`)
  redirect(`/${encodeURIComponent(subdomain)}/vault/${encodeURIComponent(slug)}?video=${encodeURIComponent(videoId)}`)
}
