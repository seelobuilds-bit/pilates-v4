import { NextRequest, NextResponse } from "next/server"
import bcrypt from "bcryptjs"
import { cookies } from "next/headers"
import { db } from "@/lib/db"
import { createClientToken, isJWTConfigured } from "@/lib/client-auth"
import { hashGiftClaimToken, normalizeGiftEmail, normalizeGiftName } from "@/lib/gift-credit-purchases"

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    if (!isJWTConfigured()) return NextResponse.json({ error: "Authentication system is unavailable" }, { status: 500 })
    const { subdomain } = await params
    const body = await request.json()
    const token = typeof body?.token === "string" ? body.token : ""
    const email = normalizeGiftEmail(body?.email)
    const password = typeof body?.password === "string" ? body.password : ""
    const firstName = normalizeGiftName(body?.firstName, "First name")
    const lastName = normalizeGiftName(body?.lastName, "Last name")
    if (password.length < 8 || password.length > 200) {
      return NextResponse.json({ error: "Password must be at least 8 characters" }, { status: 400 })
    }
    const gift = await db.giftPurchase.findFirst({
      where: {
        claimTokenHash: hashGiftClaimToken(token),
        studio: { subdomain },
        status: "READY_TO_CLAIM",
      },
      select: { studioId: true, recipientEmail: true },
    })
    if (!gift) return NextResponse.json({ error: "Gift link is invalid or unavailable" }, { status: 404 })
    if (normalizeGiftEmail(gift.recipientEmail) !== email) {
      return NextResponse.json({ error: `Create the account using ${gift.recipientEmail}` }, { status: 400 })
    }
    const passwordHash = await bcrypt.hash(password, 10)
    const existing = await db.client.findFirst({
      where: { studioId: gift.studioId, email: { equals: email, mode: "insensitive" } },
    })
    if (existing?.password) {
      return NextResponse.json({ error: "An account with this email already exists. Sign in instead." }, { status: 409 })
    }
    const client = existing
      ? await db.client.update({
          where: { id: existing.id },
          data: { password: passwordHash, firstName, lastName, isGuest: false, isActive: true },
        })
      : await db.client.create({
          data: { studioId: gift.studioId, email, password: passwordHash, firstName, lastName },
        })
    const clientToken = createClientToken({ clientId: client.id, studioId: gift.studioId, email: client.email })
    if (!clientToken) return NextResponse.json({ error: "Could not create a client session" }, { status: 500 })
    const cookieStore = await cookies()
    cookieStore.set(`client_token_${subdomain}`, clientToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 60 * 60 * 24 * 7,
    })
    return NextResponse.json({ token: clientToken })
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not create account" }, { status: 400 })
  }
}
