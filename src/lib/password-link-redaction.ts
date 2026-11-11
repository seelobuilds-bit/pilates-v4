// Pure helper (no database), used by src/lib/email.ts and its tests.

/** Replaces the secret in password set-up and reset links (`reset-password?token=...`). */
export function hidePasswordLinkTokens(text: string) {
  return text.replace(/(reset-password\?(?:[^\s"'<>]*?&(?:amp;)?)?token=)[^&\s"'<>]+/gi, "$1hidden")
}
