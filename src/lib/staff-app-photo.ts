/** The class's own photo for the team look in the phone apps: https only, otherwise null. */
export function staffClassPhoto(imageUrl: string | null | undefined): string | null {
  const value = String(imageUrl || "").trim()
  return /^https:\/\//i.test(value) ? value : null
}
