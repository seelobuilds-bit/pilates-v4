-- Breeze (the studio owner's assistant): every figure that belongs to a studio, as read-only views.
-- Runs AFTER prisma/sql/add_breeze_reader.sql (which makes the breeze_reader login, the tickets and
-- breeze_private.current_studio()). Additive only: views in the "breeze" schema, nothing else. No
-- real table, row or privilege outside the breeze schema changes. Safe to run twice.
-- Once this has run, do not re-run add_breeze_reader.sql on its own: its shorter versions of the
-- ten views would be refused ("cannot drop columns from view"). Re-run this file after it instead.
--
-- The rules every view here follows (the wall itself is explained in add_breeze_reader.sql):
--   1. WITH (security_barrier = true), so no clever condition can run before the studio filter.
--   2. Filtered to one studio: x."studioId" = (SELECT breeze_private.current_studio()), looked up
--      once per query. A table with no studioId of its own is joined (inner join) to its parent and
--      the parent is filtered the same way. The studio's own row is filtered on its id.
--   3. Never in a view: passwords, tokens, keys, secrets, payment-provider ids, card or bank
--      details, emails, phone numbers, postal addresses, dates of birth, IP addresses, browser
--      details, push tokens, health notes, form answers, storage paths or private links. Rows of
--      CURRENT's own tables (HQ, sales, platform settings, logins, support access, provider
--      credentials, webhooks, API keys, push devices) are never shown at all.
--   4. Staff pay and free text written by the studio or its clients (notes, reasons, messages,
--      reviews) are shown as they are; the website hides any email address in them afterwards.
--   5. The ten views made by add_breeze_reader.sql keep their columns in the same order; new
--      columns are only added at the end (CREATE OR REPLACE VIEW can only add at the end).
-- Money: columns ending in _cents are in cents/pence (divide by 100). All other money columns are
-- in whole currency units, EXCEPT payments.amount (cents; it predates this naming).
-- prisma/sql/BREEZE_VIEWS.md lists every studio-owned table and the view that shows it (or why not).

-- ============================================================== Clients
CREATE OR REPLACE VIEW breeze.clients WITH (security_barrier = true) AS
SELECT c."id" AS id, c."firstName" AS first_name, c."lastName" AS last_name, c."createdAt" AS joined_at,
       c."isActive" AS is_active, c."credits" AS credits, c."isGuest" AS is_guest,
       c."marketingEmailOptIn" AS email_marketing_ok, c."marketingSmsOptIn" AS sms_marketing_ok,
       c."staffNotes" AS staff_notes, c."marketingConsentSource" AS consent_source,
       c."marketingConsentUpdatedAt" AS consent_changed_at
FROM public."Client" c WHERE c."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.client_notes WITH (security_barrier = true) AS
SELECT n."id" AS id, n."clientId" AS client_id, n."content" AS note, n."authorName" AS written_by, n."createdAt" AS created_at, n."editedAt" AS edited_at
FROM public."ClientNote" n WHERE n."studioId" = (SELECT breeze_private.current_studio());

-- The owner and the instructors (names only), so "who did it" user ids can be named.
CREATE OR REPLACE VIEW breeze.team_members WITH (security_barrier = true) AS
SELECT u."id" AS user_id, u."firstName" AS first_name, u."lastName" AS last_name, 'OWNER'::text AS role, NULL::text AS instructor_id
FROM public."Studio" s JOIN public."User" u ON u."id" = s."ownerId"
WHERE s."id" = (SELECT breeze_private.current_studio())
UNION ALL
SELECT u."id", u."firstName", u."lastName", 'INSTRUCTOR'::text, t."id"
FROM public."Teacher" t JOIN public."User" u ON u."id" = t."userId"
WHERE t."studioId" = (SELECT breeze_private.current_studio());

-- ============================================================== Timetable & bookings
CREATE OR REPLACE VIEW breeze.class_types WITH (security_barrier = true) AS
SELECT t."id" AS id, t."name" AS name, t."duration" AS duration_minutes, t."capacity" AS capacity,
       t."price" AS price, t."isActive" AS is_active,
       t."description" AS description,
       COALESCE((t."bookingFlowConfig" -> 'event' ->> 'isEvent') = 'true', false) AS is_event,
       COALESCE((t."bookingFlowConfig" -> 'event' ->> 'showOnBookingPage') = 'true', false) AS event_on_timetable,
       COALESCE((t."bookingFlowConfig" -> 'event' ->> 'creditsCanPay') = 'true', false) AS event_credits_can_pay
FROM public."ClassType" t WHERE t."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.locations WITH (security_barrier = true) AS
SELECT l."id" AS id, l."name" AS name, l."city" AS city, l."timezone" AS timezone, l."isActive" AS is_active,
       l."createdAt" AS created_at
FROM public."Location" l WHERE l."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.instructors WITH (security_barrier = true) AS
SELECT t."id" AS id, u."firstName" AS first_name, u."lastName" AS last_name, t."isActive" AS is_active,
       t."createdAt" AS joined_at,
       t."userId" AS user_id, t."bio" AS bio, t."specialties" AS specialties,
       t."engagementType"::text AS engagement_type, t."payrollAnnualSalary" AS annual_salary,
       t."payrollHourlyRate" AS payroll_hourly_rate, t."payrollTaxRate" AS payroll_tax_rate_percent
FROM public."Teacher" t JOIN public."User" u ON u."id" = t."userId"
WHERE t."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.classes WITH (security_barrier = true) AS
SELECT s."id" AS id, s."classTypeId" AS class_type_id, s."teacherId" AS instructor_id, s."locationId" AS location_id,
       s."startTime" AS starts_at, s."endTime" AS ends_at, s."capacity" AS capacity,
       COALESCE(s."notes" LIKE '%Class cancelled by studio%', false) AS is_cancelled,
       s."notes" AS notes, s."recurringGroupId" AS series_id, s."timezone" AS timezone
FROM public."ClassSession" s WHERE s."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.bookings WITH (security_barrier = true) AS
SELECT b."id" AS id, b."clientId" AS client_id, b."classSessionId" AS class_id, b."status"::text AS status,
       b."paidAmount" AS paid_amount, b."createdAt" AS booked_at, b."cancelledAt" AS cancelled_at,
       b."cancellationReason" AS cancellation_reason,
       b."paymentId" AS payment_id, b."cashPaidAmountMinor" AS cash_paid_cents,
       b."membershipCreditPlanId" AS membership_id, b."membershipCreditStatus" AS membership_credit_status,
       b."isPrimarySeat" AS is_primary_seat, b."attendeeName" AS guest_name
FROM public."Booking" b WHERE b."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.waitlist WITH (security_barrier = true) AS
SELECT w."id" AS id, w."clientId" AS client_id, w."classSessionId" AS class_id, w."status"::text AS status,
       w."position" AS position, w."createdAt" AS joined_at,
       w."notifiedAt" AS notified_at, w."expiresAt" AS expires_at
FROM public."Waitlist" w WHERE w."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.instructor_blocked_times WITH (security_barrier = true) AS
SELECT b."id" AS id, b."teacherId" AS instructor_id, b."startTime" AS starts_at, b."endTime" AS ends_at,
       b."reason" AS reason, b."isRecurring" AS is_recurring, b."recurringDays" AS recurring_weekdays,
       b."createdAt" AS created_at
FROM public."TeacherBlockedTime" b JOIN public."Teacher" t ON t."id" = b."teacherId"
WHERE t."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.class_swaps WITH (security_barrier = true) AS
SELECT r."id" AS id, r."classSessionId" AS class_id, r."fromTeacherId" AS from_instructor_id,
       r."toTeacherId" AS to_instructor_id, r."status"::text AS status, r."notes" AS notes,
       r."adminNotes" AS owner_notes, r."createdAt" AS requested_at, r."resolvedAt" AS resolved_at
FROM public."ClassSwapRequest" r WHERE r."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.instructor_reviews WITH (security_barrier = true) AS
SELECT r."id" AS id, r."teacherId" AS instructor_id, r."clientId" AS client_id, r."classSessionId" AS class_id,
       r."bookingId" AS booking_id, r."status"::text AS status, r."rating" AS rating, r."comment" AS comment,
       r."requestedAt" AS requested_at, r."submittedAt" AS submitted_at,
       r."publishedAt" AS published_at
