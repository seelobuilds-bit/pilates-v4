import { randomBytes } from "crypto"

export const CLIENT_ONE_TIME_PASSWORD_TTL_HOURS = 24
export const TEMPORARY_CLIENT_PASSWORD_PREFIX = "temporary-client-password:"
export const TEMPORARY_CLIENT_RESET_TOKEN_PREFIX = "client-temporary-password:"

export function generateClientOneTimePassword() {
  return `Current-${randomBytes(6).toString("base64url")}`
}

export function markClientPasswordTemporary(hash: string) {
  return `${TEMPORARY_CLIENT_PASSWORD_PREFIX}${hash}`
}

export function isTemporaryClientPasswordHash(password: string | null | undefined) {
  return Boolean(password?.startsWith(TEMPORARY_CLIENT_PASSWORD_PREFIX))
}

export function unwrapTemporaryClientPasswordHash(password: string) {
  return password.slice(TEMPORARY_CLIENT_PASSWORD_PREFIX.length)
}

export function generateTemporaryClientResetToken() {
  return `${TEMPORARY_CLIENT_RESET_TOKEN_PREFIX}${randomBytes(32).toString("hex")}`
}
