import { parseApnsPushToken } from "./apns"

// What a phone may register as its push token, and how many phones one person may have.

/** The newest few phones per person stay switched on; older ones are switched off. */
export const MAX_PUSH_DEVICES_PER_PERSON = 6

const MAX_TOKEN_LENGTH = 400

/**
 * An iPhone's "apns:..." string must be well formed (see apns.ts). Anything else is taken as an
 * Expo token, as before, as long as it is a single line of reasonable length.
 */
export function isAcceptablePushToken(token: string) {
  if (!token || token.length > MAX_TOKEN_LENGTH || /[\s\u0000-\u001f]/.test(token)) return false
  if (token.startsWith("apns:")) return parseApnsPushToken(token) !== null
  return true
}
