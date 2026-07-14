# Ryft sandbox testing — plain English

## The simple model

- **Ryft handles every new payment** after a studio is activated.
- A studio has one ready **Any location** Ryft account as its default route.
- Add another Ryft account when a location uses a different currency, legal business, or bank payout destination. Each location can have only one assigned account.
- Old Stripe payments stay on Stripe for refunds and disputes. Old Stripe memberships stay on Stripe until that customer authorizes a new Ryft payment method.
- Stripe is not a normal studio setting. Only HQ can temporarily move new attempts to the emergency Stripe account.

Nothing is copied from a Stripe card into Ryft. A customer must enter or authorize their card through Ryft before it can be used for Ryft recurring or saved-card charges.

## One-time Ryft webhook setup

The sandbox Main Account webhook should point to `/api/webhooks/ryft` on the preview deployment and use the same signing secret as `RYFT_WEBHOOK_SECRET`. Select these event families:

- `Account.created` and `Account.updated`
- `Person.created`, `Person.updated`, and `Person.deleted`
- `PayoutMethod.created`, `PayoutMethod.updated`, and `PayoutMethod.deleted`
- every `PaymentSession.*` payment, capture, void, and refund event
- `Customer.*`, `PaymentMethod.*`, `Subscription.*`, `Payout.*`, and `Dispute.*`

Ryft hosted accounts manage their bank details inside the Ryft Portal. Current must use the Account and Payout Method webhook state for those accounts; it must not try to read hosted bank details through the non-hosted payout-method API.

## What to do on the preview branch

1. Sign in as the studio owner and open **Payments & payouts**. Normal Payments navigation now opens the Ryft page.
2. Under **Payment accounts & routing**, find the account you already created.
3. Select **Continue setup** if business verification or bank details are missing. In Ryft, finish verification and add a valid payout bank account in the same currency as the route.
4. Return to Current. It checks the Ryft status automatically. The account is usable only when it says **Ready** and shows:
   - Payments ready
   - Payouts ready
   - Business details submitted
5. Make sure exactly one ready route is both **Default route** and **Any location**.
6. For a second currency, add a separate account and assign it to that location. Example:
   - Any location / default: GBP
   - Dublin location: EUR
7. Select **Turn on Ryft for new payments**. If activation is blocked, the error is a real safety check; correct the named route, webhook, or unresolved payment rather than bypassing it.

## First payment test

1. Open the public booking page for the studio in a private browser window.
2. Sign in as a sandbox client and choose a low-value paid class.
3. Complete the Ryft form with a sandbox card from the Ryft test-data documentation.
4. Do not submit twice if the browser appears slow. An uncertain attempt must be reconciled against the same payment.
5. Confirm all of the following:
   - The booking succeeds once in Current.
   - The local payment says Ryft and has the expected amount and currency.
   - The matching Payment Session in the Ryft Portal is captured.
   - The Ryft account is the route assigned to that location.
   - The signed webhook event was delivered successfully.

## Multi-currency test

Run one small booking at the default GBP location and one at the EUR-assigned location. The GBP payment must use the global GBP account. The EUR payment must use the Dublin EUR account. Temporarily making the EUR route non-ready must block the EUR booking; it must never fall back to the GBP account.

## Refund and resilience checks

- Refund one Ryft sandbox payment and confirm the provider refund and Current refund ledger agree.
- Refund one old Stripe sandbox payment and confirm it stays on Stripe even while the studio is Ryft-active.
- Close the browser after a sandbox capture and confirm the webhook completes the booking only once.
- Replay a webhook and confirm it does not duplicate a payment, booking, credit, order, or refund.
- Test a declined card and a cancelled 3DS flow; neither should grant value.

## What “ready” does not prove

Repository tests and a green account status prove the code and routing rules are configured. They do not replace a real sandbox charge, signed webhook, refund, 3DS test, and GBP/EUR route check. Production should stay locked until those provider-visible tests pass.
