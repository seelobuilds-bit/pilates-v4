import { ClientCreditGrantKind, Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { sendStudioEmail } from "@/lib/email"
import { loadStudioEmailBranding } from "@/lib/studio-email-branding"
import {
  emailButton,
  emailDetails,
  emailEyebrow,
  emailHeading,
  emailLinkFallback,
  emailMuted,
  emailParagraph,
  emailQuote,
  resolveEmailTheme,
} from "@/lib/email-layout"
import { toMajorCurrencyAmount } from "@/lib/currency-minor-units"
import { grantClientCredits } from "@/lib/location-scoped-credits"
import { addGiftDays, createGiftClaimToken, hashGiftClaimToken, normalizeGiftEmail } from "@/lib/gift-credit-input"
import { getAppBaseUrl } from "@/lib/studio-links"
import { formatFriendlyDateWithYear } from "@/lib/plain-words"
export { addGiftDays, createGiftClaimToken, hashGiftClaimToken, normalizeGiftEmail, normalizeGiftMessage, normalizeGiftName } from "@/lib/gift-credit-input"

export async function settlePaidGiftPurchase(args: {
  paymentId: string
  paymentIntentId: string
  stripeChargeId: string | null
  accountScopeId: string
  processor: string
  metadata: Record<string, string>
}) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "Payment" WHERE id = ${args.paymentId} FOR UPDATE`)
    const payment = await tx.payment.findUnique({
      where: { id: args.paymentId },
      include: {
        giftPurchase: true,
        refunds: {
          where: { status: { notIn: ["FAILED", "CANCELED"] } },
          take: 1,
        },
      },
    })
    if (!payment?.giftPurchase) throw new Error("Gift payment record not found")
    if (payment.stripePaymentIntentId !== args.paymentIntentId) throw new Error("Gift payment mismatch")
    if (args.metadata.purchaseKind !== "gift_credits") throw new Error("Payment is not a gift purchase")
    if (args.metadata.paymentId !== payment.id || args.metadata.giftPurchaseId !== payment.giftPurchase.id) {
      throw new Error("Gift payment metadata mismatch")
    }
    if (payment.refunds.length > 0 || payment.status === "REFUNDED" || payment.status === "PARTIALLY_REFUNDED") {
      throw new Error("This gift payment has a refund in progress or already completed")
    }

    await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: "SUCCEEDED",
        stripeChargeId: args.stripeChargeId,
        stripeConnectedAccountId: args.accountScopeId,
        stripeProcessor: args.processor,
      },
    })

    const newlyReady = payment.giftPurchase.status === "PENDING_PAYMENT"
    if (newlyReady) {
      await tx.giftPurchase.update({
        where: { id: payment.giftPurchase.id },
        data: { status: "READY_TO_CLAIM" },
      })
      await tx.giftPurchaseEvent.create({
        data: {
          studioId: payment.studioId,
          giftPurchaseId: payment.giftPurchase.id,
          type: "PAYMENT_CONFIRMED",
          metadata: { paymentIntentId: args.paymentIntentId },
        },
      })
    }

    return { giftPurchaseId: payment.giftPurchase.id, newlyReady }
  })
}

export async function deliverGiftPurchase(giftPurchaseId: string, options: { force?: boolean } = {}) {
  const claim = createGiftClaimToken()
  const reserved = await db.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "GiftPurchase" WHERE id = ${giftPurchaseId} FOR UPDATE`)
    const gift = await tx.giftPurchase.findUnique({
      where: { id: giftPurchaseId },
      include: {
        studio: { select: { id: true, name: true, subdomain: true, timezone: true } },
        purchaser: { select: { firstName: true, lastName: true, email: true } },
      },
    })
    if (!gift || gift.status !== "READY_TO_CLAIM") return null
    if (gift.deliveryStatus === "SENT" && !options.force) return null

    await tx.giftPurchase.update({
      where: { id: gift.id },
      data: {
        deliveryStatus: "SENT",
        deliveryFailureMessage: null,
        claimTokenHash: claim.hash,
        claimTokenLastFour: claim.lastFour,
        deliveredAt: new Date(),
      },
    })
    return gift
  })
  if (!reserved) return { delivered: false, skipped: true }

  const baseUrl = getAppBaseUrl()
  const claimUrl = `${baseUrl}/${encodeURIComponent(reserved.studio.subdomain)}/gift/claim?token=${encodeURIComponent(claim.token)}`
  const purchaserName = `${reserved.purchaser.firstName} ${reserved.purchaser.lastName}`.trim()
  const expiryText = reserved.claimExpiresAt
    ? `Claim by ${formatFriendlyDateWithYear(reserved.claimExpiresAt, reserved.studio.timezone || "Europe/Dublin")}.`
    : "There is no claim deadline."
  // The studio's own colour and fonts, so the button and accents match every other email.
  const theme = resolveEmailTheme(await loadStudioEmailBranding(reserved.studio.id))
  const creditsLabel = `${reserved.credits} class credit${reserved.credits === 1 ? "" : "s"}`

  const email = await sendStudioEmail(reserved.studio.id, {
    to: reserved.recipientEmail,
    subject: `${purchaserName} sent you ${reserved.offerLabel}`,
    text: `${purchaserName} sent you ${reserved.credits} class credit${reserved.credits === 1 ? "" : "s"} at ${reserved.studio.name}. ${expiryText} Claim your gift: ${claimUrl}`,
    // Content only; the studio's branded card is added when it is sent.
    html: [
      emailEyebrow("A gift for you", theme),
      emailHeading(`${purchaserName} sent you a gift`, theme),
      emailParagraph(`Hi ${reserved.recipientFirstName},`, theme),
      emailParagraph(`${purchaserName} has sent you ${creditsLabel} at ${reserved.studio.name}.`, theme),
      emailDetails([{ label: "Gift", value: reserved.offerLabel }, { label: "Credits", value: creditsLabel }], theme),
      reserved.personalMessage ? emailQuote(`A message from ${purchaserName}`, reserved.personalMessage, theme) : "",
      emailButton("Claim your gift", claimUrl, theme),
      emailMuted(expiryText, theme),
      emailLinkFallback(claimUrl, theme),
      emailMuted(`This gift was bought through ${reserved.studio.name} for ${reserved.recipientEmail}.`, theme),
    ].join(""),
  })

  if (!email.success) {
    await db.giftPurchase.update({
      where: { id: reserved.id },
      data: {
        deliveryStatus: "FAILED",
        deliveryFailureMessage: email.error || "Email delivery failed",
      },
    })
    await db.giftPurchaseEvent.create({
      data: {
        studioId: reserved.studioId,
        giftPurchaseId: reserved.id,
        type: "DELIVERY_FAILED",
        metadata: { error: email.error || "Email delivery failed" },
      },
    })
    return { delivered: false, skipped: false }
  }

  await db.giftPurchaseEvent.create({
    data: {
      studioId: reserved.studioId,
      giftPurchaseId: reserved.id,
      type: "DELIVERED",
      metadata: { messageId: email.messageId || null },
    },
  })
  if (!options.force) {
    await sendStudioEmail(reserved.studio.id, {
      to: reserved.purchaser.email,
      subject: `Your gift for ${reserved.recipientFirstName} is on its way`,
      text: `Your gift of ${reserved.offerLabel} has been sent to ${reserved.recipientEmail}. We will let you know when it is claimed.`,
      html: [
        emailHeading("Your gift is on its way", theme),
        emailParagraph(`Hi ${reserved.purchaser.firstName},`, theme),
        emailParagraph(`Your gift of ${reserved.offerLabel} has been sent to ${reserved.recipientEmail}.`, theme),
        emailParagraph(`We'll let you know when ${reserved.recipientFirstName} claims it.`, theme),
        emailParagraph(reserved.studio.name, theme),
      ].join(""),
    }).catch((error) => console.error("[GIFT] Purchaser receipt email failed:", error))
  }
  return { delivered: true, skipped: false }
}

