# Reformed membership payment links — staging QA

Date: 13 August 2026
Branch: `codex/reformed-membership-arrangements`
Isolated test site: https://reformed-memberships-staging.vercel.app
Final Preview deployment: `dpl_DXnsS5jj5jcC2tEXRLzMm5iQdghD`

## Plain-English result

The new owner tool works end to end on the isolated staging site with Revolut and Mollie Sandbox.

An owner can choose one of the studio's existing memberships, confirm what today's payment covers, and create one secure customer link. The customer sees the exact location, membership, amount, credits, start date, next billing date, and consent wording before paying.

The first card payment and the separate zero-value saved-card authorisation both completed. CURRENT then created the membership, added exactly one credit, stored the reusable card authority, and scheduled the next payment. Opening the same link again did not offer another payment.

A full refund was then tested. Revolut processed the refund asynchronously. CURRENT reconciled the exact refund, cancelled future billing, cancelled the membership, removed the unused credit, and displayed the payment as refunded. The old customer link now says it is closed and has no payment button.

A fresh unpaid link was also created and cancelled. Its public page says the link has expired, has no payment button, and the database confirms no Payment or membership was created for it.

Enniskillen routing was also corrected. Its duplicate EUR staging routes were retired and the intended GBP routes remain active for customer checkout, saved-card setup, and automatic renewal. Donegal and Workshop routes were not changed.

## Live staging evidence

Successful paid flow:

- exact charge: EUR 20.40;
- routed location: Donegal Test Studio;
- processor: Revolut Sandbox;
- card fields: embedded on the CURRENT page;
- first payment: succeeded once;
- saved-card setup: succeeded through a separate zero-value authorisation;
- saved method: active, reusable, default, ending 4148;
- recurring mandate: active;
- membership: active before refund, with the next payment set for 20 August 2026;
- credits: exactly one credit added;
- replay: reopening the link offered no second payment.

Successful refund and rollback:

- Revolut refund: succeeded;
- local Payment: `REFUNDED` for EUR 20.40;
- membership: `cancelled`;
- automatic renewal: off;
- next charge: removed;
- active billing agreement: `CANCELED`;
- unused credit grant: `REFUNDED`, remaining credits zero;
- client's Donegal balance: zero;
- customer link: “This membership link is closed” with no payment button;
- owner view: “Refunded EUR 20.40”, cancelled membership, zero Donegal credits.

Successful unused-link cancellation:

- link status: `CANCELLED`;
- Payment: none;
- membership: none;
- customer page: “This link has expired”;
- payment buttons: none.

Successful Mollie amendment and historic-payment flows:

- Enniskillen membership restart charged exactly GBP 20.40 and created one active weekly plan, one credit, a recurring mandate, and a billing agreement;
- replacing that active plan with a GBP 20.40 restart plus GBP 5.00 historic amount charged exactly GBP 25.40, cancelled the old plan, activated one replacement plan, and added no duplicate credit because “credits already applied” was selected;
- a GBP 3.00 historic-only payment succeeded without changing the active membership or credit balance;
- each public page showed the exact immutable location, action, amount breakdown, start date, next charge date, credit treatment, and consent before payment;
- all successful payments settled once through Mollie webhooks even when the sandbox return page did not redirect the browser.

Saved-card interruption safety:

- a GBP 1.00 Mollie saved-card test hit the provider response timeout;
- CURRENT left both the payment and operation in `OUTCOME_UNKNOWN`/processing, created no membership, and granted no credit;
- the interrupted operation was not manually retried;
- the adapter now makes a short in-request recovery using the exact same body, credential, and Mollie idempotency key, which Mollie documents as returning the original cached response for one hour rather than creating a second transaction;
- automated tests prove an interrupted response reuses the same request and key, while a definite rejection is never retried;
- real sandbox saved-card reuse must be repeated on the next isolated Preview deployment before this branch is considered complete.

## Problems found and fixed during QA

1. A missing recurring authority moved the plan to review too early, before the safe saved-card setup bridge could run. The plan now stays pending until the setup result is known.
2. Refunding a newly created membership tried to end a future agreement before its start date. PostgreSQL rejected the impossible range and rolled the transaction back safely. The refund finalizer now cancels a future agreement without inventing an invalid end date.
3. A completed-and-refunded link still said the membership was active. The customer page now reads the linked Payment and membership status and displays a closed-link message.
4. The authenticated provider reconciliation endpoint returned cacheable responses. It now sends private, no-store headers so operational results cannot be stale or shared.
5. The Preview database pointed to staging, but generic Supabase service variables pointed at the production Supabase project. The isolated final deployment has deployment-only staging Supabase overrides. No Production database change was made.

## Automated checks passed

- membership arrangement safety logic;
- initial recurring setup safety logic;
- payment refund service logic;
- provider refund reconciliation logic;
- cron inventory logic;
- TypeScript typecheck;
- Git whitespace/error check;
- full Vercel production-style build: 275 pages.

## Staging route status

Donegal, Workshop, and Enniskillen now each have one intended currency across all three required payment purposes. Enniskillen is consistently GBP. The retired duplicate Enniskillen EUR routes are preserved as inactive audit records.

## Safety boundaries confirmed

- Main was not checked out, merged, pushed, or changed.
- Production was not deployed to and no Production feature flag was enabled.
- The shared `staging.thecurrent.app` domain remains on its previous deployment (`dpl_HL4SGhUgn8nU7PqymN9eUZRoRiq2`).
- Only the isolated Preview alias points to this branch.
- The membership migration was applied only to the validated staging project `qedkwzakvnbwqpcnxtah`.
- Staging backup created before the migration: `/tmp/reformed_membership_arrangements_staging_pre_20260813_181337.dump`.

## Before any future Main/Production rollout

1. Review and approve this branch.
2. Take a fresh Production backup.
3. Apply the additive membership-arrangement SQL before deploying code that reads the table.
4. Deploy fail-closed: no automatic rebilling and no studio enabled yet.
5. Verify every live location has exactly one correct provider and currency route.
6. Confirm the old billing source cannot charge before sending a replacement recurring link.
7. Enable one studio at a time, perform a small real payment/refund certification, and monitor webhooks and reconciliation.