FROM public."TeacherReview" r WHERE r."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.class_flows WITH (security_barrier = true) AS
SELECT f."id" AS id, cat."name" AS category, f."title" AS title, f."type"::text AS type,
       f."difficulty"::text AS difficulty, f."duration" AS duration_minutes, f."isPublished" AS is_published, f."tags" AS tags, f."createdByTeacherId" AS created_by_instructor_id
FROM public."ClassFlowContent" f JOIN public."ClassFlowCategory" cat ON cat."id" = f."categoryId"
WHERE cat."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.class_flow_progress WITH (security_barrier = true) AS
SELECT p."id" AS id, p."contentId" AS class_flow_id, p."teacherId" AS instructor_id, p."isCompleted" AS is_completed,
       p."completedAt" AS completed_at, p."progressPercent" AS progress_percent, p."lastViewedAt" AS last_viewed_at
FROM public."ClassFlowProgress" p WHERE p."studioId" = (SELECT breeze_private.current_studio());

-- ============================================================== Money
CREATE OR REPLACE VIEW breeze.payments WITH (security_barrier = true) AS
SELECT p."id" AS id, p."clientId" AS client_id, p."amount" AS amount, p."currency" AS currency,
       p."status"::text AS status, p."origin"::text AS paid_for, p."collectionMethod"::text AS how_paid,
       p."description" AS description, p."refundedAmount" AS refunded_amount, p."refundedAt" AS refunded_at,
       p."locationId" AS location_id, p."createdAt" AS paid_at,
       p."subtotalAmount" AS subtotal_cents, p."discountAmount" AS discount_cents,
       p."provider"::text AS provider, p."cardPresent" AS in_person, p."failureMessage" AS failure_message,
       p."settledAt" AS settled_at, p."initiatedByUserId" AS taken_by_user_id
FROM public."Payment" p WHERE p."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.refunds WITH (security_barrier = true) AS
SELECT r."id" AS id, r."paymentId" AS payment_id, r."bookingId" AS booking_id, r."amountMinor" AS amount_cents,
       r."currency" AS currency, r."status"::text AS status, r."source" AS source, r."reason" AS reason,
       r."failureReason" AS failure_reason, r."requestedAt" AS requested_at, r."completedAt" AS completed_at
FROM public."PaymentRefund" r WHERE r."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.disputes WITH (security_barrier = true) AS
SELECT d."id" AS id, d."paymentId" AS payment_id, d."status"::text AS status, d."amountMinor" AS amount_cents,
       d."currency" AS currency, d."reason" AS reason, d."evidenceDueAt" AS evidence_due_at,
       d."openedAt" AS opened_at, d."closedAt" AS closed_at
FROM public."PaymentDispute" d WHERE d."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.payment_receipts WITH (security_barrier = true) AS
SELECT r."id" AS id, r."paymentId" AS payment_id, r."clientId" AS client_id, r."status" AS status, r."lastSentAt" AS last_sent_at, r."sendCount" AS times_sent, r."createdAt" AS created_at
FROM public."PaymentReceipt" r WHERE r."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.gift_vouchers WITH (security_barrier = true) AS
SELECT g."id" AS id, g."purchaserClientId" AS buyer_client_id, g."recipientClientId" AS recipient_client_id,
       g."recipientFirstName" AS recipient_first_name, g."recipientLastName" AS recipient_last_name,
       g."status"::text AS status, g."deliveryStatus"::text AS delivery_status, g."offerLabel" AS offer,
       g."bookingType" AS booking_type, g."credits" AS credits,
       g."personalMessage" AS personal_message, g."paymentId" AS payment_id, g."creditGrantId" AS credit_grant_id,
       g."createdAt" AS bought_at, g."deliveredAt" AS delivered_at, g."claimedAt" AS claimed_at
FROM public."GiftPurchase" g WHERE g."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.gift_voucher_events WITH (security_barrier = true) AS
SELECT e."id" AS id, e."giftPurchaseId" AS gift_voucher_id, e."type" AS type, e."createdAt" AS created_at
FROM public."GiftPurchaseEvent" e WHERE e."studioId" = (SELECT breeze_private.current_studio());

-- ============================================================== Memberships, packs & credits
CREATE OR REPLACE VIEW breeze.memberships WITH (security_barrier = true) AS
SELECT m."id" AS id, m."clientId" AS client_id, m."kind" AS kind, m."status" AS status, m."title" AS title,
       m."autoRenew" AS auto_renew, m."creditsPerInterval" AS credits_per_interval,
       m."pricePerCycle" AS price_per_cycle, m."currency" AS currency, m."billingInterval" AS billing_interval,
       m."startDate" AS start_date, m."endDate" AS end_date, m."nextChargeAt" AS next_charge_at,
       m."cancelledAt" AS cancelled_at, m."locationId" AS location_id, m."createdAt" AS created_at,
       m."description" AS description, m."billingIntervalCount" AS billing_interval_count, m."creditsUsedInInterval" AS credits_used_this_period,
       m."currentIntervalStart" AS period_start, m."currentIntervalEnd" AS period_end,
       m."lastRenewedAt" AS last_renewed_at,
       m."failedBillingAt" AS charge_failed_at, m."billingFailureMessage" AS charge_failure_message,
       m."source" AS source
FROM public."ClientBookingPlan" m WHERE m."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.membership_charges WITH (security_barrier = true) AS
SELECT a."id" AS id, a."clientBookingPlanId" AS membership_id, a."clientId" AS client_id, a."paymentId" AS payment_id,
       a."status"::text AS status, a."attemptNumber" AS attempt_number, a."billingPeriodStart" AS period_start, a."attemptedAt" AS attempted_at,
       a."completedAt" AS completed_at, a."declineCode" AS decline_code, a."failureBucket"::text AS failure_kind,
       a."retryDecision"::text AS next_step, a."resolvedAt" AS resolved_at
FROM public."MembershipBillingAttempt" a WHERE a."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.membership_restart_links WITH (security_barrier = true) AS
SELECT a."id" AS id, a."clientId" AS client_id, a."status"::text AS status, a."action"::text AS action,
       a."offerLabel" AS offer, a."currency" AS currency,
       a."historicAmountMinor" AS owed_cents, a."totalAmountMinor" AS total_cents, a."resultPlanId" AS new_membership_id,
       a."paymentId" AS payment_id, a."openedAt" AS opened_at, a."completedAt" AS completed_at, a."createdAt" AS created_at
FROM public."MembershipArrangement" a WHERE a."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.credit_grants WITH (security_barrier = true) AS
SELECT g."id" AS id, g."clientId" AS client_id, g."kind"::text AS kind, g."status"::text AS status, g."title" AS title,
       g."totalCredits" AS total_credits, g."remainingCredits" AS remaining_credits, g."startsAt" AS starts_at,
       g."expiresAt" AS expires_at, g."grantedAt" AS granted_at, g."amountPaid" AS amount_paid, g."currency" AS currency,
       g."source" AS source, g."locationId" AS location_id, g."paymentId" AS payment_id,
       g."clientBookingPlanId" AS membership_id
FROM public."ClientCreditGrant" g WHERE g."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.credit_ledger WITH (security_barrier = true) AS
SELECT l."id" AS id, l."clientId" AS client_id, l."delta" AS change, l."balanceAfter" AS balance_after,
       l."reason" AS reason, l."source" AS source, l."locationId" AS location_id, l."bookingId" AS booking_id,
       l."paymentId" AS payment_id, l."clientBookingPlanId" AS membership_id, l."clientCreditGrantId" AS credit_grant_id,
       l."createdAt" AS created_at
FROM public."ClientCreditLedger" l WHERE l."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.location_credit_balances WITH (security_barrier = true) AS
SELECT b."id" AS id, b."clientId" AS client_id, b."locationId" AS location_id, b."credits" AS credits,
       b."updatedAt" AS updated_at
FROM public."ClientLocationCreditBalance" b WHERE b."studioId" = (SELECT breeze_private.current_studio());

