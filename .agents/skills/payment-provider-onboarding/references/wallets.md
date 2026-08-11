# Wallet capability rules

| Provider | Apple Pay | Google Pay | Can wallet purchase automatically become membership authority? |
|---|---|---|---|
| Stripe | Supported with domain registration and eligible Express Checkout configuration | Supported with eligible Express Checkout configuration | Only after the exact reusable merchant-token/PaymentMethod path is certified |
| Revolut | Supported, but not testable in Sandbox | Supported where the Sandbox/device is eligible and Google Pay is enabled in Revolut Checkout | No assumption; use separate saved-card setup unless proven |
| Mollie | Supported; enable on the exact profile and validate the domain | Supported; enable on profile and complete Google merchant setup | Documented credit-card mandate path exists; certify it per profile |
| Square | Supported with per-application Sandbox/live domain registration | Supported by Web Payments SDK | No. Square says Apple/Google wallet payments cannot be stored as cards on file |
| PayPal | Supported with app eligibility and domain registration | Supported for buyer-present one-time payments | Only with a separately approved and certified PayPal vault flow |
| SumUp | Supported through the Payment Widget after SumUp wallet/domain onboarding | Supported through the Payment Widget after SumUp/Google domain and merchant onboarding | No certified wallet-origin recurring path; certify saved-card authority separately |

## Common implementation checks

- Treat Apple domain verification as platform infrastructure, not a per-studio file overwrite. A browser-visible domain exposes only one fixed `/.well-known/apple-developer-merchantid-domain-association` response, while different payment platform integrators can issue different files.
- Before changing that path, download each provider's current file privately and compare exact hashes/bytes with the deployed file. Never rotate or replace a verified file merely to onboard another provider.
- If all required providers do not accept the same file, use stable provider-specific browser-visible checkout subdomains and register the matching file/provider on each one, or use an officially supported provider registration flow that does not require CURRENT to host a conflicting file. The Apple Pay session must begin on the domain registered for that provider.
- Serve over HTTPS and host the selected exact provider-issued Apple association file with no extension, redirect, authentication challenge, or content transformation.
- Register the browser-visible domain, plus an iframe/top-level domain when provider/Apple rules require both.
- Keep separate Sandbox and live registrations unless the provider explicitly propagates them.
- Revolut Pay and Revolut wallet buttons require the studio account's Merchant API Public key in that account's public configuration. The Secret API key remains server-only.
- Render only after SDK eligibility succeeds. Test a supported device, browser, wallet card, country, and currency; private/incognito browsing can suppress wallets.
- Create price and routing authority on the server. Do not trust a wallet-supplied amount or client-selected provider account.
- Verify success by canonical provider read and webhook before granting a booking, credits, pack, or membership.
- Test cancel, decline, 3DS/SCA, browser close, duplicate return/webhook, full refund, partial refund where safe, and reporting.
- Never describe a wallet as a saved membership card merely because its first payment worked.
