# App Store Readiness Audit - 2026-06-04

Goal: verify the Swift iOS app, React Native app, and React/Next backend surface against Apple App Store submission expectations and identify what is still needed to publish.

Submission package draft: `docs/app-store-submission-package-2026-06-04.md`.

## Official Apple Requirements Referenced

- App Review requires testing for crashes/bugs, complete metadata, reviewer access via demo account or demo mode, live backend services, and clear review notes for non-obvious features: https://developer.apple.com/app-store/review/guidelines/
- App information includes app name, subtitle, privacy policy URL, bundle ID, SKU, age rating, primary language, category, and related compliance fields: https://developer.apple.com/help/app-store-connect/reference/app-information/app-information
- Apple requires an App Store Connect app record before build upload, created by Account Holder, Admin, or App Manager: https://developer.apple.com/help/app-store-connect/create-an-app-record/add-a-new-app
- App privacy requires a privacy policy URL for all apps and data handling disclosures in App Store Connect: https://developer.apple.com/help/app-store-connect/manage-app-information/manage-app-privacy
- Version metadata requires description, keywords, support URL, copyright, and review information: https://developer.apple.com/help/app-store-connect/reference/app-information/platform-version-information
- Screenshots/app previews must be uploaded in App Store Connect; if the UI is the same across sizes/localizations, Apple allows highest-resolution screenshots to scale down: https://developer.apple.com/help/app-store-connect/manage-app-information/upload-app-previews-and-screenshots

## Local Verification Completed

| Area | Result | Evidence |
| --- | --- | --- |
| Next/React typecheck | Pass | `pnpm typecheck` |
| Next/React production build | Pass | `pnpm build` |
| Next/React lint | Pass | `pnpm lint` |
| React Native typecheck | Pass | `pnpm --dir mobile typecheck` |
| React Native lint | Pass | `pnpm --dir mobile lint` |
| Swift package build | Pass | `swift build` in `ios-swift/CurrentNativeFoundation` |
| Swift package tests | Pass | `swift test`, 4 tests |
| iOS workflow guard | Pass | `pnpm test:ios-native-workflow` |
| App Store artifact guard | Pass | `pnpm test:app-store-readiness` |
| Consolidated App Store readiness report | Pass in local evidence mode | `pnpm qa:app-store-readiness-report` runs the App Store artifact guard, mobile compliance guard, Swift native packaging preflight, and Expo report-only preflight, then writes `docs/app-store-readiness-report-latest.md` |
| Native iOS App Store preflight | Pass for Reformed | `pnpm qa:ios-app-store-preflight` builds Release for iOS Simulator and verifies `com.reformedpilates.app`, `Reformed Pilates`, marketing version, build number, AppIcon, privacy manifest, and studio config in the built `.app` |
| Expo/React Native App Store preflight | Pass for Reformed with expected warnings | With `.env.app-store.reformed.local` sourced, `pnpm qa:expo-app-store-preflight` verifies `com.reformedpilates.app`, `Reformed Pilates`, `039490c7-07d7-4df8-89d5-b3afe03d2d50`, icon/splash/export-compliance metadata, and push configuration; warnings remain for iPad screenshots, SecureStore Face ID description, and production APNs/TestFlight verification |
| Mobile compliance link guard | Pass | `pnpm test:mobile-compliance-links` |
| Xcode simulator build | Pass | `xcodebuild -scheme CurrentNativeApp -project ios-swift/CurrentNativeApp.xcodeproj -destination 'generic/platform=iOS Simulator' build` |
| Native app resources | Pass | Built `.app` includes `Assets.car`, generated AppIcon files, `PrivacyInfo.xcprivacy`, and `StudioNativeConfig.plist` |
| Simulator install/launch | Pass with notes | Installed and launched `app.current.studio.currentdemoadmin` on iPhone 17 Pro simulator |
| App Store backend/reviewer preflight | Failing for current connected DB and missing reviewer env | `APP_STORE_PREFLIGHT_BASE_URL=https://staging.thecurrent.app pnpm qa:app-store-preflight` reports missing location-scoped credit schema, missing DB `StudioAppConfig` row, missing review account env vars, and missing support/privacy/terms URLs; deployed public app-config and account-deletion URL return 200 |
| App Store config dry run | Pass | `APP_STORE_CONFIG_BASE_URL=https://staging.thecurrent.app APP_STORE_CONFIG_STUDIO_SUBDOMAIN=current-demo-admin pnpm qa:app-store-config:prepare` produced the proposed `StudioAppConfig` without writing data |
| Public React route smoke | Partial | Playwright mobile viewport smoke passed `/`, `/login`, `/privacy-policy`, `/terms-of-service`, `/data-deletion`, `/current-demo-admin/account?source=mobile&intent=deletion-request`, and `/demo`; `/current-demo-admin` failed locally due to missing DB column |

