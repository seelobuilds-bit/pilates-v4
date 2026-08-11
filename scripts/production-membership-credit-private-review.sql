\set ON_ERROR_STOP on

-- PRIVATE MEMBER-LEVEL REPORT.
--
-- This query contains customer names, email addresses and phone numbers in its
-- result. Always send psql output to an owner-only file outside the repository.
-- Never paste the result into Git, chat, logs, tickets or provider dashboards.
-- The query is read-only, time-bounded and rolls back its snapshot transaction.

BEGIN TRANSACTION READ ONLY;
SET LOCAL statement_timeout = '45s';
SET LOCAL lock_timeout = '2s';
SET LOCAL idle_in_transaction_session_timeout = '45s';

WITH
params AS (
  SELECT timestamptz '2026-07-12 00:00:00+00' AS wait_started_at
),
target_studios AS (
  SELECT
    s.id,
    s.name,
    s.subdomain,
    s."locationScopedCreditsEnabled"
  FROM "Studio" s
  WHERE s.subdomain IN ('reformed', 'riverflow')
),
usable_global AS (
  SELECT
    g."studioId",
    g."clientId",
    sum(g."remainingCredits")::int AS credits
  FROM "ClientCreditGrant" g
  JOIN target_studios ts ON ts.id = g."studioId"
  WHERE g."locationId" IS NULL
    AND g.status = 'ACTIVE'
    AND g."remainingCredits" > 0
    AND g."startsAt" <= now()
    AND (g."expiresAt" IS NULL OR g."expiresAt" > now())
  GROUP BY g."studioId", g."clientId"
),
usable_location AS (
  SELECT
    g."studioId",
    g."clientId",
    g."locationId",
    sum(g."remainingCredits")::int AS credits
  FROM "ClientCreditGrant" g
  JOIN target_studios ts ON ts.id = g."studioId"
  WHERE g."locationId" IS NOT NULL
    AND g.status = 'ACTIVE'
    AND g."remainingCredits" > 0
    AND g."startsAt" <= now()
    AND (g."expiresAt" IS NULL OR g."expiresAt" > now())
  GROUP BY g."studioId", g."clientId", g."locationId"
),
usable_totals AS (
  SELECT "studioId", "clientId", sum(credits)::int AS credits
  FROM (
    SELECT "studioId", "clientId", credits FROM usable_global
    UNION ALL
    SELECT "studioId", "clientId", credits FROM usable_location
  ) u
  GROUP BY "studioId", "clientId"
),
quick_totals AS (
  SELECT
    c."studioId",
    c.id AS "clientId",
    CASE
      WHEN ts."locationScopedCreditsEnabled"
        THEN coalesce(sum(b.credits), 0)::int
      ELSE c.credits
    END AS credits
  FROM "Client" c
  JOIN target_studios ts ON ts.id = c."studioId"
  LEFT JOIN "ClientLocationCreditBalance" b
    ON b."studioId" = c."studioId"
    AND b."clientId" = c.id
  GROUP BY c."studioId", c.id, c.credits, ts."locationScopedCreditsEnabled"
),
global_balance_cases AS (
  SELECT
    c."studioId",
    c.id AS "clientId",
    NULL::text AS "locationId",
    'All studio locations'::text AS location,
    c.credits::int AS "quickBalance",
    coalesce(u.credits, 0)::int AS "detailedBalance"
  FROM "Client" c
  JOIN target_studios ts ON ts.id = c."studioId"
  LEFT JOIN usable_global u
    ON u."studioId" = c."studioId"
    AND u."clientId" = c.id
  WHERE ts."locationScopedCreditsEnabled" = false
),
location_balance_keys AS (
  SELECT b."studioId", b."clientId", b."locationId"
  FROM "ClientLocationCreditBalance" b
  JOIN target_studios ts ON ts.id = b."studioId"
  WHERE ts."locationScopedCreditsEnabled" = true
  UNION
  SELECT u."studioId", u."clientId", u."locationId"
  FROM usable_location u
  JOIN target_studios ts ON ts.id = u."studioId"
  WHERE ts."locationScopedCreditsEnabled" = true
),
location_balance_cases AS (
  SELECT
    k."studioId",
    k."clientId",
    k."locationId",
    coalesce(l.name, 'Unknown location') AS location,
    coalesce(b.credits, 0)::int AS "quickBalance",
    coalesce(u.credits, 0)::int AS "detailedBalance"
  FROM location_balance_keys k
  LEFT JOIN "Location" l ON l.id = k."locationId"
  LEFT JOIN "ClientLocationCreditBalance" b
    ON b."studioId" = k."studioId"
    AND b."clientId" = k."clientId"
    AND b."locationId" = k."locationId"
  LEFT JOIN usable_location u
    ON u."studioId" = k."studioId"
    AND u."clientId" = k."clientId"
    AND u."locationId" = k."locationId"
),
balance_cases AS (
  SELECT * FROM global_balance_cases
  UNION ALL
  SELECT * FROM location_balance_cases
),
balance_agg AS (
  SELECT
    "studioId",
    "clientId",
    count(*) FILTER (WHERE "quickBalance" <> "detailedBalance")::int AS "mismatchCount",
    coalesce(sum(abs("quickBalance" - "detailedBalance")) FILTER (
      WHERE "quickBalance" <> "detailedBalance"
    ), 0)::int AS "absoluteDifference"
  FROM balance_cases
  GROUP BY "studioId", "clientId"
),
credit_agg AS (
  SELECT
    g."studioId",
    g."clientId",
    count(*) FILTER (
      WHERE g.status = 'ACTIVE'
        AND g."remainingCredits" > 0
        AND g."expiresAt" <= now()
    )::int AS "expiredActiveGrants",
    coalesce(sum(g."remainingCredits") FILTER (
      WHERE g.status = 'ACTIVE'
        AND g."remainingCredits" > 0
        AND g."expiresAt" <= now()
    ), 0)::int AS "expiredActiveRemaining",
    count(*) FILTER (
      WHERE g.status = 'ACTIVE'
        AND g."remainingCredits" > 0
        AND p.id IS NOT NULL
        AND p.status::text NOT IN ('SUCCEEDED', 'PARTIALLY_REFUNDED')
    )::int AS "ineligiblePaymentGrants",
    coalesce(sum(g."remainingCredits") FILTER (
      WHERE g.status = 'ACTIVE'
        AND g."remainingCredits" > 0
        AND p.id IS NOT NULL
        AND p.status::text NOT IN ('SUCCEEDED', 'PARTIALLY_REFUNDED')
    ), 0)::int AS "ineligiblePaymentRemaining",
    count(*) FILTER (
      WHERE g.status = 'ACTIVE'
        AND g."remainingCredits" > 0
        AND g."clientBookingPlanId" IS NOT NULL
        AND lower(coalesce(bp.status, 'missing')) NOT IN ('active', 'ending')
    )::int AS "nonCurrentPlanGrants",
    coalesce(sum(g."remainingCredits") FILTER (
      WHERE g.status = 'ACTIVE'
        AND g."remainingCredits" > 0
        AND g."clientBookingPlanId" IS NOT NULL
        AND lower(coalesce(bp.status, 'missing')) NOT IN ('active', 'ending')
    ), 0)::int AS "nonCurrentPlanRemaining",
    count(*) FILTER (
      WHERE g.status = 'ACTIVE'
        AND g."remainingCredits" > 0
        AND (
          g.kind = 'MANUAL'
          OR g.source IN ('studio_manual_credit_adjustment', 'teacher_manual_credit_adjustment')
          OR coalesce(g.metadata->>'manualMembershipTopUp', 'false') = 'true'
        )
    )::int AS "activeManualGrants",
    coalesce(sum(g."remainingCredits") FILTER (
      WHERE g.status = 'ACTIVE'
        AND g."remainingCredits" > 0
        AND (
          g.kind = 'MANUAL'
          OR g.source IN ('studio_manual_credit_adjustment', 'teacher_manual_credit_adjustment')
          OR coalesce(g.metadata->>'manualMembershipTopUp', 'false') = 'true'
        )
    ), 0)::int AS "activeManualRemaining"
  FROM "ClientCreditGrant" g
  JOIN target_studios ts ON ts.id = g."studioId"
  LEFT JOIN "Payment" p ON p.id = g."paymentId"
  LEFT JOIN "ClientBookingPlan" bp ON bp.id = g."clientBookingPlanId"
  GROUP BY g."studioId", g."clientId"
),
manual_agg AS (
  SELECT
    l."studioId",
    l."clientId",
    count(*)::int AS "manualEntries",
    coalesce(sum(l.delta) FILTER (WHERE l.delta > 0), 0)::int AS "manualAdded",
    coalesce(abs(sum(l.delta) FILTER (WHERE l.delta < 0)), 0)::int AS "manualRemoved",
    max(l."createdAt") AS "latestManualChange"
  FROM "ClientCreditLedger" l
  JOIN target_studios ts ON ts.id = l."studioId"
  CROSS JOIN params pa
  WHERE l."createdAt" >= pa.wait_started_at
    AND l.source IN ('studio_manual_credit_adjustment', 'teacher_manual_credit_adjustment')
  GROUP BY l."studioId", l."clientId"
),
membership_agg AS (
  SELECT
    p."studioId",
    p."clientId",
    count(*) FILTER (
      WHERE upper(p.kind) = 'MEMBERSHIP'
        AND lower(p.status) IN ('active', 'ending', 'pending', 'pending_payment', 'authentication_required')
    )::int AS "currentMemberships",
    count(*) FILTER (
      WHERE upper(p.kind) = 'MEMBERSHIP'
        AND p."autoRenew" = true
        AND p."nextChargeAt" IS NOT NULL
        AND p."nextChargeAt" <= now()
        AND lower(p.status) IN ('active', 'pending', 'pending_payment', 'authentication_required')
    )::int AS "overdueMemberships",
    min(p."nextChargeAt") FILTER (
      WHERE upper(p.kind) = 'MEMBERSHIP'
        AND p."autoRenew" = true
        AND lower(p.status) IN ('active', 'ending', 'pending', 'pending_payment', 'authentication_required')
    ) AS "nextMembershipCharge",
    string_agg(DISTINCT p.title, '; ' ORDER BY p.title) FILTER (
      WHERE upper(p.kind) = 'MEMBERSHIP'
        AND lower(p.status) IN ('active', 'ending', 'pending', 'pending_payment', 'authentication_required')
    ) AS "membershipTitles",
    string_agg(DISTINCT upper(p."stripeProcessor"), '; ' ORDER BY upper(p."stripeProcessor")) FILTER (
      WHERE upper(p.kind) = 'MEMBERSHIP'
        AND lower(p.status) IN ('active', 'ending', 'pending', 'pending_payment', 'authentication_required')
    ) AS processors,
    count(*) FILTER (
      WHERE upper(p.kind) = 'MEMBERSHIP'
        AND p."autoRenew" = true
        AND lower(p.status) IN ('active', 'ending', 'pending', 'pending_payment', 'authentication_required')
        AND p."stripePaymentMethodId" IS NULL
    )::int AS "missingLegacyPaymentMethod"
  FROM "ClientBookingPlan" p
  JOIN target_studios ts ON ts.id = p."studioId"
  GROUP BY p."studioId", p."clientId"
),
member_review AS (
  SELECT
    ts.subdomain AS studio,
    c.id AS "clientId",
    concat_ws(' ', nullif(c."firstName", ''), nullif(c."lastName", '')) AS name,
    c.email,
    c.phone,
    c."isActive" AS "accountActive",
    coalesce(ma."currentMemberships", 0) AS "currentMemberships",
    coalesce(ma."overdueMemberships", 0) AS "overdueMemberships",
    ma."membershipTitles",
    ma.processors,
    ma."nextMembershipCharge",
    coalesce(ma."missingLegacyPaymentMethod", 0) AS "missingLegacyPaymentMethod",
    coalesce(qt.credits, 0) AS "quickCredits",
    coalesce(ut.credits, 0) AS "detailedUsableCredits",
    coalesce(ba."mismatchCount", 0) AS "balanceMismatchRows",
    coalesce(ba."absoluteDifference", 0) AS "balanceAbsoluteDifference",
    coalesce(ca."expiredActiveGrants", 0) AS "expiredActiveGrants",
    coalesce(ca."expiredActiveRemaining", 0) AS "expiredActiveRemaining",
    coalesce(ca."ineligiblePaymentGrants", 0) AS "refundedOrIneligiblePaymentGrants",
    coalesce(ca."ineligiblePaymentRemaining", 0) AS "refundedOrIneligiblePaymentRemaining",
    coalesce(ca."nonCurrentPlanGrants", 0) AS "nonCurrentPlanGrants",
    coalesce(ca."nonCurrentPlanRemaining", 0) AS "nonCurrentPlanRemaining",
    coalesce(ca."activeManualGrants", 0) AS "activeManualGrants",
    coalesce(ca."activeManualRemaining", 0) AS "activeManualRemaining",
    coalesce(mn."manualEntries", 0) AS "manualEntriesSinceWait",
    coalesce(mn."manualAdded", 0) AS "manualCreditsAddedSinceWait",
    coalesce(mn."manualRemoved", 0) AS "manualCreditsRemovedSinceWait",
    mn."latestManualChange"
  FROM "Client" c
  JOIN target_studios ts ON ts.id = c."studioId"
  LEFT JOIN membership_agg ma
    ON ma."studioId" = c."studioId" AND ma."clientId" = c.id
  LEFT JOIN quick_totals qt
    ON qt."studioId" = c."studioId" AND qt."clientId" = c.id
  LEFT JOIN usable_totals ut
    ON ut."studioId" = c."studioId" AND ut."clientId" = c.id
  LEFT JOIN balance_agg ba
    ON ba."studioId" = c."studioId" AND ba."clientId" = c.id
  LEFT JOIN credit_agg ca
    ON ca."studioId" = c."studioId" AND ca."clientId" = c.id
  LEFT JOIN manual_agg mn
    ON mn."studioId" = c."studioId" AND mn."clientId" = c.id
  WHERE coalesce(ma."currentMemberships", 0) > 0
    OR coalesce(ma."overdueMemberships", 0) > 0
    OR coalesce(ba."mismatchCount", 0) > 0
    OR coalesce(ca."expiredActiveGrants", 0) > 0
    OR coalesce(ca."ineligiblePaymentGrants", 0) > 0
    OR coalesce(ca."nonCurrentPlanGrants", 0) > 0
    OR coalesce(mn."manualEntries", 0) > 0
    OR (
      c."isActive" = false
      AND (coalesce(ma."currentMemberships", 0) > 0 OR coalesce(ut.credits, 0) > 0)
    )
),
membership_cases AS (
  SELECT
    ts.subdomain AS studio,
    p.id AS "planId",
    c.id AS "clientId",
    concat_ws(' ', nullif(c."firstName", ''), nullif(c."lastName", '')) AS name,
    c.email,
    c.phone,
    c."isActive" AS "accountActive",
    p.title AS membership,
    coalesce(l.name, p."locationName", 'Not assigned') AS location,
    lower(p.status) AS status,
    p."autoRenew",
    upper(p."stripeProcessor") AS processor,
    CASE
      WHEN upper(p."stripeProcessor") = 'BACKUP' THEN 'Temporary backup Stripe'
      ELSE 'Old primary Stripe'
    END AS "currentPaymentHome",
    CASE
      WHEN p."stripePaymentMethodId" IS NULL THEN false
      ELSE true
    END AS "oldSavedMethodRecorded",
    CASE
      WHEN p."stripeCustomerId" IS NULL THEN false
      ELSE true
    END AS "oldCustomerRecorded",
    CASE
      WHEN p."stripeConnectedAccountId" IS NULL THEN false
      ELSE true
    END AS "oldAccountRecorded",
    p."pricePerCycle",
    upper(p.currency) AS currency,
    p."billingInterval",
    p."billingIntervalCount",
    coalesce(p."creditsPerInterval", p."creditsPerRenewal") AS "creditsPerPeriod",
    p."currentIntervalStart",
    p."currentIntervalEnd",
    p."nextChargeAt",
    p."lastBillingAttemptAt",
    p."failedBillingAt",
    p."billingFailureMessage",
    p."lastRenewedAt",
    p."startDate",
    p."endDate",
    p."createdAt",
    count(*) FILTER (
      WHERE lower(p.status) IN ('active', 'ending', 'pending', 'pending_payment', 'authentication_required')
    ) OVER (PARTITION BY p."studioId", p."clientId")::int AS "currentMembershipCountForClient",
    CASE
      WHEN p."autoRenew" = true
        AND p."nextChargeAt" IS NOT NULL
        AND p."nextChargeAt" <= now()
        AND lower(p.status) IN ('active', 'pending', 'pending_payment', 'authentication_required')
      THEN true
      ELSE false
    END AS overdue,
    CASE
      WHEN p."autoRenew" = true
        AND lower(p.status) IN ('active', 'ending', 'pending', 'pending_payment', 'authentication_required')
      THEN true
      ELSE false
    END AS "needsNewProviderAuthorisation",
    CASE
      WHEN c."isActive" = false THEN 'Manual review: inactive customer with current membership'
      WHEN upper(p."stripeProcessor") = 'BACKUP' THEN 'Agree the permanent provider and collect a new card before this backup period ends'
      WHEN lower(p.status) IN ('pending', 'pending_payment', 'authentication_required') THEN 'Contact member; do not charge until they approve and add a new card'
      WHEN p."nextChargeAt" <= now() THEN 'Contact member; agree a future restart date and collect a new card'
      ELSE 'Collect a new card before the next approved billing date'
    END AS "suggestedAction"
  FROM "ClientBookingPlan" p
  JOIN target_studios ts ON ts.id = p."studioId"
  JOIN "Client" c ON c.id = p."clientId"
  LEFT JOIN "Location" l ON l.id = p."locationId"
  WHERE upper(p.kind) = 'MEMBERSHIP'
    AND (
      lower(p.status) IN ('active', 'ending', 'pending', 'pending_payment', 'authentication_required')
      OR (
        p."autoRenew" = true
        AND p."nextChargeAt" IS NOT NULL
        AND p."nextChargeAt" <= now()
      )
    )
),
grant_credit_cases AS (
  SELECT
    CASE
      WHEN g.status = 'ACTIVE' AND g."remainingCredits" > 0 AND g."expiresAt" <= now()
        THEN 'ACTIVE_BUT_EXPIRED'
      WHEN g.status = 'ACTIVE' AND g."remainingCredits" > 0
        AND p.id IS NOT NULL AND p.status::text NOT IN ('SUCCEEDED', 'PARTIALLY_REFUNDED')
        THEN 'REFUNDED_OR_INELIGIBLE_PAYMENT'
      WHEN g.status = 'ACTIVE' AND g."remainingCredits" > 0
        AND g."clientBookingPlanId" IS NOT NULL
        AND lower(coalesce(bp.status, 'missing')) NOT IN ('active', 'ending')
        THEN 'NON_CURRENT_MEMBERSHIP_PLAN'
      WHEN g.status = 'ACTIVE' AND g."remainingCredits" > 0 AND g."startsAt" > now()
        THEN 'ACTIVE_BUT_FUTURE'
      WHEN g."remainingCredits" < 0 OR g."remainingCredits" > g."totalCredits" OR g."totalCredits" < 0
        THEN 'INVALID_CREDIT_AMOUNT'
      WHEN g.status = 'USED' AND g."remainingCredits" > 0
        THEN 'USED_STATUS_WITH_REMAINING'
      WHEN g.status = 'ACTIVE' AND g."remainingCredits" = 0
        THEN 'ACTIVE_STATUS_WITH_ZERO'
    END AS "caseType",
    CASE
      WHEN p.id IS NOT NULL AND p.status::text NOT IN ('SUCCEEDED', 'PARTIALLY_REFUNDED') THEN 'High'
      WHEN g.status = 'ACTIVE' AND g."remainingCredits" > 0 AND g."expiresAt" <= now() THEN 'High'
      ELSE 'Medium'
    END AS priority,
    ts.subdomain AS studio,
    c.id AS "clientId",
    concat_ws(' ', nullif(c."firstName", ''), nullif(c."lastName", '')) AS name,
    c.email,
    coalesce(l.name, 'All studio locations') AS location,
    NULL::int AS "quickBalance",
    NULL::int AS "detailedBalance",
    NULL::int AS difference,
    g.id AS "grantId",
    g.kind::text AS "grantKind",
    g.status::text AS "grantStatus",
    g.title AS "grantTitle",
    g."totalCredits",
    g."remainingCredits",
    g."startsAt",
    g."expiresAt",
    coalesce(g.source, '(none)') AS source,
    p.status::text AS "paymentStatus",
    lower(bp.status) AS "planStatus",
    g."grantedAt" AS "recordedAt",
    CASE
      WHEN g.status = 'ACTIVE' AND g."remainingCredits" > 0 AND g."expiresAt" <= now()
        THEN 'The grant still says active even though its expiry date has passed.'
      WHEN p.id IS NOT NULL AND p.status::text NOT IN ('SUCCEEDED', 'PARTIALLY_REFUNDED')
        THEN 'The grant still has credits but its linked payment is not eligible to fund them.'
      WHEN g."clientBookingPlanId" IS NOT NULL AND lower(coalesce(bp.status, 'missing')) NOT IN ('active', 'ending')
        THEN 'The grant is usable but its linked membership is no longer current.'
      WHEN g."startsAt" > now() THEN 'The grant is active before its start date.'
      WHEN g."remainingCredits" < 0 OR g."remainingCredits" > g."totalCredits" OR g."totalCredits" < 0
        THEN 'The credit amounts are internally inconsistent.'
      WHEN g.status = 'USED' AND g."remainingCredits" > 0 THEN 'The grant is marked used but still has credits.'
      ELSE 'The grant is active with no remaining credits.'
    END AS explanation,
    CASE
      WHEN p.id IS NOT NULL AND p.status::text NOT IN ('SUCCEEDED', 'PARTIALLY_REFUNDED')
        THEN 'Check the refund and any separate goodwill promise before changing the balance.'
      WHEN g."expiresAt" <= now()
        THEN 'Check whether the studio promised an extension while billing was unavailable.'
      WHEN g."clientBookingPlanId" IS NOT NULL AND lower(coalesce(bp.status, 'missing')) NOT IN ('active', 'ending')
        THEN 'Confirm whether the credit was deliberately preserved after the membership changed.'
      ELSE 'Review the ledger and correct only with owner approval.'
    END AS "recommendedAction"
  FROM "ClientCreditGrant" g
  JOIN target_studios ts ON ts.id = g."studioId"
  JOIN "Client" c ON c.id = g."clientId"
  LEFT JOIN "Location" l ON l.id = g."locationId"
  LEFT JOIN "Payment" p ON p.id = g."paymentId"
  LEFT JOIN "ClientBookingPlan" bp ON bp.id = g."clientBookingPlanId"
  WHERE (
      g.status = 'ACTIVE' AND g."remainingCredits" > 0 AND g."expiresAt" <= now()
    ) OR (
      g.status = 'ACTIVE' AND g."remainingCredits" > 0
      AND p.id IS NOT NULL AND p.status::text NOT IN ('SUCCEEDED', 'PARTIALLY_REFUNDED')
    ) OR (
      g.status = 'ACTIVE' AND g."remainingCredits" > 0
      AND g."clientBookingPlanId" IS NOT NULL
      AND lower(coalesce(bp.status, 'missing')) NOT IN ('active', 'ending')
    ) OR (
      g.status = 'ACTIVE' AND g."remainingCredits" > 0 AND g."startsAt" > now()
    ) OR (
      g."remainingCredits" < 0 OR g."remainingCredits" > g."totalCredits" OR g."totalCredits" < 0
    ) OR (
      g.status = 'USED' AND g."remainingCredits" > 0
    ) OR (
      g.status = 'ACTIVE' AND g."remainingCredits" = 0
    )
),
balance_credit_cases AS (
  SELECT
    'FAST_BALANCE_MISMATCH'::text AS "caseType",
    'High'::text AS priority,
    ts.subdomain AS studio,
    c.id AS "clientId",
    concat_ws(' ', nullif(c."firstName", ''), nullif(c."lastName", '')) AS name,
    c.email,
    bc.location,
    bc."quickBalance",
    bc."detailedBalance",
    (bc."quickBalance" - bc."detailedBalance")::int AS difference,
    NULL::text AS "grantId",
    NULL::text AS "grantKind",
    NULL::text AS "grantStatus",
    NULL::text AS "grantTitle",
    NULL::int AS "totalCredits",
    NULL::int AS "remainingCredits",
    NULL::timestamptz AS "startsAt",
    NULL::timestamptz AS "expiresAt",
    'balance_comparison'::text AS source,
    NULL::text AS "paymentStatus",
    NULL::text AS "planStatus",
    greatest(c."updatedAt", now()) AS "recordedAt",
    'The quick balance shown by parts of Current does not match the usable detailed credit grants.'::text AS explanation,
    'Reconcile the ledger and grants; do not overwrite either balance without a member-level decision.'::text AS "recommendedAction"
  FROM balance_cases bc
  JOIN target_studios ts ON ts.id = bc."studioId"
  JOIN "Client" c ON c.id = bc."clientId"
  WHERE bc."quickBalance" <> bc."detailedBalance"
),
credit_cases AS (
  SELECT * FROM grant_credit_cases WHERE "caseType" IS NOT NULL
  UNION ALL
  SELECT * FROM balance_credit_cases
),
manual_adjustments AS (
  SELECT
    ts.subdomain AS studio,
    l.id AS "ledgerId",
    c.id AS "clientId",
    concat_ws(' ', nullif(c."firstName", ''), nullif(c."lastName", '')) AS name,
    c.email,
    coalesce(loc.name, 'All studio locations') AS location,
    l."createdAt",
    l.delta,
    l."balanceAfter",
    l.reason,
    l.source,
    l."clientBookingPlanId" AS "planId",
    l."clientCreditGrantId" AS "grantId",
    CASE
      WHEN coalesce(g.metadata->>'manualMembershipTopUp', 'false') = 'true' THEN 'Marked membership top-up'
      WHEN lower(coalesce(l.reason, '')) LIKE '%membership%' THEN 'Possible membership-related adjustment'
      ELSE 'General manual adjustment'
    END AS classification,
    CASE
      WHEN l.delta > 0 THEN 'Confirm why this extra credit was promised and whether it expires.'
      ELSE 'Confirm the removal was intentional and was not already reflected elsewhere.'
    END AS "reviewPrompt"
  FROM "ClientCreditLedger" l
  JOIN target_studios ts ON ts.id = l."studioId"
  JOIN "Client" c ON c.id = l."clientId"
  LEFT JOIN "Location" loc ON loc.id = l."locationId"
  LEFT JOIN "ClientCreditGrant" g ON g.id = l."clientCreditGrantId"
  CROSS JOIN params pa
  WHERE l."createdAt" >= pa.wait_started_at
    AND l.source IN ('studio_manual_credit_adjustment', 'teacher_manual_credit_adjustment')
),
manual_grants AS (
  SELECT
    ts.subdomain AS studio,
    g.id AS "grantId",
    c.id AS "clientId",
    concat_ws(' ', nullif(c."firstName", ''), nullif(c."lastName", '')) AS name,
    c.email,
    coalesce(l.name, 'All studio locations') AS location,
    g.kind::text AS kind,
    g.status::text AS status,
    g.title,
    g."totalCredits",
    g."remainingCredits",
    g."startsAt",
    g."expiresAt",
    g."grantedAt",
    coalesce(g.source, '(none)') AS source,
    CASE
      WHEN coalesce(g.metadata->>'manualMembershipTopUp', 'false') = 'true' THEN 'Marked membership top-up'
      WHEN g.kind = 'MANUAL' THEN 'General manual credit'
      WHEN g.source IN ('studio_manual_credit_adjustment', 'teacher_manual_credit_adjustment')
        THEN 'Manual adjustment with older shape'
      ELSE 'Possible manual credit'
    END AS classification,
    CASE
      WHEN g.status = 'ACTIVE' AND g."remainingCredits" > 0 AND g."expiresAt" <= now()
        THEN 'Expired by date but still active; confirm any promised extension.'
      WHEN g.status = 'ACTIVE' AND g."remainingCredits" > 0
        THEN 'Preserve unless the studio owner proves it was entered in error.'
      ELSE 'Historical manual grant; retain for audit and check only if the balance is disputed.'
    END AS "reviewPrompt"
  FROM "ClientCreditGrant" g
  JOIN target_studios ts ON ts.id = g."studioId"
  JOIN "Client" c ON c.id = g."clientId"
  LEFT JOIN "Location" l ON l.id = g."locationId"
  WHERE g.kind = 'MANUAL'
    OR g.source IN ('studio_manual_credit_adjustment', 'teacher_manual_credit_adjustment')
    OR coalesce(g.metadata->>'manualMembershipTopUp', 'false') = 'true'
),
reauthorisation_cases AS (
  SELECT
    mc.studio,
    mc."clientId",
    mc.name,
    mc.email,
    mc.phone,
    mc."planId",
    mc.membership,
    mc.location,
    mc.status,
    mc.processor,
    mc."pricePerCycle",
    mc.currency,
    mc."nextChargeAt",
    mc.overdue,
    CASE
      WHEN mc.processor = 'BACKUP' THEN 'Move from temporary backup to the agreed permanent provider'
      ELSE 'Collect a new saved card with the replacement provider'
    END AS "authorisationNeeded",
    'Not contacted'::text AS "contactStatus",
    NULL::text AS "ownerDecision",
    mc."suggestedAction"
  FROM membership_cases mc
  WHERE mc."needsNewProviderAuthorisation" = true
),
duplicate_membership_periods AS (
  SELECT
    ts.subdomain AS studio,
    c.id AS "clientId",
    concat_ws(' ', nullif(c."firstName", ''), nullif(c."lastName", '')) AS name,
    c.email,
    g."clientBookingPlanId" AS "planId",
    g."startsAt",
    g."expiresAt",
    count(*)::int AS "grantCount",
    sum(g."remainingCredits")::int AS "remainingCredits"
  FROM "ClientCreditGrant" g
  JOIN target_studios ts ON ts.id = g."studioId"
  JOIN "Client" c ON c.id = g."clientId"
  WHERE g.kind = 'MEMBERSHIP'
    AND g."clientBookingPlanId" IS NOT NULL
  GROUP BY ts.subdomain, c.id, c."firstName", c."lastName", c.email,
    g."clientBookingPlanId", g."startsAt", g."expiresAt"
  HAVING count(*) > 1
),
snapshot AS (
  SELECT
    now() AS "snapshotUtc",
    (SELECT wait_started_at FROM params) AS "manualReviewFromUtc",
    ARRAY['reformed', 'riverflow']::text[] AS studios,
    'READ_ONLY_ROLLED_BACK'::text AS "databaseMode"
)
SELECT jsonb_build_object(
  'snapshot', (SELECT to_jsonb(snapshot) FROM snapshot),
  'memberReview', coalesce((
    SELECT jsonb_agg(to_jsonb(x) ORDER BY x.studio, x.name, x.email)
    FROM member_review x
  ), '[]'::jsonb),
  'membershipCases', coalesce((
    SELECT jsonb_agg(to_jsonb(x) ORDER BY x.studio, x."nextChargeAt" NULLS LAST, x.name)
    FROM membership_cases x
  ), '[]'::jsonb),
  'creditCases', coalesce((
    SELECT jsonb_agg(to_jsonb(x) ORDER BY x.priority, x.studio, x.name, x."caseType")
    FROM credit_cases x
  ), '[]'::jsonb),
  'manualAdjustments', coalesce((
    SELECT jsonb_agg(to_jsonb(x) ORDER BY x."createdAt" DESC, x.studio, x.name)
    FROM manual_adjustments x
  ), '[]'::jsonb),
  'manualGrants', coalesce((
    SELECT jsonb_agg(to_jsonb(x) ORDER BY x.studio, x.name, x."grantedAt" DESC)
    FROM manual_grants x
  ), '[]'::jsonb),
  'reauthorisationCases', coalesce((
    SELECT jsonb_agg(to_jsonb(x) ORDER BY x.overdue DESC, x.studio, x."nextChargeAt" NULLS LAST, x.name)
    FROM reauthorisation_cases x
  ), '[]'::jsonb),
  'duplicateMembershipPeriods', coalesce((
    SELECT jsonb_agg(to_jsonb(x) ORDER BY x.studio, x.name)
    FROM duplicate_membership_periods x
  ), '[]'::jsonb)
);

ROLLBACK;
