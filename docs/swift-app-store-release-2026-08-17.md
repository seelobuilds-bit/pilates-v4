# Reformed and Riverflow Swift App Store release — 2026-08-17

This is the non-secret release record for the two studio-specific native Swift apps. The machine-readable source of truth is `ios-swift/release-catalog.json`.

## Release matrix

| App | App Store version | Bundle ID | CURRENT tenant | Backend |
| --- | --- | --- | --- | --- |
| Reformed Pilates Studio | Reformed 1.0.4 (31) | `com.reformedpilates.app` | `reformed` | `https://www.thecurrent.app` |
| Riverflow Pilates (on-device name: Riverflow) | Riverflow 1.0.0 (6) | `com.riverflowpilates.app` | `riverflow` | `https://www.thecurrent.app` |

Both Release configurations fail closed if the backend, tenant, environment marker, or production host is absent or mismatched. Review/staging tenants cannot be packaged as production releases.

## Current payment and membership contract

The Swift client matches the current mobile backend contract:

- native Stripe PaymentSheet checkout with a stable payment-attempt ID when the configured route supports it;
- an in-app embedded provider checkout fallback when a route cannot use the native Stripe SDK;
- replay of the same provider operation instead of creating a second charge;
- explicit processing, terminal failure, and manual-review outcomes;
- recurring memberships and auto-renew packs retain explicit, versioned recurring consent;
- Stripe PaymentSheet supports single classes, memberships, and packs, including customer-approved saved cards;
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

- Dual unsigned Release bundle preflight: 129 checks, 0 failures, 0 warnings.
- Swift package contract suite: 21 tests, 0 failures.
- App icons: opaque 1024 × 1024 marketing artwork plus required iPhone/iPad slots.
- App Store screenshots: four checked iPhone 6.9-inch and four checked iPad 13-inch assets per app.
- The shared privacy manifest exactly mirrors Reformed's published nine linked, app-functionality categories: name, email, phone, fitness, payment info, user ID, device ID, purchase history, and product interaction; tracking is disabled.
- Each bundle contains `Assets.car`, `PrivacyInfo.xcprivacy`, and the exact production `StudioNativeConfig.plist`.
- Public support, privacy, terms, and account-deletion surfaces are part of the submission preflight.
- Reformed 1.0.4 build 31 contains the corrected Flow/Schedule location booking experience, resumable native credit-purchase PaymentSheet checkout, signup, saved-card display, and staff-attendance release while retaining the Dark Mode appearance hotfix. Its signed archive/export source of truth is `ios-swift/releases/reformed/1.0.4-31/`.
- Riverflow 1.0.0 build 6 contains the same release. Its signed archive/export source of truth is `ios-swift/releases/riverflow/1.0.0-6/`.

## App Store Connect state

