import { NextResponse } from "next/server"
import { isAccountancyOn } from "@/lib/accountancy/access"
import { getSession } from "@/lib/session"

export const dynamic = "force-dynamic"

// Tells the Reports page whether the studio has Accounting (it then hides its own accountant link).
export async function GET() {
  const session = await getSession()
  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ enabled: false }, { headers: { "Cache-Control": "private, no-store" } })
  }
  const enabled = await isAccountancyOn(session.user.studioId).catch(() => false)
  return NextResponse.json({ enabled }, { headers: { "Cache-Control": "private, no-store" } })
}
