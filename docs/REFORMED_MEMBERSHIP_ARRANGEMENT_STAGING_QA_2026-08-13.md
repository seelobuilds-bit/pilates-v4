# Reformed membership payment links — staging QA

Date: 13 August 2026
Branch: `codex/reformed-membership-arrangements`
Isolated test site: https://reformed-memberships-staging.vercel.app
Final Preview deployment: `dpl_8WrihADrgGGw8pqHFy6ShJ8Hwpgk`
Deployment URL: https://pilates-v4-rt6wek5dp-soulflow.vercel.app

## Plain-English result

The new owner tool works end to end on the isolated staging site for new membership restarts, replacing an existing membership, collecting an older amount with a restart, and collecting an older amount without changing the membership. Real sandbox charges, refunds, cancellation, webhook settlement, credits, and location routing were checked.

An owner can choose one of the studio's existing memberships, confirm what today's payment covers, and create one secure customer link. The customer sees the exact location, membership, amount, credits, start date, next billing date, and consent wording before paying.

The first card payment and the separate zero-value recurring authorisation completed in the successful Revolut test. CURRENT then created the membership, added exactly one credit, stored the reusable authority, and scheduled the next payment. Opening the same link again did not offer another payment.

A full refund was then tested. Revolut processed the refund asynchronously. CURRENT reconciled the exact refund, cancelled future billing, cancelled the membership, removed the unused credit, and displayed the payment as refunded. The old customer link now says it is closed and has no payment button.

A fresh unpaid link was also created and cancelled. Its public page says the link has expired, has no payment button, and the database confirms no Payment or membership was created for it.

Enniskillen routing was also corrected. Its duplicate EUR staging routes are retired and the intended GBP routes are active for customer checkout, saved-card setup, and automatic renewal. In plain English: every Enniskillen payment path is pinned to Enniskillen's GBP account and cannot silently fall across to Donegal's EUR route. Donegal and Workshop routes were not changed.

One item is not certified: reusing a previously saved Mollie card for a new customer-present purchase. Saving the card worked and Mollie returned a valid customer-present card reference, but the later sandbox payment-create response timed out. CURRENT safely quarantined the operation, did not retry the payment write, and granted no membership or credits. This branch must not be described as fully complete for Mollie saved-card reuse until Mollie or a subsequent sandbox certification returns a conclusive result.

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

Saved-card results and interruption safety:

- a first GBP 1.00 Mollie card payment succeeded and saved a customer-present Mastercard ending 4444 with explicit consent;
- a later GBP 1.00 purchase using that saved card hit an interrupted provider response;
- CURRENT left the new Payment processing and its operation `OUTCOME_UNKNOWN`, created no membership, and granted no credit;
- no second payment write was attempted; subsequent browser checks use provider reads only;
- the longer Mollie-only timeout experiment did not help and was removed so customers do not wait unnecessarily;
- a clear provider rejection is now returned as a normal declined-card result and leaves the checkout available for another method, while only genuinely uncertain transport/server outcomes are quarantined;
- automated tests cover successful saved-card payment, SCA handoff, an unavailable card, identity mismatch, an interrupted response, read-only recovery, and prevention of write replay;
- Mollie's documented request contract is implemented: `customerId`, `mandateId`, `method=creditcard`, and customer-present `sequenceType=oneoff`;
- real Mollie sandbox reuse remains the only open certification item.

## Problems found and fixed during QA

1. A missing recurring authority moved the plan to review too early, before the safe saved-card setup bridge could run. The plan now stays pending until the setup result is known.
2. Refunding a newly created membership tried to end a future agreement before its start date. PostgreSQL rejected the impossible range and rolled the transaction back safely. The refund finalizer now cancels a future agreement without inventing an invalid end date.
3. A completed-and-refunded link still said the membership was active. The customer page now reads the linked Payment and membership status and displays a closed-link message.
4. The authenticated provider reconciliation endpoint returned cacheable responses. It now sends private, no-store headers so operational results cannot be stale or shared.
5. The Preview database pointed to staging, but generic Supabase service variables pointed at the production Supabase project. The isolated final deployment has deployment-only staging Supabase overrides. No Production database change was made.
6. Clear saved-card rejections and uncertain provider responses were previously handled the same way. They are now separated: a decline is retryable with a different method, while an uncertain write remains quarantined and cannot be replayed.

## Automated checks passed

- membership arrangement safety logic;
- initial recurring setup safety logic;
- payment refund service logic;
- provider refund reconciliation logic;
- cron inventory logic;
- TypeScript typecheck;
- Git whitespace/error check;
- full Vercel production-style build: 275 pages.

The final pass also reran the checkout service, checkout refresh, terminal settlement, credit checkout, customer saved method, Mollie/Revolut adapters, strict provider routing, route readiness, recurring provider switching, refund safety/reconciliation, membership arrangement, re-authorisation, settlement, cancellation, and retry suites. All passed.

The final deployed UI was also checked without creating another charge:

