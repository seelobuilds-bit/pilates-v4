import { NextRequest, NextResponse } from "next/server"
import { POST as joinWaitlist } from "@/app/api/booking/[subdomain]/waitlist/route"
import { mobileClientBookingRequest } from "@/lib/mobile-client-booking-request"

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}))
  const bridge = await mobileClientBookingRequest(request, { classSessionId: body?.classSessionId })
  if ("error" in bridge) return NextResponse.json({ error: bridge.error }, { status: bridge.status })
  return joinWaitlist(bridge.request, { params: bridge.params })
}
