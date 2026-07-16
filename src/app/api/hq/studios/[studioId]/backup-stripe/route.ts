import { NextRequest, NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import {
  getBackupStripeConfiguration,
  isBackupStripeMasterEnabled,
  STRIPE_PROCESSOR_BACKUP,
  verifyStripeProcessorCanCharge,
} from "@/lib/stripe-payment-processor"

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

function buildControlStatus(studio: BackupStripeStudio, verification: AccountVerification) {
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
  _request: NextRequest,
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
  return noStoreJson(buildControlStatus(studio, verification))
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

  const transition = await db.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "Studio" WHERE id = ${studio.id} FOR UPDATE`
    )

    if (!enabled) {
      const providerManagedBackupPlans = await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`
          SELECT id
          FROM "ClientBookingPlan"
          WHERE "studioId" = ${studio.id}
            AND "stripeProcessor" = ${STRIPE_PROCESSOR_BACKUP}
            AND kind IN ('PACK', 'MEMBERSHIP')
            AND "stripeSubscriptionId" IS NOT NULL
          ORDER BY id
          FOR UPDATE
        `
      )
      if (providerManagedBackupPlans.length > 0) {
        return {
          kind: "PROVIDER_BILLING_BLOCKED" as const,
          providerManagedBackupPlans: providerManagedBackupPlans.length,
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

    // BACKUP is an emergency one-time charge rail. Retire only its plans when
    // routing returns to PRIMARY so a later outage cannot wake an old backup
    // payment method and double-charge the client.
    const retired = await tx.clientBookingPlan.updateMany({
      where: {
        studioId: studio.id,
        stripeProcessor: STRIPE_PROCESSOR_BACKUP,
        kind: { in: ["PACK", "MEMBERSHIP"] },
        OR: [
          { autoRenew: true },
          { nextChargeAt: { not: null } },
          { status: { in: ["active", "pending_payment", "ending", "billing"] } },
        ],
      },
      data: {
        status: "cancelled",
        autoRenew: false,
        nextChargeAt: null,
        cancelledAt: new Date(),
        billingFailureMessage:
          "Temporary backup Stripe routing ended; automatic backup rebilling was retired.",
      },
    })
    return {
      kind: "UPDATED" as const,
      updatedStudio,
      retiredBackupPlans: retired.count,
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
  return noStoreJson({
    ...buildControlStatus(updatedStudio, verification),
    retiredBackupPlans,
  })
}
