import { ClientCreditGrantKind, Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { toMajorCurrencyAmount } from "@/lib/currency-minor-units"
import { resyncClientBookingPlanAutomationsForClient } from "@/lib/client-booking-plans"
import {
  grantClientCredits,
  usesLocationScopedCredits,
} from "@/lib/location-scoped-credits"
import {
  hashMembershipArrangementSettlementPlan,
  membershipPlanMatchesArrangementOffer,
  parseMembershipArrangementSettlementPlan,
  POTENTIALLY_LIVE_MEMBERSHIP_PLAN_STATUSES,
} from "./membership-arrangement"
import {
  verifyAndPersistCustomerSavedMethod,
  verifyAndPersistRecurringAuthority,
} from "./provider-booking-finalization"
import { createVerifiedProviderBillingAgreement } from "./provider-recurring-billing-service"
import { markProviderInitialRecurringSetupRequired } from "./provider-initial-recurring-setup"
import { normalizePaymentCurrency } from "./provider-types"
import { MEMBERSHIP_ARRANGEMENT_NEXT_CHARGE_GUARD_HOURS } from "./membership-arrangement-period"

function jsonRecord(value: Prisma.JsonValue | null | undefined) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function exactArrangementIdentity(input: {
  arrangement: {
    id: string
    studioId: string
    clientId: string
    locationId: string
    classTypeId: string
    action: string
    creditMode: string
    offerId: string
    currency: string
    membershipAmountMinor: number
    historicAmountMinor: number
    totalAmountMinor: number
    creditsPerInterval: number
    billingInterval: string
    billingIntervalCount: number
    startsAt: Date
    intervalEndsAt: Date
    nextChargeAt: Date
    expiresAt: Date
    existingPlanId: string | null
  }
  plan: ReturnType<typeof parseMembershipArrangementSettlementPlan>
}) {
  const { arrangement, plan } = input
  return (
    arrangement.id === plan.arrangementId &&
    arrangement.studioId === plan.studioId &&
    arrangement.clientId === plan.clientId &&
    arrangement.locationId === plan.locationId &&
    arrangement.classTypeId === plan.classTypeId &&
    arrangement.action === plan.action &&
    arrangement.creditMode === plan.creditMode &&
    arrangement.offerId === plan.offerId &&
    normalizePaymentCurrency(arrangement.currency) === plan.currency &&
    arrangement.membershipAmountMinor === plan.membershipAmountMinor &&
    arrangement.historicAmountMinor === plan.historicAmountMinor &&
    arrangement.totalAmountMinor === plan.totalAmountMinor &&
    arrangement.creditsPerInterval === plan.creditsPerInterval &&
    arrangement.billingInterval === plan.billingInterval &&
    arrangement.billingIntervalCount === plan.billingIntervalCount &&
    arrangement.startsAt.toISOString() === plan.startsAt &&
    arrangement.intervalEndsAt.toISOString() === plan.intervalEndsAt &&
    arrangement.nextChargeAt.toISOString() === plan.nextChargeAt &&
    arrangement.expiresAt.toISOString() === plan.expiresAt &&
    arrangement.existingPlanId === plan.existingPlanId
  )
}

async function markArrangementForReview(input: {
  arrangementId: string
  planId: string
  message: string
}) {
  await db.$transaction(async (tx) => {
    await tx.clientBookingPlan.updateMany({
      where: { id: input.planId, status: { in: ["pending_payment", "active"] } },
      data: {
        status: "manual_review",
        autoRenew: false,
        nextChargeAt: null,
        source: "provider_neutral_review",
        billingFailureMessage: input.message,
        failedBillingAt: new Date(),
      },
    })
    await tx.membershipArrangement.updateMany({
      where: {
        id: input.arrangementId,
        status: { in: ["PROCESSING", "OPENED", "READY"] },
      },
      data: { status: "MANUAL_REVIEW", completedAt: new Date() },
    })
  })
}

async function resyncArrangementPlanAutomations(studioId: string, clientId: string) {
  await resyncClientBookingPlanAutomationsForClient(studioId, clientId).catch(
    (error) => {
      console.error(
        "[MEMBERSHIP ARRANGEMENT] Membership was settled but automation resync failed",
        error
      )
    }
  )
}

export async function finalizeMembershipArrangementCheckout(operationId: string) {
  const seed = await db.paymentOperation.findUnique({
    where: { id: operationId },
    include: {
      providerAccount: { select: { id: true, provider: true, studioId: true } },
      payment: {
        include: {
          membershipArrangement: true,
          refunds: {
            where: {
              status: {
                in: ["REQUESTING", "PENDING", "REQUIRES_ACTION", "SUCCEEDED"],
              },
            },
            select: { id: true },
          },
        },
      },
    },
  })
  const payment = seed?.payment
  if (!seed || !payment) {
    throw new Error("MEMBERSHIP_ARRANGEMENT_CHECKOUT_NOT_FOUND")
  }
  if (
    seed.type !== "CREATE_PAYMENT" ||
    seed.status !== "SUCCEEDED" ||
    payment.status !== "SUCCEEDED"
  ) {
    throw new Error("MEMBERSHIP_ARRANGEMENT_PAYMENT_NOT_SUCCEEDED")
  }
  const plan = parseMembershipArrangementSettlementPlan(
    payment.bookingSettlementPlan
  )
  let arrangement =
    payment.membershipArrangement ||
    (await db.membershipArrangement.findFirst({
      where: {
        id: plan.arrangementId,
        studioId: plan.studioId,
        clientId: plan.clientId,
        OR: [{ paymentId: null }, { paymentId: payment.id }],
      },
    }))
  if (!arrangement) {
    throw new Error("MEMBERSHIP_ARRANGEMENT_CHECKOUT_NOT_FOUND")
  }
  if (!arrangement.paymentId) {
    const linked = await db.membershipArrangement.updateMany({
      where: {
        id: arrangement.id,
        paymentId: null,
        status: { in: ["READY", "OPENED", "PROCESSING"] },
      },
      data: {
        paymentId: payment.id,
        status: "PROCESSING",
        checkoutStartedAt: arrangement.checkoutStartedAt || new Date(),
      },
    })
    if (linked.count !== 1) {
      throw new Error("MEMBERSHIP_ARRANGEMENT_PAYMENT_LINK_CONFLICT")
    }
    arrangement = (await db.membershipArrangement.findUnique({
      where: { id: arrangement.id },
    }))!
  }
  const planHash = hashMembershipArrangementSettlementPlan(plan)
  if (
    payment.bookingSettlementPlanHash !== planHash ||
    payment.origin !== "MEMBERSHIP" ||
    payment.providerAccountId !== seed.providerAccountId ||
    payment.provider !== seed.providerAccount.provider ||
    payment.providerTransactionId !== seed.providerResourceId ||
    payment.studioId !== plan.studioId ||
    payment.clientId !== plan.clientId ||
    payment.locationId !== plan.locationId ||
    (payment.amountMinor ?? payment.amount) !== plan.totalAmountMinor ||
    seed.amountMinor !== plan.totalAmountMinor ||
    normalizePaymentCurrency(payment.currency) !== plan.currency ||
    normalizePaymentCurrency(seed.currency || "") !== plan.currency ||
    seed.providerAccount.studioId !== plan.studioId ||
    payment.refunds.length > 0 ||
    !exactArrangementIdentity({ arrangement, plan })
  ) {
    throw new Error("MEMBERSHIP_ARRANGEMENT_IDENTITY_MISMATCH")
  }

  if (arrangement.status === "COMPLETED" || arrangement.status === "MANUAL_REVIEW") {
    return { arrangementId: arrangement.id, replay: true }
  }

  if (plan.existingPlanId) {
    const oldPlan = await db.clientBookingPlan.findFirst({
      where: {
        id: plan.existingPlanId,
        studioId: plan.studioId,
        clientId: plan.clientId,
        kind: "MEMBERSHIP",
      },
      select: { updatedAt: true },
    })
    if (
      !oldPlan ||
      !plan.existingPlanUpdatedAt ||
      oldPlan.updatedAt.toISOString() !== plan.existingPlanUpdatedAt
    ) {
      await db.membershipArrangement.updateMany({
        where: {
          id: arrangement.id,
          paymentId: payment.id,
          status: { in: ["READY", "OPENED", "PROCESSING"] },
        },
        data: { status: "MANUAL_REVIEW", completedAt: new Date() },
      })
      return {
        arrangementId: arrangement.id,
        replay: false,
        renewalNeedsReview: true,
        reason: "OLD_PLAN_CHANGED_AFTER_PAYMENT_STARTED",
      }
    }
  }

  if (plan.action === "COLLECT_HISTORIC_ONLY") {
    await verifyAndPersistCustomerSavedMethod({
      operation: {
        id: seed.id,
        studioId: seed.studioId,
        credentialVersionId: seed.credentialVersionId,
        requestMetadata: seed.requestMetadata,
        responseMetadata: seed.responseMetadata,
        providerAccount: seed.providerAccount,
      },
      payment: {
        id: payment.id,
        studioId: payment.studioId,
        clientId: payment.clientId,
        locationId: payment.locationId,
        providerCustomerRefId: payment.providerCustomerRefId,
        providerTransactionId: payment.providerTransactionId,
      },
    }).catch((error) => {
      console.error(
        "[MEMBERSHIP ARRANGEMENT] Historic payment succeeded but its customer-saved card was not recorded",
        error
      )
    })
    await db.membershipArrangement.updateMany({
      where: {
        id: arrangement.id,
        paymentId: payment.id,
        status: { in: ["PROCESSING", "OPENED", "READY"] },
      },
      data: { status: "COMPLETED", completedAt: new Date() },
    })
    return { arrangementId: arrangement.id, replay: false }
  }

  if (arrangement.resultPlanId) {
    const existingResult = await db.clientBookingPlan.findFirst({
      where: {
        id: arrangement.resultPlanId,
        studioId: plan.studioId,
        clientId: plan.clientId,
        kind: "MEMBERSHIP",
      },
      select: {
        id: true,
        status: true,
        providerBillingAgreements: {
          orderBy: [{ version: "desc" }, { id: "desc" }],
          take: 1,
          select: { status: true, metadata: true },
        },
      },
    })
    const agreement = existingResult?.providerBillingAgreements[0]
    const agreementMetadata = jsonRecord(agreement?.metadata)
    if (existingResult && agreement?.status === "ACTIVE") {
      await db.membershipArrangement.updateMany({
        where: { id: arrangement.id, status: "PROCESSING" },
        data: { status: "COMPLETED", completedAt: new Date() },
      })
      return {
        arrangementId: arrangement.id,
        planId: existingResult.id,
        replay: true,
        renewalNeedsReview: false,
      }
    }
    if (
      existingResult?.status === "manual_review" &&
      agreement?.status === "PAUSED" &&
      agreementMetadata.source === "provider_initial_recurring_setup_pending" &&
      agreementMetadata.initialPaymentId === payment.id &&
      agreementMetadata.settlementPlanHash === planHash &&
      agreementMetadata.noChargeAuthority === true
    ) {
      return {
        arrangementId: arrangement.id,
        planId: existingResult.id,
        replay: true,
        renewalNeedsReview: false,
        paymentMethodSetupRequired: true,
      }
    }
  }

  let recurringAuthority: Awaited<
    ReturnType<typeof verifyAndPersistRecurringAuthority>
  > | null = null
  try {
    recurringAuthority = await verifyAndPersistRecurringAuthority({
      operation: {
        id: seed.id,
        studioId: seed.studioId,
        credentialVersionId: seed.credentialVersionId,
        requestMetadata: seed.requestMetadata,
        responseMetadata: seed.responseMetadata,
        providerAccount: seed.providerAccount,
      },
      payment: {
        id: payment.id,
        studioId: payment.studioId,
        clientId: payment.clientId,
        locationId: payment.locationId,
        providerCustomerRefId: payment.providerCustomerRefId,
        providerTransactionId: payment.providerTransactionId,
      },
    })
  } catch (error) {
    console.error(
      "[MEMBERSHIP ARRANGEMENT] Payment succeeded but recurring authority was not verified",
      error
    )
  }

  const preparePlan = () => db.$transaction(
    async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "Payment" WHERE id = ${payment.id} FOR UPDATE`
      )
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "MembershipArrangement" WHERE id = ${arrangement.id} FOR UPDATE`
      )
      const locked = await tx.membershipArrangement.findUnique({
        where: { id: arrangement.id },
        include: {
          payment: {
            include: {
              refunds: {
                where: {
                  status: {
                    in: ["REQUESTING", "PENDING", "REQUIRES_ACTION", "SUCCEEDED"],
                  },
                },
              },
            },
          },
          resultPlan: true,
        },
      })
      if (
        !locked?.payment ||
        locked.payment.id !== payment.id ||
        locked.payment.status !== "SUCCEEDED" ||
        locked.payment.refunds.length > 0 ||
        !exactArrangementIdentity({ arrangement: locked, plan })
      ) {
        throw new Error("MEMBERSHIP_ARRANGEMENT_LOCKED_IDENTITY_MISMATCH")
      }
      if (locked.resultPlan) {
        return { plan: locked.resultPlan, created: false }
      }
      const [studio, location, classType] = await Promise.all([
        tx.studio.findUnique({
          where: { id: plan.studioId },
          select: { id: true, locationScopedCreditsEnabled: true },
        }),
        tx.location.findFirst({
          where: { id: plan.locationId, studioId: plan.studioId },
          select: { id: true, name: true },
        }),
        tx.classType.findFirst({
          where: { id: plan.classTypeId, studioId: plan.studioId },
          select: { id: true, name: true },
        }),
      ])
      if (!studio || !location || !classType) {
        throw new Error("MEMBERSHIP_ARRANGEMENT_CATALOGUE_IDENTITY_MISSING")
      }
      if (plan.existingPlanId) {
        await tx.$queryRaw(
          Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${plan.existingPlanId} FOR UPDATE`
        )
        const oldPlan = await tx.clientBookingPlan.findFirst({
          where: {
            id: plan.existingPlanId,
            studioId: plan.studioId,
            clientId: plan.clientId,
            kind: "MEMBERSHIP",
          },
          select: { id: true, updatedAt: true },
        })
        if (
          !oldPlan ||
          !plan.existingPlanUpdatedAt ||
          oldPlan.updatedAt.toISOString() !== plan.existingPlanUpdatedAt
        ) {
          throw new Error("MEMBERSHIP_ARRANGEMENT_OLD_PLAN_CHANGED")
        }
      }
      const competingPlans = await tx.clientBookingPlan.findMany({
        where: {
          studioId: plan.studioId,
          clientId: plan.clientId,
          kind: "MEMBERSHIP",
          status: { in: [...POTENTIALLY_LIVE_MEMBERSHIP_PLAN_STATUSES] },
          id: plan.existingPlanId ? { not: plan.existingPlanId } : undefined,
          OR: [{ locationId: plan.locationId }, { locationId: null }],
        },
        select: {
          id: true,
          locationId: true,
          metadata: true,
          pricePerCycle: true,
          currency: true,
          creditsPerInterval: true,
          billingInterval: true,
          billingIntervalCount: true,
        },
      })
      if (
        competingPlans.some((candidate) =>
          membershipPlanMatchesArrangementOffer(candidate, {
            offerId: plan.offerId,
            locationId: plan.locationId,
            currency: plan.currency,
            amountMinor: plan.membershipAmountMinor,
            creditsPerInterval: plan.creditsPerInterval,
            billingInterval: plan.billingInterval,
            billingIntervalCount: plan.billingIntervalCount,
          })
        )
      ) {
        throw new Error("MEMBERSHIP_ARRANGEMENT_COMPETING_LIVE_PLAN")
      }
      const resultPlan = await tx.clientBookingPlan.create({
        data: {
          studioId: plan.studioId,
          clientId: plan.clientId,
          kind: "MEMBERSHIP",
          status: "pending_payment",
          title: plan.offerLabel,
          description: plan.offerDescription,
          autoRenew: false,
          creditsPerRenewal: null,
          creditsPerInterval: plan.creditsPerInterval,
          creditsUsedInInterval: 0,
          pricePerCycle: toMajorCurrencyAmount(
            plan.membershipAmountMinor,
            plan.currency
          ),
          currency: plan.currency,
          billingInterval: plan.billingInterval,
          billingIntervalCount: plan.billingIntervalCount,
          startDate: new Date(plan.startsAt),
          currentIntervalStart: new Date(plan.startsAt),
          currentIntervalEnd: new Date(plan.intervalEndsAt),
          nextChargeAt: new Date(plan.nextChargeAt),
          lastRenewedAt: new Date(plan.startsAt),
          locationId: plan.locationId,
          classTypeName: plan.classTypeName,
          teacherName: "Any teacher",
          locationName: plan.locationName,
          source: "provider_neutral_setup",
          stripeProcessor: "PROVIDER_NEUTRAL",
          billingFailureMessage: null,
          failedBillingAt: null,
          metadata: {
            version: 1,
            billingOwner: "PROVIDER_NEUTRAL",
            provider: seed.providerAccount.provider,
            providerAccountId: seed.providerAccount.id,
            initialPaymentId: payment.id,
            membershipArrangementId: arrangement.id,
            membershipArrangementPlanHash: planHash,
            bookingSettlementPlanHash: planHash,
            offerId: plan.offerId,
            historicAmountMinor: plan.historicAmountMinor,
            historicReason: plan.historicReason,
            initialCreditMode: plan.creditMode,
            providerBookingRenewalIdentity: {
              version: 1,
              intentOwner: true,
              // The paid plan is still waiting for one exact recurring
              // authority at this point. Providers that cannot return that
              // authority with the charge are moved into the deliberately
              // non-chargeable setup bridge below. Marking review here would
              // make that bridge reject its own freshly-created plan.
              activationState: "PENDING_AUTHORITY",
              planKind: "MEMBERSHIP",
              locationId: plan.locationId,
              currency: plan.currency,
              renewalAmountMinor: plan.membershipAmountMinor,
              benefitCredits: plan.creditsPerInterval,
              membershipArrangementId: arrangement.id,
            },
          },
        },
      })
      if (plan.creditMode === "GRANT_ON_PAYMENT") {
        const existingGrants = await tx.clientCreditGrant.count({
          where: { paymentId: payment.id },
        })
        if (existingGrants !== 0) {
          throw new Error("MEMBERSHIP_ARRANGEMENT_CREDIT_REPLAY_MISMATCH")
        }
        await grantClientCredits(tx, {
          studio,
          studioId: plan.studioId,
          clientId: plan.clientId,
          locationId: plan.locationId,
          amount: plan.creditsPerInterval,
          ledger: {
            reason: "membership_initial_grant",
            source: "membership_arrangement",
            paymentId: payment.id,
            clientBookingPlanId: resultPlan.id,
            metadata: {
              membershipArrangementId: arrangement.id,
              membershipArrangementPlanHash: planHash,
              creditMode: plan.creditMode,
            },
          },
          grant: {
            kind: ClientCreditGrantKind.MEMBERSHIP,
            title: plan.offerLabel,
            startsAt: new Date(plan.startsAt),
            expiresAt: new Date(plan.intervalEndsAt),
            amountPaid: toMajorCurrencyAmount(
              plan.membershipAmountMinor,
              plan.currency
            ),
            currency: plan.currency,
            metadata: {
              membershipArrangementId: arrangement.id,
              membershipArrangementPlanHash: planHash,
              offerId: plan.offerId,
              locationId: plan.locationId,
              creditMode: plan.creditMode,
            },
          },
          reconcileFastBalanceWithGrants: usesLocationScopedCredits(studio),
        })
      }
      await tx.membershipArrangement.update({
        where: { id: arrangement.id },
        data: {
          resultPlanId: resultPlan.id,
          status: "PROCESSING",
          completedAt: null,
        },
      })
      return { plan: resultPlan, created: true }
    },
    { maxWait: 10_000, timeout: 30_000 }
  )
  let prepared: Awaited<ReturnType<typeof preparePlan>>
  try {
    prepared = await preparePlan()
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === "MEMBERSHIP_ARRANGEMENT_COMPETING_LIVE_PLAN"
    ) {
      await db.membershipArrangement.updateMany({
        where: {
          id: arrangement.id,
          paymentId: payment.id,
          status: { in: ["READY", "OPENED", "PROCESSING"] },
        },
        data: { status: "MANUAL_REVIEW", completedAt: new Date() },
      })
      return {
        arrangementId: arrangement.id,
        replay: false,
        renewalNeedsReview: true,
        reason: "COMPETING_LIVE_MEMBERSHIP_AFTER_PAYMENT",
      }
    }
    throw error
  }

  const nextChargeAt = new Date(plan.nextChargeAt)
  const minimumSafeNextCharge = new Date(
    Date.now() +
      MEMBERSHIP_ARRANGEMENT_NEXT_CHARGE_GUARD_HOURS * 60 * 60 * 1_000
  )
  if (nextChargeAt <= minimumSafeNextCharge) {
    await markArrangementForReview({
      arrangementId: arrangement.id,
      planId: prepared.plan.id,
      message:
        "Payment and credits are complete, but the selected next payment date is now too close for safe automatic renewal. Set a reviewed future billing date before enabling rebilling.",
    })
    await resyncArrangementPlanAutomations(plan.studioId, plan.clientId)
    return {
      arrangementId: arrangement.id,
      planId: prepared.plan.id,
      replay: !prepared.created,
      renewalNeedsReview: true,
    }
  }

  if (!recurringAuthority) {
    const setupBridge = payment.providerCustomerRefId
      ? await markProviderInitialRecurringSetupRequired({
          studioId: plan.studioId,
          clientId: plan.clientId,
          planId: prepared.plan.id,
          planKind: "MEMBERSHIP",
          paymentId: payment.id,
          providerAccountId: seed.providerAccount.id,
          providerCustomerId: payment.providerCustomerRefId,
          settlementPlanHash: planHash,
          settlementPlanHashKey: "bookingSettlementPlanHash",
          identityKey: "providerBookingRenewalIdentity",
          currentPeriodStart: new Date(plan.startsAt),
          currentPeriodEnd: new Date(plan.intervalEndsAt),
          reviewMessage:
            "Your membership payment and credits are complete. Finish the secure card-authorisation step to switch on future automatic renewals.",
        })
          .then(() => true)
          .catch((error) => {
            console.error(
              "[MEMBERSHIP ARRANGEMENT] Could not create the separate recurring-card setup bridge",
              error
            )
            return false
          })
      : false
    if (!setupBridge) {
      await markArrangementForReview({
        arrangementId: arrangement.id,
        planId: prepared.plan.id,
        message:
          "Payment and credits are complete, but automatic renewal needs a studio review.",
      })
    }
    await resyncArrangementPlanAutomations(plan.studioId, plan.clientId)
    return {
      arrangementId: arrangement.id,
      planId: prepared.plan.id,
      replay: !prepared.created,
      renewalNeedsReview: !setupBridge,
      paymentMethodSetupRequired: setupBridge,
    }
  }

  let agreement
  try {
    agreement = await createVerifiedProviderBillingAgreement({
      studioId: plan.studioId,
      clientId: plan.clientId,
      clientBookingPlanId: prepared.plan.id,
      providerAccountId: seed.providerAccount.id,
      providerCustomerRefId: recurringAuthority.mandate.providerCustomerId,
      providerPaymentMethodRefId:
        recurringAuthority.mandate.providerPaymentMethodId,
      storedPaymentMandateId: recurringAuthority.mandate.id,
      billingMode: "CURRENT_SCHEDULED",
      effectiveFrom: new Date(plan.startsAt),
      currentPeriodStart: new Date(plan.startsAt),
      currentPeriodEnd: new Date(plan.intervalEndsAt),
      metadata: {
        version: 1,
        source: "membership_arrangement",
        membershipArrangementId: arrangement.id,
        initialPaymentId: payment.id,
        checkoutOperationId: seed.id,
        membershipArrangementPlanHash: planHash,
      },
    })
    if (agreement.status !== "ACTIVE") {
      throw new Error("Membership billing agreement did not activate")
    }
  } catch (error) {
    console.error(
      "[MEMBERSHIP ARRANGEMENT] Paid membership could not activate automatic renewal",
      error
    )
    await markArrangementForReview({
      arrangementId: arrangement.id,
      planId: prepared.plan.id,
      message:
        "Payment and credits are complete, but automatic renewal needs a studio review.",
    })
    await resyncArrangementPlanAutomations(plan.studioId, plan.clientId)
    return {
      arrangementId: arrangement.id,
      planId: prepared.plan.id,
      replay: false,
      renewalNeedsReview: true,
    }
  }

  await db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${prepared.plan.id} FOR UPDATE`
    )
    if (plan.existingPlanId) {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM "ClientBookingPlan" WHERE id = ${plan.existingPlanId} FOR UPDATE`
      )
      await tx.providerBillingAgreement.updateMany({
        where: {
          clientBookingPlanId: plan.existingPlanId,
          status: { in: ["PENDING", "ACTIVE", "PAUSED", "BROKEN"] },
        },
        data: {
          status: "SUPERSEDED",
          effectiveUntil: new Date(),
          cancelAtPeriodEnd: false,
          canceledAt: new Date(),
        },
      })
      await tx.clientBookingPlan.updateMany({
        where: {
          id: plan.existingPlanId,
          studioId: plan.studioId,
          clientId: plan.clientId,
          kind: "MEMBERSHIP",
        },
        data: {
          status: "cancelled",
          autoRenew: false,
          nextChargeAt: null,
          cancelledAt: new Date(),
          billingFailureMessage: null,
        },
      })
    }
    await tx.membershipArrangement.updateMany({
      where: {
        id: arrangement.id,
        paymentId: payment.id,
        resultPlanId: prepared.plan.id,
        status: "PROCESSING",
      },
      data: { status: "COMPLETED", completedAt: new Date() },
    })
  })
  await resyncArrangementPlanAutomations(plan.studioId, plan.clientId)

  return {
    arrangementId: arrangement.id,
    planId: prepared.plan.id,
    replay: false,
    renewalNeedsReview: false,
  }
}
