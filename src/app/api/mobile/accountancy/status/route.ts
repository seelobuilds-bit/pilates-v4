import { NextRequest, NextResponse } from "next/server"
import { ACCOUNTANCY_NO_STORE } from "@/lib/accountancy/access"
import { checkMobileAccountancyOwner } from "@/lib/accountancy/mobile-access"

export const dynamic = "force-dynamic"

// GET: tells the phone app whether to show "Add a receipt" (owner of a studio with Accounting on).
// Anyone else with a valid app login gets { enabled: false }, never an error to handle.
export async function GET(request: NextRequest) {
  const check = await checkMobileAccountancyOwner(request.headers.get("authorization"))
  if (!check.ok && check.status === 401) {
    return NextResponse.json({ error: check.error }, { status: 401, headers: ACCOUNTANCY_NO_STORE })
  }
  return NextResponse.json({ enabled: check.ok }, { headers: ACCOUNTANCY_NO_STORE })
}
