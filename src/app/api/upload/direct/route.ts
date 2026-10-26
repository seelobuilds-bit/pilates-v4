import { NextRequest, NextResponse } from "next/server"
import { getSession } from "@/lib/session"
import {
  buildProtectedMediaUrl,
  buildPublicStorageUrl,
  PRIVATE_STORAGE_BUCKET,
  PUBLIC_STORAGE_BUCKET,
} from "@/lib/storage"
import {
  ALLOWED_UPLOAD_TYPES,
  buildUploadObjectName,
  encodeStoragePath,
  getUploadScope,
  INVALID_UPLOAD_TYPE_MESSAGE,
  isPathAuthorized,
  NON_VIDEO_MAX_UPLOAD_BYTES,
  resolveUploadFolder,
  resolveUploadVisibility,
} from "@/lib/upload-scope"

const SUPABASE_URL = process.env.SUPABASE_URL
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY

// Vercel refuses request bodies over ~4.5MB before /api/upload runs, so larger files
// (vault videos) go straight from the browser to Supabase Storage. This route only
// checks the file details and returns a signed upload token for one object path.
// Sending an existing `path` again returns a fresh token for it (tokens last 2 hours).
export async function POST(request: NextRequest) {
  const session = await getSession()

  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return NextResponse.json({ error: "Storage is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY." }, { status: 500 })
  }

  try {
    const body = await request.json().catch(() => null)
    const filename = typeof body?.filename === "string" ? body.filename.trim() : ""
    const contentType = typeof body?.contentType === "string" ? body.contentType : ""
    const size = typeof body?.size === "number" ? body.size : NaN
    const visibility = resolveUploadVisibility(body?.visibility)

    if (!filename || !Number.isFinite(size) || size <= 0) {
      return NextResponse.json({ error: "No file provided" }, { status: 400 })
    }

    if (!ALLOWED_UPLOAD_TYPES.includes(contentType)) {
      return NextResponse.json({ error: INVALID_UPLOAD_TYPE_MESSAGE }, { status: 400 })
    }

    // Videos have no app limit; the storage project's own upload limit still applies.
    if (!contentType.startsWith("video/") && size > NON_VIDEO_MAX_UPLOAD_BYTES) {
      return NextResponse.json({ error: "File too large. Max size: 10MB" }, { status: 400 })
    }

    const bucket = visibility === "private" ? PRIVATE_STORAGE_BUCKET : PUBLIC_STORAGE_BUCKET
    const scope = await getUploadScope({
      userId: session.user.id,
      role: session.user.role,
      studioId: session.user.studioId,
    })
    const basePrefix = visibility === "private" ? scope.privatePrefix : scope.publicPrefix

    if (!basePrefix) {
      return NextResponse.json({ error: "Upload scope unavailable" }, { status: 403 })
    }

    let objectPath: string
    if (typeof body?.path === "string" && body.path.length > 0) {
      objectPath = body.path
      if (objectPath.includes("..") || !isPathAuthorized({ path: objectPath, bucket, ...scope })) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 })
      }
    } else {
      const folder = resolveUploadFolder(body?.folder, body?.type)
      objectPath = `${basePrefix}${buildUploadObjectName(folder, filename)}`
    }

    const signRes = await fetch(
      `${SUPABASE_URL}/storage/v1/object/upload/sign/${encodeURIComponent(bucket)}/${encodeStoragePath(objectPath)}`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
          apikey: SUPABASE_SERVICE_ROLE_KEY,
          "x-upsert": "false",
        },
      }
    )

    if (!signRes.ok) {
      const errorText = await signRes.text()
      return NextResponse.json({
        error: `Supabase upload failed (${signRes.status}): ${errorText || "Unknown error"}`
      }, { status: 500 })
    }

    const signed = await signRes.json().catch(() => null)
    const signedPath = typeof signed?.url === "string" ? signed.url : ""
    const token = new URL(signedPath, "http://localhost").searchParams.get("token")
    if (!token) {
      return NextResponse.json({ error: "Supabase upload failed: no upload token returned" }, { status: 500 })
    }

    const url =
      visibility === "private"
        ? buildProtectedMediaUrl(objectPath, bucket)
        : buildPublicStorageUrl(objectPath, bucket)

    return NextResponse.json({
      signedUploadUrl: `${SUPABASE_URL}/storage/v1${signedPath}`,
      resumableUploadUrl: `${SUPABASE_URL}/storage/v1/upload/resumable/sign`,
      token,
      url,
      path: objectPath,
      bucket,
      visibility,
      filename,
      size,
      type: contentType,
    })
  } catch (error) {
    console.error("Direct upload sign error:", error)
    return NextResponse.json({ error: "Failed to start upload" }, { status: 500 })
  }
}
