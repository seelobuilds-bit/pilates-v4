# Reformed Pilates App Store Submission - 2026-06-04

## Confirmed Inputs

| Field | Value |
| --- | --- |
| Apple Team ID | `QD4897N7DH` |
| App Store Connect Issuer ID | `e6a1a612-0784-4a48-bbd9-53bc342440ee` |
| App Store Connect Key ID | `9BFDF7GY5J` |
| Local private key path | `/Users/charlie/Downloads/AuthKey_9BFDF7GY5J.p8` |
| API key verification | Passed, App Store Connect API returned HTTP 200 |
| Free Apps Agreement | Active |
| Paid Apps Agreement | New |
| Digital Services Act | Active |
| Company name / developer display | `The Current App` |
| App Store name | `Reformed Pilates Studio` |
| Installed app display name | `Reformed Pilates Studio` |
| Subtitle | `Book and manage classes` |
| Original subtitle note | `Book classes, manage your account` is 33 characters, so it exceeds the 30-character App Store subtitle field. |
| Bundle ID | `com.reformedpilates.app` |
| Apple Bundle ID resource | `K2U5GT7P3F` |
| Bundle ID push capability | Enabled |
| SKU | `reformed-pilates-ios` |
| Category | Health & Fitness |
| Distribution | TestFlight-first |
| iPad support | Yes |
| Expo project | `@seelo/current-reformed` |
| Expo project ID | `039490c7-07d7-4df8-89d5-b3afe03d2d50` |
| Privacy Policy URL | `https://reformed-topaz.vercel.app/app-privacy` |
| Terms URL | `https://reformed-topaz.vercel.app/app-terms` |
| Support URL | `https://reformed-topaz.vercel.app/app-support` |
| Support email | `support@thecurrent.app` |
| Legal copyright | `PV SUNSOLUTIONS LIMITED` |
| App Review contact | Charlie Seely, `support@thecurrent.app`, `+353871137843` |
| Final icon source | `/Users/charlie/Desktop/Frame 9.png` |
| Icon processing | Flattened to no-alpha 1024x1024 PNG and regenerated Expo/iOS icon assets |

## Review Accounts

Use an isolated fake-data review tenant, not live Reformed production credentials:

| Role | Email |
| --- | --- |
| Owner/admin | `apple-review-owner+reformed@thecurrent.app` |
| Teacher | `apple-review-teacher+reformed@thecurrent.app` |
| Client | `apple-review-client+reformed@thecurrent.app` |

The password is stored only in the ignored local env file `.env.app-store.reformed.local`.

## Local Commands

Load the local Reformed submission env before strict checks:

```bash
set -a; source .env.app-store.reformed.local; set +a
```

Strict Expo config check:

```bash
pnpm qa:expo-app-store-preflight
```

Strict full report:

```bash
pnpm qa:app-store-readiness-report -- --strict --include-backend
```

Seed the fake-data review tenant only after confirming `DATABASE_URL` points to the staging/review database:

```bash
pnpm seed:app-store:reformed-review
```

## Current State

- App Store Connect API key works.
- Apple Bundle ID exists.
- Push Notifications capability is enabled on the Bundle ID.
- App Store Connect app record exists for `Reformed Pilates Studio`, SKU `reformed-pilates-ios`, locale `en-GB`.
- Fresh Reformed EAS project exists.
- EAS iOS distribution certificate and provisioning profile are configured for `com.reformedpilates.app`.
- Reformed Expo strict preflight passes with expected warnings for iPad screenshots, SecureStore Face ID description, and production APNs/TestFlight verification.
- Reformed Swift native packaging preflight passes with bundle ID `com.reformedpilates.app`.
- `prisma/sql/add_location_scoped_credits.sql` has been applied to the confirmed staging/review database.
- Isolated fake-data `reformed-review` tenant exists on staging.
- Owner, teacher, and client Apple review accounts exist on `reformed-review` and pass password verification.
- Staging public app config is reachable at `https://staging.thecurrent.app/api/public/studios/reformed-review/app-config`.
- Staging support, privacy, terms, and account deletion URLs are reachable.

## App Store Connect Build

| Field | Value |
| --- | --- |
| App version | `1.0.0` |
| Build number | `9` |
| Source app | Swift native app |
| Binary display name | `Reformed Pilates Studio` |
| Binary bundle ID | `com.reformedpilates.app` |
| Binary review API URL | `https://staging.thecurrent.app` |
| Binary review studio | `reformed-review` |
| Apple delivery UUID | `2daf1804-4ec7-4079-b982-fc616d294de2` |
| Apple delivery status | `VALID`, attached to App Store version |
| App Store Connect app ID | `6776762578` |
| App Store version ID | `085af644-8bd7-4907-8a93-50a39d989fe9` |
| App Store version state | `PREPARE_FOR_SUBMISSION` |

