# Future Work Register - 2026-05-20

Project: Pilates v4 / The Current  
Source branch: `staging`  
Purpose: single future-work register for product, engineering, ops, provider, mobile, legal, and migration teams.

## Immediate Pre-Main / Pre-Production Work

These items should be resolved or explicitly accepted before merging `staging` to `main` and deploying production.

| Work item | Priority | Owner | Status | Notes |
| --- | --- | --- | --- | --- |
| Approve PR #184 merge | P0 | Product / Engineering lead | Pending | PR is open, draft, mergeable, and green. Needs explicit approval/undraft. |
| Confirm production SQL rollout plan | P0 | Engineering | Pending | Production needs all required SQL, including `add_multi_stripe_accounts_allowed.sql`. |
| Verify production env vars | P0 | Engineering / Ops | Pending | Stripe, Resend, Supabase, cron, social, auth, app URLs. |
| Run production SQL/RLS verifier after SQL approval | P0 | Engineering | Pending | Use production DB URL only after approval. |
| Manual HQ Payment Access QA | P0 | Product QA / Engineering | Pending | Confirm allowed/restricted behavior for multi-Stripe. |
| Manual owner/teacher/client staging sweep | P0 | Product QA | Pending | Current code is deployed; final human UX pass needed. |
| Confirm launch studio data assumptions | P0 | Ops / Product | Pending | Real studio data and migration state must be known before production/client onboarding. |

## Migration And Client Data Import

| Work item | Priority | Owner | Status | Notes |
| --- | --- | --- | --- | --- |
| Obtain LegitFit exports | P0 | Client / Ops | Pending | Expected CSVs: clients, memberships, credits/packs, bookings/attendance, schedule/classes, staff, payments where available, waivers/forms if available. |
| Define source-to-target mapping | P0 | Data / Engineering / Ops | Pending | Must map fields, required defaults, duplicate handling, IDs, emails, phone formats, active/inactive states. |
| Build CSV import workflow | P0 | Engineering | Pending | Needs dry-run, validation, row errors, preview counts, and idempotency. |
| Dry-run import on staging | P0 | Data / Engineering | Pending | No production writes. Produce mismatch report. |
| Reconcile imported data | P0 | Ops / Product QA | Pending | Compare row counts and sample clients/classes/memberships/credits/bookings. |
| Cutover plan | P0 | Ops / Engineering | Pending | Freeze window, final export, import, smoke, rollback owner, client communication. |
| Rollback plan | P0 | Engineering / Ops | Pending | Define what can be rolled back and what must be manually corrected. |

## Payments, Stripe, Currency, And Commerce

| Work item | Priority | Owner | Status | Notes |
| --- | --- | --- | --- | --- |
| Production live Stripe account review | P0 | Engineering / Ops | Pending approval | Do not run live payments until explicitly approved. |
| HQ multi-Stripe entitlement manual QA | P0 | Product QA | Pending | New toggle controls which studios can use multiple accounts/currencies. |
| Restricted studio payment QA | P0 | Product QA / Engineering | Pending | Confirm restricted studio uses one Stripe account and one currency even if account records exist. |
| Allowed multi-location payment QA | P0 | Product QA / Engineering | Pending | Confirm location/currency routing for allowed studios. |
| Store checkout production/provider QA | P1 | Product QA / Engineering | Pending | Staging test mode passed, production provider review remains. |
| Native Tap to Pay | P2 | Mobile / Engineering | Future | Current implementation is placeholder/non-card-present. Needs Stripe Terminal/Tap to Pay SDK. |
| Zero-decimal currency provider QA | P2 | Engineering | Future | Local minor-unit helper coverage exists; deployed provider test remains. |

## Manual Web QA

| Work item | Priority | Owner | Status | Notes |
| --- | --- | --- | --- | --- |
| HQ full browser sweep | P0 | Product QA | Pending | Dashboard, studios, detail, feature visibility, payment access, onboarding manifest. |
| Owner portal sweep | P0 | Product QA | Pending | Dashboard, schedule, clients, inbox, marketing, store, reports, settings, forms, payments. |
| Teacher portal sweep | P0 | Product QA | Pending | Dashboard, schedule, class detail, clients, notes permissions, inbox, reports, class flows. |
| Client/public account sweep | P0 | Product QA | Pending | Booking, account, orders, subscriptions, vault, inbox/community if enabled. |
| Public/embedded booking sweep | P0 | Product QA | Pending | Public booking, embeds, vault embed, mobile widths. |
| Reporting browser accuracy pass | P0 | Product QA / Engineering | Pending | Use known GBP/EUR/reporting dataset. |
| Store visual/polish pass | P1 | Product QA | Pending | Product detail, checkout, orders, fulfillment states. |
| Forms visual/legal pass | P1 | Product QA / Legal | Pending | Form content, evidence copy, signed copy, retention language. |

## Provider Work

