# Platform Manual QA Runbook - 2026-05-19

Project: Pilates v4 / The Current
Target environment: staging only unless a step explicitly says production and production approval exists
Canonical staging URL: `https://staging.thecurrent.app`

## Ground Rules

- Do not touch production without explicit written approval.
- Do not merge or modify PR #184 / `main` without explicit written approval.
- Use approved test inboxes only unless a team lead approves another test recipient.
- Do not send real marketing blasts.
- Record screenshots, URLs, timestamps, account used, and pass/fail notes for every manual check.
- If a provider dashboard or credential is missing, mark the step `BLOCKED` and name the missing access.
- If a step is skipped because it is future scope, mark it `SKIPPED/FUTURE` and name the person who accepted that scope.

## Evidence Template

Use this for each QA pass:

```text
Area:
Tester:
Date/time:
Environment:
Account/role:
URL or provider dashboard:
Steps executed:
Expected result:
Actual result:
Status: PASS / FAIL / BLOCKED / SKIPPED
Artifacts: screenshots, message ids, order ids, booking ids, payment ids, logs
Notes:
```

## 1. Pre-flight Branch And Deployment Check

1. Confirm local branch is `staging`.
2. Confirm `staging` is synced with `origin/staging`.
3. Confirm no tracked local changes exist before starting manual QA.
4. Confirm `https://staging.thecurrent.app` returns HTTP 200.
5. Confirm GitHub checks on the current staging head are green for CI, Reporting Smoke, and iOS Native Smoke.
6. Confirm the current Vercel staging deployment is Ready and aliased to `https://staging.thecurrent.app`.

Expected result:

- Branch is `staging`.
- Local and remote are not ahead/behind.
- Staging returns 200.
- Current staging checks are green.

Useful commands:

```bash
git status --short --branch
git fetch origin staging
git rev-list --left-right --count staging...origin/staging
curl -I -L https://staging.thecurrent.app
gh run list --branch staging --limit 10
```

## 2. Public And Tenant Smoke

1. Open `https://staging.thecurrent.app`.
2. Open `/login`.
3. Open `/book-demo`.
4. Open `/demo/store`.
5. Open the current demo tenant booking page.
6. Open the current demo tenant embed page.
7. Open the current demo tenant vault/embed route.
8. Confirm no visible server error, Prisma error, hydration error, broken layout, or auth loop.
9. Confirm `/api/debug-stripe` is protected and does not expose debug data publicly.

Expected result:

- Public routes load.
- Protected/debug route stays protected.
- Tenant public routes render without runtime markers.

Automated baseline already passed:

```bash
TEST_BASE_URL=https://staging.thecurrent.app pnpm test:smoke
```

## 3. Owner Web QA

Use a staging owner account for `current-demo-admin`.

1. Log in as owner.
2. Open `/studio`.
3. Open `/studio/schedule`.
4. Create or inspect a class.
5. Open a class detail page.
6. Confirm booking counts, client alerts, health/class notes, teacher, location, and timezone display correctly.
7. Open `/studio/clients`.
8. Search for a client.
9. Open client profile.
10. Confirm profile tabs render: overview, bookings, communications, commerce/purchases, notes/forms where enabled.
11. Create and edit a non-destructive test note.
12. Open `/studio/inbox`.
13. Confirm thread list, client thread, and composer render.
14. Open `/studio/marketing`.
15. Open campaigns, automations, segments, and templates pages.
16. Open `/studio/store`.
17. Confirm order list, product list, revenue cards, and pending order states.
18. Open `/studio/reports`.
19. Confirm filters, currency selector, report cards, and drilldown modal render.
20. Open `/studio/settings`, `/studio/settings/forms`, and email/settings pages.

Expected result:

- Owner can navigate all enabled modules.
- Disabled modules are hidden or blocked according to feature visibility.
- No console/page errors.
- No mixed-currency presentation issue.
- Test edits are scoped and reversible.

Record:

- Screenshots of dashboard, reports, store, client profile, marketing, forms.
- Any console errors.
- IDs for any created QA notes/classes/products.

## 4. Teacher Web QA

Use a staging teacher account.

1. Log in as teacher.
2. Open `/teacher`.
3. Open `/teacher/schedule`.
4. Open a class detail page with booked clients if available.
5. Confirm client alerts, health/class notes, booking count, and schedule stats.
6. Open `/teacher/clients`.
7. Open a client profile.
8. Confirm teacher can view owner notes and can only edit their own teacher notes.
9. Open `/teacher/inbox`.
10. Open `/teacher/reports`.
11. Open `/teacher/class-flows`.
12. Open `/teacher/social` only if Social is enabled.
13. Confirm disabled owner-controlled modules are hidden or blocked.

Expected result:

- Teacher surfaces render without owner-only data leakage.
- Teacher permissions hold.
- Feature visibility is respected.
- No console/page errors.

## 5. Client/Public Account QA

Use an approved staging client account, preferably an inbox the team controls.

