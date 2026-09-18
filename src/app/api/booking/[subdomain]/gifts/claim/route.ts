import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { claimGiftPurchase, hashGiftClaimToken } from "@/lib/gift-credit-purchases"
import { parseGiftCreditConfig } from "@/lib/gift-credit-config"
import { sendStudioEmail } from "@/lib/email"
import { loadStudioEmailBranding } from "@/lib/studio-email-branding"
import { emailHeading, emailParagraph, resolveEmailTheme } from "@/lib/email-layout"

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  const { subdomain } = await params
  const token = request.nextUrl.searchParams.get("token") || ""
  if (token.length < 32 || token.length > 100) {
    return NextResponse.json({ error: "Gift link is invalid" }, { status: 400 })
  }
  const gift = await db.giftPurchase.findFirst({
    where: {
      claimTokenHash: hashGiftClaimToken(token),
      studio: { subdomain },
    },
    select: {
      status: true,
      recipientFirstName: true,
      recipientLastName: true,
      recipientEmail: true,
      offerLabel: true,
      credits: true,
      claimExpiresAt: true,
      studio: {
        select: { id: true, name: true, subdomain: true, primaryColor: true, logoUrl: true },
      },
      purchaser: { select: { firstName: true, lastName: true } },
    },
  })
  if (!gift) return NextResponse.json({ error: "Gift link is invalid" }, { status: 404 })
  const recipientAccount = await db.client.findFirst({
    where: {
      studioId: gift.studio.id,
      email: { equals: gift.recipientEmail, mode: "insensitive" },
    },
    select: { password: true },
  })
  return NextResponse.json({
    ...gift,
    recipientEmailHint: gift.recipientEmail.replace(/^(.).+(@.+)$/, "$1•••$2"),
    recipientHasAccount: Boolean(recipientAccount?.password),
    recipientEmail: undefined,
    studio: { ...gift.studio, id: undefined },
    purchaserName: `${gift.purchaser.firstName} ${gift.purchaser.lastName}`.trim(),
    purchaser: undefined,
  })
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subdomain: string }> }
) {
  try {
    const { subdomain } = await params
    const body = await request.json()
    const token = typeof body?.token === "string" ? body.token : ""
    if (token.length < 32 || token.length > 100) {
      return NextResponse.json({ error: "Gift link is invalid" }, { status: 400 })
    }
    const studio = await db.studio.findUnique({ where: { subdomain }, select: { id: true } })
    if (!studio) return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    const decoded = await verifyClientTokenFromRequest(request, subdomain)
    if (!decoded || decoded.studioId !== studio.id) {
      return NextResponse.json({ error: "Sign in or create an account to claim this gift" }, { status: 401 })
    }
    const client = await db.client.findFirst({
      where: { id: decoded.clientId, studioId: studio.id },
      select: { id: true, email: true },
    })
    if (!client) return NextResponse.json({ error: "Client account not found" }, { status: 404 })
    const result = await claimGiftPurchase({
      studioId: studio.id,
      clientId: client.id,
      clientEmail: client.email,
      token,
    })
    if (!result.alreadyClaimed) {
      const notification = await db.giftPurchase.findUnique({
        where: { id: result.gift.id },
        select: {
          offerLabel: true,
          recipientFirstName: true,
          purchaser: { select: { email: true, firstName: true } },
          studio: { select: { id: true, name: true, appConfig: { select: { giftCreditConfig: true } } } },
        },
      })
      if (notification && parseGiftCreditConfig(notification.studio.appConfig?.giftCreditConfig).notifyPurchaserOnClaim) {
        const giftTheme = resolveEmailTheme(await loadStudioEmailBranding(notification.studio.id))
        await sendStudioEmail(notification.studio.id, {
          to: notification.purchaser.email,
          subject: `${notification.recipientFirstName} claimed your gift`,
          text: `${notification.recipientFirstName} has claimed ${notification.offerLabel} at ${notification.studio.name}.`,
          html: [
            emailHeading(`${notification.recipientFirstName} claimed your gift`, giftTheme),
            emailParagraph(`Hi ${notification.purchaser.firstName},`, giftTheme),
            emailParagraph(`Good news. ${notification.recipientFirstName} has claimed ${notification.offerLabel} at ${notification.studio.name}.`, giftTheme),
            emailParagraph(notification.studio.name, giftTheme),
          ].join(""),
        }).catch((error) => console.error("[GIFT] Purchaser claim notification failed:", error))
      }
    }
    return NextResponse.json({
      success: true,
      alreadyClaimed: result.alreadyClaimed,
      credits: result.gift.credits,
      offerLabel: result.gift.offerLabel,
      balanceAfter: result.balanceAfter,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Gift could not be claimed"
    const status = /already|expired|not available/i.test(message) ? 409 : 400
    return NextResponse.json({ error: message }, { status })
  }
}
