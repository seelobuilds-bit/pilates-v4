import { NextResponse } from "next/server"
import { requireStudioFeatureGate } from "./feature-gates"
import { getSession } from "./session"
import { isStudioFeatureOn } from "./studio-features/store"

// Staff access to Marketing > Offers > Refer a friend. Kept apart from referrals.ts so member and
// sign-up code never loads the studio login.

export async function requireReferralStudioAccess() {
  const session = await getSession()
  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return { response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) }
  }
  const studioId = session.user.studioId
  const disabled = await requireStudioFeatureGate(studioId, "marketingEnabled", "Marketing")
  if (disabled) return { response: disabled }
  if (!(await isStudioFeatureOn(studioId, "offers.referFriend"))) {
    return {
      response: NextResponse.json({ error: "Refer a friend is not switched on for this studio.", code: "REFERRALS_OFF" }, { status: 404 }),
    }
  }
  return { studioId, userId: session.user.id as string | undefined }
}

/** Whether the Offers page should show the Refer a friend section (never an error). */
export async function referralSectionEnabled() {
  const session = await getSession()
  if (!session?.user?.studioId || session.user.role !== "OWNER") return false
  if (await requireStudioFeatureGate(session.user.studioId, "marketingEnabled", "Marketing")) return false
  return isStudioFeatureOn(session.user.studioId, "offers.referFriend")
}