1. Open the tenant public booking page.
2. Log in as client.
3. Open account home.
4. Open bookings.
5. Open plans/subscriptions.
6. Open orders/store purchases.
7. Open inbox/community if enabled.
8. Open vault and a vault course/detail.
9. Confirm order history shows product line, quantity, total, currency, status, order details, and payment record.
10. Confirm account deletion/support/privacy/terms links render and do not perform destructive deletion.
11. Confirm no client can access owner or teacher pages.

Expected result:

- Client account flows render.
- Currency and order state are correct.
- Protected staff areas remain inaccessible.

## 6. Booking And Payments QA

Use Stripe test mode only.

### Public Booking

1. Select a GBP class/location.
2. Complete a test booking with Stripe test card.
3. Verify booking confirmation in app.
4. Verify app payment status is `SUCCEEDED`.
5. Verify Stripe PaymentIntent is on the expected GBP connected account.
6. Repeat for an EUR class/location.
7. Verify EUR PaymentIntent is on the expected EUR connected account.

### Refund/Cancellation

1. Cancel a refundable test booking.
2. Confirm app booking/payment status updates.
3. Confirm webhook reconciliation.
4. Cancel a non-refundable-window test booking.
5. Confirm no refund is issued and status/copy explain the outcome.

### Subscription/Class Pack/Credit

1. Buy a recurring booking plan in test mode.
2. Confirm booking creation and subscription creation.
3. Cancel the test subscription after verification.
4. Buy a class pack.
5. Confirm credits decrement on a credit booking.
6. Cancel a credit booking where policy allows restore.
7. Confirm credits restore.

Expected result:

- Correct connected account by location/currency.
- Correct app status and Stripe status.
- Webhooks reconcile.
- No cross-account customer leakage.

Record:

- Booking IDs.
- Payment IDs.
- Stripe PaymentIntent IDs.
- Connected account IDs.
- Refund IDs if applicable.

## 7. Store QA

1. Owner opens `/studio/store`.
2. Confirm existing paid QA order appears with product line and payment status.
3. Create a non-destructive test product or use an existing QA product.
4. Confirm public store listing renders.
5. Create a Stripe Checkout Session in test mode.
6. Complete one checkout successfully.
7. Confirm order becomes paid/processing.
8. Expire or abandon one checkout if safe.
9. Confirm order/payment reconcile to cancelled/failed.
10. Owner marks an order processing, shipped, delivered if using a dedicated QA order.
11. Confirm line items reflect fulfillment state.

Expected result:

- Store order state matches Stripe.
- Owner and public account surfaces show the same order facts.
- Inventory and archived products behave correctly.

## 8. Forms, Waivers, Evidence, And Legal QA

1. Owner opens `/studio/settings/forms`.
2. Create a QA form template with required fields.
3. Send the form to an approved test inbox.
4. Open the email and public form link.
5. Try submitting with a missing required field.
6. Confirm required-field error.
7. Complete the form and sign.
8. Confirm duplicate signing is blocked.
9. Export JSON evidence.
10. Export PDF evidence.
11. Confirm evidence hash is present.
12. Confirm private PDF artifact exists in `uploads-private`.
13. Send signed copy.
14. Confirm signed-copy email delivery.
15. Legal/Ops review the content, retention expectations, evidence language, and consent wording.

Expected result:

- Full form lifecycle works.
- Evidence is immutable, exportable, and privately stored.
- Emails deliver to approved inbox.
- Legal/Ops explicitly signs off before production.

## 9. Marketing, Automations, Resend QA

Use approved test inboxes only.

1. Owner opens `/studio/marketing`.
2. Open campaign create/edit.
3. Test email preview, SMS preview, raw HTML editing, variables, and template prefill.
4. Send a one-recipient email test-send to an approved inbox.
5. Confirm Resend message delivered.
6. Confirm campaign stats did not mutate as if a real blast was sent.
7. Create or inspect an automation with a safe QA segment.
8. Verify stop-on-reply or stop-on-booking behavior using a scoped QA job.
9. Confirm signed inbound webhook behavior.
10. If launch-critical, perform true mailbox-to-Resend body-fetch verification in the Resend dashboard/mailbox.

Expected result:

- Test-send is single-recipient and delivered.
- Automations stop correctly.
- No real marketing blast occurs.
- True mailbox behavior is either passed or explicitly blocked.

## 10. Instagram QA

Requires Meta/Instagram dashboard access and approved test Instagram account.

1. Confirm staging callback URL is allowed in the Meta app dashboard.
2. Log in as owner.
3. Start Instagram OAuth from studio social settings.
4. Complete OAuth with the test Instagram account.
5. Confirm connected account appears in the app.
6. Repeat OAuth-start/connection as teacher if teacher social is launch-critical.
7. Send a provider webhook test or trigger a real safe test event.
8. Confirm webhook signature verification.
9. Confirm inbound event appears in app/social hooks.
10. Test auto-DM or manual message flow if launch-critical.
11. Test failure states: revoked token, invalid signature, missing permissions.

Expected result:

- OAuth completes on staging.
- Meta dashboard redirect matches staging callback.
- Webhook delivery works.
- App handles success and failure states.

