# Reformed Data Completeness And Cutover Plan

Purpose: make the Reformed migration source-backed only, identify exactly what is missing, and define how to keep the dry run and final cutover up to date.

## Current Imported Source Files

Current local raw files live under:

```text
imports/reformed/raw
```

Current coverage:

- IE bookings: `2026-02-11` to `2026-05-28`
- IE memberships: `2026-02-12` to `2026-06-24`
- IE packages: `2026-02-11` to `2026-09-21`
- IE all-payments: `2026-02-11` to `2026-05-26`
- NI bookings: `2024-07-08` to `2026-05-28`
- NI memberships: `2024-09-10` to `2026-06-23`
- NI packages: `2024-07-08` to `2026-11-17`
- NI all-payments: `2024-07-07` to `2026-05-27`

Current dry-run counts:

- Clients from activity exports: `1,600`
- Locations: `2`
- Teachers configured: `3`
- Class types: `7`
- Historical class sessions: `3,170`
- Raw booking rows: `23,567`
- Importable bookings after CURRENT app-level dedupe: `22,747`
- Duplicate/rebook/cancel booking rows collapsed: `820`
- Payments: `6,482`
- Packages/memberships: `6,546`
- Active package credit rows: `522`

Known reconciled payment totals:

- IE likely gross dashboard volume: `EUR 39,500.03`
- NI likely gross dashboard volume: `GBP 219,480.00`

## Key Missing Data

### Full Client List

Current exports only reveal clients who appear in bookings, packages, memberships, or payments. LegitFit dashboard reportedly shows `3,216` clients, while current import sources produce `1,600`.

Missing:

- Clients who never booked or bought a package/membership.
- Potentially inactive/leads/waitlist-only clients.
- Client phone numbers if absent from activity exports.
- Marketing consent/preferences.
- Client tags/segments if used.
- Birthdays, addresses, emergency contacts, notes, injury/medical notes, waivers/forms if stored in LegitFit.

Ask LegitFit/Reformed for:

- Full clients/customers export for both LegitFit accounts.
- Include at minimum: first name, last name, email, phone, status, created date, marketing consent, tags, notes, and any profile fields LegitFit can export.

If this cannot be exported, we cannot truthfully create the missing non-booking clients unless Reformed provides another source.

### Upcoming Timetable And Real Teacher Allocation

Current booking exports stop on `2026-05-28`. They do not provide future classes after that date.

Current booking exports also have `Assigned By = "_"` for `23,566` of `23,567` rows. That is not reliable teacher/instructor allocation.

Missing:

- Upcoming timetable/classes after `2026-05-28`.
- Recurring schedule/series rules.
- Teacher/instructor assigned to each class.
- Capacity per class if different from default.
- Location per class is inferred from source account, but future timetable should include location explicitly if possible.

Ask LegitFit/Reformed for:

- Upcoming schedule/timetable export for both accounts.
- Historical class/session export with teacher assignment if LegitFit has it.
- Teacher/staff export.
- Real current weekly timetable if LegitFit cannot export it.

Do not seed placeholder/provisional classes unless Reformed explicitly asks for manual setup from their real timetable.

### Stripe Transfer Mapping

Current LegitFit payment CSVs do not include Stripe customer IDs, subscription IDs, payment intent IDs, or connected account IDs.

Missing for final cutover:

- Stripe customer IDs for each client under each old LegitFit/Stripe account.
- Active Stripe subscription IDs.
- Subscription current period dates.
- Payment method/card transfer details available from Stripe process.
- Connected account/account context for NI and IE.
- Failed/past-due subscription status at cutover.

Ask for/export from Stripe/LegitFit:

- Customer export per old Stripe account.
- Subscription export per old Stripe account.
- Payment method/card transfer process output.
- Any mapping file that links LegitFit client email/customer to Stripe customer/subscription.

For clients in both NI and IE, keep one CURRENT client profile but create separate account-scoped Stripe mappings when transfer data is available.

### Active Entitlements And Credits

Current package/membership exports are usable for dry run, but final cutover needs a fresh snapshot.

Missing or must refresh:

- Active package remaining sessions at exact cutover.
- Active memberships at exact cutover.
- Next billing dates at exact cutover.
- Recent purchases/bookings/cancellations after `2026-05-28`.

Ask LegitFit for final exports immediately before cutover:

- Packages, memberships, bookings, and all-payments for both accounts through the final freeze time.
- Ideally include used/remaining credits and next billing.

