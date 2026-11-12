import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { isDemoStudioId } from "@/lib/demo-studio"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { getStudioModuleAccess } from "@/modules/employees/module-access"
import { ACCOUNTANCY_NO_STORE, type AccountancyOwner, isAccountancyOn } from "./access"
import { decideMobileAccountancyAccess, type MobileAccountancyDecision, mobileTokenCouldBeOwner } from "./mobile-access-logic"

// The phone apps' way in to Accounting (the website's is access.ts). Same rule, checked against
// the app's login token instead of the website's session: the studio's owner only, Reports on,
// and the "Accounting in the Commerce menu" switch on. The rule itself is in mobile-access-logic.ts.

type MobileAccountancyCheck = { ok: true; owner: AccountancyOwner } | Extract<MobileAccountancyDecision, { ok: false }>

/** Who is asking, and whether they may use Accounting. Never throws for a bad or missing token. */
export async function checkMobileAccountancyOwner(authorizationHeader: string | null): Promise<MobileAccountancyCheck> {
  const context = await resolveMobileStudioAuthContext(authorizationHeader)
  const auth = context.ok
    ? { ok: true as const, actorType: context.decoded.actorType, role: context.decoded.role, viewAsOwnerId: context.decoded.viewAsOwnerId }
    : { ok: false as const, reason: context.reason }

  let ownsStudio = false
  let reportsOn = false
  let accountancyOn = false
  if (context.ok && mobileTokenCouldBeOwner(auth)) {
    const studioId = context.studio.id
    const [owned, modules, switchedOn, isDemo] = await Promise.all([
      db.studio.findFirst({ where: { id: studioId, ownerId: context.decoded.sub }, select: { id: true } }),
      getStudioModuleAccess(studioId),
      isAccountancyOn(studioId),
      isDemoStudioId(studioId),
    ])
    ownsStudio = Boolean(owned)
    reportsOn = modules.reportsEnabled !== false
    // The public demo studio never gets Accounting from the apps (app logins carry no demo flag,
    // and the website sends demo visitors away from every studio page).
    accountancyOn = switchedOn && !isDemo
  }

  const decision = decideMobileAccountancyAccess({ auth, ownsStudio, reportsOn, accountancyOn })
  if (!decision.ok) return decision
  // decision.ok is only possible with a valid owner token, so context.ok holds here.
  if (!context.ok) return { ok: false, status: 401, error: "Invalid token" }
  return { ok: true, owner: { studioId: context.studio.id, userId: context.decoded.sub } }
}

/** For route handlers: the owner, or the JSON reply to send back. */
export async function requireMobileAccountancyOwner(authorizationHeader: string | null): Promise<AccountancyOwner | NextResponse> {
  const check = await checkMobileAccountancyOwner(authorizationHeader)
  if (check.ok) return check.owner
  return NextResponse.json({ error: check.error }, { status: check.status, headers: ACCOUNTANCY_NO_STORE })
}
