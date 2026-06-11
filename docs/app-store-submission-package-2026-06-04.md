# App Store Submission Package - 2026-06-04

Purpose: keep the iOS submission material close to the code so the App Store Connect setup, privacy answers, review notes, screenshots, and end-to-end verification can be completed without guessing.

This package is a draft until Charlie confirms the final App Store Connect account, app identity, legal URLs, review accounts, and production backend.

## Official Sources Checked

- App Review Guidelines: https://developer.apple.com/app-store/review/guidelines/
- App information fields: https://developer.apple.com/help/app-store-connect/reference/app-information/app-information
- Platform version metadata: https://developer.apple.com/help/app-store-connect/reference/app-information/platform-version-information
- App privacy: https://developer.apple.com/help/app-store-connect/manage-app-information/manage-app-privacy
- App privacy details: https://developer.apple.com/app-store/app-privacy-details/
- Screenshots and previews: https://developer.apple.com/help/app-store-connect/manage-app-information/upload-app-previews-and-screenshots

## Current App State Detected From Repo

| Field | Current value | Source |
| --- | --- | --- |
| Swift display name | `Reformed Pilates` | `ios-swift/CurrentNativeApp/Config/StudioNativeBuild.xcconfig` |
| Swift bundle ID | `com.reformedpilates.app` | `ios-swift/CurrentNativeApp/Config/StudioNativeBuild.xcconfig` |
| Swift backend URL | `https://www.thecurrent.app` | `ios-swift/CurrentNativeApp/Resources/StudioNativeConfig.plist` |
| Swift studio subdomain | `reformed` | `ios-swift/CurrentNativeApp/Resources/StudioNativeConfig.plist` |
| Swift marketing version | `1.0.0` | `ios-swift/CurrentNativeApp/Config/StudioNativeBuild.xcconfig` |
| Swift build number | `1` | `ios-swift/CurrentNativeApp/Config/StudioNativeBuild.xcconfig` |
| Swift native resources | AppIcon, privacy manifest, studio config are bundled | Xcode project resources build phase |
| Expo default app name | `Current Studio` unless `EXPO_PUBLIC_STUDIO_NAME` is set | `mobile/app.config.ts` |
| Expo default API URL | `https://www.thecurrent.app` unless `EXPO_PUBLIC_API_BASE_URL` is set | `mobile/app.config.ts` |
| Expo default bundle ID | `app.current.studio.<studio-subdomain>` | `mobile/app.config.ts` |
| Expo notifications | Enabled via `expo-notifications` | `mobile/app.config.ts`, `mobile/src/lib/push.ts` |
| Export compliance hint | `usesNonExemptEncryption: false` | `mobile/app.config.ts` |
| Expo App Store preflight | Passes for Reformed with expected APNs/TestFlight warnings | `pnpm qa:expo-app-store-preflight` with `APP_STORE_MOBILE_EXPO_PROJECT_ID=039490c7-07d7-4df8-89d5-b3afe03d2d50` |
| Apple Bundle ID | Created: `K2U5GT7P3F`, Push Notifications enabled | App Store Connect API |
| Native minimum target | iOS 18.0 | Xcode build settings |

## App Store Connect Field Map

| App Store Connect field | Draft value | Status |
| --- | --- | --- |
| Company name / developer display | `The Current App` | Entered in App Store Connect |
| Name | `Reformed Pilates Studio` | Entered in App Store Connect |
| Installed app display name | `Reformed Pilates` | Confirmed shorter home-screen label |
| Subtitle | `Book and manage classes` | Adjusted to fit App Store 30-character limit |
| Bundle ID | `com.reformedpilates.app` | Apple Bundle ID created |
| SKU | `reformed-pilates-ios` | Confirmed |
| Primary language | English (U.K.) | Draft |
| Primary category | Health & Fitness | Confirmed |
| Secondary category | Productivity or Health & Fitness | Optional |
| Price | Free | Draft |
| Distribution | TestFlight-first | Confirmed |
| Privacy Policy URL | `https://reformed-topaz.vercel.app/app-privacy` | Confirmed reachable |
| User Privacy Choices URL | Account deletion/settings URL, if public and stable | Optional but recommended |
| Support URL | `https://reformed-topaz.vercel.app/app-support` | Confirmed reachable |
| Marketing URL | `https://reformed-topaz.vercel.app` or studio-owned marketing page | Optional |
| Copyright | `PV SUNSOLUTIONS LIMITED` | Confirmed legal owner |
| Age rating | Likely 4+, subject to App Store Connect questionnaire | Needs questionnaire |
| App Review contact | Charlie Seely, support@thecurrent.app, +353871137843 | Confirmed |

