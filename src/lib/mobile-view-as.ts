// "View as" for studio owners in the apps (15 Oct 2026 call with Reformed).
//
// An owner can look at the teacher or member side of the app without signing out. The app keeps
// the owner's own login and asks the server for a second, short-lived login that belongs to a
// real teacher or member account the owner already controls:
//   - member view: the member account at the same studio with the owner's own login email, or a
//     member account the owner signs in to with its own email and password;
//   - teacher view: a teacher login at the same studio the owner signs in to with its password.
//
// The second login is an ordinary teacher or member login with that account's permissions only,
// so member screens can never reach owner data or owner actions. It carries `viewAsOwnerId` so
// the server can refuse the few things a demo session must not do (delete the account, take over
// the owner's push notifications) and so it can never be used to start another view.

import type { MobileTokenPayload } from "./mobile-auth"

export type MobileViewAsTarget = "TEACHER" | "CLIENT"

export const MOBILE_VIEW_AS_TOKEN_TTL_SECONDS = 60 * 60 * 12

export const MOBILE_VIEW_AS_NO_LINKED_ACCOUNT = "NO_LINKED_ACCOUNT"

export type MobileViewAsRequest =
  | { ok: true; view: MobileViewAsTarget; email: string | null; password: string | null }
  | { ok: false; error: string }

export function parseMobileViewAsRequest(body: unknown): MobileViewAsRequest {
  const candidate = body && typeof body === "object" ? (body as Record<string, unknown>) : {}
  const view = String(candidate.view || "").trim().toUpperCase()
  if (view !== "TEACHER" && view !== "CLIENT") {
    return { ok: false, error: "view must be TEACHER or CLIENT" }
  }

  const email = String(candidate.email || "").trim().toLowerCase()
  const password = String(candidate.password || "")
  if ((email && !password) || (!email && password)) {
    return { ok: false, error: "Enter both the email and the password for that account" }
  }

  return { ok: true, view, email: email || null, password: password || null }
}

/** Only an owner's own login may open a view; a view login can never open another one. */
export function canStartMobileViewAs(decoded: Pick<MobileTokenPayload, "actorType" | "role" | "viewAsOwnerId">) {
  return decoded.actorType === "USER" && decoded.role === "OWNER" && !decoded.viewAsOwnerId
}

export function isMobileViewAsSession(decoded: Pick<MobileTokenPayload, "viewAsOwnerId"> | null | undefined) {
  return typeof decoded?.viewAsOwnerId === "string" && decoded.viewAsOwnerId.length > 0
}
