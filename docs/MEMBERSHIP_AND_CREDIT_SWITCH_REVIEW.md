# Membership and credit switchover review

## What this document is for

This is the checklist for moving a studio to a new payment processor without losing credits, charging the wrong person, or accidentally restarting an old membership.

It covers Reformed and Riverflow because they are the studios currently affected by the stalled recurring payments and backup Stripe use.

The figures below are an aggregate, read-only production snapshot taken on **10 August 2026 at 21:23 UTC**. No customer names, emails, card details, or provider references are stored in this document. Production was not changed.

The report must be run again immediately before the real switchover. Studio owners can continue adding or removing credits in the meantime, so these figures are not a frozen migration total.

## The simple rule

**Keep every valid credit exactly as it is. Rebuild recurring payment permission separately.**

A credit belongs to the customer in Current. A saved card belongs to the payment processor. Changing processor must not recreate, delete, extend, or shorten the customer's existing credits.

## Current membership position

There are **70 overdue auto-renew memberships** in the two studios:

| Studio | Active | Waiting for payment | Total overdue |
|---|---:|---:|---:|
| Reformed | 51 | 17 | 68 |
| Riverflow | 2 | 0 | 2 |
| **Total** | **53** | **17** | **70** |

Of these, **69 are tied to the old primary Stripe setup**. Their saved cards cannot be copied to a new studio-owned processor. Each of those members must securely enter a card again before Current can automatically renew them.

One Reformed membership is already on backup Stripe. That can remain a short-term fallback, but it must not be treated as a permanent migration or used to silently catch up old charges.

### What to decide for each membership

Every membership must go into one of these groups:

1. **Continue** — the member agrees to continue and enters a new card.
2. **End** — the member does not want to continue, so the membership ends without another charge.
3. **Needs contact** — no response yet; do not charge and do not issue a new paid period.
4. **Manual review** — disputed dates, credits, price, arrears, refunds, or duplicate plans.
5. **Temporary backup** — deliberately kept on backup Stripe for one period while the permanent processor is finished.

Do not bulk-charge all overdue periods. The recommended default is to preserve what the member has already received, ask for a new card, and start the new billing schedule from an agreed future date. Any catch-up charge must be an individual, recorded decision.

## Credits that must be protected

Current stores credits in different categories. They must not be combined during the switch.

| Credit type | Examples | Switchover treatment |
|---|---|---|
| Purchased pack | A paid 5- or 10-class pack | Keep the remaining credits and original expiry. Do not recreate the pack. |
| Membership-period credit | Credits issued for one paid week or month | Keep the exact paid period and expiry. A new processor must not issue the same period again. |
| Owner-added general credit | Goodwill, correction, apology, manual balance | Keep it separately. Most have no expiry and must not be attached to a new membership. |
| Owner-added membership top-up | Extra membership credit for a specific period | Keep the plan link and the original period expiry. Never replace it with an automated renewal grant. |
| Cancellation/refund credit | A credit returned after an eligible cancellation | Keep its original booking and ledger history. Do not create a second refund credit. |
| Gift credit | A claimed gift | Keep the gift lineage and original restrictions. |
| Imported or legacy credit | LegitFit or earlier Current data | Keep it unless an individual audit proves it is invalid. Do not guess from its age. |

### Manual changes made while payments were stalled

Studio owners have continued adjusting balances, exactly as expected:

| Studio | Manual additions since 12 July | Credits added | Manual removals | Credits removed | Latest recorded change |
|---|---:|---:|---:|---:|---|
| Reformed | 69 | 218 | 14 | 14 | 10 August 2026 |
| Riverflow | 34 | 91 | 13 | 13 | 7 August 2026 |

Current active general manual-credit grants now contain:

| Studio | Active grants | Credits originally granted | Credits still remaining |
|---|---:|---:|---:|
| Reformed | 53 | 215 | 147 |
| Riverflow | 34 | 110 | 86 |

No grants currently carry the newer `manualMembershipTopUp` marker. That does **not** prove nobody was given an extra membership credit. Older adjustments may appear as general manual credits, so the ledger and date of each manual change must be used in the member-level review.

## Items that need an individual review

These are not instructions to delete or repair anything automatically. They are queues for a protected member-level report.

### 1. Credits whose expiry date has passed but status is still active

| Studio | Grants | Remaining credits |
|---|---:|---:|
| Reformed | 55 | 159 |
| Riverflow | 3 | 9 |

Reformed's total is 102 membership credits and 57 pack credits. Riverflow's total is 2 membership credits and 7 pack credits.

The booking system should not spend expired credits. Before changing any status, check whether each credit was deliberately extended, whether the visible balance still includes it, and whether the customer was promised extra time because payments were unavailable.

