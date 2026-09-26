import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { TEXT_SCHEMA_PENDING_MESSAGE, TextAccountInputError, isMissingTextSchema } from "@/lib/texts/account"
import { loadStudioTextsAdminView, sendStudioTestText } from "@/lib/texts/admin"

// "Send a test text": the one text that may go before the account is verified, and only to the
// number CURRENT types in. A test that Twilio accepts marks the account as verified.

const noStore = { "Cache-Control": "private, no-store" }

export async function POST(request: NextRequest, { params }: { params: Promise<{ studioId: string }> }) {
  const origin = request.headers.get("origin")
  if ((origin && origin !== request.nextUrl.origin) || request.headers.get("sec-fetch-site") === "cross-site") {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 })
  }
  const session = await getSession()
  if (!session?.user || session.user.role !== "HQ_ADMIN") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const { studioId } = await params
  const studio = await db.studio.findUnique({ where: { id: studioId }, select: { id: true } })
  if (!studio) return NextResponse.json({ error: "Studio not found" }, { status: 404 })

  const body = (await request.json().catch(() => null)) as { to?: unknown } | null
  try {
    const result = await sendStudioTestText(studio.id, typeof body?.to === "string" ? body.to : "")
    const view = await loadStudioTextsAdminView(studio.id)
    if (!result.ok) return NextResponse.json({ ...view, error: result.error }, { status: 422, headers: noStore })
    return NextResponse.json({ ...view, test: result }, { headers: noStore })
  } catch (error) {
    if (error instanceof TextAccountInputError) return NextResponse.json({ error: error.message }, { status: error.status })
    if (isMissingTextSchema(error)) return NextResponse.json({ error: TEXT_SCHEMA_PENDING_MESSAGE }, { status: 409 })
    console.error("Failed to send a test text:", error)
    return NextResponse.json({ error: "Could not send the test text." }, { status: 500 })
  }
}
