import { NextRequest, NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import {
  getBackupStripeConfiguration,
  getStripeRequestOptions,
  getStripeRuntime,
  isBackupStripeMasterEnabled,
  STRIPE_PROCESSOR_BACKUP,
  verifyStripeProcessorCanCharge,
} from "@/lib/stripe-payment-processor"
import {
  classifyBackupSubscriptionForFailback,
  isExactStripeSubscriptionId,
} from "@/lib/backup-stripe-failback"
import {
  resolveExpectedBackupWalletDomains,
  summarizeStripeWalletDomains,
  type StripeWalletDomainStatus,
} from "@/lib/stripe-wallet-readiness"

type BackupStripeStudio = {
  id: string
  name: string
  subdomain: string
  backupStripeEnabled: boolean
}

type AccountVerification = {
  accountVerified: boolean
  accountVerificationError: string | null
}

type WalletVerification = {
  checked: boolean
  ready: boolean
  domains: StripeWalletDomainStatus[]
  missingDomains: string[]
  inactiveApplePayDomains: string[]
  error: string | null
}

type ProviderManagedBackupPlan = {
  id: string
  studioId: string
  clientId: string
  stripeSubscriptionId: string | null
  stripeConnectedAccountId: string | null
}

type VerifiedTerminalBackupPlan = {
  id: string
  stripeSubscriptionId: string
  stripeConnectedAccountId: string | null
}

function providerPlanFingerprint(plan: VerifiedTerminalBackupPlan) {
  return `${plan.id}:${plan.stripeSubscriptionId}:${plan.stripeConnectedAccountId || "direct"}`
}

async function inspectProviderManagedBackupPlans(studioId: string) {
  const plans = await db.clientBookingPlan.findMany({
    where: {
      studioId,
      stripeProcessor: STRIPE_PROCESSOR_BACKUP,
      kind: { in: ["PACK", "MEMBERSHIP"] },
      stripeSubscriptionId: { not: null },
    },
    select: {
      id: true,
      studioId: true,
      clientId: true,
      stripeSubscriptionId: true,
      stripeConnectedAccountId: true,
    },
    orderBy: { id: "asc" },
  })

  const terminalPlans: VerifiedTerminalBackupPlan[] = []
  let livePlans = 0
  let unverifiablePlans = 0

  for (const plan of plans satisfies ProviderManagedBackupPlan[]) {
    if (!isExactStripeSubscriptionId(plan.stripeSubscriptionId)) {
      unverifiablePlans += 1
      continue
    }

    try {
      const runtime = getStripeRuntime(
        STRIPE_PROCESSOR_BACKUP,
        plan.stripeConnectedAccountId
      )
      if (
        runtime.processor !== STRIPE_PROCESSOR_BACKUP ||
        (plan.stripeConnectedAccountId &&
          runtime.accountScopeId !== plan.stripeConnectedAccountId)
      ) {
        unverifiablePlans += 1
        continue
      }

      const subscription = await runtime.stripe.subscriptions.retrieve(
        plan.stripeSubscriptionId,
        getStripeRequestOptions(runtime)
      )
      if (
        subscription.id !== plan.stripeSubscriptionId ||
        (subscription.metadata?.bookingPlanId &&
          subscription.metadata.bookingPlanId !== plan.id) ||
        (subscription.metadata?.studioId &&
          subscription.metadata.studioId !== plan.studioId) ||
        (subscription.metadata?.clientId &&
          subscription.metadata.clientId !== plan.clientId)
      ) {
        unverifiablePlans += 1
        continue
      }

      const state = classifyBackupSubscriptionForFailback(subscription)
      if (!state.terminal) {
        livePlans += 1
        continue
      }

      terminalPlans.push({
        id: plan.id,
        stripeSubscriptionId: plan.stripeSubscriptionId,
        stripeConnectedAccountId: plan.stripeConnectedAccountId,
      })
    } catch (error) {
      console.warn("[HQ_BACKUP_STRIPE] Unable to verify backup subscription for failback", {
        studioId,
        planId: plan.id,
        error: error instanceof Error ? error.message : "Unknown Stripe error",
      })
      unverifiablePlans += 1
    }
  }

  return {
    inspectedPlans: plans.length,
    terminalPlans,
    livePlans,
    unverifiablePlans,
  }
}

async function verifyConfiguredBackupAccount(): Promise<AccountVerification> {
  const configuration = getBackupStripeConfiguration()
  if (!configuration.chargeReady) {
    return { accountVerified: false, accountVerificationError: null }
  }

  try {
    await verifyStripeProcessorCanCharge(STRIPE_PROCESSOR_BACKUP, configuration.accountId)
    return { accountVerified: true, accountVerificationError: null }
  } catch (error) {
    return {
      accountVerified: false,
      accountVerificationError:
        error instanceof Error ? error.message : "Unable to verify the backup Stripe account.",
    }
  }
}

async function verifyConfiguredWalletDomains(
  requestOrigin: string | null | undefined
): Promise<WalletVerification> {
  const expectedDomains = resolveExpectedBackupWalletDomains(requestOrigin)
  const configuration = getBackupStripeConfiguration()
  if (!configuration.chargeReady || expectedDomains.length === 0) {
    return {
      checked: false,
      ready: false,
      domains: [],
      missingDomains: expectedDomains,
      inactiveApplePayDomains: [],
      error:
        expectedDomains.length === 0
          ? "No backup Stripe payment-method domains are configured."
          : null,
    }
  }

  try {
    const runtime = getStripeRuntime(
      STRIPE_PROCESSOR_BACKUP,
      configuration.accountId
    )
    const registered = await Promise.all(
      expectedDomains.map(async (domain) => {
        const response = await runtime.stripe.paymentMethodDomains.list(
          { domain_name: domain, limit: 1 },
          getStripeRequestOptions(runtime)
        )
        return response.data
      })
    )
    const summary = summarizeStripeWalletDomains(
      expectedDomains,
      registered.flat()
    )
    return {
      checked: true,
      ...summary,
      error: null,
    }
  } catch (error) {
    console.warn("[HQ_BACKUP_STRIPE] Unable to verify wallet domains", {
      error: error instanceof Error ? error.message : "Unknown Stripe error",
    })
    return {
      checked: false,
      ready: false,
      domains: [],
      missingDomains: expectedDomains,
      inactiveApplePayDomains: [],
      error: "Unable to verify Apple Pay domains in the backup Stripe account.",
    }
  }
}

function buildControlStatus(
  studio: BackupStripeStudio,
  verification: AccountVerification,
  walletVerification: WalletVerification
) {
  const configuration = getBackupStripeConfiguration()
  const masterEnabled = isBackupStripeMasterEnabled()
  const blockingReasons = [
    ...(!masterEnabled ? ["The global backup Stripe switch is off in Vercel."] : []),
    ...(studio.backupStripeEnabled && !masterEnabled
      ? ["This studio is still selected and would return to backup immediately if the global switch were re-armed. Turn the studio switch off first."]
      : []),
    ...configuration.chargeErrors,
    ...(verification.accountVerificationError
      ? [verification.accountVerificationError]
      : []),
  ]
  const walletWarnings = [
    ...(walletVerification.error ? [walletVerification.error] : []),
    ...(walletVerification.missingDomains.length > 0
      ? [
          `Register these domains in the backup Stripe account to show Apple Pay: ${walletVerification.missingDomains.join(", ")}.`,
        ]
      : []),
    ...(walletVerification.inactiveApplePayDomains.length > 0
      ? [
          `Apple Pay is inactive for: ${walletVerification.inactiveApplePayDomains.join(", ")}.`,
        ]
      : []),
  ]

  return {
    studioId: studio.id,
    studioName: studio.name,
    subdomain: studio.subdomain,
    enabled: studio.backupStripeEnabled,
    masterEnabled,
    configurationReady: configuration.chargeReady,
    accountVerified: verification.accountVerified,
    accountVerificationError: verification.accountVerificationError,
    effectiveRouting:
      studio.backupStripeEnabled && masterEnabled
        ? configuration.chargeReady && verification.accountVerified
          ? "BACKUP"
          : "BLOCKED"
        : "PRIMARY",
    backupAccountLast4: configuration.accountId
      ? configuration.accountId.slice(-4)
      : null,
    blockingReasons,
    wallet: walletVerification,
    walletWarnings,
  }
}

async function findStudio(studioId: string) {
  return db.studio.findUnique({
    where: { id: studioId },
    select: {
      id: true,
      name: true,
      subdomain: true,
      backupStripeEnabled: true,
    },
  })
}

function noStoreJson(body: unknown, init?: { status?: number }) {
  return NextResponse.json(body, {
    ...init,
    headers: { "Cache-Control": "no-store" },
  })
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ studioId: string }> }
) {
  const session = await getSession()
  if (!session?.user || session.user.role !== "HQ_ADMIN") {
    return noStoreJson({ error: "Unauthorized" }, { status: 401 })
  }

  const { studioId } = await params
  const studio = await findStudio(studioId)
  if (!studio) {
    return noStoreJson({ error: "Studio not found" }, { status: 404 })
  }

  const verification = await verifyConfiguredBackupAccount()
  const walletVerification = await verifyConfiguredWalletDomains(
    request.nextUrl.origin
  )
  return noStoreJson(
    buildControlStatus(studio, verification, walletVerification)
  )
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ studioId: string }> }
) {
  const session = await getSession()
  if (!session?.user || session.user.role !== "HQ_ADMIN") {
    return noStoreJson({ error: "Unauthorized" }, { status: 401 })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return noStoreJson({ error: "Invalid JSON body" }, { status: 400 })
  }

  if (
    !body ||
    typeof body !== "object" ||
    typeof (body as { enabled?: unknown }).enabled !== "boolean"
  ) {
    return noStoreJson({ error: "enabled must be true or false" }, { status: 400 })
  }

  const enabled = (body as { enabled: boolean }).enabled
  const { studioId } = await params
  const studio = await findStudio(studioId)
  if (!studio) {
    return noStoreJson({ error: "Studio not found" }, { status: 404 })
  }

  if (enabled) {
    if (!isBackupStripeMasterEnabled()) {
      return noStoreJson(
        { error: "The global backup Stripe switch is off in Vercel." },
        { status: 409 }
      )
    }

    const configuration = getBackupStripeConfiguration()
    if (!configuration.chargeReady) {
      return noStoreJson(
        {
          error: "Backup Stripe credentials are incomplete or invalid.",
          blockingReasons: configuration.chargeErrors,
        },
        { status: 409 }
      )
    }

    try {
      await verifyStripeProcessorCanCharge(STRIPE_PROCESSOR_BACKUP, configuration.accountId)
    } catch (error) {
      return noStoreJson(
        {
          error:
            error instanceof Error
              ? error.message
              : "Unable to verify the backup Stripe account.",
        },
        { status: 409 }
      )
    }
  }

  const providerInspection = enabled
    ? null
    : await inspectProviderManagedBackupPlans(studio.id)
  if (
    providerInspection &&
    (providerInspection.livePlans > 0 || providerInspection.unverifiablePlans > 0)
  ) {
    return noStoreJson(
      {
        error:
          providerInspection.livePlans > 0
            ? "Backup Stripe cannot be disabled while provider-managed backup billing is still live. Cancel those subscriptions in the backup account first, then retry."
            : "Backup Stripe cannot be disabled because provider-managed backup billing could not be verified safely.",
        providerManagedBackupPlans: providerInspection.inspectedPlans,
        liveProviderManagedBackupPlans: providerInspection.livePlans,
        unverifiableProviderManagedBackupPlans: providerInspection.unverifiablePlans,
      },
      { status: 409 }
    )
  }

  const verifiedTerminalPlanFingerprints = new Set(
    (providerInspection?.terminalPlans || []).map(providerPlanFingerprint)
  )

  const transition = await db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "Studio" WHERE id = ${studio.id} FOR UPDATE`
    )

    if (!enabled) {
      const providerManagedBackupPlans = await tx.$queryRaw<
        Array<{
          id: string
          stripeSubscriptionId: string
          stripeConnectedAccountId: string | null
        }>
      >(
        Prisma.sql`
          SELECT id, "stripeSubscriptionId", "stripeConnectedAccountId"
          FROM "ClientBookingPlan"
          WHERE "studioId" = ${studio.id}
            AND "stripeProcessor" = ${STRIPE_PROCESSOR_BACKUP}
            AND kind IN ('PACK', 'MEMBERSHIP')
            AND "stripeSubscriptionId" IS NOT NULL
          ORDER BY id
          FOR UPDATE
        `
      )
      const unsafeProviderManagedPlans = providerManagedBackupPlans.filter(
        (plan) =>
          !verifiedTerminalPlanFingerprints.has(
            providerPlanFingerprint({
              id: plan.id,
              stripeSubscriptionId: plan.stripeSubscriptionId,
              stripeConnectedAccountId: plan.stripeConnectedAccountId,
            })
          )
      )
      if (unsafeProviderManagedPlans.length > 0) {
        return {
          kind: "PROVIDER_BILLING_BLOCKED" as const,
          providerManagedBackupPlans: unsafeProviderManagedPlans.length,
        }
      }
    }

    const updatedStudio = await tx.studio.update({
      where: { id: studio.id },
      data: { backupStripeEnabled: enabled },
      select: {
        id: true,
        name: true,
        subdomain: true,
        backupStripeEnabled: true,
      },
    })

    if (enabled) {
      return { kind: "UPDATED" as const, updatedStudio, retiredBackupPlans: 0 }
    }

    // BACKUP is an emergency one-period rail. Stop every future backup charge,
    // but do not cancel the paid entitlement or its remaining credits. An
    // active membership becomes ending at its existing interval boundary;
    // failed/manual-review plans retain their exact state for reconciliation.
    const endingMemberships = await tx.clientBookingPlan.updateMany({
      where: {
        studioId: studio.id,
        stripeProcessor: STRIPE_PROCESSOR_BACKUP,
        kind: "MEMBERSHIP",
        status: "active",
      },
      data: {
        status: "ending",
        autoRenew: false,
        nextChargeAt: null,
        billingFailureMessage:
          "Temporary backup Stripe routing ended; renew on the studio's permanent processor before this paid period ends.",
      },
    })
    const otherBackupPlans = await tx.clientBookingPlan.updateMany({
      where: {
        studioId: studio.id,
        stripeProcessor: STRIPE_PROCESSOR_BACKUP,
        kind: { in: ["PACK", "MEMBERSHIP"] },
        NOT: { kind: "MEMBERSHIP", status: "active" },
        OR: [{ autoRenew: true }, { nextChargeAt: { not: null } }],
      },
      data: {
        autoRenew: false,
        nextChargeAt: null,
        billingFailureMessage:
          "Temporary backup Stripe routing ended; automatic backup rebilling was retired without changing paid credits.",
      },
    })
    return {
      kind: "UPDATED" as const,
      updatedStudio,
      retiredBackupPlans:
        endingMemberships.count + otherBackupPlans.count,
    }
  })

  if (transition.kind === "PROVIDER_BILLING_BLOCKED") {
    return noStoreJson(
      {
        error:
          "Backup Stripe cannot be disabled safely because a backup plan still has provider-managed billing attached. Cancel that provider subscription first, then retry.",
        providerManagedBackupPlans: transition.providerManagedBackupPlans,
      },
      { status: 409 }
    )
  }

  const { updatedStudio, retiredBackupPlans } = transition

  console.info("[HQ_BACKUP_STRIPE] Studio routing changed", {
    studioId: updatedStudio.id,
    subdomain: updatedStudio.subdomain,
    enabled,
    retiredBackupPlans,
    actorUserId: session.user.id,
  })

  const verification = enabled
    ? { accountVerified: true, accountVerificationError: null }
    : await verifyConfiguredBackupAccount()
  const walletVerification = await verifyConfiguredWalletDomains(
    request.nextUrl.origin
  )
  return noStoreJson({
    ...buildControlStatus(updatedStudio, verification, walletVerification),
    retiredBackupPlans,
  })
}