- Reformed 1.0.1 build 26 passed Apple validation and was released on 2026-08-20. Reformed 1.0.2 build 27 fixes the system Dark Mode interaction that made NavigationStack-backed Schedule, Inbox and Workspace surfaces black while the rest of the studio UI remained light. Build 27 completed Apple processing with zero errors and zero warnings, is `VALID`, and was accepted under review submission `d81b201f-fcfa-4e22-b701-97ba3bec71bb`. Apple approved the version and its verified state on 2026-08-24 is `READY_FOR_SALE`.
- Reformed 1.0.3 build 28 adds native owner/teacher attendance controls while retaining the light studio appearance. Build upload `0178f513-7ffc-447d-9f8d-fe1dde3c148a` completed with zero errors and zero warnings, is `VALID`, and is attached to version `c37ec211-a2e8-4dc4-ad70-bc7ec500672c`. Review submission `851c81be-49a1-4f18-a31c-0662ec145810` completed and the version is live as `READY_FOR_DISTRIBUTION`.
- Reformed 1.0.4 build 29 was uploaded after Apple correctly rejected a second 1.0.3 binary once 1.0.3 was approved. EAS submission `f09ac01f-bb05-415b-8280-5c5ebd66238f` finished successfully; Apple build upload `e4a6749a-f8ec-41e3-a877-4c1b61eea452` is `Complete` and the build is `Ready to Submit` in TestFlight.
- Reformed 1.0.4 build 30 was accepted by EAS submission `fb17cbc6-80ee-477f-8a7d-fbb9cc303b31` and completed Apple processing as `VALID`, but it is superseded by build 31. Its pending Beta App Review was canceled and it was removed from the `External Testers` group before build 31 was submitted.
- Reformed 1.0.4 build 31 was accepted by finished EAS submission `f0e3005b-19d8-4246-8bd6-8ab83ed9f38f`; direct fallback delivery `b0f2844d-d52a-4e8b-9856-d40ff09992cf` also completed successfully. Apple build `bb67313a-26bc-43e8-8075-39ccd0bdfa37` is `VALID` and is attached to public version `a465d959-90ce-4882-8e12-1267527f0299`. Public review submission `374004bd-b592-413c-808e-0771d7d6462e` is `WAITING_FOR_REVIEW`. Build 31 is also in `External Testers`; Beta App Review is `WAITING_FOR_REVIEW` with automatic notifications enabled.
- Reformed en-GB version metadata, app information, Health & Fitness category, four iPhone screenshots, four iPad screenshots, and protected App Review demo access are applied.
- Reformed's age-rating capabilities declare health/wellness topics and direct messaging/chat, while public user-generated content, social media, under-13 social-media mode, unrestricted web access, and advertising are disabled.
- The superseded failed build-24 upload remains isolated at Apple; build 25 is valid but intentionally not the final review build.
- Riverflow 1.0.0 builds 1 and 2 are preserved but superseded by signed attendance build 3. Build upload `63006656-a624-4072-9d80-77ceb1621ca2` completed with zero errors and zero warnings, is `VALID`, and is attached to version `e65a22b7-6f21-46ff-8c39-a06ad14ac4d6`.
- Riverflow 1.0.0 build 4 was accepted through EAS submission `188d755a-7ffe-4abc-bf1b-bcb7b2eb82ce`; Apple build upload `fd2c21d3-1bdd-4c36-b5f6-6e504a8f5458` is `Complete` and the build is `Ready to Submit` in TestFlight.
- Riverflow 1.0.0 build 5 was accepted by EAS submission `5b4df30c-9fad-42d5-88dd-3470ce035d98` and completed Apple processing as `VALID`, but it is superseded by build 6 and was removed from the `External Testers` group.
- Riverflow 1.0.0 build 6 was accepted by finished EAS submission `fb69a768-2284-45bd-aa3f-1a256fb50e42`; direct fallback delivery `8a37068f-d3cd-4e8f-9e3d-7018d867aa04` also completed successfully. Apple build `1c317619-b88b-4174-b646-2a8249b48c6f` is `VALID` and is attached to public version `e65a22b7-6f21-46ff-8c39-a06ad14ac4d6`. Replacement public review submission `dd34705d-188a-4ba8-ba6c-c5d4258eac36` is `WAITING_FOR_REVIEW`. Beta App Review is `APPROVED` and build 6 is `IN_BETA_TESTING` for the `External Testers` group.
- The App Store product name is `Riverflow Pilates` because the globally unique name `Riverflow` was unavailable. The signed app retains the studio-facing on-device name `Riverflow`.
- Riverflow en-GB product metadata, Health & Fitness category, four iPhone screenshots, four iPad screenshots, protected App Review demo access, content-rights declaration, non-medical-device declaration, and Reformed-equivalent age-rating answers are applied.
- Riverflow's published App Privacy disclosure declares the same nine linked, app-functionality data types as its privacy manifest, with tracking disabled.
- Riverflow is priced free with Ireland as the base storefront and is available in all 175 App Store countries or regions on release. It is configured for automatic release after approval.
- Riverflow build-2 review submission `d35191d8-0589-4941-ab06-b3087a83649e` was canceled only after build 3 became `VALID`. Build-3 review submission `d2972213-5958-4c3e-9f91-670d22d27ab1` was then canceled only after build 6 became `VALID`; replacement review submission `dd34705d-188a-4ba8-ba6c-c5d4258eac36` contains build 6 and is `WAITING_FOR_REVIEW`.

Reformed 1.0.3 (28) is live. Reformed 1.0.4 (31) and Riverflow 1.0.0 (6) supersede builds 30 and 5 with the corrected location flow and payment-resume fix. Cody Bromell (`codybromell19@gmail.com`) is present in each app's `External Testers` group with automatic notifications enabled; Riverflow build 6 is already available in external TestFlight, while Reformed build 31 is waiting for Apple's beta review.

## Native attendance parity release

- The shared Reformed/Riverflow Swift foundation now gives owner and teacher class-detail screens `Check in`, `No show`, and `Reset` attendance actions for every eligible booking.
- Mobile attendance updates are enforced server-side: owners are restricted to their studio, teachers are additionally restricted to sessions assigned to their teacher record, and client tokens are rejected.
- Each successful update refreshes the class roster and attendance totals. Concurrent changes fail closed with a refresh-and-retry response instead of overwriting a newer status.
- The mobile attendance backend route is live at `https://www.thecurrent.app` in production deployment `dpl_ArRxN2AuBco5Lg2ERZBsDWiX3dEJ`. A production route probe returned `401` without a bearer token, confirming the secured endpoint is deployed without mutating a booking.
- The booking performance, location-credit, saved-card display, and native membership/pack PaymentSheet backend is live in production deployment `dpl_6WmGwroby76Chm7VJ7LyYf5Jht2c`. Authenticated production smoke passed for both studios; Reformed returned separate zero-credit rows for Donegal Town and Enniskillen.
- The credit-purchase retry fix is live in production deployment `dpl_FnKJedFdsYR5NNXAgX8C2gQPZ86T`. Retrying a pending purchase now reuses its original settlement timestamp and operation identity instead of producing a mismatched plan and a 500 response.
- Both replacement binaries have completed Apple processing and are submitted. The native controls become available to App Store users after Apple approval and installation of the new versions.
