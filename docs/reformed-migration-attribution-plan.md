# Reformed Migration Attribution Plan

Last updated: 2026-05-28

## Summary

Reformed should be migrated as one studio with two locations:

- Northern Ireland: GBP, NI location, NI connected Stripe account.
- Ireland: EUR, IE location, IE connected Stripe account.

Clients who appear in both LegitFit accounts should be merged into one client profile by email. Their payments, packages, memberships, bookings, and credits must remain attributable to the correct source location and Stripe account.

The current platform can already attribute payments to a connected Stripe account through `Payment.stripeConnectedAccountId`, `ClientBookingPlan.stripeConnectedAccountId`, and `ClientStripeCustomer`. It can also route new checkout payments by class location through `StudioStripeAccount.locationId`.

The missing piece is location-scoped class credit balances. Current class credits are primarily stored as `Client.credits`, which is a single global balance. For Reformed, that is not safe because NI credits and IE credits must stay separate.

## Current Data Confidence

### Ireland

The IE payment export reconciles to the LegitFit gross volume.

- LegitFit gross volume: EUR 39,500.03.
- Payment CSV paid charged: EUR 39,150.03.
- Payment CSV refunded charged: EUR 350.00.
- Paid plus refunded charged: EUR 39,500.03.
- Failed payment charged total: EUR 6,650.00, excluded from gross volume.
- Package payments in payment CSV: EUR 29,351.00.
- Package CSV `Amount Paid`: EUR 29,351.00.
- Membership paid charged: EUR 9,799.03.
- Refunded membership charged: EUR 350.00.

Conclusion: IE payments, packages, memberships, bookings, refunds, and failed payment status can be attributed for dry-run import.

### Northern Ireland

NI still needs the matching LegitFit all-payments export before financial reporting can reconcile. Existing NI bookings/packages/memberships are usable for operational migration, but not full revenue reconciliation.

## Required Import Attribution Rules

### Client Merge

- Use email as the primary dedupe key.
- Create one `Client` per email per studio.
- If a client exists in both NI and IE exports, keep one profile.
- Preserve source-location activity on that one profile.

### Stripe Customer Mapping

For merged clients, create separate customer/account mappings when needed:

- `ClientStripeCustomer(clientId, stripeConnectedAccountId)` for the NI account.
- `ClientStripeCustomer(clientId, stripeConnectedAccountId)` for the IE account.

This allows the same client profile to have separate Stripe customer IDs under each connected account.

### Payments

Each migrated payment should carry:

- `studioId`
- `clientId`
- `currency`
- `status`
- `amount`
- `stripeConnectedAccountId`
- source location
- source file
- source row
- external/source payment metadata where available

IE attribution:

- Package payments -> IE Stripe account, EUR, package source.
- Membership payments -> IE Stripe account, EUR, membership source.
- Failed payments -> preserve as failed/import-history rows if imported into reporting, but do not treat as revenue.
- Refunded payments -> preserve refund status; gross volume includes charged amount, net received is zero in the export.

### Bookings

Each booking should be attributed by source file/location:

- IE bookings -> IE location.
- NI bookings -> NI location.
- Cancelled rows should stay cancelled.
- Trainer-cancelled and client-cancelled should remain distinct.
- Booking `Amount Paid = 0` should not be interpreted as no revenue; it usually means the booking consumed a package/membership entitlement.

### Packages And Memberships

Each package/membership should carry:

- source location
- currency
- product name
- status
- start/end dates
- remaining sessions, if package
- next billing, if membership
- connected Stripe account
- payment linkage where possible from the all-payments export
- source file and source row

Do not flatten remaining sessions from both locations into one global `Client.credits` balance.

## Required Feature Work

### Studio-Level Feature Flag

Add a studio-level flag, default off, for location-scoped credits. Suggested field:

- `Studio.locationScopedCreditsEnabled Boolean @default(false)`

HQ should control this flag. It should only be enabled for studios like Reformed that require separate credit balances per location. Most studios should continue using the existing single-balance behavior.

### Location Credit Balance Model

Add a location-scoped balance model. Suggested shape:

- `ClientLocationCreditBalance`
  - `id`
  - `studioId`
  - `clientId`
  - `locationId`
  - `credits`
  - timestamps
  - unique `(clientId, locationId)`

This is the live balance used when `locationScopedCreditsEnabled = true`.

