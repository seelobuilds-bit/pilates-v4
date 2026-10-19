import { NextResponse } from "next/server"

// Public owner sign-up is closed: studios and their owner logins are created by CURRENT HQ
// (hq/studios, hq/sales/leads/convert), and an owner login without a studio can't do anything.
export async function POST() {
  return NextResponse.json(
    { error: "New studios are set up by the CURRENT team. Email support@thecurrent.app to get started." },
    { status: 410 }
  )
}
