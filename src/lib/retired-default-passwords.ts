// Until November 2026 "Add Client" in the studio dashboard stored the same working password for
// every member an owner added by hand. Nobody was ever shown it, so it was never a real member's own
// password, but anyone who knew a member's email could sign in with it.
//
// New members are now created with no password (they set one with the studio's set-up link or
// "Forgot password"). Rows created before the fix still hold the old hash, so every member sign-in
// refuses the retired password outright and it can no longer be chosen as a new one. No database
// change is needed for the hole to be closed.

const RETIRED_DEFAULT_CLIENT_PASSWORDS = new Set(["client123"])

/** True for a password that every hand-added member used to share. Never accept or store it. */
export function isRetiredDefaultClientPassword(password: unknown) {
  return typeof password === "string" && RETIRED_DEFAULT_CLIENT_PASSWORDS.has(password)
}

export const RETIRED_DEFAULT_PASSWORD_MESSAGE = "Please choose a different password."