## Uploaded Build

| Field | Value |
| --- | --- |
| EAS build ID | `a475f770-90db-4634-965a-883ec362856c` |
| EAS profile | `review` |
| App version | `1.0.0` |
| Build number | `3` |
| Apple delivery UUID | `2cbf4924-2a45-4569-97c4-7fe4ded2c993` |
| Apple delivery status | `VALID`, `APP_STORE_ELIGIBLE`, `is-on-app-store-connect: true` |
| Review backend baked into binary | `https://staging.thecurrent.app` |
| Review studio baked into binary | `reformed-review` |

## Store Copy Draft

### Subtitle

Book and manage classes

### Promotional Text

Manage studio schedules, clients, messages, and performance from a focused mobile workspace.

### Description

Reformed Pilates Studio gives members and the studio team a mobile workspace for day-to-day class and account workflows.

Studio owners and teachers can view upcoming classes, monitor bookings, check reports, manage client records, review payments, and keep on top of messages. Clients can access their schedule, bookings, plans, class content, community, and account links where enabled by their studio.

The app is account-based and connects to the studio workspace configured for each user. Features vary by studio role and enabled modules.

### Keywords

pilates,studio,booking,schedule,fitness,clients,classes,reports

### What's New

Initial iOS release for studio schedule, reporting, client, messaging, and account workflows.

## App Review Notes Draft

Use this as the first App Review note once the backend and review accounts are ready.

```text
Current is an account-based studio management app for pilates and fitness studios.

Reviewer access:
- Studio subdomain: <studio-subdomain>
- Owner account: <owner-email> / <password>
- Teacher account: <teacher-email> / <password>
- Client account: <client-email> / <password>

Primary review path:
1. Launch the app.
2. Sign in with the owner account to review the owner workspace, schedule, reports, clients, inbox, payments, and settings/profile links.
3. Sign out and sign in with the teacher account to review teacher schedule, clients, inbox, reports, and profile links.
4. Sign out and sign in with the client account to review client schedule, bookings, plans, vault/class content, community, inbox, and profile links.

Backend:
- The app connects to <production-or-staging-backend-url>.
- Backend services will remain live and accessible during review.

Account deletion:
- Open Profile.
- Use Account deletion request.
- The app opens the web account settings/deletion request flow for the signed-in user.

Payments:
- Studio payments and subscriptions are handled by the studio's Stripe-connected web checkout/account flows where enabled.
- No Apple in-app purchases are used for digital content in this build unless explicitly configured later.

Push notifications:
- Push notifications are optional.
- The app asks for permission only to deliver booking, inbox, and operational alerts for the signed-in studio account.

Contact:
- Support URL: https://reformed-topaz.vercel.app/app-support
- Support email: support@thecurrent.app
```

## App Privacy Draft

Apple requires the answers to cover the app and third-party partners whose code or services are integrated. Based on the current mobile and backend surface, answer "Yes, we collect data from this app" unless the app is reduced to a read-only demo with no authenticated production use.

### Tracking

| Question | Draft answer | Evidence/notes |
| --- | --- | --- |
| Is data used for tracking across apps or websites owned by other companies? | No | No ATT/IDFA usage found in current mobile config/code. |
| Does the native Swift privacy manifest declare tracking? | No | `NSPrivacyTracking` is `false`. |

### Data Types Likely Collected