### 2. Active credits attached to refunded payments

Reformed has **15 active credit grants with 26 credits remaining** even though their linked payments are fully refunded:

- 3 membership grants with 10 credits remaining;
- 12 pack grants with 16 credits remaining.

Current's hardened spend check already blocks payment-backed credits after a full refund. The rows still need review so the displayed balance, ledger, reporting, and support explanation all agree. Do not remove credits blindly; first check for a separate goodwill or cancellation promise.

### 3. Fast balance and detailed credit history do not agree

Current has a quick balance used by parts of the UI and a detailed grant/ledger history used to prove where credits came from.

| Studio | Customer/location balances affected | Quick balance is higher by |
|---|---:|---:|
| Reformed | 42 | 134 credits |
| Riverflow | 96 | 268 credits |

Every difference is in the same direction: the quick balance is higher. Some differences may be explained by expired, refunded, imported, or older credits. They are not safe to overwrite in bulk. The member-level report must explain each difference and identify the intended final balance before any repair.

### 4. Credits linked to a membership that is no longer current

Reformed has **8 still-usable grants** linked to plans that are not active or ending. These may be legitimate promised credits, old data, or a plan-status error. Preserve them until reviewed.

### 5. Good results from the audit

The audit found:

- no duplicate membership grants for the same recorded billing period;
- no future-dated active credits;
- no negative grants or grants with more remaining than were issued;
- no membership grant without a membership plan;
- no mismatch between a linked plan's location and its credit location;
- no usable credit currently blocked by an open refund request.

## The final-delta process

Credits and bookings can change while the switchover is being prepared. The safe process is:

1. Keep this aggregate snapshot as the starting point.
2. Produce a private member-level review file outside Git and chat. It should contain the minimum information needed for the studio owner to make decisions.
3. Let normal bookings and authorised manual adjustments continue.
4. Record every credit addition, removal, spend, cancellation, refund, and membership status change made after the snapshot.
5. Immediately before cutover, run the same read-only audit again.
6. Compare the new ledger rows with the starting report. Do not compare only the visible balance.
7. Resolve the expired, refunded-payment, fast-balance, and non-current-plan queues.
8. Have the studio owner approve the per-member result.
9. Make the approved changes once, with an audit reason and a rollback record.
10. Re-run the report after the change and confirm the totals reconcile.

## How the payment-processor switch affects memberships

The processor switch changes where **future money** is collected. It does not move the old processor's saved card.

For each continuing member:

1. Keep their current membership and credit history.
2. Send a secure re-authorisation link.
3. Let the new processor collect and verify the new card/mandate.
4. Do not enable automatic renewal until that exact saved payment method is verified for off-session charging.
5. Start at the approved next billing date.
6. On a successful charge, issue one credit grant for that exact new billing period.
7. On a failed charge, issue no credits and follow the retry schedule.
8. If authentication is required, pause and ask the member to act; never keep retrying blindly.

## Emergency backup Stripe

The branch includes an emergency backup for **new payments** when both the global switch and the individual studio switch are enabled and the backup account is healthy.

Its safety rules are:

- it does not copy cards from another processor;
- it does not take ownership of old primary or provider-neutral recurring plans;
- old recurring plans are paused before any provider call;
- a backup membership or pack is limited to one paid period;
- returning to the main processor keeps paid credits and entitlement intact;
- refunds remain tied to the processor/account that took the original payment.

This is implemented and covered by branch tests. It is **not yet a production guarantee**: production variables, account access, webhook handling, and the operator drill must be configured and verified during the approved cutover. Production must not be touched as part of staging QA.

## Required sign-off before live migration

- [ ] Studio owner approves who continues, ends, or needs contact.
- [ ] Studio owner approves how overdue periods are handled; no bulk catch-up by default.
- [ ] Every owner-added or staff-added credit after the first snapshot is included.
- [ ] Expired-active credits are decided individually.
- [ ] Refunded-payment credits are reconciled without removing goodwill promises.
- [ ] Quick balances and detailed grant history agree, or every remaining difference has a written explanation.
- [ ] Existing backup-funded plans are identified separately.
- [ ] Continuing members have a verified new payment method before auto-renew is enabled.
- [ ] New billing dates and prices are approved.
- [ ] The final delta and post-change reconciliation both pass.
- [ ] A rollback snapshot and named operator are ready for the cutover window.

## Repeatable audit

The aggregate audit is stored in `scripts/production-membership-credit-readonly-audit.sql`. It begins an explicit read-only transaction, uses short timeouts, prints aggregate counts only, and rolls back. It must still be run with the database session forced to read-only.