-- What the studio sells (Products page): the studio-wide offers saved in its booking settings.
-- JSON is read defensively so an odd saved value gives NULL, never an error.
CREATE OR REPLACE VIEW breeze.products WITH (security_barrier = true) AS
SELECT o.kind AS kind, o.item ->> 'id' AS id, o.item ->> 'label' AS name, o.item ->> 'description' AS description,
       CASE WHEN jsonb_typeof(o.item -> 'fixedPrice') = 'number' THEN (o.item ->> 'fixedPrice')::numeric END AS fixed_price,
       CASE WHEN jsonb_typeof(o.item -> 'discountPercent') = 'number' THEN (o.item ->> 'discountPercent')::numeric END AS discount_percent,
       o.item ->> 'pricingMode' AS single_pricing,
       CASE WHEN jsonb_typeof(o.item -> 'packSize') = 'number' THEN (o.item ->> 'packSize')::numeric
            WHEN jsonb_typeof(o.item -> 'creditsPerInterval') = 'number' THEN (o.item ->> 'creditsPerInterval')::numeric END AS classes,
       o.item ->> 'billingInterval' AS billing_interval,
       CASE WHEN jsonb_typeof(o.item -> 'intervalCount') = 'number' THEN (o.item ->> 'intervalCount')::numeric END AS interval_count,
       CASE WHEN jsonb_typeof(o.item -> 'expiresAfterDays') = 'number' THEN (o.item ->> 'expiresAfterDays')::numeric END AS expires_after_days,
       CASE WHEN jsonb_typeof(o.item -> 'daysFromFirstClass') = 'number' THEN (o.item ->> 'daysFromFirstClass')::numeric END AS unlimited_days,
       COALESCE(o.item ->> 'autoRenewEnabled' = 'true', false) AS auto_renews, c."id" AS booking_settings_id
FROM public."StudioAppConfig" c
CROSS JOIN LATERAL (
  SELECT 'membership'::text AS kind, e.value AS item
  FROM jsonb_array_elements(CASE WHEN jsonb_typeof(c."bookingFlowConfig" -> 'normal' -> 'subscriptionOffers') = 'array'
                                 THEN c."bookingFlowConfig" -> 'normal' -> 'subscriptionOffers' ELSE '[]'::jsonb END) e
  UNION ALL
  SELECT 'class_pack', e.value
  FROM jsonb_array_elements(CASE WHEN jsonb_typeof(c."bookingFlowConfig" -> 'normal' -> 'packOffers') = 'array'
                                 THEN c."bookingFlowConfig" -> 'normal' -> 'packOffers' ELSE '[]'::jsonb END) e
  UNION ALL
  SELECT 'single_class', e.value
  FROM jsonb_array_elements(CASE WHEN jsonb_typeof(c."bookingFlowConfig" -> 'normal' -> 'singleOffers') = 'array'
                                 THEN c."bookingFlowConfig" -> 'normal' -> 'singleOffers' ELSE '[]'::jsonb END) e
  UNION ALL
  SELECT 'welcome_offer', e.value
  FROM jsonb_array_elements(CASE WHEN jsonb_typeof(c."bookingFlowConfig" -> 'normal' -> 'introOffers') = 'array'
                                 THEN c."bookingFlowConfig" -> 'normal' -> 'introOffers' ELSE '[]'::jsonb END) e
) o
WHERE c."studioId" = (SELECT breeze_private.current_studio());

-- ============================================================== Offers & codes
CREATE OR REPLACE VIEW breeze.discount_codes WITH (security_barrier = true) AS
SELECT p."id" AS id, p."name" AS name, p."code" AS code,
       p."discountType"::text AS discount_type, p."percentOff" AS percent_off, p."amountOffMinor" AS amount_off_cents,
       p."currency" AS currency, p."minimumSubtotalMinor" AS minimum_spend_cents, p."active" AS is_active,
       p."startsAt" AS starts_at, p."endsAt" AS ends_at, p."maxRedemptions" AS max_uses,
       p."maxRedemptionsPerClient" AS max_uses_per_client, p."newClientsOnly" AS new_clients_only,
       p."appliesTo"::text[] AS applies_to, p."locationIds" AS location_ids, p."classTypeIds" AS class_type_ids
FROM public."Promotion" p WHERE p."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.discount_code_uses WITH (security_barrier = true) AS
SELECT r."id" AS id, r."promotionId" AS discount_code_id, r."clientId" AS client_id, r."paymentId" AS payment_id,
       r."status"::text AS status, r."codeSnapshot" AS code, r."bookingType" AS bought, r."subtotalMinor" AS subtotal_cents,
       r."discountAmountMinor" AS discount_cents, r."currency" AS currency, r."reservedAt" AS reserved_at,
       r."redeemedAt" AS redeemed_at, r."releasedAt" AS released_at
FROM public."PromotionRedemption" r WHERE r."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.special_offers WITH (security_barrier = true) AS
SELECT o."id" AS id, o."name" AS name, o."credits" AS credits,
       o."validityDays" AS valid_days, o."unlimited" AS is_unlimited, o."creditsOnly" AS credits_only,
       o."audience"::text AS audience, o."newClientsOnly" AS new_clients_only, o."classTypeIds" AS class_type_ids, o."startsAt" AS starts_at, o."endsAt" AS ends_at, o."endedAt" AS ended_at,
       o."maxRedemptions" AS max_uses, o."maxRedemptionsPerClient" AS max_uses_per_client, o."createdAt" AS created_at
FROM public."SpecialOffer" o WHERE o."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.special_offer_prices WITH (security_barrier = true) AS
SELECT o."id" AS special_offer_id, e.value ->> 'locationId' AS location_id,
       CASE WHEN jsonb_typeof(e.value -> 'amountMinor') = 'number' THEN (e.value ->> 'amountMinor')::numeric END AS price_cents,
       e.value ->> 'currency' AS currency
FROM public."SpecialOffer" o
CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(o."prices") = 'array' THEN o."prices" ELSE '[]'::jsonb END) e
WHERE o."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.special_offer_uses WITH (security_barrier = true) AS
SELECT r."id" AS id, r."offerId" AS special_offer_id, r."clientId" AS client_id, r."paymentId" AS payment_id,
       r."status"::text AS status, r."credits" AS credits, r."amountMinor" AS amount_cents, r."currency" AS currency,
       r."locationId" AS location_id, r."redeemedAt" AS redeemed_at, r."releasedAt" AS released_at
FROM public."SpecialOfferRedemption" r WHERE r."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.special_offer_recipients WITH (security_barrier = true) AS
SELECT r."id" AS id, r."offerId" AS special_offer_id, r."clientId" AS client_id, r."campaignId" AS campaign_id,
       r."createdAt" AS created_at
FROM public."SpecialOfferRecipient" r JOIN public."SpecialOffer" o ON o."id" = r."offerId"
WHERE o."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.qr_codes WITH (security_barrier = true) AS
SELECT q."id" AS id, q."name" AS name, q."destination"::text AS destination, q."locationId" AS location_id,
       q."classSessionId" AS class_id, q."specialOfferId" AS special_offer_id, q."promotionId" AS discount_code_id,
       q."pausedAt" AS paused_at, q."archivedAt" AS archived_at, q."createdAt" AS created_at
FROM public."QrCode" q WHERE q."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.qr_code_scans WITH (security_barrier = true) AS
SELECT s."id" AS id, s."qrCodeId" AS qr_code_id, s."visitorId" AS visitor_id, s."device" AS device, s."createdAt" AS scanned_at
FROM public."QrCodeScan" s WHERE s."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.qr_code_signups WITH (security_barrier = true) AS
SELECT s."id" AS id, s."qrCodeId" AS qr_code_id, s."clientId" AS client_id, s."codeEmailedAt" AS code_sent_at,
       s."createdAt" AS signed_up_at
FROM public."QrCodeSignup" s WHERE s."studioId" = (SELECT breeze_private.current_studio());

