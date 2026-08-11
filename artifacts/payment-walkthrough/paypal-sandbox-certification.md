# PayPal sandbox certification evidence

- Date: 2026-08-10
- PayPal environment: Sandbox only
- CURRENT environment: `staging.thecurrent.app` on
  `codex/provider-agnostic-payments`
- Vercel target: Preview
- Studio-owned PayPal account: Active, complete-location-route ready and
  webhook verified in CURRENT; identifiers and secrets omitted
- Real provider API recheck: existing Sandbox payment succeeded and existing
  partial refund succeeded
- Embedded staging checkout: PayPal wallet, Apple Pay, Google Pay and advanced
  card fields rendered against one server-locked €32 order
- Amount-race check: membership was selected, drop-in was immediately selected,
  and payment was confirmed without a pause. The resulting checkout locked the
  final drop-in choice, disabled every other plan and amount control, and
  rendered every payment method at €32
- Cancel check: canceling the unpaid checkout returned to the editable €32
  booking without creating a booking or changing credits
- Console/runtime check: no browser warning/error and no Preview error log was
  recorded during the run
- Main, Production, live keys and live transactions: untouched

Wallet rendering is not the same as a completed device-wallet transaction.
Apple Pay and Google Pay still need an eligible real device/wallet and the
provider/domain approval checks in the onboarding skill before live go-live.
