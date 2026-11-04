// Pure rules for class-flow video and PDF links (no "@/" imports so ts-node tests can load it).
//
// Uploaded class-flow files are stored privately and saved as "/api/media?bucket=...&path=...".
// That address only works in a signed-in browser, and it streams the file through a Vercel
// function, which is limited to 4.5MB responses and 5 minutes. Phone videos are far bigger, and
// the apps open the link outside the app (no web sign-in). So players get a short-lived signed
// storage link instead, the same way vault videos play.

export type ClassFlowStorageObject = { bucket: string; path: string }

export function classFlowStorageObject(
  rawUrl: string | null | undefined,
  studioId: string,
  privateBucket: string
): ClassFlowStorageObject | null {
  if (!rawUrl || !studioId || !rawUrl.startsWith("/api/media?")) return null
  let params: URLSearchParams
  try {
    params = new URL(rawUrl, "http://localhost").searchParams
  } catch {
    return null
  }
  const bucket = params.get("bucket")
  const path = params.get("path")
  if (bucket !== privateBucket || !path || path.includes("..")) return null
  // Only files kept in this studio's own folder.
  if (!path.startsWith(`studio/${studioId}/`)) return null
  return { bucket, path }
}

/** Relative addresses ("/uploads/...", "/api/media?...") need the site in front for the apps. */
export function absoluteClassFlowUrl(rawUrl: string | null | undefined, origin: string | null | undefined) {
  if (!rawUrl) return null
  if (!rawUrl.startsWith("/") || rawUrl.startsWith("//") || !origin) return rawUrl
  return `${origin.replace(/\/+$/, "")}${rawUrl}`
}
