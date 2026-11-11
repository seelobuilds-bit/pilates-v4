import { NextRequest, NextResponse } from "next/server"
import bcrypt from "bcryptjs"
import { cookies } from "next/headers"
import { db } from "@/lib/db"
import { createClientToken, isJWTConfigured } from "@/lib/client-auth"
import { hashGiftClaimToken, normalizeGiftEmail, normalizeGiftName } from "@/lib/gift-credit-purchases"
import { marketingConsentCreateData } from "@/lib/marketing/consent"
import { isRetiredDefaultClientPassword, RETIRED_DEFAULT_PASSWORD_MESSAGE } from "@/lib/retired-default-passwords"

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
    const phone = typeof body?.phone === "string" ? body.phone.trim().slice(0, 40) : ""
    if (password.length < 8 || password.length > 200) {
      return NextResponse.json({ error: "Password must be at least 8 characters" }, { status: 400 })
    }
    if (isRetiredDefaultClientPassword(password)) {
      return NextResponse.json({ error: RETIRED_DEFAULT_PASSWORD_MESSAGE }, { status: 400 })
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
    // Same consent handling as the main sign-up: whatever the person left the
    // switches on is what gets saved, and SMS never counts without a phone number.
    const consent = marketingConsentCreateData({
      emailOptIn: body?.marketingEmailOptIn,
      smsOptIn: body?.marketingSmsOptIn,
      phone: phone || existing?.phone || null,
      source: "CLIENT_SIGNUP",
    })
    const consentGranted = consent.marketingEmailOptIn || consent.marketingSmsOptIn
    const client = existing
      ? await db.client.update({
          where: { id: existing.id },
          data: {
            password: passwordHash,
            firstName,
            lastName,
            isGuest: false,
            isActive: true,
            ...(phone ? { phone } : {}),
            // Upgrading a guest record to a real account: record a yes, never wipe an earlier yes.
            ...(consentGranted
              ? {
                  marketingEmailOptIn: consent.marketingEmailOptIn || existing.marketingEmailOptIn,
                  marketingSmsOptIn: consent.marketingSmsOptIn || existing.marketingSmsOptIn,
                  marketingConsentSource: consent.marketingConsentSource,
                  marketingConsentUpdatedAt: consent.marketingConsentUpdatedAt,
                }
              : {}),
          },
        })
      : await db.client.create({
          data: { studioId: gift.studioId, email, password: passwordHash, firstName, lastName, phone: phone || null, ...consent },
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
