# Reformed and Riverflow Swift App Store release — 2026-08-17

This is the non-secret release record for the two studio-specific native Swift apps. The machine-readable source of truth is `ios-swift/release-catalog.json`.

## Release matrix

| App | App Store version | Bundle ID | CURRENT tenant | Backend |
| --- | --- | --- | --- | --- |
| Reformed Pilates Studio | Reformed 1.0.1 (26) | `com.reformedpilates.app` | `reformed` | `https://www.thecurrent.app` |
| Riverflow | Riverflow 1.0.0 (2) | `com.riverflowpilates.app` | `riverflow` | `https://www.thecurrent.app` |

Both Release configurations fail closed if the backend, tenant, environment marker, or production host is absent or mismatched. Review/staging tenants cannot be packaged as production releases.

## Current payment and membership contract

The Swift client matches the current mobile backend contract:

- provider-neutral hosted checkout with a stable payment-attempt ID;
- replay of the same provider operation instead of creating a second charge;
- explicit processing, terminal failure, and manual-review outcomes;
- recurring memberships and auto-renew packs hand off to the secure web flow for versioned recurring consent;
- Stripe PaymentSheet remains only for the existing legacy/backup Stripe booking route;
- current credits and exact future-membership credits are supported;
- membership plans expose current allowance, remaining credits, billing periods, and payment-failure state;
- cancellation errors remain visible when the provider cannot confirm a safe cancellation.

No live payment route, merchant account, webhook, saved-card policy, or processor credential was changed as part of the iOS release work.

## Apple assets and signing

- Apple team: `QD4897N7DH`.
- Reformed App Store Connect app: `6776762578`.
- Riverflow bundle resource: `MRXX6CNM8V`.
- Riverflow App Store profile: `3UYS96NPM7`.
- Both apps use the existing active iOS distribution certificate recovered from the team’s EAS credential store; no certificate was revoked or replaced.
- Riverflow’s icon uses the official leaf-and-river brand mark with the production studio colour `#7E8B6A`.
- Signed archives and IPAs are stored under the ignored `ios-swift/releases/` directory.

## Verification gates

- Dual unsigned Release bundle preflight: 127 checks, 0 failures, 0 warnings.
- Swift package contract suite: 15 tests, 0 failures.
- App icons: opaque 1024 × 1024 marketing artwork plus required iPhone/iPad slots.
- App Store screenshots: four checked iPhone 6.9-inch and four checked iPad 13-inch assets per app.
- The shared privacy manifest exactly mirrors Reformed's published nine linked, app-functionality categories: name, email, phone, fitness, payment info, user ID, device ID, purchase history, and product interaction; tracking is disabled.
- Each bundle contains `Assets.car`, `PrivacyInfo.xcprivacy`, and the exact production `StudioNativeConfig.plist`.
- Public support, privacy, terms, and account-deletion surfaces are part of the submission preflight.
- Reformed signed archive/export source of truth: `ios-swift/releases/reformed/1.0.1-26/`.
- Riverflow signed archive/export source of truth: `ios-swift/releases/riverflow/1.0.0-2/`.

## App Store Connect state

- Reformed 1.0.1 build 26 passed Apple validation, completed Build Upload processing with zero errors/warnings, is `VALID`, and is attached to version 1.0.1. Build 25 remains a preserved valid upload but was superseded before review when the privacy-manifest audit identified four missing published disclosure categories.
- Reformed en-GB version metadata, app information, Health & Fitness category, four iPhone screenshots, four iPad screenshots, and protected App Review demo access are applied.
- Reformed's age-rating capabilities declare health/wellness topics and direct messaging/chat, while public user-generated content, social media, under-13 social-media mode, unrestricted web access, and advertising are disabled.
- The superseded failed build-24 upload remains isolated at Apple; build 25 is valid but intentionally not the final review build.
- Riverflow 1.0.0 build 1 is preserved but superseded by corrected, signed build 2. Its App Store Connect New App form is staged for `com.riverflowpilates.app`; creating the production app record requires action-time confirmation in the App Store Connect website.
- After that record exists, the prepared automation applies Riverflow metadata, screenshots, reviewer access, and Reformed-equivalent age-rating answers before uploading and attaching build 2.
- App Privacy publication and each final App Review submission are website actions and require action-time confirmation immediately before they are sent to Apple.
