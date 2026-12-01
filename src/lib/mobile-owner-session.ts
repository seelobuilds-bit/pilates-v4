import { AsyncLocalStorage } from "node:async_hooks"
import type { Session } from "next-auth"
import { db } from "@/lib/db"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { isMobileViewAsSession } from "@/lib/mobile-view-as"

// Lets a phone-app route reuse a dashboard route as the signed-in owner.
//
// The dashboard's routes (and Breeze's, which run dashboard routes in-process when the owner
// approves a card) find the owner through the website sign-in. The phone apps sign in with
// their own token instead. A phone route checks that token itself, then runs the dashboard
// handler inside `runAsMobileOwner`, and `getSession()` returns this owner for that call only.
//
// Nothing outside such a call can set it: there is no header or cookie that turns it on, it
// lives only for the async work started inside the call, and only an owner's own app login
// (never a "View as" login, a teacher or a member) gets one.

const store = new AsyncLocalStorage<Session>()

/** The owner a phone route is acting as, or null outside `runAsMobileOwner`. */
export function mobileOwnerSessionOverride(): Session | null {
  return store.getStore() ?? null
}

export function runAsMobileOwner<T>(session: Session, work: () => T): T {
  return store.run(session, work)
}

export type MobileOwnerCheck =
  | { ok: true; session: Session; studioId: string; userId: string }
  | { ok: false; status: 401 | 403 }

/** Checks an app login belongs to the studio's own owner, and builds the session the dashboard expects. */
export async function resolveMobileOwnerSession(authorization: string | null): Promise<MobileOwnerCheck> {
  const auth = await resolveMobileStudioAuthContext(authorization)
  if (!auth.ok) return { ok: false, status: 401 }
  const decoded = auth.decoded
  if (decoded.actorType !== "USER" || decoded.role !== "OWNER" || isMobileViewAsSession(decoded)) {
    return { ok: false, status: 403 }
  }
  // App logins last 30 days: the person must still be this studio's owner today.
  const user = await db.user.findFirst({
    where: { id: decoded.sub, role: "OWNER", ownedStudio: { is: { id: auth.studio.id } } },
    select: { id: true, email: true, firstName: true, lastName: true },
  })
  if (!user) return { ok: false, status: 401 }
  const session: Session = {
    expires: new Date(Date.now() + 5 * 60_000).toISOString(),
    user: {
      id: user.id,
      email: user.email,
      role: "OWNER",
      firstName: user.firstName,
      lastName: user.lastName ?? "",
      studioId: auth.studio.id,
      studioName: auth.studio.name,
      teacherId: null,
      isDemoSession: false,
    },
  }
  return { ok: true, session, studioId: auth.studio.id, userId: user.id }
}
