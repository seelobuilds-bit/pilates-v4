# Main Merge Prep - 2026-05-20

Project: Pilates v4 / The Current  
Merge candidate: `staging` -> `main`  
PR: #184 - `Launch readiness: staging validation`  
Reviewed code release head: `8a7bd9e6` - `Add HQ multi-stripe access gate`
Documentation commits may sit above the reviewed code head on `staging`.

## Executive Status

The merge is technically straightforward: `origin/main...origin/staging` showed `main` with no unique commits and `staging` ahead. PR #184 is open, draft, mergeable, and checks were green on the reviewed code head. Re-check the exact ahead count and checks immediately before merge because docs-only commits may sit above the reviewed code head. The remaining decision is approval and production readiness, not conflict resolution.

Do not merge until the approval and production SQL/environment plan is explicit.

## Current PR #184 State

| Item | Status |
| --- | --- |
| PR URL | `https://github.com/seelobuilds-bit/pilates-v4/pull/184` |
| Base | `main` |
| Head | `staging` |
| State | Open |
| Draft | Yes |
| Mergeable | Yes |
| Review decision | Empty / no approval recorded |
| CI | Success |
| Reporting Smoke | Success |
| iOS Native Smoke | Success |
| Vercel | Success |
| Vercel Preview Comments | Success |

## Latest Staging Verification

| Check | Status | Notes |
| --- | --- | --- |
| `git status --short --branch` | PASS | `## staging...origin/staging`; unrelated untracked `figma-instagram-grid.js` remains. |
| `curl -I -L https://staging.thecurrent.app` | PASS | HTTP 200; deployment `dpl_Hnd8tgUV5mwXDNKxr7rQyhdyiEd4`. |
| `pnpm typecheck` | PASS | 2026-05-20. |
| `pnpm lint` | PASS | 2026-05-20. |
| `SQL_RLS_DATABASE_URL="$SUPABASE_STAGING_DIRECT_URL" pnpm db:verify:sql-rls` | PASS | 26 SQL files, 119 public tables, 0 disabled RLS, 0 flagged grants. |
| `TEST_BASE_URL=https://staging.thecurrent.app pnpm test:smoke` | PASS | Landing, login, book-demo, demo store, protected debug Stripe endpoint. |
| `pnpm test:multi-stripe-routing` | PASS | Includes HQ entitlement guard behavior. |
| `pnpm test:sql-rollout-coverage` | PASS | New SQL is documented and verifier-covered. |
| `pnpm test:ios-native-workflow` | PASS | Native workflow guard. |
| `pnpm build` | PASS | Completed cleanly on 2026-05-20. |

## Required SQL Before Production Deploy

Production must have every schema update required by `staging`. The newest addition is:

- `prisma/sql/add_multi_stripe_accounts_allowed.sql`

This adds:

- `Studio.multiStripeAccountsAllowed BOOLEAN NOT NULL DEFAULT false`
- Backfill: `multiStripeAccountsAllowed=true` where `multiStripeAccountsEnabled=true`

Why it matters:

- The app now reads `Studio.multiStripeAccountsAllowed`.
- If production code is deployed before this column exists, production can fail at runtime.
- The backfill preserves any studio that already had multi-Stripe active.
- New/restricted studios default to single Stripe account and studio currency.

Minimum production SQL checklist:

1. Confirm production DB URL/access.
2. Confirm explicit approval to run production SQL.
3. Apply required SQL in approved order.
4. Run `pnpm db:verify:sql-rls` against production.
5. Confirm `multiStripeAccountsAllowed` exists on `Studio`.
6. Confirm production studios that should have multi-Stripe allowed are explicitly set.
7. Confirm production studios that should be restricted remain false.

## Pre-Merge Checklist

1. Confirm product owner approves moving `staging` to `main`.
2. Confirm PR #184 should be undrafted.
3. Confirm no team member has separate hotfix work on `main`.
4. Confirm latest `staging` checks are still green.
5. Confirm staging alias still returns HTTP 200.
6. Confirm staging DB verifier still passes.
7. Confirm production SQL plan and owner.
8. Confirm production environment plan and owner.
9. Confirm production deploy and smoke owner.
10. Confirm 24-hour monitor owner.

## Suggested Merge Flow

Use the PR rather than a local direct merge unless the team explicitly chooses otherwise.

1. Re-check PR #184 checks.
2. Update PR #184 description with links to:
   - `docs/overall-qa-overview-2026-05-20.md`
   - `docs/future-work-register-2026-05-20.md`
   - `docs/main-merge-prep-2026-05-20.md`
3. Undraft PR #184 after approval.
4. Request/record approval.
5. Merge PR #184 into `main`.
6. Confirm `origin/main` includes the latest approved `staging` head, including `8a7bd9e6` or later.
7. Confirm production deployment starts from `main`.

## Production Deployment Prep

Before production deploy:

1. Pull production env values from Vercel or agreed source.
2. Verify required env categories:
   - app URL/auth
   - database and direct database URL
   - Stripe platform and webhook secrets
   - Resend/domain config
   - Supabase storage and private bucket
   - cron secret
   - Instagram/social provider config if launch-critical
   - Twilio/TikTok only if in scope
3. Apply production SQL after approval.
4. Run production SQL/RLS verifier.
5. Deploy from `main`.
6. Run production smoke.
7. Watch logs/providers for at least 24 hours.

## Production Smoke Checklist

After deploy:

1. Root page returns 200.
2. `/login` returns 200.
3. Public tenant booking route returns 200.
4. Protected debug endpoint remains protected.
5. Owner login works.
6. HQ login works.
7. Owner dashboard loads.
8. Owner settings loads.
9. HQ studio detail loads.
10. HQ Payment Access shows correct state for each launch studio.
11. Public booking loads for launch studio.
12. No Prisma missing-column/runtime errors in logs.
13. No auth redirect loop.
14. No provider webhook signature errors beyond expected noise.

## Manual QA To Finish Before Or Immediately After Merge

These are strongly recommended before production traffic, even if the code merge itself is technically green:

- HQ Payment Access toggle QA.
- Owner portal sweep.
- Teacher portal sweep.
- Client/public account sweep.
- GBP/EUR payment routing spot-check on staging.
- Restricted single-account studio spot-check.
- Reporting authenticated browser pass.
- Forms evidence/inbox spot-check.
- Provider dashboard checks if launch-critical.

## Known Non-Blocking / Future Scope

The following are not solved by the main merge and should stay tracked separately:

- LegitFit CSV migration/import.
- Production/live Stripe account certification.
- Instagram real OAuth/webhook/auto-DM.
- Resend true mailbox body-fetch verification.
- Twilio SMS and TikTok if they become launch scope.
- Mobile physical device/EAS/TestFlight/private distribution.
- Native Tap to Pay.
- Broader product polish and performance work.

## Rollback Notes

App rollback:

- Vercel can roll back to a previous deployment if the issue is app-code-only.

Database caveat:

- Additive SQL such as `multiStripeAccountsAllowed` is safe to leave in place.
- Do not drop columns during rollback unless explicitly approved and no deployed code depends on them.

Operational rollback:

- If production deploy fails after SQL, roll app back first.
- Confirm logs stop showing errors.
- Keep SQL verifier evidence attached to the incident notes.