-- ============================================================== Refer a friend
CREATE OR REPLACE VIEW breeze.referral_program WITH (security_barrier = true) AS
SELECT p."id" AS id, p."isActive" AS is_active, p."rewardType"::text AS reward_type, p."rewardPercentOff" AS reward_percent_off,
       p."rewardAppliesTo"::text[] AS reward_applies_to, p."rewardValidDays" AS reward_valid_days,
       p."friendsPerReward" AS friends_per_reward, p."maxRewardsPerMember" AS max_rewards_per_member,
       p."qualifyOn"::text AS qualifies_on, p."friendPromotionId" AS friend_discount_code_id,
       p."friendOfferId" AS friend_special_offer_id
FROM public."StudioReferralProgram" p WHERE p."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.referral_reward_options WITH (security_barrier = true) AS
SELECT o."id" AS id, o."baseFreeClasses" AS base_free_classes, o."splitTestActive" AS split_test_running,
       o."splitTestWinner" AS split_test_winner
FROM public."StudioReferralRewardOptions" o WHERE o."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.referral_links WITH (security_barrier = true) AS
SELECT l."id" AS id, l."clientId" AS client_id, l."code" AS code, l."opens" AS opens, l."createdAt" AS created_at
FROM public."ClientReferralLink" l WHERE l."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.referral_link_versions WITH (security_barrier = true) AS
SELECT v."id" AS id, v."linkId" AS referral_link_id, v."clientId" AS client_id, v."version" AS version,
       v."opens" AS opens, v."testStartedAt" AS test_started_at
FROM public."ClientReferralVersion" v WHERE v."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.referrals WITH (security_barrier = true) AS
SELECT r."id" AS id, r."referrerClientId" AS referrer_client_id, r."referredClientId" AS friend_client_id,
       r."status"::text AS status, r."joinedAt" AS joined_at, r."qualifiedAt" AS qualified_at, r."rewardId" AS reward_id
FROM public."ClientReferral" r WHERE r."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.referral_rewards WITH (security_barrier = true) AS
SELECT r."id" AS id, r."clientId" AS client_id, r."promotionId" AS discount_code_id, r."description" AS description,
       r."expiresAt" AS expires_at, r."emailedAt" AS sent_at, r."createdAt" AS created_at
FROM public."ClientReferralReward" r WHERE r."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.referral_extra_rewards WITH (security_barrier = true) AS
SELECT x."id" AS id, x."referralId" AS referral_id, x."rewardId" AS reward_id, x."createdAt" AS created_at
FROM public."ClientReferralExtraReward" x WHERE x."studioId" = (SELECT breeze_private.current_studio());

-- ============================================================== Marketing
CREATE OR REPLACE VIEW breeze.email_campaigns WITH (security_barrier = true) AS
SELECT c."id" AS id, c."name" AS name, c."channel"::text AS channel, c."status"::text AS status,
       c."subject" AS subject, c."sentAt" AS sent_at, c."totalRecipients" AS recipients,
       c."sentCount" AS sent, c."deliveredCount" AS delivered, c."openedCount" AS opened,
       c."clickedCount" AS clicked, c."createdAt" AS created_at,
       c."failedCount" AS failed, c."skippedCount" AS skipped, c."scheduledAt" AS scheduled_at, c."body" AS body,
       c."targetAll" AS to_everyone, c."segmentId" AS segment_id, c."locationId" AS location_id, c."promotionId" AS discount_code_id, c."abTestEnabled" AS ab_test,
       c."variantBSubject" AS variant_b_subject
FROM public."Campaign" c WHERE c."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.campaign_deliveries WITH (security_barrier = true) AS
SELECT d."id" AS id, d."campaignId" AS campaign_id, d."clientId" AS client_id, d."channel"::text AS channel,
       d."status"::text AS status, d."variant" AS variant, d."sentAt" AS sent_at,
       d."deliveredAt" AS delivered_at, d."openedAt" AS opened_at, d."clickedAt" AS clicked_at,
       d."bouncedAt" AS bounced_at, d."skippedReason" AS skipped_reason, d."error" AS error
FROM public."CampaignDelivery" d WHERE d."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.campaign_segments WITH (security_barrier = true) AS
SELECT t."campaignId" AS campaign_id, t."segmentId" AS segment_id
FROM public."CampaignSegmentTarget" t JOIN public."Campaign" c ON c."id" = t."campaignId"
WHERE c."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.campaign_exclusions WITH (security_barrier = true) AS
SELECT t."campaignId" AS campaign_id, t."excludedCampaignId" AS excluded_campaign_id
FROM public."CampaignExclusionTarget" t JOIN public."Campaign" c ON c."id" = t."campaignId"
WHERE c."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.automations WITH (security_barrier = true) AS
SELECT a."id" AS id, a."name" AS name, a."trigger"::text AS trigger, a."channel"::text AS channel,
       a."status"::text AS status, a."subject" AS subject, a."body" AS body, a."triggerDelay" AS delay_minutes,
       a."triggerDays" AS trigger_days, a."reminderHours" AS reminder_hours, a."creditsThreshold" AS credits_threshold,
       a."totalSent" AS sent, a."totalDelivered" AS delivered, a."totalOpened" AS opened, a."totalClicked" AS clicked,
       a."locationId" AS location_id, a."segmentId" AS segment_id,
       a."formTemplateId" AS form_id, a."createdAt" AS created_at
FROM public."Automation" a WHERE a."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.automation_steps WITH (security_barrier = true) AS
SELECT s."id" AS id, s."automationId" AS automation_id, s."stepOrder" AS step_number, s."channel"::text AS channel,
       s."subject" AS subject, s."body" AS body, s."delayMinutes" AS delay_minutes
FROM public."AutomationStep" s JOIN public."Automation" a ON a."id" = s."automationId"
WHERE a."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.automation_sends WITH (security_barrier = true) AS
SELECT j."id" AS id, j."automationId" AS automation_id, j."clientId" AS client_id, j."stepOrder" AS step_number,
       j."trigger"::text AS trigger, j."channel"::text AS channel, j."status"::text AS status, j."variant" AS variant,
       j."runAt" AS run_at, j."sentAt" AS sent_at, j."cancelledAt" AS cancelled_at,
       j."skippedReason" AS skipped_reason, j."error" AS error, j."bookingId" AS booking_id,
       j."classSessionId" AS class_id
FROM public."AutomationJob" j WHERE j."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.automation_segments WITH (security_barrier = true) AS
SELECT t."automationId" AS automation_id, t."segmentId" AS segment_id
FROM public."AutomationSegmentTarget" t JOIN public."Automation" a ON a."id" = t."automationId"
WHERE a."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.automation_segment_members WITH (security_barrier = true) AS
SELECT m."automationId" AS automation_id, m."clientId" AS client_id, m."baseline" AS was_in_at_start,
       m."joinedAt" AS joined_at
FROM public."AutomationSegmentMember" m WHERE m."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.segments WITH (security_barrier = true) AS
SELECT s."id" AS id, s."name" AS name, s."description" AS description, s."rules" AS rules,
       s."clientCount" AS client_count, s."lastCalculated" AS counted_at, s."createdAt" AS created_at
FROM public."Segment" s WHERE s."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.email_link_clicks WITH (security_barrier = true) AS
SELECT k."id" AS id, split_part(split_part(k."link", '?', 1), '#', 1) AS link, k."clientId" AS client_id,
       k."campaignId" AS campaign_id, k."automationId" AS automation_id, k."messageId" AS message_id,
       k."clickedAt" AS clicked_at
FROM public."EmailLinkClick" k WHERE k."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.message_templates WITH (security_barrier = true) AS
SELECT t."id" AS id, t."name" AS name, t."type"::text AS channel, t."subject" AS subject, t."body" AS body
FROM public."MessageTemplate" t WHERE t."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.system_messages WITH (security_barrier = true) AS
SELECT t."id" AS id, 'EMAIL'::text AS channel, t."type"::text AS type, t."name" AS name, t."subject" AS subject,
       t."body" AS body, t."isEnabled" AS is_enabled
FROM public."SystemEmailTemplate" t WHERE t."studioId" = (SELECT breeze_private.current_studio())
UNION ALL
SELECT t."id", 'SMS'::text, t."type"::text, t."name", NULL::text, t."body", t."isEnabled"
FROM public."SystemSmsTemplate" t WHERE t."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.announcements WITH (security_barrier = true) AS
SELECT a."id" AS id, a."title" AS title, a."body" AS body, a."attempted" AS attempted, a."sent" AS sent,
       a."failed" AS failed, a."createdAt" AS sent_at