### Refunds, Cancellations, Attendance

Current payment files include refund statuses and failed payments. Booking files include statuses and cancelled timestamps.

Still needs manual review:

- Confirm LegitFit dashboard gross/net definition for NI and IE.
- Confirm whether cancelled bookings with `Attended = Yes` are a LegitFit export quirk.
- Confirm whether trainer-cancelled and client-cancelled should be reported separately in CURRENT.
- Confirm whether no-shows exist/export separately.

## Exact Export Request List

Ask Reformed/LegitFit for these if possible:

1. Full client/customer export for each LegitFit account.
2. Upcoming schedule/timetable export for each account.
3. Historical class/session export with instructor/teacher assignment.
4. Staff/teacher export.
5. Final bookings export through cutover/freeze time.
6. Final packages export through cutover/freeze time.
7. Final memberships/subscriptions export through cutover/freeze time.
8. Final all-payments export through cutover/freeze time.
9. Stripe customer export for old NI Stripe account.
10. Stripe customer export for old IE Stripe account.
11. Stripe active subscriptions export for old NI Stripe account.
12. Stripe active subscriptions export for old IE Stripe account.
13. Any LegitFit-to-Stripe customer/subscription mapping.
14. Waivers/forms/notes/medical/injury/client profile fields if Reformed expects these in CURRENT.
15. Marketing tags/segments/consents if Reformed expects marketing data migrated.

## Dry Run Procedure

1. Keep source files under `imports/reformed/raw`.
2. Run analyzer:

```bash
node imports/reformed/analyze-legitfit-exports.mjs
```

3. Run importer without `--apply`:

```bash
npx ts-node --compiler-options '{"module":"CommonJS"}' scripts/import-reformed-live-studio.ts
```

4. Review:

- `imports/reformed/reports/file-inventory.csv`
- `imports/reformed/reports/payment-inventory.csv`
- `imports/reformed/reports/manual-review.csv`
- `imports/reformed/reports/live-import-dry-run.json`

5. Apply only after database target and backup are confirmed:

```bash
REFORMED_OWNER_EMAIL="<temporary-owner-login-email>" \
REFORMED_OWNER_PASSWORD="<temporary-secure-password>" \
npx ts-node --compiler-options '{"module":"CommonJS"}' scripts/import-reformed-live-studio.ts --apply
```

6. If updating an existing reviewed dry-run studio:

```bash
REFORMED_OWNER_EMAIL="<temporary-owner-login-email>" \
REFORMED_OWNER_PASSWORD="<temporary-secure-password>" \
npx ts-node --compiler-options '{"module":"CommonJS"}' scripts/import-reformed-live-studio.ts --apply --update-existing
```

The importer writes via Prisma and does not send customer notifications.

## Keeping Data Up To Date

For final cutover:

1. Agree a freeze time with Reformed.
2. Stop/avoid new bookings and purchases in LegitFit during the final export/import window.
3. Export fresh bookings, packages, memberships, and all-payments from both LegitFit accounts.
4. Export Stripe customer/subscription transfer mapping from both old Stripe accounts.
5. Replace or archive the old raw files with timestamped final files.
6. Rerun the analyzer.
7. Compare final file max dates against freeze time.
8. Rerun importer dry-run and compare counts/revenue.
9. Run `--apply --update-existing` against the target database.
10. Connect/verify the two new CURRENT Stripe accounts:
    - Enniskillen/GBP
    - Donegal Town/EUR
11. Import/map Stripe customers/subscriptions.
12. Smoke test owner dashboard, client profiles, schedule, checkout, reporting, and credits.
13. Give Reformed sign-off before client communications or Stripe billing resumes.

## Reconciliation Checks

Before handover:

- IE imported gross should reconcile to LegitFit expected gross for the same date window.
- NI imported gross should reconcile to LegitFit expected gross for the same date window.
- GBP and EUR should both show in reporting filters.
- Dashboard defaults to last 30 days so late-May imported revenue is visible on `2026-06-02`.
- Client count should be explained:
  - current source-backed activity clients: `1,600`
  - LegitFit dashboard reported clients: `3,216`
  - difference requires full client export or another source
- Cross-location clients should remain one profile with location-specific payments/credits.
- Active package credits should appear in location-scoped balances.
- No client passwords should be created.
- No customer emails/SMS/push notifications should be sent during dry run.

## Current Decision

Use real imported/source-backed data only. Do not create placeholder clients, placeholder bookings, placeholder revenue, or placeholder future classes.