The earlier Expo/React Native TestFlight build `1.0.0 (3)` and the earlier Swift build `1.0.0 (5)` should not be used for App Review. Build `1.0.0 (9)` is the current Swift-native binary attached to the App Store version. It locks the app to the Reformed review tenant, removes the generic Current/studio-picker entry flow, and uses Reformed/black fallback branding before remote config finishes loading.

## Review Tenant Data

The `reformed-review` tenant on staging now includes:

- Fake owner, teacher, and client accounts.
- Fake Donegal Town and Enniskillen locations.
- Fake location-scoped credits for the client.
- Fake Stripe-style connected account records for Donegal/EUR and Enniskillen/GBP.
- Fake Stripe-style customer records for the client on both connected accounts.
- Fake succeeded and partially refunded payment records for account/payment-method review screens.
- A same-day fake class and booking for screenshot/App Review schedule checks.

These records are seeded for review display and QA only. They must not be presented as live Reformed data or live Stripe charges.

## Screenshots

Generated from the Swift/native app against the staging review tenant. App Store Connect currently uses a client-focused screenshot set:

| Device slot | File | Size |
| --- | --- | --- |
| iPhone 6.9-inch source | `docs/app-store-screenshots/iphone-6.9-fixed/00-reformed-login-build9.png` | 1320x2868 |
| iPhone 6.9-inch source | `docs/app-store-screenshots/iphone-6.9-client-build9/01-client-bookings.png` | 1320x2868 |
| iPhone 6.9-inch source | `docs/app-store-screenshots/iphone-6.9-client-build9/04-client-plans.png` | 1320x2868 |
| iPhone 6.9-inch source | `docs/app-store-screenshots/iphone-6.9-client-build9/05-client-profile.png` | 1320x2868 |
| iPad 13-inch source | `docs/app-store-screenshots/ipad-13-fixed/00-reformed-login-build8.png` | 2064x2752 |
| iPad 13-inch source | `docs/app-store-screenshots/ipad-13-client-build9/01-client-bookings.png` | 2064x2752 |
| App Store Connect iPhone upload | `docs/app-store-screenshots/upload-fixed/iphone-67-00-reformed-login.png` | 1290x2796, uploaded as `APP_IPHONE_67`, `COMPLETE` |
| App Store Connect iPhone upload | `docs/app-store-screenshots/upload-client/iphone-67-01-client-bookings.png` | 1290x2796, uploaded as `APP_IPHONE_67`, `COMPLETE` |
| App Store Connect iPhone upload | `docs/app-store-screenshots/upload-client/iphone-67-02-client-plans.png` | 1290x2796, uploaded as `APP_IPHONE_67`, `COMPLETE` |
| App Store Connect iPhone upload | `docs/app-store-screenshots/upload-client/iphone-67-03-client-profile.png` | 1290x2796, uploaded as `APP_IPHONE_67`, `COMPLETE` |
| App Store Connect iPad upload | `docs/app-store-screenshots/upload-fixed/ipad-pro-129-00-reformed-login.png` | 2048x2732, uploaded as `APP_IPAD_PRO_3GEN_129`, `COMPLETE` |
| App Store Connect iPad upload | `docs/app-store-screenshots/upload-client/ipad-pro-129-01-client-bookings.png` | 2048x2732, uploaded as `APP_IPAD_PRO_3GEN_129`, `COMPLETE` |

The owner/admin screenshots were removed from App Store Connect because the store listing should represent the client app experience. iPhone now shows login, client bookings, client plans, and client profile. iPad now shows login and client bookings.

## App Review Notes

- The App Review notes in App Store Connect should include that this is a safe staging/review tenant with fake data only, no live Reformed client data, no live Stripe charges, and no live email/SMS automations.
- Include the three review logins:
  - Owner/admin: `apple-review-owner+reformed@thecurrent.app`
  - Teacher: `apple-review-teacher+reformed@thecurrent.app`
  - Client: `apple-review-client+reformed@thecurrent.app`
  - Password: stored only in `.env.app-store.reformed.local`.
- Include the brand/name note: Reformed Pilates currently has a legacy App Store app powered by LegitFit. This new app is intended to replace that legacy app as part of Reformed Pilates' migration to Current. The Reformed Pilates name, logo, branding, class content, and studio information are used with permission from Reformed Pilates. The legacy LegitFit-powered app will be removed or discontinued once Reformed Pilates completes the migration to this app.

## Remaining Gates

- Complete the App Privacy questionnaire in App Store Connect.
- Complete the Age Rating questionnaire in App Store Connect.
- For App Encryption on build 5, select `None of the algorithms mentioned above`.
- Confirm pricing/availability as free.
- Press Submit for Review once the App Store Connect UI shows all sections complete.