FROM public."StudioAnnouncement" a WHERE a."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.instagram_story_settings WITH (security_barrier = true) AS
SELECT s."id" AS id, s."isActive" AS is_active, s."maxPerDay" AS max_per_day, s."quietStart" AS quiet_from,
       s."quietEnd" AS quiet_until, s."classesPerStory" AS classes_per_story
FROM public."InstagramStorySettings" s WHERE s."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.instagram_story_rules WITH (security_barrier = true) AS
SELECT r."id" AS id, r."name" AS name, r."isActive" AS is_active, r."fillBelowPercent" AS fill_below_percent,
       r."hoursBefore" AS hours_before, r."classTypeIds" AS class_type_ids, r."locationIds" AS location_ids
FROM public."InstagramStoryRule" r WHERE r."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.instagram_stories WITH (security_barrier = true) AS
SELECT p."id" AS id, p."classSessionId" AS class_id, p."source" AS source,
       p."status" AS status, p."reason" AS reason, p."ruleId" AS rule_id, p."ruleName" AS rule_name,
       p."classStartTime" AS class_starts_at, p."bookedAtPost" AS booked_when_posted,
       p."capacityAtPost" AS capacity_when_posted, p."postedAt" AS posted_at, p."linkOpens" AS link_opens,
       p."replyCount" AS replies, p."errorMessage" AS error
FROM public."InstagramStoryPost" p WHERE p."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.social_accounts WITH (security_barrier = true) AS
SELECT a."id" AS id, a."platform"::text AS platform, a."username" AS handle, a."followerCount" AS followers,
       a."followingCount" AS following, a."postsCount" AS posts, a."isActive" AS is_active,
       a."lastSyncedAt" AS last_synced_at
FROM public."SocialMediaAccount" a WHERE a."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.social_auto_replies WITH (security_barrier = true) AS
SELECT f."id" AS id, f."accountId" AS social_account_id, f."name" AS name, f."triggerType"::text AS trigger,
       f."triggerKeywords" AS keywords, f."isActive" AS is_active, f."totalTriggered" AS triggered,
       f."totalResponded" AS responded, f."totalBooked" AS booked, f."createdAt" AS created_at
FROM public."SocialMediaFlow" f JOIN public."SocialMediaAccount" a ON a."id" = f."accountId"
WHERE a."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.social_tracking_links WITH (security_barrier = true) AS
SELECT l."id" AS id, l."code" AS code, l."campaign" AS campaign, l."source" AS source, l."medium" AS medium,
       l."clicks" AS clicks, l."conversions" AS conversions, l."revenue" AS revenue, l."createdAt" AS created_at
FROM public."SocialMediaTrackingLink" l WHERE l."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.ad_clips WITH (security_barrier = true) AS
SELECT c."id" AS id, c."title" AS title, c."status" AS status, c."durationSeconds" AS duration_seconds,
       c."transcriptStatus" AS transcript_status, c."taggedAt" AS tagged_at, c."createdAt" AS uploaded_at
FROM public."AdClip" c WHERE c."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.ad_plans WITH (security_barrier = true) AS
SELECT p."id" AS id, p."title" AS title, p."storylineTitle" AS storyline, p."variant" AS variant,
       p."lengthSeconds" AS length_seconds, p."status" AS status, p."decidedAt" AS decided_at, p."createdAt" AS created_at
FROM public."AdEditPlan" p WHERE p."studioId" = (SELECT breeze_private.current_studio());

-- ============================================================== Inbox & messages
-- Sent and received message text is shown, but every web link in it becomes "link to <site>": links
-- in emails and texts can carry a person's own sign-in, claim or form link.
CREATE OR REPLACE VIEW breeze.messages WITH (security_barrier = true) AS
SELECT m."id" AS id, m."clientId" AS client_id, m."channel"::text AS channel, m."direction"::text AS direction,
       m."status"::text AS status, m."subject" AS subject, regexp_replace(m."body", 'https?://([^/\s"''<>?#]+)[^\s"''<>]*', 'link to \1', 'g') AS body,
       m."campaignId" AS campaign_id, m."automationId" AS automation_id, m."sentAt" AS sent_at,
       m."deliveredAt" AS delivered_at, m."openedAt" AS opened_at, m."clickedAt" AS clicked_at,
       m."failedReason" AS failed_reason, m."createdAt" AS created_at
FROM public."Message" m WHERE m."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.inbox_conversations WITH (security_barrier = true) AS
SELECT c."id" AS id, c."clientId" AS client_id, c."status" AS status,
       c."assignedToUserId" AS assigned_to_user_id, c."lastReplyAt" AS last_reply_at,
       c."lastReplyById" AS last_reply_by_user_id, c."createdAt" AS created_at
FROM public."InboxConversation" c WHERE c."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.inbox_notes WITH (security_barrier = true) AS
SELECT n."id" AS id, n."clientId" AS client_id, n."kind" AS kind, n."method" AS method, n."body" AS note,
       n."createdByName" AS written_by, n."createdAt" AS created_at
FROM public."InboxConversationNote" n WHERE n."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.text_messages WITH (security_barrier = true) AS
SELECT t."id" AS id, t."clientId" AS client_id, t."kind" AS kind, t."direction" AS direction, t."status" AS status,
       t."skipReason" AS skip_reason, regexp_replace(t."body", 'https?://([^/\s"''<>?#]+)[^\s"''<>]*', 'link to \1', 'g') AS body, t."segments" AS segments,
       t."errorMessage" AS error, t."bookingId" AS booking_id, t."classSessionId" AS class_id, t."sentAt" AS sent_at, t."deliveredAt" AS delivered_at, t."createdAt" AS created_at
FROM public."StudioTextMessage" t WHERE t."studioId" = (SELECT breeze_private.current_studio());

-- ============================================================== Vault (online courses)
CREATE OR REPLACE VIEW breeze.vault_courses WITH (security_barrier = true) AS
SELECT c."id" AS id, c."title" AS title, c."category" AS category, c."difficulty" AS difficulty,
       c."audience"::text AS audience, c."pricingType"::text AS pricing_type, c."price" AS price, c."currency" AS currency,
       c."subscriptionPrice" AS subscription_price, c."subscriptionInterval" AS subscription_interval,
       c."accessType"::text AS access_type, c."isPublished" AS is_published,
       c."affiliateCommission" AS affiliate_commission_percent, c."includeInSubscription" AS in_subscription,
       c."enrollmentCount" AS enrollments, c."reviewCount" AS reviews, c."averageRating" AS average_rating, c."createdAt" AS created_at
FROM public."VaultCourse" c WHERE c."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.vault_course_instructors WITH (security_barrier = true) AS
SELECT i."id" AS id, i."courseId" AS course_id, i."teacherId" AS instructor_id, i."role" AS role
FROM public."VaultCourseInstructor" i JOIN public."VaultCourse" c ON c."id" = i."courseId"
WHERE c."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.vault_modules WITH (security_barrier = true) AS
SELECT m."id" AS id, m."courseId" AS course_id, m."title" AS title, m."order" AS sort_order,
       m."isPublished" AS is_published, m."dripDelay" AS drip_delay_days
FROM public."VaultModule" m JOIN public."VaultCourse" c ON c."id" = m."courseId"
WHERE c."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.vault_lessons WITH (security_barrier = true) AS
SELECT l."id" AS id, l."moduleId" AS module_id, m."courseId" AS course_id, l."title" AS title, l."order" AS sort_order,
       l."contentType" AS content_type, l."videoDuration" AS video_seconds, l."isPreview" AS is_free_preview,
       l."isPublished" AS is_published
FROM public."VaultLesson" l JOIN public."VaultModule" m ON m."id" = l."moduleId"
JOIN public."VaultCourse" c ON c."id" = m."courseId"
WHERE c."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.vault_enrollments WITH (security_barrier = true) AS
SELECT e."id" AS id, e."courseId" AS course_id, e."clientId" AS client_id, e."teacherId" AS instructor_id,
       e."status"::text AS status, e."enrolledAt" AS enrolled_at, e."expiresAt" AS expires_at,
       e."completedAt" AS completed_at, e."progressPercent" AS progress_percent, e."lessonsCompleted" AS lessons_completed,
       e."lastAccessedAt" AS last_watched_at, e."paidAmount" AS paid_amount, e."paidAt" AS paid_at
