# First Studio Onboarding Import Runbook

Date: 2026-05-27
Scope: first real studio onboarding with LegitFit exports, manual additions, multi-location/multi-currency payments, and safe `main` release handling.

## Current Safety Position

- `main` and `staging` should stay aligned before real onboarding starts.
- Raw client exports must not be committed to git.
- Place local exports under `imports/<studio-slug>/raw/` or `migration-data/<studio-slug>/raw/`; both folders are gitignored.
- Do not run production SQL or production imports until staging import validation and a database backup/export are complete.
- Treat every import script as append/upsert-only unless a human explicitly approves a destructive cleanup.

## Expected Export Types

Prioritize these files first:

1. Clients or members.
2. Memberships, passes, packs, or credit balances.
3. Bookings/attendance history.
4. Class types/services.
5. Teachers/staff.
6. Locations.
7. Future schedule/classes.
8. Notes, health flags, waivers/forms, and consent fields.
9. Payment/subscription references if available.

If LegitFit exports use different names, keep the original filenames and inspect headers before mapping.

## Import Order

1. Create or confirm the studio shell in HQ.
2. Create locations manually if the export is ambiguous.
3. Enable required feature flags in HQ.
4. Enable multi-Stripe only for this studio if required.
5. Connect and assign Stripe accounts:
   - UK/Northern Ireland account: country `GB`, currency `GBP`.
   - Ireland account: country `IE`, currency `EUR`.
6. Import teachers/staff.
7. Import class types/services.
8. Import clients.
9. Import credit balances, packs, memberships, and plans.
10. Import future schedule/classes.
11. Import future bookings.
12. Import historical bookings/attendance only after live operational data is correct.
13. Import notes/health/waiver metadata.
14. Manually add any records that failed mapping.

## Validation Counts

For every file, record:

- Source filename.
- Source row count.
- Rows skipped.
- Rows created.
- Rows updated.
- Rows requiring manual review.
- Reason for each skipped/manual row.

Minimum acceptance checks:

- Client count matches source after known skips.
- No duplicate client emails within the studio.
- Active credit balances match export totals.
- Future schedule count matches launch scope.
- Bookings point to the correct client, class, teacher, and location.
- Payment routing is verified per location/currency before taking live payments.

## Main / Production Safety

Updating `main` is code-only. It must not be mixed with import execution.

Before pushing `main`:

- Confirm `origin/main` has no commits missing from `origin/staging`.
- Confirm `origin/staging` has green CI/reporting checks.
- Run local `prisma validate`, typecheck, lint, focused payment/reporting tests, and production build.
- Fast-forward only; do not force-push.

Before importing production data:

- Confirm production deploy is healthy.
- Take a production database backup/export.
- Run the importer in dry-run mode against the same files.
- Import the smallest safe batch first.
- Verify counts and key records in the app.
- Continue in batches.

## Manual QA After Import

1. HQ studio detail loads.
2. Owner dashboard loads.
3. Locations are correct.
4. Teachers are correct.
5. Class types and prices are correct.
6. Clients are searchable.
7. A sample client profile shows credits/notes/bookings correctly.
8. Future schedule is correct by location.
9. Reports load and currency filter appears only when multiple currencies exist.
10. Booking flow routes to the correct Stripe account and currency per location.

