\set ON_ERROR_STOP on

-- This audit is intentionally aggregate-only: it prints no member names,
-- email addresses, payment references, or provider credentials.
BEGIN TRANSACTION READ ONLY;
SET LOCAL statement_timeout = '20s';
SET LOCAL lock_timeout = '2s';
SET LOCAL idle_in_transaction_session_timeout = '20s';

SELECT 'snapshot_utc' AS section, now() AT TIME ZONE 'UTC' AS value;

SELECT
  'membership_inventory' AS section,
  s.subdomain AS studio,
  upper(p.kind) AS kind,
  lower(p.status) AS status,
  p."autoRenew" AS auto_renew,
  upper(p."stripeProcessor") AS processor,
  count(*) AS plans,
  count(*) FILTER (
    WHERE p."nextChargeAt" IS NOT NULL AND p."nextChargeAt" <= now()
  ) AS due_or_overdue,
  count(*) FILTER (
    WHERE p."stripePaymentMethodId" IS NULL
  ) AS missing_legacy_payment_method
FROM "ClientBookingPlan" p
JOIN "Studio" s ON s.id = p."studioId"
WHERE s.subdomain IN ('reformed', 'riverflow')
GROUP BY s.subdomain, upper(p.kind), lower(p.status), p."autoRenew", upper(p."stripeProcessor")
ORDER BY s.subdomain, kind, status, auto_renew, processor;

SELECT
  'overdue_membership_readiness' AS section,
  s.subdomain AS studio,
  count(*) AS overdue_auto_renew,
  count(*) FILTER (WHERE p."stripePaymentMethodId" IS NULL) AS no_legacy_payment_method,
  count(*) FILTER (WHERE p."stripeCustomerId" IS NULL) AS no_legacy_customer,
  count(*) FILTER (WHERE p."stripeConnectedAccountId" IS NULL) AS no_legacy_account,
  count(*) FILTER (WHERE lower(p.status) IN ('pending', 'pending_payment')) AS pending,
  count(*) FILTER (WHERE p.status = 'active') AS active
FROM "ClientBookingPlan" p
JOIN "Studio" s ON s.id = p."studioId"
WHERE s.subdomain IN ('reformed', 'riverflow')
  AND upper(p.kind) = 'MEMBERSHIP'
  AND p."autoRenew" = true
  AND p."nextChargeAt" IS NOT NULL
  AND p."nextChargeAt" <= now()
  AND lower(p.status) IN ('active', 'pending', 'pending_payment', 'authentication_required')
GROUP BY s.subdomain
ORDER BY s.subdomain;

SELECT
  'credit_grants_changed_since_wait_started' AS section,
  s.subdomain AS studio,
  g.kind::text AS kind,
  g.status::text AS status,
  coalesce(g.source, '(none)') AS source,
  CASE
    WHEN coalesce(g.metadata->>'manualMembershipTopUp', 'false') = 'true'
      THEN 'membership_top_up'
    ELSE 'normal'
  END AS manual_classification,
  count(*) AS grants,
  coalesce(sum(g."totalCredits"), 0) AS total_credits,
  coalesce(sum(g."remainingCredits"), 0) AS remaining_credits
FROM "ClientCreditGrant" g
JOIN "Studio" s ON s.id = g."studioId"
WHERE s.subdomain IN ('reformed', 'riverflow')
  AND greatest(g."createdAt", g."updatedAt", g."grantedAt") >= timestamptz '2026-07-12 00:00:00+00'
GROUP BY s.subdomain, g.kind, g.status, coalesce(g.source, '(none)'), manual_classification
ORDER BY s.subdomain, kind, status, source, manual_classification;

SELECT
  'manual_credit_ledger_since_wait_started' AS section,
  s.subdomain AS studio,
  coalesce(l.source, '(none)') AS source,
  count(*) AS entries,
  count(*) FILTER (WHERE l.delta > 0) AS additions,
  count(*) FILTER (WHERE l.delta < 0) AS removals,
  coalesce(sum(l.delta) FILTER (WHERE l.delta > 0), 0) AS credits_added,
  coalesce(abs(sum(l.delta) FILTER (WHERE l.delta < 0)), 0) AS credits_removed,
  max(l."createdAt") AS latest_change
FROM "ClientCreditLedger" l
JOIN "Studio" s ON s.id = l."studioId"
WHERE s.subdomain IN ('reformed', 'riverflow')
  AND l."createdAt" >= timestamptz '2026-07-12 00:00:00+00'
  AND l.source IN ('studio_manual_credit_adjustment', 'teacher_manual_credit_adjustment')
GROUP BY s.subdomain, coalesce(l.source, '(none)')
ORDER BY s.subdomain, source;

