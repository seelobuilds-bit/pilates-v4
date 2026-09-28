import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { buildMarketingOptOutUrl } from "@/lib/marketing/opt-out"
import { parseTextOptOutCode, verifyTextOptOutCode } from "@/lib/texts/logic"

// The short opt-out link on marketing texts sent from a sender name ("Opt out: www.../t/...").
// It only forwards to the normal opt-out page, which asks the customer to confirm, so a phone
// fetching a link preview cannot opt anyone out.

export async function GET(request: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params
  const parsed = parseTextOptOutCode(code)
  const secret = process.env.JWT_SECRET || process.env.NEXTAUTH_SECRET || ""
  const client = parsed && secret
    ? await db.client.findUnique({ where: { id: parsed.clientId }, select: { id: true, studioId: true } })
    : null
  if (!parsed || !client || !verifyTextOptOutCode(secret, client.studioId, client.id, parsed.signature)) {
    return new NextResponse("This opt-out link is not valid. Please contact the studio to stop marketing texts.", {
      status: 404,
      headers: { "content-type": "text/plain; charset=utf-8", "x-robots-tag": "noindex, nofollow" },
    })
  }
  const target = buildMarketingOptOutUrl({ studioId: client.studioId, clientId: client.id, channel: "SMS", baseUrl: request.nextUrl.origin })
  if (!target) return new NextResponse("Opt-out is not available right now.", { status: 503 })
  return NextResponse.redirect(target, { status: 302, headers: { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" } })
}
