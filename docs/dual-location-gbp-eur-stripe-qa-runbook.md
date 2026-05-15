# Dual-Location GBP/EUR Stripe QA Runbook

Date: 2026-05-14
Scope: staging-only validation for a real studio with one Northern Ireland location using GBP and one Ireland location using EUR.

This runbook is required before enabling live payments for a dual-location GBP/EUR studio. It does not approve production rollout by itself.

The canonical blocker/access map for this runbook is the "Access / Blocker / Approval Matrix" in `docs/platform-completion-prompt-artifact-checklist-2026-05-14.md`. If any access item below is missing, record it in the consolidated blocker report, skip the blocked test, and continue with any unblocked staging work.

## 2026-05-15 Staging Test-Mode Result

Status: PASS/PARTIAL for staging test mode. Not a production/live-payment approval.

- Studio: `current-demo-admin`.
- Northern Ireland/GBP QA location: `QA Northern Ireland GBP`.
- Ireland/EUR QA location: `QA Ireland EUR`.
- GBP connected test account: `acct_1TXLFIJz0l5vhl75`, charges-enabled and mapped as the default GBP account.
- EUR connected test account: `acct_1TXLFRJw6CeZq6W1`, charges-enabled and mapped to the Ireland/EUR location.
- Staging webhook: `we_1TXKwyFYkU4eJD3SldyfctvJ` at `https://pilates-v4-git-staging-soulflow.vercel.app/api/webhooks/stripe`.
- GBP deployed booking payment: PaymentIntent `pi_3TXLIWJz0l5vhl751JbBAzH1`, app payment `cmp6x95nt0006rvtkoxdl4lwd`, booking `cmp6xbjeo000grvtkhhuw76d6`, refund `re_3TXLIWJz0l5vhl7519CXO7ej`.
- EUR deployed booking payment: PaymentIntent `pi_3TXLJ3Jw6CeZq6W10j2Ms1eT`, app payment `cmp6x9vbe000drvtk4jrgq83l`, booking `cmp6xbquk000jrvtkov0r2sy1`, refund `re_3TXLJ3Jw6CeZq6W10OzlnJti`.
- Result: both deployed public booking payments routed to the correct connected account and currency, both confirmed bookings, both full refunds reconciled through the webhook, and both bookings ended `CANCELLED` with payments `REFUNDED`.
- Account-scoped customer result: approved client `seelobuilds@gmail.com` (`cmp6x93aa0001rvtkdrdvupq6`) has separate connected-account customers in staging, GBP `cus_UWO4ogIaHr9wqJ` on `acct_1TXLFIJz0l5vhl75` and EUR `cus_UWPfLz2CUFFcya` on `acct_1TXLFRJw6CeZq6W1`. Stripe retrieval succeeded in each owning account and returned `resource_missing` in the opposite account, proving this dual-currency client does not reuse a customer across accounts.
- Additional report/no-refund probes: GBP PaymentIntent `pi_3TXLcnJz0l5vhl750YE86kNn`, app payment `cmp6y03pl000orvtkb2pmmuoq`; EUR PaymentIntent `pi_3TXLd4Jw6CeZq6W10tEC8QYf`, app payment `cmp6y0h66000wrvtk7opbdp58`. They were first used for report separation, then moved into the May 2026 no-refund cancellation dataset.
- Reporting result: earlier June 2026 owner reports returned 200 for both QA locations before those bookings were repurposed for cancellation QA. A fresh EUR staging fixture on 2026-05-15 created PaymentIntent `pi_3TXRTxJw6CeZq6W11WAr6Qct`, app payment `cmp7bepgk0005xhe4gsmlc28l`, booking `cmp7betes0008xhe47yajamc0`, and QA session `cmp7bekx60001viwzm2a9osrt` on connected account `acct_1TXLFRJw6CeZq6W1`; 30-day EUR and Ireland/EUR location reports now show revenue `75` with 1 revenue drilldown row, and owner browser report QA showed `€75.00` in `/tmp/pilates-report-eur-staging.png`. Combined presentation QA also passed: raw `currency=all` returned mixed total `13330`, but the owner UI currency dropdown only exposes `GBP` and `EUR`, with no all-currency option, and screenshot `/tmp/pilates-report-currency-switcher-staging.png` captured the switcher behavior.
- Remaining partial items: production/live-account review. Hosted store Checkout success, report screenshot/manual dashboard comparison for GBP/EUR filtered views, failed-payment, recurring subscriptions, class-pack/credit bookings, non-refundable cancellations, manual charges, store Checkout expiry, and combined presentation guard paths have passed in test mode.

