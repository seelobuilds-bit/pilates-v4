import { NextRequest, NextResponse } from "next/server"
import { getSession } from "@/lib/session"
import {
  buildProtectedMediaUrl,
  buildPublicStorageUrl,
  parseManagedStorageUrl,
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
  resolveUploadFolder,
  resolveUploadVisibility,
} from "@/lib/upload-scope"

const SUPABASE_URL = process.env.SUPABASE_URL
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY

function assertStorageConfig(): string | null {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return "Storage is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY."
  }
  return null
}

export async function POST(request: NextRequest) {
  const session = await getSession()

  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const formData = await request.formData()
    const file = formData.get("file") as File
    const folder = resolveUploadFolder(formData.get("folder"), formData.get("type"))
    const visibility = resolveUploadVisibility(formData.get("visibility"))

    if (!file) {
      return NextResponse.json({ error: "No file provided" }, { status: 400 })
    }

    // Validate file size (50MB max for videos, 10MB for others)
    const maxSize = file.type.startsWith("video/") ? 50 * 1024 * 1024 : 10 * 1024 * 1024
    if (file.size > maxSize) {
      return NextResponse.json({ 
        error: `File too large. Max size: ${file.type.startsWith("video/") ? "50MB" : "10MB"}` 
      }, { status: 400 })
    }

    // Validate file types
    if (!ALLOWED_UPLOAD_TYPES.includes(file.type)) {
      return NextResponse.json({ 
        error: INVALID_UPLOAD_TYPE_MESSAGE 
      }, { status: 400 })
    }

    const configError = assertStorageConfig()
    if (configError) {
      return NextResponse.json({ error: configError }, { status: 500 })
    }
    const serviceRoleKey = SUPABASE_SERVICE_ROLE_KEY as string

    const bucket = visibility === "private" ? PRIVATE_STORAGE_BUCKET : PUBLIC_STORAGE_BUCKET
    const scope = await getUploadScope({
      userId: session.user.id,
      role: session.user.role,
      studioId: session.user.studioId,
    })

    const basePrefix =
      visibility === "private"
        ? scope.privatePrefix
        : scope.publicPrefix

    // Create unique object path
    const relativeObjectPath = buildUploadObjectName(folder, file.name)

    if (!basePrefix) {
      return NextResponse.json({ error: "Upload scope unavailable" }, { status: 403 })
    }

    const objectPath = `${basePrefix}${relativeObjectPath}`
    const encodedPath = encodeStoragePath(objectPath)

    const uploadRes = await fetch(
      `${SUPABASE_URL}/storage/v1/object/${encodeURIComponent(bucket)}/${encodedPath}`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${serviceRoleKey}`,
          apikey: serviceRoleKey,
          "x-upsert": "false",
          "content-type": file.type || "application/octet-stream",
        },
        body: file,
      }
    )

    if (!uploadRes.ok) {
      const errorText = await uploadRes.text()
      return NextResponse.json({
        error: `Supabase upload failed (${uploadRes.status}): ${errorText || "Unknown error"}`
      }, { status: 500 })
    }

    const url =
      visibility === "private"
        ? buildProtectedMediaUrl(objectPath, bucket)
        : buildPublicStorageUrl(objectPath, bucket)

    return NextResponse.json({
      url,
      path: objectPath,
      bucket,
      visibility,
      filename: file.name,
      size: file.size,
      type: file.type,
    })
  } catch (error) {
    console.error("Upload error:", error)
    return NextResponse.json({ error: "Failed to upload file" }, { status: 500 })
  }
}

export async function DELETE(request: NextRequest) {
  const session = await getSession()

  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  // Deleting a stored file can't be undone. Before November 2026 any teacher could delete any of
  // the studio's files (paid videos, logos, signed forms). Owners and head office only now.
  if (session.user.role !== "OWNER" && session.user.role !== "HQ_ADMIN") {
    return NextResponse.json({ error: "Only the studio owner can delete files" }, { status: 403 })
  }

  try {
    const configError = assertStorageConfig()
    if (configError) {
      return NextResponse.json({ error: configError }, { status: 500 })
    }
    const serviceRoleKey = SUPABASE_SERVICE_ROLE_KEY as string

    const { url, path, bucket } = await request.json()
    const managedUrl = typeof url === "string" ? parseManagedStorageUrl(url) : null
    const objectPath = typeof path === "string" && path.trim().length > 0
      ? path
      : (managedUrl?.path ?? null)
    const targetBucket =
      typeof bucket === "string" && bucket.trim().length > 0
        ? bucket
        : (managedUrl?.bucket ?? PUBLIC_STORAGE_BUCKET)

    if (!objectPath) {
      return NextResponse.json({ error: "No valid file path or URL provided" }, { status: 400 })
    }

    if (objectPath.includes("..")) {
      return NextResponse.json({ error: "Invalid object path" }, { status: 400 })
    }
    // Signed forms and waivers are the studio's records: never deleted through this route.
    if (objectPath.includes("/forms/")) {
      return NextResponse.json({ error: "Signed forms can't be deleted" }, { status: 403 })
    }

    const scope = await getUploadScope({
      userId: session.user.id,
      role: session.user.role,
      studioId: session.user.studioId,
    })

    if (
      !isPathAuthorized({
        path: objectPath,
        bucket: targetBucket,
        publicPrefix: scope.publicPrefix,
        privatePrefix: scope.privatePrefix,
        legacyPublicPrefixes: scope.legacyPublicPrefixes,
        canManageAll: scope.canManageAll,
      })
    ) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 })
    }

    const encodedPath = encodeStoragePath(objectPath)
    const deleteRes = await fetch(
      `${SUPABASE_URL}/storage/v1/object/${encodeURIComponent(targetBucket)}/${encodedPath}`,
      {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${serviceRoleKey}`,
          apikey: serviceRoleKey,
        },
      }
    )

    if (!deleteRes.ok) {
      const errorText = await deleteRes.text()
      return NextResponse.json({
        error: `Supabase delete failed (${deleteRes.status}): ${errorText || "Unknown error"}`
      }, { status: 500 })
    }

    return NextResponse.json({ success: true, path: objectPath })
  } catch (error) {
    console.error("Delete error:", error)
    return NextResponse.json({ error: "Failed to delete file" }, { status: 500 })
  }
}
