// "Choose the location first": the location a customer picked is remembered on their device, per
// studio. A link with ?location=<id> wins over the remembered choice.

export function bookingLocationStorageKey(subdomain: string) {
  return `booking-location:${subdomain}`
}

export function resolveInitialBookingLocation(input: {
  locationIds: readonly string[]
  fromUrl: string | null | undefined
  remembered: string | null | undefined
}) {
  const valid = new Set(input.locationIds)
  if (input.fromUrl && valid.has(input.fromUrl)) return input.fromUrl
  if (input.remembered && valid.has(input.remembered)) return input.remembered
  return null
}

export function readRememberedBookingLocation(subdomain: string) {
  try {
    return window.localStorage.getItem(bookingLocationStorageKey(subdomain))
  } catch {
    return null
  }
}

export function rememberBookingLocation(subdomain: string, locationId: string) {
  try {
    window.localStorage.setItem(bookingLocationStorageKey(subdomain), locationId)
  } catch {
    // Private windows and blocked storage just mean the customer picks again next time.
  }
}
