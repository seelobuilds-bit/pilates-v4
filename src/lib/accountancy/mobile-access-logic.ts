// Who may use Accounting from the phone apps. Pure rules (no database, no request), so they
// can be tested; mobile-access.ts looks the facts up and asks here.

export type MobileAccountancyFacts = {
  /** What the app's login token said, or why there is none. */
  auth:
    | { ok: true; actorType: string; role: string; viewAsOwnerId?: string | null }
    | { ok: false; reason: "missing_token" | "invalid_token" | "studio_not_found" }
  /** The token's user is this studio's owner today (app logins last 30 days). */
  ownsStudio: boolean
  reportsOn: boolean
  accountancyOn: boolean
}

export type MobileAccountancyDecision = { ok: true } | { ok: false; status: 401 | 403 | 404; error: string }

export const MOBILE_ACCOUNTANCY_OWNER_ONLY = "Accounting is only open to the studio owner."
export const MOBILE_ACCOUNTANCY_OFF = "Accounting is not switched on for this studio."

export function decideMobileAccountancyAccess(facts: MobileAccountancyFacts): MobileAccountancyDecision {
  const { auth } = facts
  if (!auth.ok) {
    const error = auth.reason === "missing_token" ? "Missing bearer token" : auth.reason === "invalid_token" ? "Invalid token" : "Studio not found"
    return { ok: false, status: 401, error }
  }
  // Teachers, members and an owner's "View as" login never reach the studio's money.
  const viewingAs = typeof auth.viewAsOwnerId === "string" && auth.viewAsOwnerId.length > 0
  if (auth.actorType !== "USER" || auth.role !== "OWNER" || viewingAs || !facts.ownsStudio) {
    return { ok: false, status: 403, error: MOBILE_ACCOUNTANCY_OWNER_ONLY }
  }
  if (!facts.reportsOn || !facts.accountancyOn) return { ok: false, status: 404, error: MOBILE_ACCOUNTANCY_OFF }
  return { ok: true }
}

/** Whether the owner check needs the database at all (never look anything up for a non-owner). */
export function mobileTokenCouldBeOwner(auth: MobileAccountancyFacts["auth"]) {
  return auth.ok && auth.actorType === "USER" && auth.role === "OWNER" && !(typeof auth.viewAsOwnerId === "string" && auth.viewAsOwnerId.length > 0)
}
