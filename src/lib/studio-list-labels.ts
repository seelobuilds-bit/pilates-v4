// Plain helpers for the list pages that look like the Classes page (Locations, Teachers).
// No React or database here, so tests can load them directly.

/** Every word typed must appear somewhere in the row's text. */
export function matchesWords(haystack: readonly (string | null | undefined)[], query: string) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return true
  const text = haystack.filter(Boolean).join(" ").toLowerCase()
  return words.every((word) => text.includes(word))
}

/** "Ranelagh", "Ranelagh, Sandyford" or "Ranelagh, Sandyford +2", so a column is never cut off. */
export function shortNamesLabel(names: readonly string[], empty: string, { firstNames = false } = {}) {
  if (names.length === 0) return empty
  if (names.length === 1) return names[0]
  const shown = names.slice(0, 2).map((name) => (firstNames ? name.split(/\s+/)[0] || name : name))
  return `${shown.join(", ")}${names.length > 2 ? ` +${names.length - 2}` : ""}`
}

/** "Unit 3, Kildare, R51 E772": the county is left out when it is the same as the town. */
export function locationAddressLine(location: { address?: string | null; city?: string | null; state?: string | null; zipCode?: string | null }) {
  const city = (location.city || "").trim()
  const state = (location.state || "").trim()
  return [location.address, city, state && state.toLowerCase() !== city.toLowerCase() ? state : "", location.zipCode]
    .map((part) => (part || "").trim())
    .filter(Boolean)
    .join(", ")
}
