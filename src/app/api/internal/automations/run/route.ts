import { NextRequest, NextResponse } from "next/server"
import { processDueAutomationJobs } from "@/lib/automation-jobs"
import { hasAutomationWorkerAccess } from "@/lib/automation-worker-auth"
import { closeLapsedMembershipPlans } from "@/lib/membership-lapse-closure"
import { processPendingRenewalSetupRepairs } from "@/lib/payments/provider-renewal-setup-repair"
import {
  internalRebillingSafetyConfig,
  processDueClientMembershipRebilling,
} from "@/lib/client-booking-plans"
import { processDueProviderNeutralMembershipRebilling } from "@/lib/payments/provider-recurring-billing-service"
import { processStaleProviderNeutralPackRefillRecovery } from "@/lib/payments/provider-pack-recurring-billing-service"
import { processDueProviderNeutralVaultRebilling } from "@/lib/payments/provider-vault-recurring-billing-service"
import { collectSubscriptionBillingBacklog } from "@/lib/payments/subscription-billing-backlog-repository"
import { allocateRecurringBillingProviderCallBudget } from "@/lib/payments/recurring-billing-provider-call-budget"
import { withRecurringBillingRunLease } from "@/lib/payments/recurring-billing-run-lease"
import { providerPaymentInfrastructureEnabled } from "@/lib/payments/provider-infrastructure-rollout"
import {
  inspectProviderSetupAuthorityRecoveryBacklog,
  processDueProviderSetupAuthorityRecovery,
} from "@/lib/payments/provider-setup-authority-recovery-worker"
import { processAutomaticPaymentReceipts } from "@/lib/payment-receipts/automatic-receipts"
import { processBackupMembershipCardInvites } from "@/lib/memberships/backup-membership-card-invites"

// Receipt emails for studios with "Email a receipt after every payment" on.
// Local only (it reads payments and sends email), so it runs whatever the
// payment-provider rollout state, and a failure never stops the other work.
function runAutomaticPaymentReceipts(ranAt: Date) {
  return processAutomaticPaymentReceipts({ now: ranAt }).catch((error) => {
    console.error("Automatic payment receipts failed:", error)
    return null
  })
}

// "Add your card" emails for memberships that were paid once on the backup
// account and are now due (studios with the switch on). Local plus email only,
// and a failure never stops the other work.
function runBackupMembershipCardInvites(ranAt: Date) {
  return processBackupMembershipCardInvites({ now: ranAt }).catch((error) => {
    console.error("Backup membership card invites failed:", error)
    return null
  })
}