SELECT
  'manual_credit_grants_current' AS section,
  s.subdomain AS studio,
  CASE
    WHEN g.kind = 'MEMBERSHIP'
      AND coalesce(g.metadata->>'manualMembershipTopUp', 'false') = 'true'
      THEN 'membership_top_up'
    WHEN g.kind = 'MANUAL' THEN 'general_manual_credit'
    ELSE 'other_manual_shape'
  END AS manual_credit_type,
  g.status::text AS status,
  count(*) AS grants,
  coalesce(sum(g."totalCredits"), 0) AS total_credits,
  coalesce(sum(g."remainingCredits"), 0) AS remaining_credits,
  count(*) FILTER (WHERE g."expiresAt" IS NULL) AS no_expiry,
  count(*) FILTER (WHERE g."expiresAt" <= now()) AS expired_by_date
FROM "ClientCreditGrant" g
JOIN "Studio" s ON s.id = g."studioId"
WHERE s.subdomain IN ('reformed', 'riverflow')
  AND (
    g.kind = 'MANUAL'
    OR coalesce(g.metadata->>'manualMembershipTopUp', 'false') = 'true'
    OR g.source IN ('studio_manual_credit_adjustment', 'teacher_manual_credit_adjustment')
  )
GROUP BY s.subdomain, manual_credit_type, g.status
ORDER BY s.subdomain, manual_credit_type, status;

SELECT
  'credit_grant_anomalies' AS section,
  s.subdomain AS studio,
  count(*) FILTER (
    WHERE g.status = 'ACTIVE' AND g."remainingCredits" > 0 AND g."expiresAt" <= now()
  ) AS active_but_expired,
  coalesce(sum(g."remainingCredits") FILTER (
    WHERE g.status = 'ACTIVE' AND g."remainingCredits" > 0 AND g."expiresAt" <= now()
  ), 0) AS active_but_expired_remaining,
  count(*) FILTER (
    WHERE g.status = 'ACTIVE' AND g."remainingCredits" > 0 AND g."startsAt" > now()
  ) AS active_but_future,
  count(*) FILTER (
    WHERE g."remainingCredits" < 0 OR g."remainingCredits" > g."totalCredits" OR g."totalCredits" < 0
  ) AS invalid_credit_amounts,
  count(*) FILTER (
    WHERE g.status = 'USED' AND g."remainingCredits" > 0
  ) AS used_status_with_remaining,
  count(*) FILTER (
    WHERE g.status = 'ACTIVE' AND g."remainingCredits" = 0
  ) AS active_status_with_zero
FROM "ClientCreditGrant" g
JOIN "Studio" s ON s.id = g."studioId"
WHERE s.subdomain IN ('reformed', 'riverflow')
GROUP BY s.subdomain
ORDER BY s.subdomain;

SELECT
  'credit_plan_link_anomalies' AS section,
  s.subdomain AS studio,
  count(*) FILTER (
    WHERE g.status = 'ACTIVE'
      AND g."remainingCredits" > 0
      AND lower(p.status) NOT IN ('active', 'ending')
  ) AS usable_credits_linked_to_non_current_plan,
  count(*) FILTER (
    WHERE g."clientBookingPlanId" IS NOT NULL
      AND g."locationId" IS DISTINCT FROM p."locationId"
  ) AS grant_plan_location_mismatch,
  count(*) FILTER (
    WHERE g.kind = 'MEMBERSHIP'
      AND g."clientBookingPlanId" IS NULL
  ) AS membership_grant_without_plan
FROM "ClientCreditGrant" g
JOIN "Studio" s ON s.id = g."studioId"
LEFT JOIN "ClientBookingPlan" p ON p.id = g."clientBookingPlanId"
WHERE s.subdomain IN ('reformed', 'riverflow')
GROUP BY s.subdomain
ORDER BY s.subdomain;

SELECT
  'expired_active_credit_breakdown' AS section,
  s.subdomain AS studio,
  g.kind::text AS kind,
  coalesce(g.source, '(none)') AS source,
  count(*) AS grants,
  coalesce(sum(g."remainingCredits"), 0) AS remaining_credits
FROM "ClientCreditGrant" g
JOIN "Studio" s ON s.id = g."studioId"
WHERE s.subdomain IN ('reformed', 'riverflow')
  AND g.status = 'ACTIVE'
  AND g."remainingCredits" > 0
  AND g."expiresAt" <= now()
GROUP BY s.subdomain, g.kind, coalesce(g.source, '(none)')
ORDER BY s.subdomain, kind, source;

WITH duplicate_periods AS (
  SELECT
    g."studioId",
    g."clientBookingPlanId",
    g."startsAt",
    g."expiresAt",
    count(*) AS grant_count,
    sum(g."remainingCredits") AS remaining_credits
  FROM "ClientCreditGrant" g
  WHERE g.kind = 'MEMBERSHIP'
    AND g."clientBookingPlanId" IS NOT NULL
  GROUP BY g."studioId", g."clientBookingPlanId", g."startsAt", g."expiresAt"
  HAVING count(*) > 1
)
SELECT
  'duplicate_membership_periods' AS section,
  s.subdomain AS studio,
  count(*) AS duplicate_period_groups,
  coalesce(sum(d.grant_count - 1), 0) AS extra_grants,
  coalesce(sum(d.remaining_credits), 0) AS remaining_credits_across_groups
FROM duplicate_periods d
JOIN "Studio" s ON s.id = d."studioId"
WHERE s.subdomain IN ('reformed', 'riverflow')
GROUP BY s.subdomain
ORDER BY s.subdomain;