## Safety Rules

- Do not touch production while running this plan.
- Use Stripe test mode only.
- Use the staging database and staging deployment only.
- PR #185 is already merged to `staging`; do not touch PR #184 or `main` based on this runbook.
- Do not treat local routing tests as enough. This plan requires two real connected Stripe test accounts and deployed staging webhooks.

## Required Access

- Charlie approval to run Stripe test-mode payments only, plus explicit confirmation that no live payments will be run.
- Staging owner/HQ account that can create or edit studios, locations, feature flags, pricing, and payment settings.
- Staging Supabase access for read-only verification where needed.
- Stripe test-mode dashboard access with Connect enabled.
- Two Stripe connected test accounts:
  - Northern Ireland account, assigned to GBP.
  - Ireland account, assigned to EUR.
- Staging Stripe webhook endpoint and signing secret.
- Required webhook events configured for payment success, payment failure, checkout completion/expiry, refund, subscription invoice paid/failed, and subscription updates/cancellation where applicable.
- Test client account and test payment method.
- Optional but recommended: owner, teacher, and client browser sessions for end-to-end role checks.

## Setup Checklist

1. Create or select the test studio on staging.
2. Create the Northern Ireland location and set its currency to GBP.
3. Create the Ireland location and set its currency to EUR.
4. Connect the GBP Stripe test account.
5. Connect the EUR Stripe test account.
6. Label each connected account clearly in HQ/studio settings.
7. Assign the Northern Ireland location to the GBP account.
8. Assign the Ireland location to the EUR account.
9. Confirm both connected accounts show usable onboarding/status in the app.
10. Confirm neither location falls back to the wrong default account.

Done means each location has one clear currency and one clear Stripe account assignment, and the UI does not allow ambiguity.

## Booking Payment Tests

1. Create a GBP class at the Northern Ireland location.
2. Create a EUR class at the Ireland location.
3. Book the GBP class as a client.
4. Confirm Stripe creates the payment on the GBP connected account.
5. Confirm the amount is in GBP with correct minor-unit handling.
6. Confirm the booking becomes confirmed after payment success.
7. Book the EUR class as the same client.
8. Confirm Stripe creates the payment on the EUR connected account.
9. Confirm the amount is in EUR with correct minor-unit handling.
10. Confirm the booking becomes confirmed after payment success.

Done means location choice drives the Stripe account and currency for both bookings.

## Customer Mapping Tests

1. Use the same client for at least one GBP payment and one EUR payment.
2. Verify the app stores account-scoped Stripe customer mappings.
3. Confirm the GBP payment uses the customer mapping for the GBP connected account.
4. Confirm the EUR payment uses the customer mapping for the EUR connected account.
5. Confirm the app does not reuse a Stripe customer from the wrong connected account.

Done means one app client can safely transact with both connected accounts without cross-account customer leakage.

## Refund And Cancellation Tests

1. Cancel a GBP booking outside the non-refundable window.
2. Confirm the refund is issued through the original GBP connected account.
3. Confirm the refund amount/currency are GBP.
4. Confirm booking, credit, email copy, and reporting reflect the refund correctly.
5. Cancel a EUR booking outside the non-refundable window.
6. Confirm the refund is issued through the original EUR connected account.
7. Confirm the refund amount/currency are EUR.
8. Cancel one booking inside the non-refundable window for each currency.
9. Confirm the policy outcome, credit restore/forfeit, and reporting attribution are correct.

Done means every refund and cancellation outcome uses the original account and currency, not the current default.

## Subscription And Manual Charge Tests

1. Create or select a GBP subscription/recurring product for the Northern Ireland location.
2. Confirm subscription creation routes to the GBP account and GBP currency.
3. Create or select a EUR subscription/recurring product for the Ireland location.
4. Confirm subscription creation routes to the EUR account and EUR currency.
5. Run a manual GBP charge for the client.
6. Run a manual EUR charge for the client.
7. Confirm both charges reconcile to the correct connected account and client profile.