| App Store privacy data type | Linked to user | Used for tracking | Purpose |
| --- | --- | --- | --- |
| Name | Yes | No | App Functionality |
| Email Address | Yes | No | App Functionality, account management, support |
| Phone Number | Yes, if stored on client/teacher/studio records | No | App Functionality, communication |
| User ID | Yes | No | App Functionality, authentication |
| Device ID or device token | Yes | No | App Functionality, push notifications |
| Purchase History | Yes | No | App Functionality, payment and plan records |
| Product Interaction | Yes | No | App Functionality, bookings, content progress, reports |
| User Content | Yes | No | App Functionality, inbox/community messages and notes where enabled |
| Customer Support | Yes, if support messages are sent | No | App Functionality |
| Diagnostics | No current native mobile SDK found | No | Add if crash/diagnostic SDKs are enabled before release |
| Other Usage/Data or Analytics-related product interaction | Yes on web surfaces | No | App Functionality and Analytics/Product Improvement where Microsoft Clarity or similar web analytics runs |

### Data Types To Confirm Before Submission

- Payment Info: select only if the iOS app itself collects card/bank/payment credentials. Current code shows Stripe/web payment records and checkout handoffs, not native card collection.
- Precise or Coarse Location: select only if a location permission or device location collection is added. Current schedule location names are studio locations, not device location.
- Contacts, Photos/Videos, Audio, Health, Fitness, Browsing History, Search History, Sensitive Info: no current native/mobile evidence found.
- Other Data: only select if custom analytics, fraud tooling, crash reports, or support tooling is added before release.

### Third-Party Processors To Disclose Internally

Confirm the exact enabled vendors before publishing privacy answers:

- Stripe for payments and connected accounts.
- Supabase/Postgres storage for application data.
- Vercel for web/API hosting.
- Resend or current email provider for email delivery.
- Twilio if SMS/voice is enabled for the submitted app.
- Expo push notifications for push delivery.
- Apple Push Notification service for iOS delivery.
- Microsoft Clarity or any enabled analytics provider for product interaction analytics on web surfaces.

## In-App Purchase / Payments Position

Current code uses Stripe and web checkout/account flows for studio bookings, memberships, store orders, and payment records. Before public App Store submission, confirm that any paid digital content or services offered inside the iOS app comply with Apple's payment rules. For in-person classes, physical studio services, and real-world bookings, Stripe/web payment handling is typically the intended path. Do not add native digital content purchases without a separate App Store IAP review.

## Screenshot Capture Plan

Apple allows one to ten screenshots in `.jpeg`, `.jpg`, or `.png`, and can scale high-resolution screenshots down when the UI is the same across device sizes.

Capture after final branding, backend, and review accounts are confirmed:

1. Sign-in screen with final app name/branding.
2. Owner dashboard/workspace.
3. Schedule or class detail.
4. Reports.
5. Clients or teachers.
6. Inbox/messages.
7. Client schedule/bookings, if the submitted app supports client role.
8. Profile with support/privacy/terms/account deletion links.

Do not capture screens with placeholder credentials, live client private data, empty reports, missing legal links, or demo-only branding unless that is the final submitted product.

## End-to-End Verification Matrix

Run the consolidated local readiness report first:

```bash
pnpm qa:app-store-readiness-report
```

It writes `docs/app-store-readiness-report-latest.md` and records the App Store artifact guard, mobile compliance guard, Swift native packaging preflight, and Expo report-only preflight. Once Apple, Expo, backend, and reviewer-account inputs are available, run strict mode:

```bash
pnpm qa:app-store-readiness-report -- --strict --include-backend
```

Run the native iOS bundle preflight before upload work:

```bash
pnpm qa:ios-app-store-preflight
```

It builds the Swift app in Release for iOS Simulator and verifies the built `.app` contains the configured bundle ID, display name, `CFBundleShortVersionString`, `CFBundleVersion`, AppIcon asset catalog, `PrivacyInfo.xcprivacy`, and `StudioNativeConfig.plist`. This does not replace a signed `iphoneos` archive/TestFlight upload, but it catches local packaging regressions before Xcode/App Store Connect work.

Run the Expo/React Native App Store config preflight before EAS/TestFlight work:

```bash
APP_STORE_MOBILE_STUDIO_SUBDOMAIN=<studio-subdomain> \
APP_STORE_MOBILE_STUDIO_NAME="<app-name>" \
APP_STORE_MOBILE_API_BASE_URL=https://<review-backend-host> \
APP_STORE_MOBILE_IOS_BUNDLE_IDENTIFIER=<bundle-id> \
APP_STORE_MOBILE_EXPO_PROJECT_ID=<expo-project-id> \
pnpm qa:expo-app-store-preflight
```

