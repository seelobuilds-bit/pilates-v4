# Reformed Live Import Runbook

## Scope

Reformed is one live studio account with two locations:

- Enniskillen, GBP, Northern Ireland: `1 The Diamond, Enniskillen, BT74 7EQ`
- Donegal Town, EUR, Ireland: `Unit 1, Carran House, Sene Lane, Main Street, Donegal, F94 RY6R`

Public website reference: `https://reformed-topaz.vercel.app`

## Functionality Required Before Import

- HQ can enable multi-Stripe access per studio.
- Reformed must have `multiStripeAccountsAllowed`, `multiStripeAccountsEnabled`, and `locationScopedCreditsEnabled` enabled.
- Booking checkout resolves the Stripe connected account by selected class location.
- Booking prices support location-specific offers:
  - Enniskillen: £17 single, £80 five-pack, £150 ten-pack, £110 membership-eight.
  - Donegal Town: €21 single, €100 five-pack, €180 ten-pack, €70/€140/€210 memberships.
- Client credits are separate by location so NI credits and IE credits cannot be accidentally spent against the wrong location.

## Dry-Run Command

```bash
npx ts-node --compiler-options '{"module":"CommonJS"}' scripts/import-reformed-live-studio.ts
```

Latest dry-run result:

- Clients: 1,600
- Locations: 2
- Teachers: 3
- Class types: 7
- Historical class sessions: 3,170
- Raw booking rows: 23,567
- Importable bookings after app-level dedupe: 22,747
- Duplicate/rebook/cancel booking rows collapsed: 820
- Payments: 6,482
- Packages/memberships: 6,546
- Active package credit rows: 522
- Warning: one NI payment row has no client email and cannot be safely attributed automatically.
- Warning: LegitFit booking exports include usable teacher assignment for only 1 of 23,567 rows. Historical teacher allocation requires source/manual confirmation.

The dry-run writes `imports/reformed/reports/live-import-dry-run.json`.

## Tomas Dry-Run Apply Command

For the initial owner walkthrough before final Stripe transfer, use a temporary owner login:

```bash
REFORMED_OWNER_EMAIL="<temporary-owner-login-email>" \
REFORMED_OWNER_PASSWORD="<temporary-secure-password>" \
npx ts-node --compiler-options '{"module":"CommonJS"}' scripts/import-reformed-live-studio.ts --apply
```

If a `reformed` studio already exists and has been reviewed, add `--update-existing`.

Only source-backed LegitFit rows are imported. Do not create placeholder/provisional classes for Tomas unless Reformed supplies source timetable data or explicitly asks for manual setup.

## Production Apply Command

Only run this after main is deployed and production SQL is up to date.

```bash
REFORMED_OWNER_EMAIL="reformed.owner.sample@thecurrent.app" \
REFORMED_OWNER_PASSWORD="<temporary-secure-password>" \
npx ts-node --compiler-options '{"module":"CommonJS"}' scripts/import-reformed-live-studio.ts --apply
```

If a `reformed` studio already exists and has been reviewed, add `--update-existing`.

## Notification Safety

The importer writes directly with Prisma. It does not call booking APIs, campaign APIs, welcome-email APIs, SMS APIs, push APIs, waitlist notifications, or automation enqueue helpers.

Clients are imported without passwords, marketing opt-ins, or outbound messages. The temporary owner login can be changed later by updating the owner user password/email or by sending the studio owner through the normal account setup/reset process.

The importer does not create client passwords, does not opt clients into marketing, and does not enqueue campaign/automation jobs.

## Known Dry-Run Limitations

- The current LegitFit booking exports do not contain reliable teacher allocation. Almost every booking row has `Assigned By = "_"`.
- Historical instructor reports should not be treated as final until Reformed provides teacher/session allocation data or manually verifies allocations.
- The current exports stop at 2026-05-28, so a second delta import is still required before final cutover.
- Upcoming timetable/classes require a source-backed LegitFit export or manual setup from Reformed's actual timetable.

## Stripe Transfer Notes

The LegitFit payment CSVs do not include Stripe customer IDs, subscription IDs, payment intent IDs, or connected account IDs. Historical payments are imported for reporting using source currency/location context, but `ClientStripeCustomer` mappings are intentionally not created from these CSVs.

At Stripe cutover, run a second delta import using the latest LegitFit exports and Stripe transfer data. That second import must map real Stripe customer IDs/subscription IDs to the correct connected account:

- NI connected account: Enniskillen/GBP
- IE connected account: Donegal Town/EUR

For clients present in both locations, keep one client profile and create account-scoped Stripe customer mappings for both connected accounts when available.