FROM public."VaultEnrollment" e JOIN public."VaultCourse" c ON c."id" = e."courseId"
WHERE c."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.vault_progress WITH (security_barrier = true) AS
SELECT p."id" AS id, p."enrollmentId" AS enrollment_id, p."lessonId" AS lesson_id, p."isCompleted" AS is_completed,
       p."completedAt" AS completed_at, p."watchedSeconds" AS watched_seconds, p."watchedPercent" AS watched_percent,
       p."quizScore" AS quiz_score, p."updatedAt" AS updated_at
FROM public."VaultProgress" p JOIN public."VaultEnrollment" e ON e."id" = p."enrollmentId"
JOIN public."VaultCourse" c ON c."id" = e."courseId"
WHERE c."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.vault_subscription_plans WITH (security_barrier = true) AS
SELECT p."id" AS id, p."name" AS name, p."audience"::text AS audience, p."monthlyPrice" AS monthly_price,
       p."quarterlyPrice" AS quarterly_price, p."yearlyPrice" AS yearly_price, p."currency" AS currency,
       p."includesAllCourses" AS all_courses, p."includesClasses" AS includes_classes,
       p."classCreditsPerMonth" AS class_credits_per_month, p."isActive" AS is_active
FROM public."VaultSubscriptionPlan" p WHERE p."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.vault_subscribers WITH (security_barrier = true) AS
SELECT s."id" AS id, s."planId" AS plan_id, s."clientId" AS client_id, s."teacherId" AS instructor_id,
       s."status" AS status, s."interval" AS billing_interval, s."paidAmount" AS paid_amount, s."startedAt" AS started_at,
       s."currentPeriodStart" AS period_start, s."currentPeriodEnd" AS period_end, s."cancelledAt" AS cancelled_at
FROM public."VaultSubscriber" s JOIN public."VaultSubscriptionPlan" p ON p."id" = s."planId"
WHERE p."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.vault_bundles WITH (security_barrier = true) AS
SELECT b."id" AS id, b."title" AS title, b."price" AS price, b."currency" AS currency,
       b."isSubscription" AS is_subscription, b."subscriptionInterval" AS subscription_interval,
       b."includesClasses" AS includes_classes, b."classCredits" AS class_credits, b."isPublished" AS is_published
FROM public."VaultBundle" b WHERE b."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.vault_bundle_courses WITH (security_barrier = true) AS
SELECT x."id" AS id, x."bundleId" AS bundle_id, x."courseId" AS course_id
FROM public."VaultBundleCourse" x JOIN public."VaultBundle" b ON b."id" = x."bundleId"
WHERE b."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.vault_bundle_subscriptions WITH (security_barrier = true) AS
SELECT s."id" AS id, s."bundleId" AS bundle_id, s."clientId" AS client_id, s."teacherId" AS instructor_id,
       s."status" AS status, s."startedAt" AS started_at, s."currentPeriodStart" AS period_start,
       s."currentPeriodEnd" AS period_end, s."cancelledAt" AS cancelled_at
FROM public."VaultBundleSubscription" s JOIN public."VaultBundle" b ON b."id" = s."bundleId"
WHERE b."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.vault_affiliate_links WITH (security_barrier = true) AS
SELECT l."id" AS id, l."courseId" AS course_id, l."teacherId" AS instructor_id, l."code" AS code,
       l."customCommission" AS commission_percent, l."clicks" AS clicks, l."conversions" AS sales,
       l."totalEarnings" AS total_earned, l."isActive" AS is_active, l."createdAt" AS created_at
FROM public."VaultAffiliateLink" l JOIN public."VaultCourse" c ON c."id" = l."courseId"
WHERE c."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.vault_affiliate_sales WITH (security_barrier = true) AS
SELECT s."id" AS id, s."affiliateLinkId" AS affiliate_link_id, s."enrollmentId" AS enrollment_id,
       s."saleAmount" AS sale_amount, s."commissionRate" AS commission_percent, s."commissionAmount" AS commission,
       s."status" AS status, s."paidAt" AS paid_at, s."createdAt" AS created_at
FROM public."VaultAffiliateSale" s JOIN public."VaultAffiliateLink" l ON l."id" = s."affiliateLinkId"
JOIN public."VaultCourse" c ON c."id" = l."courseId"
WHERE c."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.vault_reviews WITH (security_barrier = true) AS
SELECT r."id" AS id, r."courseId" AS course_id, r."clientId" AS client_id, r."teacherId" AS instructor_id,
       r."rating" AS rating, r."title" AS title, r."content" AS review, r."isApproved" AS is_approved,
       r."isFeatured" AS is_featured, r."helpfulCount" AS helpful_votes, r."createdAt" AS created_at
FROM public."VaultReview" r JOIN public."VaultCourse" c ON c."id" = r."courseId"
WHERE c."studioId" = (SELECT breeze_private.current_studio());

-- ============================================================== Store (merch)
CREATE OR REPLACE VIEW breeze.store_settings WITH (security_barrier = true) AS
SELECT s."id" AS id, s."isEnabled" AS is_enabled, s."storeName" AS name, s."showOnBookingEmbed" AS on_booking_page,
       s."freeShippingThreshold" AS free_shipping_over, s."flatShippingRate" AS shipping_price, s."updatedAt" AS updated_at
FROM public."StudioStore" s WHERE s."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.store_products WITH (security_barrier = true) AS
SELECT sp."id" AS id, sp."productId" AS catalogue_product_id, COALESCE(sp."customTitle", p."name") AS name,
       p."category"::text AS category, sp."price" AS price, sp."compareAtPrice" AS was_price, p."baseCost" AS cost_price,
       sp."isActive" AS is_active
FROM public."StudioProduct" sp JOIN public."StudioStore" s ON s."id" = sp."storeId"
JOIN public."Product" p ON p."id" = sp."productId"
WHERE s."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.store_product_variants WITH (security_barrier = true) AS
SELECT v."id" AS id, v."studioProductId" AS store_product_id, pv."name" AS name, pv."size" AS size, pv."color" AS colour,
       v."price" AS price, v."isActive" AS is_active
FROM public."StudioProductVariant" v JOIN public."StudioProduct" sp ON sp."id" = v."studioProductId"
JOIN public."StudioStore" s ON s."id" = sp."storeId"
JOIN public."ProductVariant" pv ON pv."id" = v."variantId"
WHERE s."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.store_orders WITH (security_barrier = true) AS
SELECT o."id" AS id, o."orderNumber" AS order_number, o."clientId" AS client_id, o."status"::text AS status,
       o."fulfillmentMethod"::text AS fulfilment, o."subtotal" AS subtotal, o."shippingCost" AS shipping,
       o."taxAmount" AS tax, o."discount" AS discount, o."total" AS total, o."paymentStatus" AS payment_status,
       o."paidAt" AS paid_at, o."paymentId" AS payment_id, o."studioEarnings" AS studio_earnings,
       o."platformFee" AS platform_fee, o."payoutStatus" AS payout_status, o."createdAt" AS ordered_at
FROM public."MerchOrder" o JOIN public."StudioStore" s ON s."id" = o."storeId"
WHERE s."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.store_order_items WITH (security_barrier = true) AS
SELECT i."id" AS id, i."orderId" AS order_id, i."studioProductId" AS store_product_id, i."productName" AS product,
       i."variantName" AS variant, i."quantity" AS quantity, i."unitPrice" AS unit_price, i."totalPrice" AS total_price,
       i."fulfilledQuantity" AS fulfilled_quantity
FROM public."MerchOrderItem" i JOIN public."MerchOrder" o ON o."id" = i."orderId"
JOIN public."StudioStore" s ON s."id" = o."storeId"
WHERE s."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.store_affiliate_links WITH (security_barrier = true) AS
SELECT l."id" AS id, l."teacherId" AS instructor_id, l."platform"::text AS platform, l."title" AS title,
       l."studioProductId" AS store_product_id, l."isActive" AS is_active, l."createdAt" AS created_at
