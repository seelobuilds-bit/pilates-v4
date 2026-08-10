# SumUp

## Private inputs

- Completed studio-owned SumUp Sandbox merchant account.
- Exact merchant code.
- Merchant API key created while that Sandbox merchant is selected.
- Signed-in account owner who can contact support.

Use the direct merchant API key for the simplest connection. Do not use an OAuth client-credentials token for merchant-specific reads. Use delegated OAuth only with a merchant-user authorization-code grant and complete refresh material.

## CURRENT and webhook setup

1. Add SumUp/Sandbox using merchant code, API-key credential, and Sandbox merchant API key.
2. Do not enter a webhook signing secret. CURRENT attaches its exact return/webhook URL to each checkout and verifies the callback by retrieving the checkout with the studio credential.
3. Complete a real test checkout before marking webhook readiness verified.
4. On refund uncertainty, retrieve the original transaction and matching refund event. Do not repeat a same-amount refund; SumUp does not accept CURRENT's refund idempotency key.

## Saved cards and recurring access

1. Ask SumUp support to enable Sandbox 3DS/card tokenization and recurring merchant-initiated payments for the exact Sandbox merchant.
2. Request the ability to create a customer, create a checkout with `purpose=SETUP_RECURRING_PAYMENT`, retrieve customer payment instruments, and charge the resulting token later. For OAuth, request `payments` and `payment_instruments` in addition to the required transaction/customer access.
3. Include only merchant code, public client/application ID, and `staging.thecurrent.app` in support. Never provide an API secret or password.
4. From the selected Sandbox merchant dashboard, open **Support → Ask us anything**, state that this is a direct Online Payments API/Payment SDK integration, then choose **Agent chat** when the assistant offers escalation. The account owner must complete SumUp's identity-verification prompt. Use the linked SumUp Developer Contact Form if agent chat is unavailable.
5. Ask the human agent to escalate sandbox 3DS/tokenization to the development team and provide the request reference. SumUp sends development-team updates to the registered profile email address or the existing support thread.
6. Record the support ticket/chat reference. Keep saved-card and `OFF_SESSION` capabilities approval-pending until the API proves them.
7. After approval, create the exact setup, complete 3DS, retrieve the token, perform one small authorized off-session Sandbox charge, refund it, and confirm the webhook/entitlement settles once.
8. Only after step 7 passes, rotate the account in CURRENT, select **SumUp recurring payments are approved and certified**, and revalidate. If approval is absent or later lost, leave/return that switch to off; one-time payments and refunds remain visible but complete location routing stays blocked.

Suggested support message:

> Please enable Sandbox 3DS and card tokenization for recurring and merchant-initiated online payments on our Sandbox merchant. We need customer creation, `SETUP_RECURRING_PAYMENT`, payment-instrument retrieval, and later off-session charges for studio memberships. Our test domain is `staging.thecurrent.app`. Please confirm any additional account approval or scopes required.

## Wallets

SumUp officially supports Apple Pay and Google Pay through its Payment Widget, subject to merchant, country, device and domain eligibility. CURRENT lets the widget render only `card`, `apple_pay`, and `google_pay` methods returned as available by SumUp for the exact checkout.

1. In the exact Sandbox merchant open **Settings -> For developers -> Payment wallets** and complete Apple Pay and Google Pay onboarding for `staging.thecurrent.app`. Test domains must be registered too.
2. Apple Pay requires SumUp's current domain-association file and domain registration. Do not overwrite another processor's association file on a shared hostname; follow `wallets.md` and use a stable provider-specific checkout hostname if the files differ.
3. Google Pay requires the Google merchant ID and merchant name issued during Google/SumUp onboarding. Save both as SumUp public configuration in CURRENT along with the two-letter merchant country. The SumUp merchant code is not the Google merchant ID.
4. Google Pay cannot be tested on localhost. Use the verified Preview/staging domain. SumUp's `#sumup-widget:google-pay-demo-mode` is only for onboarding screenshots and is not transaction certification.
5. Confirm the widget's `onPaymentMethodsLoad`/available-method result contains the intended wallet before describing it as enabled. An absent button is normally an account, domain, device, browser, region or wallet-card eligibility result, not permission to force-render it.
6. Wallets are buyer-present payment methods. Do not mark a wallet-origin payment as reusable membership authority unless the exact resulting instrument and a later off-session charge are separately certified.

## Official references

- https://developer.sumup.com/online-payments/guides/tokenization-with-payment-sdk
- https://developer.sumup.com/online-payments/guides/recurring-payments
- https://developer.sumup.com/online-payments/testing
- https://developer.sumup.com/online-payments/webhooks
- https://developer.sumup.com/tools/authorization/oauth/
- https://developer.sumup.com/online-payments/checkouts/card-widget
- https://developer.sumup.com/online-payments/apm/apple-pay/
- https://developer.sumup.com/online-payments/apm/google-pay
