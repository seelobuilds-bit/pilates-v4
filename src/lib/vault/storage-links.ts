// Short-lived signed links to private vault files in Supabase Storage: for members' players, and
// for Mux to fetch an original when it makes the smaller copy.

const SUPABASE_URL = process.env.SUPABASE_URL
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY
/** Signed playback links last long enough for a long video with pauses. */
export const PLAYBACK_LINK_SECONDS = 6 * 60 * 60

export async function signStorageObject(bucket: string, path: string, expiresIn: number) {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) return null
  const encodedPath = path.split("/").map((segment) => encodeURIComponent(segment)).join("/")
  const response = await fetch(`${SUPABASE_URL}/storage/v1/object/sign/${encodeURIComponent(bucket)}/${encodedPath}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ expiresIn }),
  })
  if (!response.ok) {
    console.error(`[vault] could not sign a storage link (${response.status})`)
    return null
  }
  const body = (await response.json().catch(() => null)) as { signedURL?: unknown } | null
  return typeof body?.signedURL === "string" ? `${SUPABASE_URL}/storage/v1${body.signedURL}` : null
}