FROM public."StudioStoreAffiliateLink" l JOIN public."StudioStore" s ON s."id" = l."storeId"
WHERE s."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.sample_orders WITH (security_barrier = true) AS
SELECT o."id" AS id, o."status"::text AS status, o."subtotal" AS subtotal, o."shippingCost" AS shipping,
       o."discount" AS discount, o."total" AS total, o."shippedAt" AS shipped_at, o."deliveredAt" AS delivered_at,
       o."createdAt" AS ordered_at
FROM public."SampleOrder" o JOIN public."StudioStore" s ON s."id" = o."storeId"
WHERE s."studioId" = (SELECT breeze_private.current_studio());

-- ============================================================== Forms & waivers (never the answers)
CREATE OR REPLACE VIEW breeze.forms WITH (security_barrier = true) AS
SELECT f."id" AS id, f."title" AS title, f."type"::text AS type, f."status"::text AS status,
       f."isRequired" AS is_required, f."deletedAt" AS deleted_at, f."createdAt" AS created_at
FROM public."ClientFormTemplate" f WHERE f."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.form_submissions WITH (security_barrier = true) AS
SELECT s."id" AS id, s."templateId" AS form_id, s."clientId" AS client_id, s."requestId" AS form_request_id,
       s."status"::text AS status, s."submittedAt" AS submitted_at, s."signedAt" AS signed_at
FROM public."ClientFormSubmission" s WHERE s."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.form_requests WITH (security_barrier = true) AS
SELECT r."id" AS id, r."templateId" AS form_id, r."clientId" AS client_id, r."snapshotTitle" AS title,
       r."status"::text AS status, r."deliveryChannel"::text AS sent_by, r."sentAt" AS sent_at, r."openedAt" AS opened_at,
       r."completedAt" AS completed_at,
       r."createdAt" AS created_at
FROM public."ClientFormRequest" r WHERE r."studioId" = (SELECT breeze_private.current_studio());

-- ============================================================== Team & pay
CREATE OR REPLACE VIEW breeze.pay_rates WITH (security_barrier = true) AS
SELECT r."id" AS id, r."teacherId" AS instructor_id, r."type"::text AS type, r."rate" AS rate, r."currency" AS currency,
       r."classTypeRates" AS class_type_rates, r."updatedAt" AS updated_at
FROM public."TeacherPayRate" r JOIN public."Teacher" t ON t."id" = r."teacherId"
WHERE t."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.instructor_invoices WITH (security_barrier = true) AS
SELECT i."id" AS id, i."teacherId" AS instructor_id, i."invoiceNumber" AS invoice_number, i."status"::text AS status,
       i."periodStart" AS period_start, i."periodEnd" AS period_end, i."subtotal" AS subtotal, i."tax" AS tax,
       i."taxRate" AS tax_rate_percent, i."total" AS total, i."currency" AS currency, i."notes" AS notes,
       i."sentAt" AS sent_at, i."paidAt" AS paid_at, i."paidAmount" AS paid_amount, i."paymentMethod" AS paid_by,
       i."createdAt" AS created_at
FROM public."TeacherInvoice" i WHERE i."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.time_off_requests WITH (security_barrier = true) AS
SELECT r."id" AS id, r."teacherId" AS instructor_id, r."type"::text AS type, r."status"::text AS status,
       r."startDate" AS start_date, r."endDate" AS end_date, r."reasonText" AS reason, r."adminNotes" AS owner_notes,
       r."approvedAt" AS approved_at, r."createdAt" AS requested_at
FROM public."TimeOffRequest" r WHERE r."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.time_off_balances WITH (security_barrier = true) AS
SELECT b."id" AS id, b."teacherId" AS instructor_id, b."year" AS year, b."annualLeaveEntitledDays" AS holiday_days_allowed,
       b."annualLeaveUsedDays" AS holiday_days_used, b."sickPaidEntitledDays" AS paid_sick_days_allowed,
       b."sickPaidUsedDays" AS paid_sick_days_used, b."lastRecalculatedAt" AS worked_out_at
FROM public."TimeOffBalance" b WHERE b."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.staff_pay_profiles WITH (security_barrier = true) AS
SELECT w."id" AS id, w."teacherId" AS instructor_id, w."displayName" AS name, w."role" AS role,
       w."payType"::text AS pay_type, w."hourlyRateMinor" AS hourly_rate_cents, w."perClassRateMinor" AS per_class_cents,
       w."annualSalaryMinor" AS annual_salary_cents, w."currency" AS currency,
       w."holidayAccrualPercent" AS holiday_accrual_percent, w."employerCostPercent" AS employer_cost_percent,
       w."countClassesAsHours" AS classes_count_as_hours, w."startDate" AS start_date, w."endDate" AS end_date,
       w."isActive" AS is_active, w."locationId" AS location_id
FROM public."StaffWageProfile" w WHERE w."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.staff_hours WITH (security_barrier = true) AS
SELECT e."id" AS id, e."profileId" AS staff_pay_profile_id, e."date" AS date, e."kind"::text AS kind,
       e."hours" AS hours, e."note" AS note, e."createdAt" AS created_at
FROM public."StaffTimeEntry" e WHERE e."studioId" = (SELECT breeze_private.current_studio());

-- ============================================================== Accounting
CREATE OR REPLACE VIEW breeze.recurring_costs WITH (security_barrier = true) AS
SELECT r."id" AS id, r."name" AS name, r."payee" AS payee, r."category"::text AS category, r."method"::text AS paid_by,
       r."amountMinor" AS amount_cents, r."currency" AS currency, r."vatRatePercent" AS vat_rate_percent,
       r."frequency"::text AS frequency, r."startDate" AS start_date, r."endDate" AS end_date, r."notes" AS notes,
       r."isActive" AS is_active, r."locationId" AS location_id
FROM public."AccountingRecurringCost" r WHERE r."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.expenses WITH (security_barrier = true) AS
SELECT e."id" AS id, e."date" AS date, e."supplier" AS supplier, e."description" AS description,
       e."category"::text AS category, e."method"::text AS paid_by, e."amountMinor" AS amount_cents,
       e."vatMinor" AS vat_cents, e."vatRatePercent" AS vat_rate_percent, e."currency" AS currency, e."notes" AS notes,
       e."locationId" AS location_id, e."recurringCostId" AS recurring_cost_id, e."receiptId" AS receipt_id
FROM public."AccountingExpense" e WHERE e."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.receipts WITH (security_barrier = true) AS
SELECT r."id" AS id, r."receiptDate" AS receipt_date, r."folderMonth" AS month, r."category"::text AS category,
       r."supplier" AS supplier, r."totalMinor" AS total_cents, r."vatMinor" AS vat_cents, r."currency" AS currency,
       r."readStatus"::text AS read_status, r."locationId" AS location_id, r."createdAt" AS uploaded_at
FROM public."AccountingReceipt" r WHERE r."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.accountant_settings WITH (security_barrier = true) AS
SELECT a."studioId" AS id, a."accountantName" AS accountant_name, a."isEnabled" AS is_enabled, a."sendDay" AS send_day,
       a."includeReceipts" AS includes_receipts, a."copyOwner" AS copies_owner, a."lastSentMonth" AS last_sent_month
FROM public."AccountantSettings" a WHERE a."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.accountant_sends WITH (security_barrier = true) AS
SELECT s."id" AS id, s."month" AS month, s."status" AS status, s."trigger" AS trigger, s."sentAt" AS sent_at,
       s."error" AS error, s."createdAt" AS created_at
FROM public."AccountantMonthlySend" s WHERE s."studioId" = (SELECT breeze_private.current_studio());

-- ============================================================== Website
CREATE OR REPLACE VIEW breeze.website_visitors WITH (security_barrier = true) AS
SELECT v."id" AS id, v."firstVisit" AS first_visit, v."lastVisit" AS last_visit,
       v."totalVisits" AS visits, v."totalPageViews" AS page_views, v."device" AS device, v."country" AS country, v."city" AS city, v."firstSource" AS first_source,
       v."firstMedium" AS first_medium, v."hasConverted" AS converted, v."clientId" AS client_id