## Current Publish Blockers

1. App Store Connect access and app record details are missing.
   - App Store Connect API key works, Apple Bundle ID `K2U5GT7P3F` exists for `com.reformedpilates.app`, and Push Notifications capability is enabled.
   - Needed: create the App Store Connect app record manually in the website and complete version metadata.

2. Reviewer/demo access is missing.
   - Apple requires full access for account-based apps.
   - Needed: stable owner, teacher, and client test accounts on the backend intended for review, with safe demo data and no live client messaging risk.

3. Production branding still needs confirmation.
   - A complete native AppIcon asset set now exists and is bundled by Xcode.
   - Needed: confirm whether the generated icon from `mobile/assets/images/icon.png` is the final production icon, or provide the final source icon before screenshots/upload.

4. Public privacy/support/terms metadata is incomplete for the current demo app config.
   - `supportEmail`, `supportUrl`, `privacyPolicyUrl`, and `termsUrl` returned `null` from the public app config for `current-demo-admin`.
   - App Store Connect requires privacy policy and support URL; in-app policy/support links are also App Review-sensitive.

5. Screenshots and App Store product metadata are not ready.
   - Needed: iPhone screenshots, optional iPad screenshots if supporting iPad, app description, keywords, subtitle, promotional text, copyright, support URL, marketing URL, and review notes.

6. Push notification production setup is not verified.
   - React Native includes `expo-notifications`.
   - Fresh EAS project exists: `@seelo/current-reformed` / `039490c7-07d7-4df8-89d5-b3afe03d2d50`.
   - Needed: APNs credentials, production build test, push permission flow test, and App Store privacy disclosure alignment.

7. Distribution path is not confirmed.
   - Existing docs focus on Apple Business Manager Custom Apps.
   - Need decision: public App Store, unlisted public app, TestFlight-only first, or ABM custom app.

8. Native minimum iOS target is currently 18.0.
   - This may be acceptable, but it limits install base.
   - Need decision: keep iOS 18+ or lower the deployment target after compatibility testing.

9. Local/staging E2E database schema is not aligned with the current code.
   - Local browser smoke against `http://localhost:3000/current-demo-admin` failed because the connected Supabase database is missing `Studio.locationScopedCreditsEnabled`.
   - Reformed review DB schema is now aligned after applying `prisma/sql/add_location_scoped_credits.sql` to confirmed staging project `qedkwzakvnbwqpcnxtah`.

10. Current demo studio app config is not ready for App Review.
   - Reformed review preflight targets `reformed-review`; this now passes and returns 200 from `https://staging.thecurrent.app/api/public/studios/reformed-review/app-config`.
   - Added and ran `pnpm seed:app-store:reformed-review` to create the isolated fake-data tenant.
   - The same preflight checks the deployed public app-config endpoint and verifies support/privacy/terms/account-deletion URLs are reachable.
   - Current deployed evidence: public app-config returns 200 and account deletion URL returns 200, but support/privacy/terms URLs are missing from the public config.

11. Reviewer account credentials are not configured for preflight.
   - The preflight now expects owner, teacher, and client reviewer emails and can verify passwords when `APP_STORE_REVIEW_*_PASSWORD` env vars are provided.
   - Do not commit these values; pass them only as local environment variables.

## High-Priority Polish Before Screenshots/Review

- Re-run native simulator screenshots after final app identity and backend are confirmed.
- Native first studio lookup can feel slow when the backend endpoint is a cold Vercel miss.
- Confirm App Store screenshots use final branding, not `Current` demo branding unless this is the intended first submission.

## App Store Readiness Fixes Applied