SELECT
  'ineligible_payment_credit_breakdown' AS section,
  s.subdomain AS studio,
  p.status::text AS payment_status,
  g.kind::text AS kind,
  coalesce(g.source, '(none)') AS source,
  count(*) AS grants,
  coalesce(sum(g."remainingCredits"), 0) AS remaining_credits
FROM "ClientCreditGrant" g
JOIN "Studio" s ON s.id = g."studioId"
JOIN "Payment" p ON p.id = g."paymentId"
WHERE s.subdomain IN ('reformed', 'riverflow')
  AND g.status = 'ACTIVE'
  AND g."remainingCredits" > 0
  AND p.status::text NOT IN ('SUCCEEDED', 'PARTIALLY_REFUNDED')
GROUP BY s.subdomain, p.status, g.kind, coalesce(g.source, '(none)')
ORDER BY s.subdomain, payment_status, kind, source;

SELECT
  'payment_backed_credit_anomalies' AS section,
  s.subdomain AS studio,
  count(*) FILTER (
    WHERE p.status::text NOT IN ('SUCCEEDED', 'PARTIALLY_REFUNDED')
  ) AS active_grants_on_ineligible_payment,
  count(*) FILTER (
    WHERE EXISTS (
      SELECT 1
      FROM "PaymentRefund" r
      WHERE r."paymentId" = p.id
        AND r.status::text IN ('REQUESTING', 'PENDING', 'REQUIRES_ACTION')
    )
  ) AS active_grants_with_open_refund
FROM "ClientCreditGrant" g
JOIN "Studio" s ON s.id = g."studioId"
JOIN "Payment" p ON p.id = g."paymentId"
WHERE s.subdomain IN ('reformed', 'riverflow')
  AND g.status = 'ACTIVE'
  AND g."remainingCredits" > 0
GROUP BY s.subdomain
ORDER BY s.subdomain;

WITH usable_global AS (
  SELECT
    g."studioId",
    g."clientId",
    sum(g."remainingCredits")::int AS credits
  FROM "ClientCreditGrant" g
  WHERE g."locationId" IS NULL
    AND g.status = 'ACTIVE'
    AND g."remainingCredits" > 0
    AND g."startsAt" <= now()
    AND (g."expiresAt" IS NULL OR g."expiresAt" > now())
  GROUP BY g."studioId", g."clientId"
)
SELECT
  'global_fast_balance_comparison' AS section,
  s.subdomain AS studio,
  count(*) FILTER (WHERE c.credits <> coalesce(u.credits, 0)) AS clients_with_difference,
  count(*) FILTER (WHERE c.credits > coalesce(u.credits, 0)) AS fast_balance_higher,
  count(*) FILTER (WHERE c.credits < coalesce(u.credits, 0)) AS fast_balance_lower,
  coalesce(sum(c.credits - coalesce(u.credits, 0)), 0) AS signed_credit_difference,
  coalesce(sum(abs(c.credits - coalesce(u.credits, 0))), 0) AS absolute_credit_difference
FROM "Client" c
JOIN "Studio" s ON s.id = c."studioId"
LEFT JOIN usable_global u ON u."studioId" = c."studioId" AND u."clientId" = c.id
WHERE s.subdomain IN ('reformed', 'riverflow')
  AND s."locationScopedCreditsEnabled" = false
GROUP BY s.subdomain
ORDER BY s.subdomain;

WITH usable_location AS (
  SELECT
    g."studioId",
    g."clientId",
    g."locationId",
    sum(g."remainingCredits")::int AS credits
  FROM "ClientCreditGrant" g
  WHERE g."locationId" IS NOT NULL
    AND g.status = 'ACTIVE'
    AND g."remainingCredits" > 0
    AND g."startsAt" <= now()
    AND (g."expiresAt" IS NULL OR g."expiresAt" > now())
  GROUP BY g."studioId", g."clientId", g."locationId"
)
SELECT
  'location_fast_balance_comparison' AS section,
  s.subdomain AS studio,
  count(*) FILTER (WHERE b.credits <> coalesce(u.credits, 0)) AS balances_with_difference,
  count(*) FILTER (WHERE b.credits > coalesce(u.credits, 0)) AS fast_balance_higher,
  count(*) FILTER (WHERE b.credits < coalesce(u.credits, 0)) AS fast_balance_lower,
  coalesce(sum(b.credits - coalesce(u.credits, 0)), 0) AS signed_credit_difference,
  coalesce(sum(abs(b.credits - coalesce(u.credits, 0))), 0) AS absolute_credit_difference
FROM "ClientLocationCreditBalance" b
JOIN "Studio" s ON s.id = b."studioId"
LEFT JOIN usable_location u
  ON u."studioId" = b."studioId"
  AND u."clientId" = b."clientId"
  AND u."locationId" = b."locationId"
WHERE s.subdomain IN ('reformed', 'riverflow')
  AND s."locationScopedCreditsEnabled" = true
GROUP BY s.subdomain
ORDER BY s.subdomain;

ROLLBACK;
