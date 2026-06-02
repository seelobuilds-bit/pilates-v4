# Reformed Tomas Dry-Run Checklist

Purpose: prepare the Reformed account for Tomas to inspect before the final LegitFit export and Stripe transfer.

## Current State

- Code is on `main` and `staging`.
- Reformed importer is dry-run safe by default.
- Importer writes directly through Prisma when `--apply` is used.
- No customer notifications are sent by the importer.
- Clients are imported without passwords.
- Marketing opt-ins are set to false.
- Stripe customer/subscription mappings are not created yet because the LegitFit payment exports do not include Stripe customer IDs or subscription IDs.

## Data To Import For Dry Run

Dry-run source folder:

```text
imports/reformed/raw
```

Expected source coverage:

- IE bookings, memberships, packages, all-payments.
- NI bookings across three date ranges, memberships, packages, all-payments.

Latest import dry-run:

- Clients: 1,600
- Locations: 2
- Teachers: 3
- Historical class sessions: 3,170
- Raw booking rows: 23,567
- Importable bookings after app-level dedupe: 22,747
- Payments: 6,482
- Packages/memberships: 6,546
- Active package credit rows: 522
- Latest-week provisional timetable templates: 64

## Temporary Login

Use a temporary owner login for Tomas. Do not commit the password.

Recommended environment variables:

```bash
REFORMED_OWNER_EMAIL="<temporary-owner-login-email>"
REFORMED_OWNER_PASSWORD="<temporary-secure-password>"
```

After handover, the login can be changed through the normal owner password reset/setup process or by updating the owner user email/password.

## Dry-Run Apply Command

Use this only after confirming the target database and backup status:

```bash
REFORMED_OWNER_EMAIL="<temporary-owner-login-email>" \
REFORMED_OWNER_PASSWORD="<temporary-secure-password>" \
npx ts-node --compiler-options '{"module":"CommonJS"}' scripts/import-reformed-live-studio.ts --apply --seed-provisional-schedule
```

If the Reformed studio already exists and has been reviewed:

```bash
REFORMED_OWNER_EMAIL="<temporary-owner-login-email>" \
REFORMED_OWNER_PASSWORD="<temporary-secure-password>" \
npx ts-node --compiler-options '{"module":"CommonJS"}' scripts/import-reformed-live-studio.ts --apply --update-existing --seed-provisional-schedule
```

## Manual QA For Tomas Walkthrough

Check these before giving login details:

- Owner login works.
- Reformed studio name, locations, and branding load.
- Multi-Stripe and location-scoped credits are enabled for Reformed.
- Dashboard loads quickly enough for basic walkthrough.
- Location selector shows Enniskillen and Donegal Town.
- Currency data shows GBP and EUR separately.
- Revenue/reporting shows imported payment totals.
- Schedule has upcoming provisional classes if `--seed-provisional-schedule` was used.
- Teachers exist: Thomas McCaffery, Ultan Kelm, Hannah Ewing.
- Client list loads.
- A sample cross-location client shows one profile with location-specific activity.
- Client location credit balances are visible where active packages have remaining sessions.
- Client booking history is understandable enough for dry run.
- No customer email/SMS/push notifications are sent.

## Known Caveats To Tell Tomas

- This is a dry-run account, not the final transfer.
- Current exports stop at 2026-05-28.
- Historical teacher allocation is not reliable because LegitFit exported `Assigned By = "_"` for almost every booking row.
- Upcoming classes seeded by `--seed-provisional-schedule` are provisional and need manual timetable/teacher verification.
- Stripe subscriptions and saved cards are not connected until the later Stripe transfer.
- A final delta import will be needed at cutover to capture new bookings, purchases, cancellations, and subscription changes.
