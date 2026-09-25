import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import {
  TEXT_SCHEMA_PENDING_MESSAGE,
  TextAccountInputError,
  connectStudioTextAccount,
  disconnectStudioTextAccount,
  isMissingTextSchema,
  updateStudioTextLimit,
} from "@/lib/texts/account"
import { loadStudioTextsAdminView } from "@/lib/texts/admin"

// CURRENT admin > Studios > a studio > Communications > Text messages.

const noStore = { "Cache-Control": "private, no-store" }

function sameOrigin(request: NextRequest) {
  const origin = request.headers.get("origin")
  return (!origin || origin === request.nextUrl.origin) && request.headers.get("sec-fetch-site") !== "cross-site"
}

async function authorize(params: Promise<{ studioId: string }>) {
  const session = await getSession()
  if (!session?.user || session.user.role !== "HQ_ADMIN") {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) }
  }
  const { studioId } = await params
  const studio = await db.studio.findUnique({ where: { id: studioId }, select: { id: true } })
  if (!studio) return { error: NextResponse.json({ error: "Studio not found" }, { status: 404 }) }
  return { studioId: studio.id }
}

function failure(error: unknown, fallback: string) {
  if (error instanceof TextAccountInputError) {
    return NextResponse.json({ error: error.message }, { status: error.status, headers: noStore })
  }
  if (isMissingTextSchema(error)) {
    return NextResponse.json({ error: TEXT_SCHEMA_PENDING_MESSAGE, schemaPending: true }, { status: 409, headers: noStore })
  }
  console.error(fallback, error)
  return NextResponse.json({ error: fallback }, { status: 500, headers: noStore })
}

export async function GET(_request: NextRequest, { params }: { params: Promise<{ studioId: string }> }) {
  const auth = await authorize(params)
  if (auth.error) return auth.error
  try {
    return NextResponse.json(await loadStudioTextsAdminView(auth.studioId), { headers: noStore })
  } catch (error) {
    return failure(error, "Could not load this studio's text messages.")
  }
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ studioId: string }> }) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Invalid request origin." }, { status: 403 })
  const auth = await authorize(params)
  if (auth.error) return auth.error
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Send the account details." }, { status: 400 })

  try {
    const monthlyLimit = body.monthlyLimit === undefined || body.monthlyLimit === null || body.monthlyLimit === ""
      ? null
      : Number(body.monthlyLimit)
    if (body.limitOnly === true) {
      if (monthlyLimit === null) throw new TextAccountInputError("Enter the monthly limit.")
      await updateStudioTextLimit(auth.studioId, monthlyLimit)
      return NextResponse.json({ ...(await loadStudioTextsAdminView(auth.studioId)), warnings: [] }, { headers: noStore })
    }
    const result = await connectStudioTextAccount({
      studioId: auth.studioId,
      accountSid: typeof body.accountSid === "string" ? body.accountSid : "",
      authToken: typeof body.authToken === "string" ? body.authToken : null,
      sender: typeof body.sender === "string" ? body.sender : "",
      monthlyLimit,
    })
    return NextResponse.json({ ...(await loadStudioTextsAdminView(auth.studioId)), ...result }, { headers: noStore })
  } catch (error) {
    return failure(error, "Could not save the Twilio account.")
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ studioId: string }> }) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Invalid request origin." }, { status: 403 })
  const auth = await authorize(params)
  if (auth.error) return auth.error
  try {
    await disconnectStudioTextAccount(auth.studioId)
    return NextResponse.json(await loadStudioTextsAdminView(auth.studioId), { headers: noStore })
  } catch (error) {
    return failure(error, "Could not disconnect the Twilio account.")
  }
}