export async function claimGiftPurchase(args: {
  studioId: string
  clientId: string
  clientEmail: string
  token: string
}) {
  const tokenHash = hashGiftClaimToken(args.token)
  return db.$transaction(async (tx) => {
    const identity = await tx.giftPurchase.findFirst({
      where: { claimTokenHash: tokenHash, studioId: args.studioId },
      select: { paymentId: true },
    })
    if (!identity) throw new Error("Gift link is invalid")
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "Payment" WHERE id = ${identity.paymentId} FOR UPDATE`)
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "GiftPurchase" WHERE "claimTokenHash" = ${tokenHash} FOR UPDATE`)
    const gift = await tx.giftPurchase.findFirst({
      where: { claimTokenHash: tokenHash, studioId: args.studioId },
      include: {
        payment: true,
        studio: { select: { id: true, locationScopedCreditsEnabled: true } },
      },
    })
    if (!gift) throw new Error("Gift link is invalid")
    if (gift.status === "CLAIMED") {
      if (gift.recipientClientId !== args.clientId) throw new Error("This gift has already been claimed")
      return { gift, alreadyClaimed: true, balanceAfter: null }
    }
    if (gift.status !== "READY_TO_CLAIM" || gift.payment.status !== "SUCCEEDED") {
      throw new Error("This gift is not available to claim")
    }
    if (gift.claimExpiresAt && gift.claimExpiresAt <= new Date()) {
      await tx.giftPurchase.update({ where: { id: gift.id }, data: { status: "EXPIRED" } })
      throw new Error("This gift claim link has expired")
    }
    if (normalizeGiftEmail(args.clientEmail) !== normalizeGiftEmail(gift.recipientEmail)) {
      throw new Error(`Sign in with ${gift.recipientEmail} to claim this gift`)
    }

    const snapshot = gift.offerSnapshot as Record<string, unknown>
    const locationId = typeof snapshot.locationId === "string" ? snapshot.locationId : null
    const expiresAt = addGiftDays(new Date(), gift.expiresAfterDays)
    const granted = await grantClientCredits(tx, {
      studio: gift.studio,
      studioId: gift.studioId,
      clientId: args.clientId,
      locationId,
      amount: gift.credits,
      ledger: {
        reason: "gift_credit_claim",
        source: "gift",
        paymentId: gift.paymentId,
        metadata: { giftPurchaseId: gift.id, offerId: gift.offerId },
      },
      grant: {
        kind: ClientCreditGrantKind.GIFT,
        title: gift.offerLabel,
        expiresAt,
        amountPaid: toMajorCurrencyAmount(gift.payment.amount, gift.payment.currency),
        currency: gift.payment.currency,
        metadata: { giftPurchaseId: gift.id, giftedByClientId: gift.purchaserClientId },
      },
    })
    if (!granted.grantId) throw new Error("Gift credits could not be created")

    const claimed = await tx.giftPurchase.update({
      where: { id: gift.id },
      data: {
        status: "CLAIMED",
        claimedAt: new Date(),
        recipientClientId: args.clientId,
        creditGrantId: granted.grantId,
      },
    })
    await tx.giftPurchaseEvent.create({
      data: {
        studioId: gift.studioId,
        giftPurchaseId: gift.id,
        type: "CLAIMED",
        metadata: { recipientClientId: args.clientId, creditGrantId: granted.grantId },
      },
    })
    return { gift: claimed, alreadyClaimed: false, balanceAfter: granted.balanceAfter }
  })
}