- Added a Swift native AppIcon asset catalog under `ios-swift/CurrentNativeApp/Resources/Assets.xcassets/AppIcon.appiconset`.
- Added `ios-swift/CurrentNativeApp/Resources/PrivacyInfo.xcprivacy` declaring no tracking, UserDefaults required-reason API usage, and app-functionality data categories.
- Added the Xcode Resources build phase so the Swift app bundles `Assets.xcassets`, `PrivacyInfo.xcprivacy`, and `StudioNativeConfig.plist`.
- Added regression checks to `pnpm test:ios-native-workflow` for native icons, privacy manifest, and resource bundling.
- Added a submission package draft covering App Store Connect fields, store copy, review notes, privacy draft, screenshots, and E2E verification matrix.
- Added `pnpm test:app-store-readiness` to keep the local submission artifacts and native privacy/icon resources present.
- Added `pnpm qa:app-store-readiness-report` to generate one consolidated local evidence report with explicit external gates still needed before publish.
- Added `pnpm qa:app-store-preflight` for non-mutating backend/schema/legal metadata checks against the App Review target environment.
- Added `pnpm qa:ios-app-store-preflight` for a repeatable native Release build check that verifies the built `.app` contains the expected bundle ID, version/build number, AppIcon asset catalog, privacy manifest, and studio config.
- Added `pnpm qa:expo-app-store-preflight` for a repeatable Expo/React Native config check covering the App Store target identity, icons, splash asset, export-compliance flag, push configuration, and tablet screenshot warning.
- Created fresh EAS project `@seelo/current-reformed` with project ID `039490c7-07d7-4df8-89d5-b3afe03d2d50`.
- Verified the App Store Connect API key and created Apple Bundle ID `K2U5GT7P3F` for `com.reformedpilates.app`.
- Enabled Push Notifications capability on the Apple Bundle ID.
- Added `pnpm seed:app-store:reformed-review` for the isolated fake-data Reformed review tenant.
- Applied location-scoped credit SQL and seeded the isolated `reformed-review` tenant on the confirmed staging/review database.
- Replaced Expo and Swift AppIcon assets with the supplied Reformed icon, flattened to no-alpha 1024x1024 PNG and generated all iOS sizes.
- Added public `/support` page and `pnpm qa:app-store-config:prepare` to dry-run or apply App Store metadata for a studio.
- Verified `pnpm build` includes the new `/support` route.
- Expanded public privacy, terms, and data deletion pages to cover mobile account data, bookings, payments, messages, push tokens, providers, analytics, support, and retention limits.
- Improved native disabled/loading button contrast so loading states no longer wash out the label.

## Details Needed From Charlie

1. Apple Developer/App Store Connect
   - Team ID to use.
   - App Store Connect role access, or API key details: Issuer ID, Key ID, and `.p8` key.
   - Whether agreements/tax/banking are complete in App Store Connect.

2. App identity
   - Final app name, subtitle, bundle ID, SKU, primary language.
   - Public App Store vs unlisted vs Apple Business Manager Custom App.
   - Category and secondary category preference.
   - Territories and price: free/paid.

3. Review/test access
   - Owner login.
   - Teacher login.
   - Client login.
   - Which backend to submit against: production or staging.
   - Confirmation that the review accounts can safely send messages/book/cancel without affecting live clients.

4. Legal/support metadata
   - Privacy Policy URL.
   - Terms URL.
   - Support URL with real contact information.
   - Support email/phone/address if required.
   - Copyright owner text.

5. Privacy answers
   - Confirmation of data collected: name, email, phone, booking/class data, payment metadata, messages, push token, device/app version.
   - Confirmation of third-party processors: Stripe, Resend/email provider, Twilio if SMS/voice enabled, Supabase storage, Vercel, Expo push, any analytics/crash tools.
   - Whether data is used for tracking/advertising. Current code does not show ATT/IDFA usage.

6. Store assets
   - Production app icon source.
   - Splash/logo assets.
   - Screenshot preference: Swift native app, React Native app, or web wrapper/product screenshots.
   - Any branding copy for App Store description.

## Recommended Next Steps

1. Decide distribution path and final app identity.
2. Fill studio app config with public privacy/support/terms URLs.
3. Run `pnpm qa:app-store-readiness-report` for local evidence, then `pnpm qa:app-store-readiness-report -- --strict --include-backend` when App Store/Expo/backend inputs are available.
4. Dry-run app config with `APP_STORE_CONFIG_BASE_URL=https://... APP_STORE_CONFIG_STUDIO_SUBDOMAIN=<studio> pnpm qa:app-store-config:prepare`.
5. Run `APP_STORE_PREFLIGHT_BASE_URL=https://... APP_STORE_PREFLIGHT_STUDIO_SUBDOMAIN=<studio> pnpm qa:app-store-preflight`.
6. Create review-safe owner/teacher/client accounts.
7. Run simulator login flows for each role.
8. Run physical-device TestFlight build once App Store credentials are available.
9. Capture final screenshots.
10. Complete privacy nutrition labels and review notes.
11. Upload build to App Store Connect and resolve any Transporter/App Store validation warnings.