### Credit Ledger

Add a credit ledger so imported and future changes are auditable:

- `ClientCreditLedger`
  - `id`
  - `studioId`
  - `clientId`
  - `locationId`
  - `delta`
  - `balanceAfter`
  - `reason`
  - optional `bookingId`
  - optional `paymentId`
  - optional `clientBookingPlanId`
  - optional source metadata JSON
  - timestamps

This avoids losing import detail and gives support/staff a way to explain credit changes.

### Booking Credit Spend Logic

When location-scoped credits are enabled:

- A client booking an NI class can only spend NI credits.
- A client booking an IE class can only spend IE credits.
- Auto-renew for a location-specific pack should top up that location's balance only.
- Cancellations/refunds should return credits to the same location balance they came from.

When location-scoped credits are disabled:

- Keep existing `Client.credits` behavior for normal studios.

### Client-Facing UX

For Reformed-style studios, client screens should show separate balances, for example:

- NI credits: 3
- Ireland credits: 2

At checkout, the credit option should say which location balance will be used. If no credits exist for the selected class location, the client should be prompted to pay by card or buy the correct location package.

### Staff/HQ UX

Staff client profile should show:

- total credits by location
- active packages/memberships by location
- payment account/currency associated with each active entitlement
- manual adjustment controls by location

HQ should show the toggle and make clear this is not the normal/default mode.

## Dry Run Plan

1. Import into a dry-run database or isolated studio only.
2. Create one Reformed studio with NI and IE locations.
3. Enable:
   - multi Stripe accounts allowed
   - multi Stripe accounts enabled
   - location scoped credits enabled
4. Attach two Stripe accounts:
   - NI account with GBP and NI location.
   - IE account with EUR and IE location.
5. Import clients by email.
6. Import payments with source account/currency/status.
7. Import packages/memberships with source location.
8. Populate location-scoped credit balances from active package remaining sessions.
9. Import booking history and cancellations.
10. Run reconciliation:
    - IE gross volume should match EUR 39,500.03.
    - IE package revenue should match EUR 29,351.00.
    - IE membership paid plus refunded charged should match EUR 10,149.03.
    - Active IE package remaining sessions should match source export.
    - NI financial reconciliation should wait for NI all-payments export.

## Notification Safety

The dry-run importer must write database records directly through an import script or Prisma transaction. It must not call public booking, checkout, cancellation, form-request, marketing, waitlist, or automation endpoints.

Customer notifications are sent by live application paths such as:

- booking confirmations
- booking cancellations
- waitlist notifications
- form/waiver requests
- marketing campaigns
- automation jobs
- password reset/welcome email flows

For the dry run:

- do not create live Stripe payment intents, subscriptions, or checkout sessions
- do not call email/SMS/push notification helpers
- do not schedule automation jobs for imported historical bookings
- set imported clients' marketing opt-ins only from source consent data; otherwise leave them false
- store source metadata and dry-run audit rows so the import can be wiped/repeated

Creating `Client`, `Payment`, `Booking`, package, membership, and credit ledger rows directly does not email customers by itself. Notifications are a code-path choice, not a database side effect.

## Go-Live Stripe Migration Notes

The dry run should not create live billing disruption.

For go-live:

- Connect the new NI Stripe account and IE Stripe account in our platform.
- Map each location to its account before opening booking/checkout.
- Merged clients can have customer records in both connected accounts.
- If LegitFit provides Stripe customer IDs, store/import them per connected account into `ClientStripeCustomer`.
- If LegitFit only provides emails and no Stripe customer IDs, customers can still be matched operationally by email, but live recurring billing/payment-method reuse needs a Stripe-supported migration or customer re-auth flow.
- Existing LegitFit subscriptions generally cannot be silently moved between Stripe accounts without a proper Stripe migration/customer/payment-method process.
- If subscriptions are recreated in our platform, they must be created against the correct connected account and location.
- If old subscriptions keep running temporarily in LegitFit, import them as tracked memberships and define a cutover date.

## Data Still Needed

Required for full NI reconciliation:

- NI all-payments export covering the same period as NI bookings/packages/memberships.

Useful if available:

- Dedicated refunds export.
- Any payment/transaction IDs from LegitFit.
- Confirmation of subscription cutover approach.
- Confirmation whether IE pre-2026-02-11 booking history exists or is not required.
