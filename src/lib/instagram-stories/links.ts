import { createHmac, timingSafeEqual } from "node:crypto"

// Addresses for one auto story: the picture Instagram fetches (signed, so nobody can walk the
// list of stories) and the short booking link printed on it.

const IMAGE_PURPOSE = "instagram-story-image:v1"

function imageSecret(env: Record<string, string | undefined> = process.env) {
  return env.JWT_SECRET || env.NEXTAUTH_SECRET || ""
}

export function signStoryImage(postId: string, secret = imageSecret()) {
  if (!secret) return null
  return createHmac("sha256", secret).update(`${IMAGE_PURPOSE}:${postId}`).digest("base64url").slice(0, 32)
}

export function verifyStoryImageSignature(postId: string, signature: unknown, secret = imageSecret()) {
  const expected = signStoryImage(postId, secret)
  if (!expected || typeof signature !== "string" || signature.length !== expected.length) return false
  return timingSafeEqual(Buffer.from(signature), Buffer.from(expected))
}

/** Ends in .jpg so every fetcher (Instagram's included) treats it as a picture. */
export function buildStoryImageUrl(baseUrl: string, postId: string) {
  const signature = signStoryImage(postId)
  if (!signature) return null
  return `${baseUrl.replace(/\/+$/, "")}/api/social-media/story-image/${encodeURIComponent(postId)}.jpg?sig=${signature}`
}

export function buildStoryShortLinkUrl(baseUrl: string, shortCode: string) {
  return `${baseUrl.replace(/\/+$/, "")}/s/${shortCode}`
}

/** The address of one class in a story with several (the DM sends one per class). */
export function buildStoryClassLinkUrl(baseUrl: string, shortCode: string, position: number) {
  return `${baseUrl.replace(/\/+$/, "")}/s/${shortCode}/${position}`
}

/** The studio's booking page, for when every class on a story has started. */
export function buildStudioTimetableUrl(baseUrl: string, subdomain: string | null | undefined) {
  return subdomain ? `${baseUrl.replace(/\/+$/, "")}/${encodeURIComponent(subdomain)}/book` : baseUrl.replace(/\/+$/, "")
}