Current automated/staging-safe baseline:

- OAuth-start URL generation works.
- Webhook verification challenge returns 200.
- Invalid signed POST returns 401.

## 11. Reporting QA

Use owner and teacher accounts with real staging data.

1. Owner opens `/studio/reports`.
2. Confirm default report loads.
3. Change date range.
4. Change location.
5. Change currency between GBP and EUR.
6. Confirm no all-currency presentation incorrectly shows mixed totals as one currency.
7. Open Revenue drilldown.
8. Confirm rows match known QA orders/payments.
9. Confirm GBP store rows do not leak into EUR drilldown.
10. Open retention, attendance, teacher, marketing, social, and leaderboard-related report sections if available.
11. Teacher opens `/teacher/reports`.
12. Confirm teacher-scoped data renders without owner-only leakage.

Expected result:

- Owner report totals match known staging facts.
- Currency/account filters hold.
- Drilldowns load rows.
- Teacher report scope is correct.

Note:

- On 2026-05-19, `pnpm test:smoke:reporting` passed logic checks but skipped 24 live authenticated checks because cookies were not set. This manual pass closes that gap.

## 12. HQ And Onboarding QA

Use an HQ account.

1. Open `/hq`.
2. Open `/hq/studios`.
3. Open the demo studio detail.
4. Open onboarding manifest/app package view.
5. Confirm payment readiness includes GBP and EUR accounts.
6. Confirm release checklist links render.
7. Confirm any missing validation errors are actionable.
8. For real launch studio, repeat after final studio data is provided.

Expected result:

- HQ can inspect studio readiness.
- Demo app package readiness remains green.
- Real launch studio is either ready or has an explicit missing-data list.

## 13. Migration Rehearsal QA

Blocked until real export files and source mapping are provided.

When available:

1. Place exports in an agreed non-production location.
2. Document source system, export timestamp, and schema notes.
3. Run dry-run import/rehearsal against staging only.
4. Validate client counts, teacher counts, classes, bookings, memberships, credits, waivers, notes, products, and payments where applicable.
5. Produce mismatch report.
6. Re-run after mapping corrections.
7. Obtain Ops sign-off.

Expected result:

- Rehearsal completes without production writes.
- Data counts and spot checks match accepted tolerances.

## 14. Mobile And Device QA

Future/skipped unless brought back into launch scope.

If re-scoped:

1. Build EAS iOS preview.
2. Build EAS Android preview.
3. Install on physical iPhone and Android device.
4. Test owner login and dashboard.
5. Test teacher login and schedule/class detail.
6. Test client login, booking, store, vault, inbox, and account links.
7. Register push token.
8. Send push test.
9. Confirm tap routing.
10. Test offline/slow-network behavior.
11. Run Swift native physical-device QA if Swift app is in scope.
12. Validate Apple/TestFlight/private distribution setup if launch requires it.

Expected result:

- Device flows pass on real hardware.
- Push delivery and routing work.
- App store/private-release blockers are named.

## 15. Twilio/SMS QA

Future/skipped unless brought back into launch scope.

If re-scoped:

1. Configure staging Twilio credentials.
2. Use approved test phone numbers only.
3. Send booking/waitlist/cancellation SMS.
4. Reply STOP.
5. Confirm SMS consent clears.
6. Confirm reply-sensitive automation jobs stop.
7. Confirm inbound webhook signature verification.
8. Confirm no real client number is contacted.

Expected result:

- SMS send/reply/STOP works in staging.
- Consent and automations update correctly.

## 16. Production Go-live QA

Do not run until explicit production approval exists.

Required approvals before starting:

1. Approval to access production DB/env.
2. Approval to run production SQL/RLS verifier.
3. Approval to verify production provider env vars.
4. Approval to deploy production.
5. Approval to run production smoke.
6. Approval to monitor logs for 24 hours.
7. Approval to merge/update PR #184 or otherwise promote `staging` to `main`.

Production steps after approval:

1. Confirm final staging checks are green.
2. Confirm all launch-critical manual QA is passed or accepted as blocked/future.
3. Run production SQL/RLS verifier read-only.
4. Verify production env var presence without printing secrets.
5. Deploy production through the approved path.
6. Smoke public homepage, login, booking, forms, store, reports, HQ, owner, teacher, client account, provider webhooks.
7. Confirm Stripe/Resend/Instagram/Twilio production configuration according to launch scope.
8. Monitor errors, provider webhooks, cron, and payment events for 24 hours.
9. Produce final sign-off report.

Expected result:

- Production launch is explicitly approved, observed, and signed off.

## Closure Checklist

Before declaring the next goal complete:

- All automated checks relevant to the scope are green.
- Manual QA evidence is attached or linked.
- Every blocker is marked PASS, BLOCKED, or SKIPPED/FUTURE with an owner.
- No production/main action occurred without approval.
- Migration data is either rehearsed or explicitly deferred.
- Provider dashboards are either verified or explicitly deferred.
- Mobile/device checks are either passed or explicitly future-scoped.
- Final sign-off owner is named.
