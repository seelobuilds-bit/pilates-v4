// Headers for private files served from our own address (/api/media). A stored file must never run
// as a page on thecurrent.app: the browser may not guess its type, it can't run scripts, and anything
// that isn't a plain picture, PDF, video or sound downloads instead of opening.

const INLINE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/heic",
  "image/heif",
  "application/pdf",
])

export function normalizeMediaContentType(value: string | null | undefined) {
  return (value || "").split(";")[0].trim().toLowerCase()
}

export function canOpenMediaInline(contentType: string | null | undefined) {
  const type = normalizeMediaContentType(contentType)
  if (INLINE_TYPES.has(type)) return true
  return type.startsWith("video/") || type.startsWith("audio/")
}

function attachmentFilename(path: string) {
  const name = path.split("/").pop() || "download"
  return encodeURIComponent(name)
}

export function buildPrivateMediaSecurityHeaders(contentType: string | null | undefined, path: string) {
  const type = normalizeMediaContentType(contentType)
  const inline = canOpenMediaInline(type)
  const headers: Record<string, string> = {
    "x-content-type-options": "nosniff",
    "cache-control": "private, no-store",
    "content-disposition": inline ? "inline" : `attachment; filename*=UTF-8''${attachmentFilename(path)}`,
  }
  // Browsers refuse to show a PDF inside a sandbox, and their PDF viewers don't run page scripts anyway.
  if (type !== "application/pdf") {
    headers["content-security-policy"] = "sandbox; default-src 'none'"
  }
  return headers
}