- the membership catalogue loaded on the isolated alias;
- Enniskillen memberships displayed in GBP and Donegal memberships displayed in EUR;
- the active Enniskillen membership was available as the membership being replaced;
- replacement remained blocked until the owner confirms the old membership cannot charge again;
- GBP 20.40 membership plus GBP 5.00 older amount calculated to GBP 25.40;
- the credit control offered both “add after payment” and “already added — do not add again”;
- historic-only mode displayed a GBP 0.00 membership change and a GBP 5.00 one-off total, with no restart or credit controls;
- existing successful payments displayed as charged and the quarantined saved-card attempt remained processing.

## Staging route status

Donegal, Workshop, and Enniskillen now each have one intended currency across all three required payment purposes. Enniskillen is consistently GBP. The retired duplicate Enniskillen EUR routes are preserved as inactive audit records.

Read-only database evidence for the amendment test:

- original membership: cancelled, automatic renewal off, no next charge;
- replacement membership: active, GBP 20.40 per week, automatic renewal on, next charge 20 August 2026;
- today's amendment payment: GBP 25.40, made up of GBP 20.40 membership plus GBP 5.00 older amount;
- credits: exactly one Enniskillen credit remained; the amendment used “already applied” and added no duplicate credit;
- historic-only payment: GBP 3.00 succeeded without changing the membership or credits.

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

## Current release decision

The arrangement and membership-amendment work is ready for continued staging QA. It is not yet safe to claim complete provider parity because Mollie saved-card reuse has not produced one conclusive real sandbox result. Main and Production remain untouched.

## 14 August follow-up QA

A second Revolut sandbox walkthrough was completed on the isolated Preview alias after the initial report. It proved the normal recurring-membership path end to end:

- the public page showed the immutable EUR 20.40 price, Donegal location, dates, credit treatment, and recurring consent;
- recurring consent was selected by default and remained explicit and visible;
- Revolut collected exactly one EUR 20.40 sandbox payment;
- CURRENT created exactly one active weekly membership and one Donegal credit;
- the separate zero-value recurring-card step completed and stored an active provider billing agreement, payment method, and mandate;
- the next charge date was set to 21 August 2026;
- a second recurring arrangement for the active plan was blocked until the owner explicitly confirmed that the existing membership could not charge again.

Four staging defects were found and fixed during the follow-up:

1. An older-payment amount could remain hidden after switching back to a normal restart. Changing mode now clears that amount and the server accepts only fields authoritative for the selected mode.
2. Cancelling the embedded provider form could leave an unusable processing arrangement. An exact provider cancellation now closes the arrangement without creating a membership, payment, or credit; ambiguous outcomes still fail closed.
3. Refreshing the owner page could leave a stale green “Link ready” panel visible. The panel is now cleared before authoritative data reloads.
4. Revolut could finish a payment or recurring-card setup server-side while the secure form remained disabled in the browser. The arrangement page now performs a short read-only status watch and advances automatically. It never retries a payment write or creates another charge.

The EUR 20.40 sandbox payment was then submitted for a full refund. Revolut accepted a unique refund, and CURRENT records it as `PENDING` with `provider_processing`; no duplicate refund was submitted. Because Preview does not run the Production reconciliation cron, provider completion remains asynchronous. The synthetic membership was manually cancelled, automatic renewal is off, and its test credit was made unavailable, so the QA customer cannot be charged again or spend that credit while the refund is pending.

The follow-up reran membership-arrangement, initial-recurring-setup, checkout-refresh, TypeScript, lint, and Git diff checks successfully. Main and Production were not changed.

## Backdated membership-period follow-up

The recovery tool now treats the date payment is collected and the date the
membership period began as separate facts. This covers cases where the studio
already issued the period's credits before the customer could provide their
new card.

Example verified in the automated suite:

- four-week membership period begins 7 August 2026;
- customer pays for that period on 14 August 2026;
- no duplicate credits are issued when “already applied” is selected;
- the current period remains 7 August–4 September;
- the next payment remains 4 September, rather than moving four weeks from the
  late payment date.

The owner must explicitly confirm any past period start. Both the owner preview
and customer payment page show the exact current-period dates, amount collected
now, credit treatment, and next payment date. A payment link closes at least 24
hours before its next renewal. A period that has ended, or ends too soon to be
activated safely, is rejected with instructions to collect it as an older
amount and start the current period separately. If a slow provider checkout
crosses that safety boundary after payment begins, payment and credits are
preserved but automatic renewal is placed in manual review.

This follow-up needs no schema change: the existing arrangement already stores
the period start, period end, next charge and immutable credit treatment. The
new confirmation is retained in the arrangement's audit snapshot. Focused
membership, checkout, saved-card, recurring-setup, settlement, retry,
cancellation and refund suites passed, as did TypeScript, changed-file lint and
the full 275-page production-style build. No customer link, message, live
payment, Production data, Main merge or Production deployment was created by
this follow-up.
