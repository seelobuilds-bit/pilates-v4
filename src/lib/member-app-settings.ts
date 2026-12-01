import { db } from "@/lib/db"
import { isStudioFeatureOn } from "@/lib/studio-features/store"

export type MemberAppSettings = {
  /** Per-studio switch apps.memberNewLook. Off = the apps keep the look they have today. */
  newLook: boolean
  /** The studio's own photos (the ones uploaded for Instagram stories), used as pictures in the new look. */
  photos: string[]
}

const MAX_MEMBER_APP_PHOTOS = 12

/**
 * What the member side of the phone apps needs beyond the shared bootstrap.
 * Sent only to members. Older app versions ignore the extra key.
 */
export async function loadMemberAppSettings(studioId: string): Promise<MemberAppSettings> {
  const newLook = await isStudioFeatureOn(studioId, "apps.memberNewLook")
  if (!newLook) return { newLook: false, photos: [] }
  return { newLook: true, photos: await loadMemberAppPhotos(studioId) }
}

export type StaffAppSettings = {
  /** Per-studio switch apps.staffNewLook. Off = owner and instructor screens stay as they are today. */
  newLook: boolean
  /** The studio's own photos, used behind classes in the new team look. */
  photos: string[]
}

/**
 * What the owner and instructor side of the phone apps needs beyond the shared bootstrap.
 * Sent only to owners and instructors. Older app versions ignore the extra key.
 */
export async function loadStaffAppSettings(studioId: string): Promise<StaffAppSettings> {
  const newLook = await isStudioFeatureOn(studioId, "apps.staffNewLook")
  if (!newLook) return { newLook: false, photos: [] }
  return { newLook: true, photos: await loadMemberAppPhotos(studioId) }
}

async function loadMemberAppPhotos(studioId: string): Promise<string[]> {
  try {
    const rows = await db.instagramStoryBackgroundPhoto.findMany({
      where: { studioId },
      orderBy: { createdAt: "asc" },
      take: MAX_MEMBER_APP_PHOTOS,
      select: { url: true },
    })
    return rows.map((row) => row.url).filter((url) => /^https:\/\//i.test(url))
  } catch (error) {
    // Photos are decoration: the apps fall back to the studio colour without them.
    console.warn("Member app photos unavailable:", error)
    return []
  }
}
