import { NextResponse } from "next/server"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { getSession } from "@/lib/session"
import { isStudioFeatureOn } from "@/lib/studio-features/store"

// Every /api/studio/accountancy route starts here: studio owners only, Reports on, and the
// "Accounting in the Commerce menu" switch (accounts.accountancyTab) on for the studio.

export type AccountancyOwner = { studioId: string; userId: string }

export async function isAccountancyOn(studioId: string) {
  return isStudioFeatureOn(studioId, "accounts.accountancyTab")
}

export async function requireAccountancyOwner(): Promise<AccountancyOwner | NextResponse> {
  const session = await getSession()
  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const studioId = session.user.studioId
  const disabled = await requireStudioFeatureGate(studioId, "reportsEnabled", "Reports")
  if (disabled) return disabled
  if (!(await isAccountancyOn(studioId))) {
    return NextResponse.json({ error: "Accountancy is not switched on for this studio." }, { status: 404 })
  }
  return { studioId, userId: session.user.id }
}

export function isAccountancyOwner(value: AccountancyOwner | NextResponse): value is AccountancyOwner {
  return !(value instanceof NextResponse)
}

export const ACCOUNTANCY_NO_STORE = { "Cache-Control": "private, no-store" } as const