export async function POST(request: NextRequest) {
  const auth = hasAutomationWorkerAccess(request)
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status })
  }

  try {
    const body = await request.json().catch(() => null)
    const limit = Math.min(500, Math.max(1, Number(body?.limit || 100)))
    const ranAt = new Date()
    const requestedMembershipPlanId =
      typeof body?.membershipPlanId === "string"
        ? body.membershipPlanId.trim()
        : ""
    const requestedSetupOperationId =
      typeof body?.setupOperationId === "string"
        ? body.setupOperationId.trim()
        : ""
    if (
      (body?.setupOperationId !== undefined && !/^[a-z0-9]{10,64}$/.test(requestedSetupOperationId)) ||
      (requestedSetupOperationId && requestedMembershipPlanId)
    ) {
      return NextResponse.json(
        { error: "Choose one valid setupOperationId or membershipPlanId" },
        { status: 400 }
      )
    }
    if (
      body?.membershipPlanId !== undefined &&
      !/^[a-z0-9]{10,64}$/.test(requestedMembershipPlanId)
    ) {
      return NextResponse.json(
        { error: "membershipPlanId is invalid" },
        { status: 400 }
      )
    }
    if (!providerPaymentInfrastructureEnabled()) {
      if (body?.setupOperationId || body?.membershipPlanId) {
        return NextResponse.json(
          { error: "Payment provider infrastructure is disabled" },
          { status: 409 }
        )
      }
      const result = await processDueAutomationJobs(limit)
      const paymentReceipts = await runAutomaticPaymentReceipts(ranAt)
      const backupMembershipCardInvites = await runBackupMembershipCardInvites(ranAt)
      return NextResponse.json({
        ok: true,
        ranAt: ranAt.toISOString(),
        paymentReceipts,
        backupMembershipCardInvites,
        providerPaymentInfrastructure: {
          enabled: false,
          reason: "PAYMENT_PROVIDER_INFRASTRUCTURE_DISABLED",
        },
        subscriptionBillingBacklog: null,
        recurringBillingProviderCallBudget: null,
        membershipRebilling: null,
        providerNeutralMembershipRebilling: null,
        providerNeutralPackRefillRecovery: null,
        providerNeutralVaultRebilling: null,
        providerSetupAuthorityRecovery: null,
        providerSetupAuthorityRecoveryBacklog: null,
        ...result,
      })
    }
    if (requestedSetupOperationId) {
      const recovery = await withRecurringBillingRunLease(() =>
        processDueProviderSetupAuthorityRecovery(1, {
          now: ranAt,
          maxCanonicalReads: 1,
          operationId: requestedSetupOperationId,
        })
      )
      return NextResponse.json({
        ok: true,
        ranAt: ranAt.toISOString(),
        targetedSetupOperationId: requestedSetupOperationId,
        providerSetupAuthorityRecovery: recovery.acquired ? recovery.value : null,
        runLease: recovery.acquired ? { acquired: true } : { acquired: false, reason: recovery.reason },
      })
    }
    if (requestedMembershipPlanId) {
      const targetedRun = await withRecurringBillingRunLease(() =>
        processDueProviderNeutralMembershipRebilling(1, {
          now: ranAt,
          maxProviderCallsPerRun: 1,
          planId: requestedMembershipPlanId,
        })
      )
      return NextResponse.json({
        ok: true,
        ranAt: ranAt.toISOString(),
        targetedMembershipPlanId: requestedMembershipPlanId,
        recurringBillingProviderCallBudget: {
          totalMaximum: 1,
          providerCallsStarted: targetedRun.acquired
            ? targetedRun.value.providerCallsStarted
            : 0,
          runLease: targetedRun.acquired
            ? { acquired: true }
            : { acquired: false, reason: targetedRun.reason },
        },
        membershipRebilling: null,
        providerNeutralMembershipRebilling: targetedRun.acquired
          ? targetedRun.value
          : null,
        providerNeutralPackRefillRecovery: null,
        providerNeutralVaultRebilling: null,
      })
    }
    // Capture visibility before any worker claims a row. This read-only scan is
    // intentionally not restricted by billing enablement or studio allowlists.
    const subscriptionBillingBacklog = await collectSubscriptionBillingBacklog({
      now: ranAt,
    })
    const configuredRebillingSafety = internalRebillingSafetyConfig()
    const recurringBillingProviderCallBudget =
      allocateRecurringBillingProviderCallBudget({
        totalMaximum: configuredRebillingSafety.maxProviderCallsPerRun,
        now: ranAt,
      })
    const workerLimit = Math.min(100, limit)
    const [result, recurringBillingRun] = await Promise.all([
      processDueAutomationJobs(limit),
      withRecurringBillingRunLease(async () => {
        // Repair persisted setup success before any lane can attempt a new
        // charge. This lane is independent of studio rebilling allowlists and
        // the charge budget. Its success path is local-only; its separately
        // bounded provider activity is canonical setup retrieval only.
        const providerSetupAuthorityRecovery =
          await processDueProviderSetupAuthorityRecovery(workerLimit, {
            now: ranAt,
          })
        const providerSetupAuthorityRecoveryBacklog =
          await inspectProviderSetupAuthorityRecoveryBacklog(workerLimit)
        const [
          membershipRebilling,
          providerNeutralMembershipRebilling,
          providerNeutralPackRefillRecovery,
          providerNeutralVaultRebilling,
        ] = await Promise.all([
          processDueClientMembershipRebilling(workerLimit, {
            now: ranAt,
            maxProviderCallsPerRun:
              recurringBillingProviderCallBudget.allocations.LEGACY_MEMBERSHIP,
          }),
          processDueProviderNeutralMembershipRebilling(workerLimit, {
            now: ranAt,
            maxProviderCallsPerRun:
              recurringBillingProviderCallBudget.allocations
                .PROVIDER_NEUTRAL_MEMBERSHIP,
          }),
          processStaleProviderNeutralPackRefillRecovery(workerLimit, {
            now: ranAt,
            maxProviderCallsPerRun:
              recurringBillingProviderCallBudget.allocations
                .PROVIDER_NEUTRAL_PACK,
          }),
          processDueProviderNeutralVaultRebilling(workerLimit, {
            now: ranAt,
            maxProviderCallsPerRun:
              recurringBillingProviderCallBudget.allocations
                .PROVIDER_NEUTRAL_VAULT,
          }),
        ])
        // Retry renewal set-up for purchases whose set-up failed at checkout.
        // Reads the payment provider; never charges.
        const renewalSetupRepair = await processPendingRenewalSetupRepairs(5, {
          now: ranAt,
        }).catch((error) => {
          console.error("Renewal set-up repair failed:", error)
          return null
        })
        // After the renewal lanes have had their turn, close memberships whose
        // access has ended and that nothing can charge any more. Local only.
        const lapsedMembershipClosure = await closeLapsedMembershipPlans(
          workerLimit,
          { now: ranAt }
        ).catch((error) => {
          console.error("Lapsed membership closure failed:", error)
          return null
        })

        return {
          membershipRebilling,
          providerNeutralMembershipRebilling,
          providerNeutralPackRefillRecovery,
          providerNeutralVaultRebilling,
          providerSetupAuthorityRecovery,
          providerSetupAuthorityRecoveryBacklog,
          renewalSetupRepair,
          lapsedMembershipClosure,
        }
      }),
    ])
    const membershipRebilling = recurringBillingRun.acquired
      ? recurringBillingRun.value.membershipRebilling
      : null
    const providerNeutralMembershipRebilling = recurringBillingRun.acquired
      ? recurringBillingRun.value.providerNeutralMembershipRebilling
      : null
    const providerNeutralPackRefillRecovery = recurringBillingRun.acquired
      ? recurringBillingRun.value.providerNeutralPackRefillRecovery
      : null
    const providerNeutralVaultRebilling = recurringBillingRun.acquired
      ? recurringBillingRun.value.providerNeutralVaultRebilling
      : null
    const providerSetupAuthorityRecovery = recurringBillingRun.acquired
      ? recurringBillingRun.value.providerSetupAuthorityRecovery
      : null
    const providerSetupAuthorityRecoveryBacklog = recurringBillingRun.acquired
      ? recurringBillingRun.value.providerSetupAuthorityRecoveryBacklog
      : null
    const lapsedMembershipClosure = recurringBillingRun.acquired
      ? recurringBillingRun.value.lapsedMembershipClosure
      : null
    const renewalSetupRepair = recurringBillingRun.acquired
      ? recurringBillingRun.value.renewalSetupRepair
      : null
    const paymentReceipts = await runAutomaticPaymentReceipts(ranAt)
      const backupMembershipCardInvites = await runBackupMembershipCardInvites(ranAt)
    const providerCallsStarted =
      (membershipRebilling?.providerCallsStarted || 0) +
      (providerNeutralMembershipRebilling?.providerCallsStarted || 0) +
      (providerNeutralPackRefillRecovery?.providerCallsStarted || 0) +
      (providerNeutralVaultRebilling?.providerCallsStarted || 0)
    if (
      providerCallsStarted > recurringBillingProviderCallBudget.totalMaximum
    ) {
      throw new Error(
        "Recurring billing workers exceeded the global provider-call budget"
      )
    }

    return NextResponse.json({
      ok: true,
      ranAt: ranAt.toISOString(),
      subscriptionBillingBacklog,
      recurringBillingProviderCallBudget: {
        ...recurringBillingProviderCallBudget,
        providerCallsStarted,
        runLease: recurringBillingRun.acquired
          ? { acquired: true }
          : { acquired: false, reason: recurringBillingRun.reason },
      },
      membershipRebilling,
      providerNeutralMembershipRebilling,
      providerNeutralPackRefillRecovery,
      providerNeutralVaultRebilling,
      providerSetupAuthorityRecovery,
      providerSetupAuthorityRecoveryBacklog,
      renewalSetupRepair,
      lapsedMembershipClosure,
      paymentReceipts,
      backupMembershipCardInvites,
      ...result,
    })
  } catch (error) {
    console.error("Automation worker failed:", error)
    return NextResponse.json({ error: "Automation worker failed" }, { status: 500 })
  }
}