| Work item | Priority | Owner | Status | Notes |
| --- | --- | --- | --- | --- |
| Resend true inbound mailbox verification | P1 | Marketing Ops / Engineering | Pending if launch-critical | Signed webhook passed; true mailbox body-fetch still needs observation. |
| Instagram Meta dashboard redirect confirmation | P1 | Social / Engineering | Pending if launch-critical | OAuth-start works; real dashboard/OAuth remains. |
| Instagram real OAuth completion | P1 | Social / Engineering | Pending if launch-critical | Needs test Instagram account and Meta dashboard access. |
| Instagram webhook event delivery | P1 | Social / Engineering | Pending if launch-critical | Challenge/invalid signature paths covered; real event still needed. |
| Instagram auto-DM/manual flow | P1 | Social / Product QA | Pending if launch-critical | Needs real provider test. |
| Twilio SMS send/reply/STOP | P2 | Marketing Ops / Engineering | Future | Not currently in launch scope. |
| TikTok provider integration | P2 | Social / Engineering | Future | Not currently in launch scope. |

## Forms, Legal Evidence, And Compliance

| Work item | Priority | Owner | Status | Notes |
| --- | --- | --- | --- | --- |
| Legal review of waiver/evidence language | P0/P1 | Legal / Ops | Pending | Required before relying on production evidence. |
| Production private storage verification | P1 | Engineering | Pending approval | Staging private storage evidence exists. |
| Signed-copy delivery production review | P1 | Engineering / Ops | Pending approval | Staging approved-inbox delivery passed. |
| External legal evidence verification expansion | P2 | Engineering / Legal | Future | Beyond current JSON/PDF hash verification. |
| More form field types/conditional fields | P2 | Product / Engineering | Future | Not launch-blocking unless client requires it. |

## Reporting And Analytics

| Work item | Priority | Owner | Status | Notes |
| --- | --- | --- | --- | --- |
| Authenticated owner reporting pass | P0 | Product QA / Engineering | Pending | GitHub reporting smoke green; browser/data pass still useful. |
| Authenticated teacher reporting pass | P1 | Product QA | Pending | Verify teacher-scoped data. |
| Revenue drilldown known-data comparison | P0 | Product QA / Engineering | Pending | Confirm currency/location separation. |
| Performance review on heavy dashboards | P1 | Engineering | Pending | Server timing exists; broader pass remains. |
| Production analytics/Clarity review | P2 | Product / Marketing | Future | Staging checked; production review later. |

## Mobile And Native

| Work item | Priority | Owner | Status | Notes |
| --- | --- | --- | --- | --- |
| EAS iOS preview build | P1/P2 | Mobile Engineering | Future unless mobile launch scope returns | Not required for web/main merge unless product says so. |
| EAS Android preview build | P1/P2 | Mobile Engineering | Future unless mobile launch scope returns | Same. |
| Physical iPhone QA | P1/P2 | Mobile QA | Future | API/native workflow guards pass, physical device not done. |
| Physical Android QA | P1/P2 | Mobile QA | Future | API/native workflow guards pass, physical device not done. |
| Push notification device QA | P2 | Mobile / Ops | Future | Needs devices and provider config. |
| TestFlight/private distribution | P2 | Mobile / Ops | Future | Requires Apple/app-store setup. |
| Swift physical-device QA | P2 | iOS Engineering | Future | CI guard is green; local simulator environment needs maintenance. |
| Fully native checkout | P2 | Mobile Engineering | Future | Mobile store currently hands off to web checkout. |

## Product Polish

| Work item | Priority | Owner | Status | Notes |
| --- | --- | --- | --- | --- |
| Marketing campaign composer browser polish | P1 | Product QA / Engineering | Pending | Local coverage exists. |
| Growth Academy workflow polish | P1 | Product / Engineering | Pending/Future | Core QA exists; polish remains. |
| Class flows teacher/studio UI polish | P1 | Product QA / Engineering | Pending | API/guard coverage exists. |
| Waitlist UX polish | P1 | Product / Engineering | Pending | Logic covered; provider channels need QA. |
| Check-in/day-of-class operations | P1 | Product QA / Engineering | Pending | Needs broad operational QA. |
| Submenu/mobile scrollbar/picker polish | P2 | Design / Engineering | Future | Visual polish, not a merge blocker. |

## Operational Follow-Up

| Work item | Priority | Owner | Status | Notes |
| --- | --- | --- | --- | --- |
| Cron monitor ownership | P1 | Ops / Engineering | Pending | Inventory exists; live monitor/alert ownership needed. |
| 24-hour production monitoring plan | P0 | Engineering / Ops | Pending before production | Must define who watches logs/providers after launch. |
| Production rollback playbook | P0 | Engineering | Pending before production | Include app deploy rollback and DB/data caveats. |
| Support handoff | P1 | Ops / Support | Pending | Known issues, support links, account deletion requests, provider contacts. |

## Recommended Next Goals

1. Main merge and production-readiness approval goal.
2. LegitFit CSV migration/import goal.
3. Manual staging QA goal.
4. Provider QA goal for Instagram/Resend if launch-critical.
5. Production deploy/smoke/monitoring goal.