Current evidence: the recurring subscription invoice-refresh fix passed on the staging alias `https://pilates-v4-git-staging-soulflow.vercel.app` for GBP account `acct_1TXLFIJz0l5vhl75` with PaymentIntent `pi_3TXMl5Jz0l5vhl751NxLuk46`, booking `cmp70lq180008vs9wtqb6un3j`, and canceled test subscription `sub_1TXMl4Jz0l5vhl75qXK7XkO1`; and for EUR account `acct_1TXLFRJw6CeZq6W1` with PaymentIntent `pi_3TXMpvJw6CeZq6W11HooNFaB`, booking `cmp70s60p000jvs9w07ayee52`, and canceled test subscription `sub_1TXMpvJw6CeZq6W1rnAlnr4Z`. Staff-initiated manual charges also passed after PR #187: GBP payment `cmp7258zu0001rh6ld0u4ax6z` / PaymentIntent `pi_3TXNR3Jz0l5vhl751IxAPjEV` on `acct_1TXLFIJz0l5vhl75`, and EUR payment `cmp7257pp0001gj6ww2jagro4` / PaymentIntent `pi_3TXNR1Jw6CeZq6W10T2uiuL8` on `acct_1TXLFRJw6CeZq6W1`.

## Store And Add-On Tests

1. Create or select a store product for the GBP location if store checkout is location-aware for this studio.
2. Confirm checkout routes to the GBP account and GBP currency.
3. Create or select a store product for the EUR location if applicable.
4. Confirm checkout routes to the EUR account and EUR currency.
5. Test a booking add-on for the GBP class.
6. Test a booking add-on for the EUR class.
7. Confirm order attribution, stock movement, receipt copy, and reporting are correct.

Done means store and add-on payments do not bypass the location/currency routing rules.

## Webhook Reconciliation Tests

Configure the deployed staging Stripe webhook for both connected accounts and verify:

- Payment success.
- Payment failure.
- Checkout completed.
- Checkout expired.
- Refund created/updated.
- Subscription invoice paid.
- Subscription invoice failed.
- Subscription canceled or updated where applicable.

Done means every provider event reconciles against the correct connected account, payment record, booking/order/subscription, and currency.

## Reporting Tests

1. Open owner reports on staging.
2. Filter to the Northern Ireland location.
3. Confirm revenue, bookings, refunds, cancellations, store revenue, and subscriptions show GBP-only data.
4. Filter to the Ireland location.
5. Confirm the same metrics show EUR-only data.
6. Use any currency filter/switcher available and verify it matches location filters.
7. Open drilldowns for headline figures.
8. Confirm drilldown rows match the headline totals.
9. Confirm combined views do not silently add GBP and EUR into one misleading total.

Done means the studio owner can understand each location/currency separately and cannot mistake mixed-currency totals for a single-currency number.

## Mobile Bootstrap Tests

1. Run mobile bootstrap for the owner role.
2. Confirm the mobile payload exposes the correct payment/location/currency setup.
3. Run mobile bootstrap for teacher/client roles where relevant.
4. Confirm hidden/disabled payment or store surfaces remain hidden by feature flags.

Done means mobile clients receive enough location/currency/payment context to avoid wrong-account checkout paths.

## Evidence To Capture

- Staging studio identifier and location identifiers.
- Connected Stripe account IDs, redacted enough for sharing but distinguishable.
- Payment IDs for GBP and EUR booking tests.
- Refund IDs for GBP and EUR tests.
- Subscription IDs for GBP and EUR tests.
- Webhook event IDs for success, failure, refund, and subscription cases.
- Screenshots or exports of location/currency-filtered reports.
- Notes on any skipped path and the exact reason it was skipped.

## Go / No-Go

Go for live dual-location payments only when:

- PR #185 remains merged to staging with no new blocking regressions.
- Authenticated staging QA passes or remaining manual-only items are explicitly accepted.
- This runbook passes in Stripe test mode for the payment paths required at launch.
- Provider/device preflight no longer blocks the payment-critical categories.
- Production SQL/RLS is verified after explicit production approval.
- A human approves production smoke and live payment enablement.

No-go if any of the following are true:

- GitHub Actions is blocked or red.
- Either connected account is missing, disabled, or ambiguously assigned.
- Any payment routes to the wrong account or wrong currency.
- Refunds do not use the original account.
- Reports silently mix GBP and EUR.
- Webhooks cannot reconcile connected-account events on staging.
- Charlie has not approved test-mode payment QA or has not explicitly confirmed that no live payments will be run.
