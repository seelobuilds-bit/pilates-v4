import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import { parseGiftCreditConfig, sanitizeGiftCreditConfig } from "@/lib/gift-credit-config"
import { deliverGiftPurchase } from "@/lib/gift-credit-purchases"

export async function GET() {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error
  const [studio, gifts] = await Promise.all([
    db.studio.findUnique({
      where: { id: auth.studioId },
      select: { appConfig: { select: { giftCreditConfig: true } } },
    }),
    db.giftPurchase.findMany({
      where: { studioId: auth.studioId },
      orderBy: [{ createdAt: "desc" }],
      take: 200,
      select: {
        id: true,
        status: true,
        deliveryStatus: true,
        recipientFirstName: true,
        recipientLastName: true,
        recipientEmail: true,
        offerLabel: true,
        credits: true,
        claimExpiresAt: true,
        deliveredAt: true,
        claimedAt: true,
        createdAt: true,
        payment: { select: { id: true, amount: true, currency: true, status: true } },
        purchaser: { select: { firstName: true, lastName: true, email: true } },
      },
    }),
  ])
  return NextResponse.json({ config: parseGiftCreditConfig(studio?.appConfig?.giftCreditConfig), gifts })
}

export async function PATCH(request: NextRequest) {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error
  const body = await request.json()
  if (body?.action === "resend") {
    const giftId = typeof body.giftId === "string" ? body.giftId : ""
    const gift = await db.giftPurchase.findFirst({
      where: { id: giftId, studioId: auth.studioId, status: "READY_TO_CLAIM" },
      select: { id: true },
    })
    if (!gift) return NextResponse.json({ error: "Unclaimed gift not found" }, { status: 404 })
    const delivery = await deliverGiftPurchase(gift.id, { force: true })
    if (!delivery.delivered) return NextResponse.json({ error: "Gift email could not be sent" }, { status: 502 })
    return NextResponse.json({ success: true })
  }

  const config = sanitizeGiftCreditConfig(body?.config)
  await db.studioAppConfig.upsert({
    where: { studioId: auth.studioId },
    create: { studioId: auth.studioId, giftCreditConfig: config },
    update: { giftCreditConfig: config },
  })
  return NextResponse.json({ config })
}