FROM public."WebsiteVisitor" v WHERE v."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.website_events WITH (security_barrier = true) AS
SELECT e."id" AS id, e."visitorId" AS visitor_id, e."sessionId" AS session_id, e."type"::text AS type,
       e."pagePath" AS page_path, e."pageTitle" AS page_title, e."eventName" AS event_name,
       split_part(split_part(e."referrer", '?', 1), '#', 1) AS referrer, e."utmSource" AS utm_source,
       e."utmMedium" AS utm_medium, e."utmCampaign" AS utm_campaign, e."createdAt" AS created_at
FROM public."WebsiteEvent" e WHERE e."studioId" = (SELECT breeze_private.current_studio());

-- ============================================================== Studio settings
CREATE OR REPLACE VIEW breeze.studio_settings WITH (security_barrier = true) AS
SELECT s."id" AS id, s."name" AS name, s."timezone" AS timezone, s."country"::text AS country,
       s."stripeCurrency" AS currency, s."nonRefundableCancellationHours" AS late_cancel_hours,
       s."requiresClassSwapApproval" AS swaps_need_approval, s."locationScopedCreditsEnabled" AS credits_per_location,
       s."invoicesEnabled" AS invoices_on, s."employeesEnabled" AS employees_on, s."timeOffEnabled" AS time_off_on
FROM public."Studio" s WHERE s."id" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.feature_settings WITH (security_barrier = true) AS
SELECT f."id" AS id, f."key" AS setting, f."value" #>> '{}' AS value, f."updatedById" AS changed_by_user_id,
       f."updatedAt" AS changed_at
FROM public."StudioFeatureSetting" f WHERE f."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.booking_settings WITH (security_barrier = true) AS
SELECT c."id" AS id,
       CASE WHEN jsonb_typeof(c."bookingFlowConfig" -> 'normal' -> 'maxAdvanceBookingDays') = 'number'
            THEN (c."bookingFlowConfig" -> 'normal' ->> 'maxAdvanceBookingDays')::numeric END AS book_ahead_days,
       CASE WHEN jsonb_typeof(c."bookingFlowConfig" -> 'normal' -> 'memberMaxAdvanceBookingDays') = 'number'
            THEN (c."bookingFlowConfig" -> 'normal' ->> 'memberMaxAdvanceBookingDays')::numeric END AS member_book_ahead_days,
       c."bookingFlowConfig" -> 'normal' ->> 'bookingStartDate' AS bookings_open_from,
       c."bookingFlowConfig" -> 'normal' ->> 'introOfferEligibility' AS welcome_offer_for,
       COALESCE(c."giftCreditConfig" ->> 'enabled' = 'true', false) AS gift_vouchers_on,
       c."waitlistEmailEnabled" AS waitlist_mail_on, c."waitlistSmsEnabled" AS waitlist_text_on,
       c."waitlistChatEnabled" AS waitlist_app_on, c."reviewAutoPublishMinRating" AS reviews_auto_publish_from_rating
FROM public."StudioAppConfig" c WHERE c."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.text_settings WITH (security_barrier = true) AS
SELECT t."id" AS id, t."provider" AS provider, t."isVerified" AS is_verified, t."monthlyLimit" AS monthly_limit,
       t."currentMonthUsage" AS used_this_month, t."connectedAt" AS connected_at
FROM public."StudioSmsConfig" t WHERE t."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.website_tracking WITH (security_barrier = true) AS
SELECT w."id" AS id, w."websiteUrl" AS website, w."platform" AS platform, w."isEnabled" AS is_enabled,
       w."updatedAt" AS updated_at
FROM public."WebsiteAnalyticsConfig" w WHERE w."studioId" = (SELECT breeze_private.current_studio());

-- ============================================================== CURRENT leaderboards (this studio and its instructors)
CREATE OR REPLACE VIEW breeze.leaderboard_entries WITH (security_barrier = true) AS
SELECT e."id" AS id, l."name" AS leaderboard, l."category"::text AS category, l."timeframe"::text AS timeframe,
       l."metricName" AS metric, p."name" AS period, p."startDate" AS period_start, p."endDate" AS period_end,
       e."teacherId" AS instructor_id, e."score" AS score, e."rank" AS rank,
       e."previousRank" AS previous_rank
FROM public."LeaderboardEntry" e JOIN public."LeaderboardPeriod" p ON p."id" = e."periodId"
JOIN public."Leaderboard" l ON l."id" = p."leaderboardId"
WHERE e."studioId" = (SELECT breeze_private.current_studio())
UNION ALL
SELECT e."id", l."name", l."category"::text, l."timeframe"::text, l."metricName", p."name", p."startDate", p."endDate",
       e."teacherId", e."score", e."rank", e."previousRank"
FROM public."LeaderboardEntry" e JOIN public."Teacher" t ON t."id" = e."teacherId"
JOIN public."LeaderboardPeriod" p ON p."id" = e."periodId"
JOIN public."Leaderboard" l ON l."id" = p."leaderboardId"
WHERE e."studioId" IS NULL AND t."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.leaderboard_wins WITH (security_barrier = true) AS
SELECT w."id" AS id, l."name" AS leaderboard, p."name" AS period, w."teacherId" AS instructor_id, w."position" AS position,
       w."finalScore" AS score, z."name" AS prize, w."prizeStatus" AS prize_status, w."claimedAt" AS claimed_at,
       w."createdAt" AS won_at
FROM public."LeaderboardWinner" w JOIN public."LeaderboardPeriod" p ON p."id" = w."periodId"
JOIN public."Leaderboard" l ON l."id" = p."leaderboardId" JOIN public."LeaderboardPrize" z ON z."id" = w."prizeId"
WHERE w."studioId" = (SELECT breeze_private.current_studio())
UNION ALL
SELECT w."id", l."name", p."name", w."teacherId", w."position", w."finalScore", z."name", w."prizeStatus",
       w."claimedAt", w."createdAt"
FROM public."LeaderboardWinner" w JOIN public."Teacher" t ON t."id" = w."teacherId"
JOIN public."LeaderboardPeriod" p ON p."id" = w."periodId"
JOIN public."Leaderboard" l ON l."id" = p."leaderboardId" JOIN public."LeaderboardPrize" z ON z."id" = w."prizeId"
WHERE w."studioId" IS NULL AND t."studioId" = (SELECT breeze_private.current_studio());

CREATE OR REPLACE VIEW breeze.badges WITH (security_barrier = true) AS
SELECT e."id" AS id, b."name" AS badge, b."rarity" AS rarity, e."teacherId" AS instructor_id, e."earnedAt" AS earned_at
FROM public."EarnedBadge" e JOIN public."LeaderboardBadge" b ON b."id" = e."badgeId"
WHERE e."studioId" = (SELECT breeze_private.current_studio())
UNION ALL
SELECT e."id", b."name", b."rarity", e."teacherId", e."earnedAt"
FROM public."EarnedBadge" e JOIN public."Teacher" t ON t."id" = e."teacherId"
JOIN public."LeaderboardBadge" b ON b."id" = e."badgeId"
WHERE e."studioId" IS NULL AND t."studioId" = (SELECT breeze_private.current_studio());

-- ============================================================== Requests to CURRENT (physio, training)
CREATE OR REPLACE VIEW breeze.service_requests WITH (security_barrier = true) AS
SELECT r."id" AS id, 'SERVICE'::text AS source, r."type"::text AS type, r."title" AS title, r."status"::text AS status,
       r."requesterTeacherId" AS instructor_id, r."attendeeCount" AS attendees, r."scheduledStart" AS scheduled_for,
       r."estimatedCost" AS estimated_cost, r."finalCost" AS final_cost, r."createdAt" AS requested_at
FROM public."StudioServiceRequest" r WHERE r."studioId" = (SELECT breeze_private.current_studio())
UNION ALL
SELECT r."id", 'TRAINING'::text, r."trainingType", r."title", r."status"::text, NULL::text, r."attendeeCount",
       r."scheduledDate", r."estimatedCost", r."finalCost", r."createdAt"
FROM public."TrainingRequest" r WHERE r."studioId" = (SELECT breeze_private.current_studio());

GRANT USAGE ON SCHEMA breeze TO breeze_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA breeze TO breeze_reader;