It resolves Expo public and introspection config, then checks the iOS bundle identifier, version/build number, HTTPS API URL, icon and splash dimensions, export-compliance flag, configured plugins, notification/push prerequisites, and iPad screenshot implications.

For local report-only runs before external Expo/APNs details are available:

```bash
pnpm qa:expo-app-store-preflight -- --allow-external-missing
```

Before running role-by-role device tests, run the backend preflight against the exact environment and studio intended for App Review:

```bash
APP_STORE_PREFLIGHT_BASE_URL=https://<review-backend-host> \
APP_STORE_PREFLIGHT_STUDIO_SUBDOMAIN=<studio-subdomain> \
APP_STORE_REVIEW_OWNER_EMAIL=<owner-email> \
APP_STORE_REVIEW_OWNER_PASSWORD=<owner-password> \
APP_STORE_REVIEW_TEACHER_EMAIL=<teacher-email> \
APP_STORE_REVIEW_TEACHER_PASSWORD=<teacher-password> \
APP_STORE_REVIEW_CLIENT_EMAIL=<client-email> \
APP_STORE_REVIEW_CLIENT_PASSWORD=<client-password> \
pnpm qa:app-store-preflight
```

The command is read-only. It checks required database columns/tables, the deployed public app-config endpoint, reachable public support/privacy/terms/account-deletion URLs, app config metadata, mobile auth token signing, role-scoped reviewer accounts, optional password validity, and push/schema prerequisites. Do not commit reviewer passwords; provide them only as local environment variables when running the preflight.

If the target studio is missing App Store metadata, prepare the proposed `StudioAppConfig` with a dry run first:

```bash
APP_STORE_CONFIG_BASE_URL=https://<review-backend-host> \
APP_STORE_CONFIG_STUDIO_SUBDOMAIN=<studio-subdomain> \
pnpm qa:app-store-config:prepare
```

To apply after confirming the target database and values:

```bash
APP_STORE_CONFIG_BASE_URL=https://<review-backend-host> \
APP_STORE_CONFIG_STUDIO_SUBDOMAIN=<studio-subdomain> \
pnpm qa:app-store-config:prepare -- --apply
```

The prep script defaults support/privacy/terms to `/support`, `/privacy-policy`, and `/terms-of-service` on the supplied public base URL.

| Area | Owner | Teacher | Client | Evidence needed before submission |
| --- | --- | --- | --- | --- |
| Login/logout | Required | Required | Required | Simulator/physical device screenshots or recorded run |
| Bootstrap/legal links | Required | Required | Required | Profile opens support, privacy, terms, deletion handoff |
| Schedule load | Required | Required | Required | Current backend returns data without schema errors |
| Booking/cancel | Optional | Optional | Required if enabled | Safe test class and safe client account |
| Reports | Required if enabled | Required if enabled | Required if enabled | Figures load for default and custom range |
| Inbox/messages | Required if enabled | Required if enabled | Required if enabled | Safe test thread, no live client messaging risk |
| Clients | Required | Required if enabled | Not applicable | Safe client records only |
| Payments/invoices | Required if enabled | Required if enabled | Required if enabled | Safe payment records; no live charges |
| Store/plans/vault/community | Required if enabled | Required if enabled | Required if enabled | Safe demo products/content |
| Push notification opt-in | Required on physical device | Required on physical device | Required on physical device | APNs/Expo production push credentials verified |
| Account deletion handoff | Required | Required | Required | Opens public web deletion request/account flow |

## Remaining Inputs Required From Charlie

- App Store Connect Team ID and account access/API key.
- Final app name, bundle ID, SKU, category, territories, distribution path, and release strategy.
- Final privacy policy URL, terms URL, support URL/email, and copyright owner.
- Review-safe owner, teacher, and client test accounts.
- Confirmation of production versus staging backend for App Review.
- Confirmation that the generated app icon is final, or final production icon source.
- Confirmation of third-party processors and whether any analytics/crash SDKs will be added.
- Confirmation of whether push notifications should be enabled in the first TestFlight/App Store build.
