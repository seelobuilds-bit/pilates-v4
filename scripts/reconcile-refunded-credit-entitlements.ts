import { createHash } from "node:crypto";
import { loadLocalEnv } from "./lib/load-local-env";

loadLocalEnv();

const TERMINAL_PROVIDER_CANCELLATION_STATUSES = new Set([
  "CANCELLED",
  "ALREADY_CANCELLED",
]);

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonRecord)
    : null;
}

function argumentValue(name: string) {
  const prefix = `--${name}=`;
  return (
    process.argv
      .find((argument) => argument.startsWith(prefix))
      ?.slice(prefix.length) || null
  );
}

function positiveIntegerArgument(name: string) {
  const raw = argumentValue(name);
  if (!raw) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function readFullRefundMarker(metadata: unknown) {
  return asRecord(asRecord(metadata)?.fullRefundEntitlementRevoked);
}

function providerCancellationState(marker: JsonRecord | null) {
  const cancellation = asRecord(marker?.providerSubscriptionCancellation);
  if (!cancellation) return null;
  return {
    status:
      typeof cancellation.status === "string" ? cancellation.status : null,
    attemptId:
      typeof cancellation.attemptId === "string" ? cancellation.attemptId : null,
    attemptCount:
      typeof cancellation.attemptCount === "number"
        ? cancellation.attemptCount
        : null,
    lastAttemptAt:
      typeof cancellation.lastAttemptAt === "string"
        ? cancellation.lastAttemptAt
        : null,
  };
}

function reservationKey(planId: string, bookingId: string) {
  return JSON.stringify([planId, bookingId]);
}

function exactScopeFingerprint(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

async function main() {
  const apply = process.argv.includes("--apply");
  const verbose = process.argv.includes("--verbose");
  const studioSubdomain = argumentValue("studio");
  const confirmedPaymentCount = positiveIntegerArgument("confirm-payments");
  const confirmedFingerprint =
    argumentValue("confirm-fingerprint")?.toLowerCase() || null;

  if (apply && !studioSubdomain) {
    throw new Error(
      "Refusing to apply without an exact --studio=<subdomain> scope",
    );
  }
  if (apply && confirmedPaymentCount === null) {
    throw new Error(
      "Refusing to apply without --confirm-payments=<exact dry-run count>",
    );
  }
  if (apply && !confirmedFingerprint?.match(/^[a-f0-9]{64}$/)) {
    throw new Error(
      "Refusing to apply without --confirm-fingerprint=<exact dry-run fingerprint>",
    );
  }

  const [
    { db },
    { reconcileFullyRefundedPaymentCreditEntitlements },
    { finalizeFullyRefundedMembershipLifecycleForPayment },
  ] = await Promise.all([
    import("../src/lib/db"),
    import("../src/lib/payment-refund-service"),
    import("../src/lib/refunded-membership-reservation-cleanup"),
  ]);

  try {
    const payments = await db.payment.findMany({
      where: {
        status: "REFUNDED",
        ...(studioSubdomain ? { studio: { subdomain: studioSubdomain } } : {}),
        creditGrants: { some: {} },
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        studioId: true,
        clientId: true,
        status: true,
        createdAt: true,
        studio: { select: { subdomain: true } },
        creditGrants: {
          orderBy: { id: "asc" },
          select: {
            id: true,
            studioId: true,
            clientId: true,
            kind: true,
            status: true,
            remainingCredits: true,
            startsAt: true,
            clientBookingPlanId: true,
            clientBookingPlan: {
              select: {
                id: true,
                studioId: true,
                clientId: true,
                kind: true,
                status: true,
                autoRenew: true,
                nextChargeAt: true,
                stripeSubscriptionId: true,
                stripeProcessor: true,
                stripeConnectedAccountId: true,
                metadata: true,
                creditGrants: {
                  orderBy: { id: "asc" },
                  select: {
                    id: true,
                    studioId: true,
                    paymentId: true,
                    kind: true,
                    status: true,
                    startsAt: true,
                    payment: { select: { status: true } },
                  },
                },
              },
            },
          },
        },
      },
    });

    const paymentAssessments = payments.map((payment) => {
      const scopeMismatches: string[] = [];
      const linkedPlans = new Map<
        string,
        {
          plan: NonNullable<
            (typeof payment.creditGrants)[number]["clientBookingPlan"]
          >;
          refundedCycleStart: Date;
        }
      >();
      let grantsRequiringTransition = 0;
      let exposedCredits = 0;

      for (const grant of payment.creditGrants) {
        if (
          grant.studioId !== payment.studioId ||
          grant.clientId !== payment.clientId
        ) {
          scopeMismatches.push(`grant:${grant.id}`);
        }
        if (
          grant.clientBookingPlan &&
          (grant.clientBookingPlan.studioId !== payment.studioId ||
            grant.clientBookingPlan.clientId !== payment.clientId)
        ) {
          scopeMismatches.push(`plan:${grant.clientBookingPlan.id}`);
        }
        if (
          grant.clientBookingPlan &&
          (grant.kind === "MEMBERSHIP" || grant.kind === "PACK") &&
          grant.clientBookingPlan.kind !== grant.kind
        ) {
          scopeMismatches.push(`plan-kind:${grant.clientBookingPlan.id}`);
        }

        if (grant.status === "ACTIVE") {
          exposedCredits += Math.max(0, grant.remainingCredits);
        }
        if (
          grant.status !== "VOID" &&
          (grant.status !== "REFUNDED" || grant.remainingCredits !== 0)
        ) {
          grantsRequiringTransition += 1;
        }

        if (
          grant.clientBookingPlan &&
          (grant.kind === "MEMBERSHIP" || grant.kind === "PACK")
        ) {
          const current = linkedPlans.get(grant.clientBookingPlan.id);
          if (!current || grant.startsAt > current.refundedCycleStart) {
            linkedPlans.set(grant.clientBookingPlan.id, {
              plan: grant.clientBookingPlan,
              refundedCycleStart: grant.startsAt,
            });
          }
        }
      }

      const planAssessments = Array.from(linkedPlans.values())
        .map(({ plan, refundedCycleStart }) => {
          const expectedGrantKind =
            plan.kind === "MEMBERSHIP"
              ? "MEMBERSHIP"
              : plan.kind === "PACK"
                ? "PACK"
                : null;
          const replacementGrants = expectedGrantKind
            ? plan.creditGrants.filter(
                (grant) =>
                  grant.studioId === payment.studioId &&
                  grant.paymentId !== payment.id &&
                  grant.kind === expectedGrantKind &&
                  grant.status !== "REFUNDED" &&
                  grant.status !== "VOID" &&
                  grant.startsAt >= refundedCycleStart &&
                  (grant.payment?.status === "SUCCEEDED" ||
                    grant.payment?.status === "PARTIALLY_REFUNDED"),
              )
            : [];
          const hasPaidReplacement = replacementGrants.length > 0;
          // The plan carries one durable provider-cleanup marker even when
          // several refunded payments funded it. Every payment still owns its
          // grant/reservation reconciliation, but only the marker's refunded
          // payment may retry cancellation of the pinned Stripe subscription.
          const marker = readFullRefundMarker(plan.metadata);
          const markerOwnerPaymentId =
            typeof marker?.paymentId === "string" && marker.paymentId.trim()
              ? marker.paymentId
              : null;
          const markerOwnerGrant =
            markerOwnerPaymentId && expectedGrantKind
              ? plan.creditGrants.find(
                  (grant) =>
                    grant.paymentId === markerOwnerPaymentId &&
                    grant.kind === expectedGrantKind &&
                    grant.payment?.status === "REFUNDED",
                )
              : null;
          const markerOwnedByPayment = markerOwnerPaymentId === payment.id;
          const markerMatchesProviderIdentity = Boolean(
            marker &&
            markerOwnerGrant &&
            marker.stripeSubscriptionId === plan.stripeSubscriptionId &&
            marker.stripeProcessor === plan.stripeProcessor &&
            marker.stripeAccountScopeId === plan.stripeConnectedAccountId,
          );
          const providerIdentityInvalid = Boolean(
            !hasPaidReplacement &&
              plan.stripeSubscriptionId &&
              (!plan.stripeSubscriptionId.startsWith("sub_") ||
                (plan.stripeProcessor !== "PRIMARY" &&
                  plan.stripeProcessor !== "BACKUP") ||
                !plan.stripeConnectedAccountId),
          );
          const providerScopeMismatch = Boolean(
            !hasPaidReplacement &&
              ((marker && !markerMatchesProviderIdentity) ||
                providerIdentityInvalid),
          );
          const planStopped =
            plan.status === "cancelled" &&
            plan.autoRenew === false &&
            plan.nextChargeAt === null;
          const correctlyStoppedAndMarked =
            planStopped && markerMatchesProviderIdentity;
          const planNeedsStop = Boolean(
            expectedGrantKind &&
            !hasPaidReplacement &&
            !correctlyStoppedAndMarked,
          );
          const cancellationState = providerCancellationState(marker);
          const cancellationStatus = cancellationState?.status || null;
          const providerCleanupPending = Boolean(
            !hasPaidReplacement &&
            planStopped &&
            marker &&
            markerMatchesProviderIdentity &&
            markerOwnedByPayment &&
            plan.stripeSubscriptionId &&
            !TERMINAL_PROVIDER_CANCELLATION_STATUSES.has(
              cancellationStatus || "",
            ),
          );
          const futureCleanupCandidate = Boolean(
            expectedGrantKind === "MEMBERSHIP" &&
            !hasPaidReplacement &&
            (planNeedsStop || (planStopped && marker)),
          );

          return {
            plan,
            refundedCycleStart,
            replacementGrants,
            marker,
            markerOwnerPaymentId,
            markerOwnedByPayment,
            markerMatchesProviderIdentity,
            cancellationState,
            cancellationStatus,
            providerScopeMismatch,
            planNeedsStop,
            providerCleanupPending,
            futureCleanupCandidate,
          };
        })
        .sort((left, right) => left.plan.id.localeCompare(right.plan.id));

      return {
        payment,
        scopeMismatches,
        exposedCredits,
        grantsRequiringTransition,
        planAssessments,
      };
    });

    const candidatePlanById = new Map<
      string,
      { studioId: string; clientId: string }
    >();
    for (const assessment of paymentAssessments) {
      for (const planAssessment of assessment.planAssessments) {
        if (!planAssessment.futureCleanupCandidate) continue;
        candidatePlanById.set(planAssessment.plan.id, {
          studioId: planAssessment.plan.studioId,
          clientId: planAssessment.plan.clientId,
        });
      }
    }
    const candidatePlanIds = Array.from(candidatePlanById.keys()).sort();
    const cleanupStartedAt = new Date();
    const futureReservationRows = candidatePlanIds.length
      ? await db.clientCreditLedger.findMany({
          where: {
            clientBookingPlanId: { in: candidatePlanIds },
            reason: "membership_future_booking",
            bookingId: { not: null },
            booking: {
              status: { in: ["PENDING", "CONFIRMED"] },
              classSession: { startTime: { gte: cleanupStartedAt } },
            },
          },
          select: {
            studioId: true,
            clientId: true,
            clientBookingPlanId: true,
            bookingId: true,
            booking: { select: { studioId: true, clientId: true } },
          },
        })
      : [];
    const scopedFutureReservationRows = futureReservationRows.filter((row) => {
      if (!row.clientBookingPlanId || !row.bookingId || !row.booking)
        return false;
      const planScope = candidatePlanById.get(row.clientBookingPlanId);
      return Boolean(
        planScope &&
        row.studioId === planScope.studioId &&
        row.clientId === planScope.clientId &&
        row.booking.studioId === planScope.studioId &&
        row.booking.clientId === planScope.clientId,
      );
    });
    const futureReservationKeys = scopedFutureReservationRows.map((row) =>
      reservationKey(row.clientBookingPlanId!, row.bookingId!),
    );
    const settledFutureReservationRows = futureReservationKeys.length
      ? await db.clientCreditLedger.findMany({
          where: {
            clientBookingPlanId: { in: candidatePlanIds },
            bookingId: {
              in: Array.from(
                new Set(
                  scopedFutureReservationRows
                    .map((row) => row.bookingId)
                    .filter((bookingId): bookingId is string =>
                      Boolean(bookingId),
                    ),
                ),
              ),
            },
            reason: "membership_future_booking_settled",
            delta: { lt: 0 },
          },
          select: {
            studioId: true,
            clientId: true,
            clientBookingPlanId: true,
            bookingId: true,
          },
        })
      : [];
    const settledFutureReservationKeys = new Set(
      settledFutureReservationRows.flatMap((row) => {
        if (!row.clientBookingPlanId || !row.bookingId) return [];
        const planScope = candidatePlanById.get(row.clientBookingPlanId);
        if (
          !planScope ||
          row.studioId !== planScope.studioId ||
          row.clientId !== planScope.clientId
        ) {
          return [];
        }
        return [reservationKey(row.clientBookingPlanId, row.bookingId)];
      }),
    );
    const unpaidFutureBookingIdsByPlan = new Map<string, Set<string>>();
    for (const row of scopedFutureReservationRows) {
      const planId = row.clientBookingPlanId!;
      const bookingId = row.bookingId!;
      if (settledFutureReservationKeys.has(reservationKey(planId, bookingId)))
        continue;
      const bookingIds =
        unpaidFutureBookingIdsByPlan.get(planId) || new Set<string>();
      bookingIds.add(bookingId);
      unpaidFutureBookingIdsByPlan.set(planId, bookingIds);
    }

    const fullyAssessedPayments = paymentAssessments.map((assessment) => {
      const unpaidFutureReservations = assessment.planAssessments
        .flatMap((planAssessment) =>
          Array.from(
            unpaidFutureBookingIdsByPlan.get(planAssessment.plan.id) || [],
          )
            .sort()
            .map((bookingId) => ({
              planId: planAssessment.plan.id,
              bookingId,
            })),
        )
        .sort(
          (left, right) =>
            left.planId.localeCompare(right.planId) ||
            left.bookingId.localeCompare(right.bookingId),
        );
      const plansRequiringStop = assessment.planAssessments.filter(
        (planAssessment) => planAssessment.planNeedsStop,
      );
      const providerCleanupsPending = assessment.planAssessments.filter(
        (planAssessment) => planAssessment.providerCleanupPending,
      );
      const needsEntitlementReconciliation =
        assessment.grantsRequiringTransition > 0 ||
        plansRequiringStop.length > 0;
      const needsPostCommitCleanup =
        providerCleanupsPending.length > 0 ||
        unpaidFutureReservations.length > 0;

      return {
        ...assessment,
        plansRequiringStop,
        providerCleanupsPending,
        unpaidFutureReservations,
        needsEntitlementReconciliation,
        needsPostCommitCleanup,
      };
    });
    const affectedAssessments = fullyAssessedPayments.filter(
      (assessment) =>
        assessment.needsEntitlementReconciliation ||
        assessment.needsPostCommitCleanup,
    );
    const affectedPayments = affectedAssessments.map(
      (assessment) => assessment.payment,
    );
    const scopeMismatches = affectedAssessments.flatMap((assessment) =>
      assessment.scopeMismatches.map((relation) => ({
        paymentId: assessment.payment.id,
        relation,
      })),
    );
    const providerScopeMismatches = affectedAssessments.flatMap((assessment) =>
      assessment.planAssessments.flatMap((planAssessment) =>
        planAssessment.providerScopeMismatch
          ? [
              {
                paymentId: assessment.payment.id,
                planId: planAssessment.plan.id,
              },
            ]
          : [],
      ),
    );

    const fingerprintState = affectedAssessments.map((assessment) => ({
      paymentId: assessment.payment.id,
      studioId: assessment.payment.studioId,
      clientId: assessment.payment.clientId,
      paymentStatus: assessment.payment.status,
      grants: assessment.payment.creditGrants.map((grant) => ({
        id: grant.id,
        studioId: grant.studioId,
        clientId: grant.clientId,
        kind: grant.kind,
        status: grant.status,
        remainingCredits: grant.remainingCredits,
        startsAt: grant.startsAt.toISOString(),
        clientBookingPlanId: grant.clientBookingPlanId,
      })),
      plans: assessment.planAssessments.map((planAssessment) => ({
        id: planAssessment.plan.id,
        studioId: planAssessment.plan.studioId,
        clientId: planAssessment.plan.clientId,
        kind: planAssessment.plan.kind,
        status: planAssessment.plan.status,
        autoRenew: planAssessment.plan.autoRenew,
        nextChargeAt: planAssessment.plan.nextChargeAt?.toISOString() || null,
        stripeSubscriptionId: planAssessment.plan.stripeSubscriptionId,
        stripeProcessor: planAssessment.plan.stripeProcessor,
        stripeAccountScopeId: planAssessment.plan.stripeConnectedAccountId,
        refundedCycleStart: planAssessment.refundedCycleStart.toISOString(),
        marker: planAssessment.marker
          ? {
              paymentId: planAssessment.marker.paymentId,
              ownerPaymentId: planAssessment.markerOwnerPaymentId,
              ownedByAssessedPayment: planAssessment.markerOwnedByPayment,
              matchesProviderIdentity:
                planAssessment.markerMatchesProviderIdentity,
              stripeSubscriptionId: planAssessment.marker.stripeSubscriptionId,
              stripeProcessor: planAssessment.marker.stripeProcessor,
              stripeAccountScopeId: planAssessment.marker.stripeAccountScopeId,
              providerCancellation: planAssessment.cancellationState,
            }
          : null,
        replacementGrants: planAssessment.replacementGrants.map((grant) => ({
          id: grant.id,
          paymentId: grant.paymentId,
          kind: grant.kind,
          status: grant.status,
          startsAt: grant.startsAt.toISOString(),
          paymentStatus: grant.payment?.status || null,
        })),
        planNeedsStop: planAssessment.planNeedsStop,
        providerCleanupPending: planAssessment.providerCleanupPending,
        providerScopeMismatch: planAssessment.providerScopeMismatch,
      })),
      unpaidFutureReservations: assessment.unpaidFutureReservations,
    }));
    const fingerprint = exactScopeFingerprint(fingerprintState);
    const exposedCredits = affectedAssessments.reduce(
      (sum, assessment) => sum + assessment.exposedCredits,
      0,
    );
    const activePlanIds = new Set(
      affectedAssessments.flatMap((assessment) =>
        assessment.plansRequiringStop.map(
          (planAssessment) => planAssessment.plan.id,
        ),
      ),
    );
    const providerSubscriptionIds = new Set(
      affectedAssessments.flatMap((assessment) =>
        assessment.planAssessments.flatMap((planAssessment) => {
          if (
            !planAssessment.plan.stripeSubscriptionId ||
            (!planAssessment.planNeedsStop &&
              !planAssessment.providerCleanupPending)
          ) {
            return [];
          }
          return [planAssessment.plan.stripeSubscriptionId];
        }),
      ),
    );
    const unpaidFutureReservationsToCancel = new Set(
      affectedAssessments.flatMap((assessment) =>
        assessment.unpaidFutureReservations.map(
          (reservation) => reservation.bookingId,
        ),
      ),
    ).size;

    const summary = {
      mode: apply ? "apply" : "dry-run",
      studio: studioSubdomain || "all",
      affectedPayments: affectedPayments.length,
      fingerprint,
      exposedCredits,
      activeLinkedPlans: activePlanIds.size,
      providerSubscriptionsRequiringCancellation: providerSubscriptionIds.size,
      unresolvedProviderCleanups: affectedAssessments.reduce(
        (sum, assessment) => sum + assessment.providerCleanupsPending.length,
        0,
      ),
      unpaidFutureReservationsToCancel,
      retryOnlyPayments: affectedAssessments.filter(
        (assessment) =>
          !assessment.needsEntitlementReconciliation &&
          assessment.needsPostCommitCleanup,
      ).length,
      unsafeScopeMismatches: scopeMismatches.length,
      unsafeProviderScopeMismatches: providerScopeMismatches.length,
      ...(verbose
        ? {
            payments: affectedAssessments.map((assessment) => ({
              id: assessment.payment.id,
              studio: assessment.payment.studio.subdomain,
              createdAt: assessment.payment.createdAt.toISOString(),
              exposedCredits: assessment.exposedCredits,
              grantsRequiringTransition: assessment.grantsRequiringTransition,
              linkedPlanIds: assessment.planAssessments.map(
                (planAssessment) => planAssessment.plan.id,
              ),
              planIdsRequiringStop: assessment.plansRequiringStop.map(
                (planAssessment) => planAssessment.plan.id,
              ),
              providerPlanIdsPending: assessment.providerCleanupsPending.map(
                (planAssessment) => planAssessment.plan.id,
              ),
              unpaidFutureBookingIds: assessment.unpaidFutureReservations.map(
                (reservation) => reservation.bookingId,
              ),
              scopeMismatches: assessment.scopeMismatches,
            })),
          }
        : {}),
    };

    console.log(JSON.stringify(summary, null, 2));
    if (!apply) return;

    if (scopeMismatches.length > 0) {
      throw new Error(
        `Refusing to apply: ${scopeMismatches.length} cross-studio/client/plan-kind relation mismatch${scopeMismatches.length === 1 ? "" : "es"} require manual review`,
      );
    }
    if (providerScopeMismatches.length > 0) {
      throw new Error(
        `Refusing to apply: ${providerScopeMismatches.length} refunded provider identity mismatch${providerScopeMismatches.length === 1 ? "" : "es"} require manual review`,
      );
    }
    if (confirmedPaymentCount !== affectedPayments.length) {
      throw new Error(
        `Refusing to apply: --confirm-payments=${confirmedPaymentCount} does not match current affected count ${affectedPayments.length}`,
      );
    }
    if (confirmedFingerprint !== fingerprint) {
      throw new Error(
        `Refusing to apply: --confirm-fingerprint does not match current exact scope ${fingerprint}`,
      );
    }

    let reconciledPayments = 0;
    let ignoredPayments = 0;
    let postCommitOnlyPayments = 0;
    let revokedCredits = 0;
    let revokedGrants = 0;
    for (const assessment of affectedAssessments) {
      const payment = assessment.payment;
      if (!assessment.needsEntitlementReconciliation) {
        await finalizeFullyRefundedMembershipLifecycleForPayment(payment.id);
        postCommitOnlyPayments += 1;
        continue;
      }

      const result = await reconcileFullyRefundedPaymentCreditEntitlements(payment.id);
      if (result.ignored) {
        ignoredPayments += 1;
      } else {
        reconciledPayments += 1;
        revokedCredits += result.revokedCredits;
        revokedGrants += result.revokedGrants;
      }
    }

    console.log(
      JSON.stringify(
        {
          mode: "applied",
          studio: studioSubdomain,
          approvedFingerprint: fingerprint,
          reconciledPayments,
          ignoredPayments,
          postCommitOnlyPayments,
          revokedCredits,
          transitionedGrants: revokedGrants,
        },
        null,
        2,
      ),
    );
  } finally {
    await db.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
