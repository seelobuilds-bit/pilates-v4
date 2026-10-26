import { db } from "@/lib/db"
import { PRIVATE_STORAGE_BUCKET, PUBLIC_STORAGE_BUCKET } from "@/lib/storage"

// Shared by /api/upload (small files sent through the server) and /api/upload/direct
// (the browser sends the file straight to Supabase Storage, so there is no 4.5MB
// Vercel request limit).

export const ALLOWED_UPLOAD_TYPES = [
  "image/jpeg", "image/png", "image/gif", "image/webp",
  "video/mp4", "video/webm", "video/quicktime",
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation"
]

export const INVALID_UPLOAD_TYPE_MESSAGE = "Invalid file type. Allowed: images, videos, PDF, Word, Excel, PowerPoint"

export const NON_VIDEO_MAX_UPLOAD_BYTES = 10 * 1024 * 1024

export function sanitizeFolder(folder: string): string {
  return folder
    .split("/")
    .map((part) => part.trim().replace(/[^a-zA-Z0-9_-]/g, ""))
    .filter(Boolean)
    .join("/")
}

export function resolveUploadFolder(folder: unknown, type: unknown): string {
  if (typeof folder === "string" && folder.trim().length > 0) {
    const sanitized = sanitizeFolder(folder)
    return sanitized || "misc"
  }

  if (typeof type === "string") {
    if (type === "video") return "videos"
    if (type === "pdf") return "pdfs"
    if (type === "thumbnail") return "thumbnails"
  }

  return "misc"
}

export function resolveUploadVisibility(visibility: unknown): "public" | "private" {
  return visibility === "private" ? "private" : "public"
}

export function buildUploadObjectName(folder: string, filename: string, timestamp = Date.now()) {
  const sanitizedName = filename.replace(/[^a-zA-Z0-9.-]/g, "_")
  return `${folder}/${timestamp}-${sanitizedName}`
}

export function encodeStoragePath(path: string): string {
  return path.split("/").map((segment) => encodeURIComponent(segment)).join("/")
}

export async function getUploadScope(args: {
  userId?: string | null
  role?: string | null
  studioId?: string | null
}) {
  const { userId, role, studioId } = args

  if (role === "HQ_ADMIN") {
    return {
      publicPrefix: userId ? `hq/${userId}/` : null,
      privatePrefix: userId ? `hq/${userId}/` : null,
      legacyPublicPrefixes: [] as string[],
      canManageAll: true,
    }
  }

  if (!studioId) {
    return {
      publicPrefix: null,
      privatePrefix: null,
      legacyPublicPrefixes: [] as string[],
      canManageAll: false,
    }
  }

  const studio = await db.studio.findUnique({
    where: { id: studioId },
    select: { subdomain: true },
  })

  return {
    publicPrefix: `studio/${studioId}/`,
    privatePrefix: `studio/${studioId}/`,
    legacyPublicPrefixes: studio?.subdomain ? [`studio-logos/${studio.subdomain}/`] : [],
    canManageAll: false,
  }
}

export function isPathAuthorized(args: {
  path: string
  bucket: string
  publicPrefix: string | null
  privatePrefix: string | null
  legacyPublicPrefixes: string[]
  canManageAll: boolean
}) {
  const { path, bucket, publicPrefix, privatePrefix, legacyPublicPrefixes, canManageAll } = args

  if (canManageAll) return true

  if (bucket === PRIVATE_STORAGE_BUCKET) {
    return Boolean(privatePrefix && path.startsWith(privatePrefix))
  }

  if (bucket === PUBLIC_STORAGE_BUCKET) {
    return Boolean(
      (publicPrefix && path.startsWith(publicPrefix)) ||
        legacyPublicPrefixes.some((prefix) => path.startsWith(prefix))
    )
  }

  return false
}
