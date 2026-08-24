# Reformed and Riverflow Swift App Store release — 2026-08-17

This is the non-secret release record for the two studio-specific native Swift apps. The machine-readable source of truth is `ios-swift/release-catalog.json`.

## Release matrix

| App | App Store version | Bundle ID | CURRENT tenant | Backend |
| --- | --- | --- | --- | --- |
| Reformed Pilates Studio | Reformed 1.0.2 (27) | `com.reformedpilates.app` | `reformed` | `https://www.thecurrent.app` |
| Riverflow Pilates (on-device name: Riverflow) | Riverflow 1.0.0 (2) | `com.riverflowpilates.app` | `riverflow` | `https://www.thecurrent.app` |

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
- Riverflow Pilates App Store Connect app: `6802582326`.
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
- Reformed 1.0.2 build 27 is the Dark Mode appearance hotfix. Its signed archive/export source of truth is `ios-swift/releases/reformed/1.0.2-27/`.
- Riverflow signed archive/export source of truth: `ios-swift/releases/riverflow/1.0.0-2/`.

## App Store Connect state

- Reformed 1.0.1 build 26 passed Apple validation and was released on 2026-08-20. Reformed 1.0.2 build 27 fixes the system Dark Mode interaction that made NavigationStack-backed Schedule, Inbox and Workspace surfaces black while the rest of the studio UI remained light. Build 27 completed Apple processing with zero errors and zero warnings, is `VALID`, and was accepted under review submission `d81b201f-fcfa-4e22-b701-97ba3bec71bb`. Apple approved the version and its verified state on 2026-08-24 is `READY_FOR_SALE`.
- Reformed en-GB version metadata, app information, Health & Fitness category, four iPhone screenshots, four iPad screenshots, and protected App Review demo access are applied.
- Reformed's age-rating capabilities declare health/wellness topics and direct messaging/chat, while public user-generated content, social media, under-13 social-media mode, unrestricted web access, and advertising are disabled.
- The superseded failed build-24 upload remains isolated at Apple; build 25 is valid but intentionally not the final review build.
- Riverflow 1.0.0 build 1 is preserved but superseded by corrected, signed build 2. Apple validation and Build Upload processing completed with zero errors/warnings; build 2 is `VALID` and attached to version 1.0.0.
- The App Store product name is `Riverflow Pilates` because the globally unique name `Riverflow` was unavailable. The signed app retains the studio-facing on-device name `Riverflow`.
- Riverflow en-GB product metadata, Health & Fitness category, four iPhone screenshots, four iPad screenshots, protected App Review demo access, content-rights declaration, non-medical-device declaration, and Reformed-equivalent age-rating answers are applied.
- Riverflow's published App Privacy disclosure declares the same nine linked, app-functionality data types as its privacy manifest, with tracking disabled.
- Riverflow is priced free with Ireland as the base storefront and is available in all 175 App Store countries or regions on release. It is configured for automatic release after approval.
- Riverflow review submission `d35191d8-0589-4941-ab06-b3087a83649e` was accepted on 2026-08-18. The verified state for Riverflow 1.0.0 (2) is `WAITING_FOR_REVIEW`.

Reformed 1.0.2 (27) is live. Riverflow 1.0.0 (2) remains `WAITING_FOR_REVIEW` as verified on 2026-08-24.

## Pending native attendance parity release

- The shared Reformed/Riverflow Swift foundation now gives owner and teacher class-detail screens `Check in`, `No show`, and `Reset` attendance actions for every eligible booking.
- Mobile attendance updates are enforced server-side: owners are restricted to their studio, teachers are additionally restricted to sessions assigned to their teacher record, and client tokens are rejected.
- Each successful update refreshes the class roster and attendance totals. Concurrent changes fail closed with a refresh-and-retry response instead of overwriting a newer status.
- This work requires the mobile attendance backend route to be deployed and new Reformed and Riverflow binaries to be released. It is not present in the currently live App Store builds until those two release steps are completed.
