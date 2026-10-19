import { NextResponse } from "next/server"
import { buildProtectedMediaUrl, PRIVATE_STORAGE_BUCKET } from "@/lib/storage"
import { buildPublicRateLimitKey, checkPublicRateLimit, isSameOriginPost } from "@/lib/public-request-security"

const SUPABASE_URL = process.env.SUPABASE_URL
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY

const allowedCategories = new Set([
  "logos",
  "brand-colours",
  "fonts",
  "studio-photos",
  "instructor-headshots",
  "brand-guidelines",
  "other",
])

const allowedTypes = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "application/pdf",
  "application/zip",
  "application/x-zip-compressed",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
])

function encodeStoragePath(path: string) {
  return path.split("/").map((segment) => encodeURIComponent(segment)).join("/")
}

function sanitizeSegment(value: string, fallback: string) {
  const sanitized = value.trim().replace(/[^a-zA-Z0-9_-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "")
  return sanitized || fallback
}

function sanitizeFilename(value: string) {
  return value.trim().replace(/[^a-zA-Z0-9._-]/g, "_").replace(/_+/g, "_") || "asset"
}

export async function POST(request: Request) {
  try {
    // Browsers always send Origin on this form's upload, so a request without one is refused too.
    if (!request.headers.get("origin") || !isSameOriginPost(request)) {
      return NextResponse.json({ error: "Invalid request origin" }, { status: 403 })
    }

    const rateLimit = checkPublicRateLimit({
      key: buildPublicRateLimitKey("website-copy-upload", request),
      limit: 40,
      windowMs: 60 * 60_000,
    })

    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: "Too many uploads. Please try again later." },
        { status: 429, headers: { "Retry-After": String(rateLimit.retryAfterSeconds) } }
      )
    }

    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
      return NextResponse.json({ error: "Storage is not configured." }, { status: 500 })
    }

    const formData = await request.formData()
    const file = formData.get("file")
    const rawCategory = String(formData.get("category") || "other")
    const rawDraftId = String(formData.get("draftId") || "")
    const studioName = String(formData.get("studioName") || "unknown-studio")

    if (!(file instanceof File)) {
      return NextResponse.json({ error: "No file provided." }, { status: 400 })
    }

    const category = allowedCategories.has(rawCategory) ? rawCategory : "other"
    const draftId = sanitizeSegment(rawDraftId, `${Date.now()}`)
    const studioSlug = sanitizeSegment(studioName.toLowerCase(), "unknown-studio")
    const maxSize = 20 * 1024 * 1024

    if (file.size > maxSize) {
      return NextResponse.json({ error: "File too large. Max size is 20MB." }, { status: 400 })
    }

    // SVGs can carry scripts, and a file with no type could be anything, so neither is accepted.
    if (!file.type || !allowedTypes.has(file.type)) {
      return NextResponse.json({
        error: "Invalid file type. Upload PNG, JPG, GIF or WebP images, PDFs, ZIPs, Word, Excel, or PowerPoint files.",
      }, { status: 400 })
    }

    const timestamp = Date.now()
    const filename = sanitizeFilename(file.name)
    const objectPath = `hq/website-copy/${studioSlug}-${draftId}/${category}/${timestamp}-${filename}`
    const uploadRes = await fetch(
      `${SUPABASE_URL}/storage/v1/object/${encodeURIComponent(PRIVATE_STORAGE_BUCKET)}/${encodeStoragePath(objectPath)}`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
          apikey: SUPABASE_SERVICE_ROLE_KEY,
          "x-upsert": "false",
          "content-type": file.type,
        },
        body: file,
      }
    )

    if (!uploadRes.ok) {
      const errorText = await uploadRes.text().catch(() => "")
      return NextResponse.json(
        { error: `Upload failed (${uploadRes.status}): ${errorText || "Unknown error"}` },
        { status: 500 }
      )
    }

    return NextResponse.json({
      id: `${timestamp}-${Math.random().toString(36).slice(2, 10)}`,
      category,
      filename: file.name,
      url: buildProtectedMediaUrl(objectPath, PRIVATE_STORAGE_BUCKET),
      path: objectPath,
      bucket: PRIVATE_STORAGE_BUCKET,
      size: file.size,
      type: file.type,
      uploadedAt: new Date().toISOString(),
    })
  } catch (error) {
    console.error("Website copy upload failed:", error)
    return NextResponse.json({ error: "Failed to upload file." }, { status: 500 })
  }
}
