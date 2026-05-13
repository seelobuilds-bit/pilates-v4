# Mobile Private App Rollout

## Goal

Ship one shared mobile codebase while distributing private branded apps per studio for iOS and Android.

## Architecture

- Shared codebase: `mobile/` (Expo + Expo Router)
- Shared backend: existing Next.js APIs + new mobile auth endpoints
- Per-studio app identity via env:
  - `EXPO_PUBLIC_STUDIO_NAME`
  - `EXPO_PUBLIC_STUDIO_SUBDOMAIN`
  - `IOS_BUNDLE_IDENTIFIER`
  - `ANDROID_PACKAGE`

## Backend Endpoints (mobile)

- `POST /api/mobile/auth/login`
- `GET /api/mobile/auth/me`
- `POST /api/mobile/auth/logout`
- `GET /api/mobile/bootstrap`
- `POST /api/mobile/push/register`
- `POST /api/mobile/push/unregister`
- `POST /api/mobile/push/test`
- `GET /api/mobile/push/status`

Push registration supports per-device category filtering (`INBOX`, `BOOKINGS`, `SYSTEM`) via `notificationCategories`.
Apply `scripts/sql/2026-02-19-mobile-push-category-preferences.sql` in each DB environment for full server-side category filtering.

`GET /api/mobile/bootstrap` and `GET /api/public/studios/<subdomain>/app-config` include private-app compliance handoff metadata:

- `brandingFoundation.app.supportEmail`
- `brandingFoundation.app.supportUrl`
- `brandingFoundation.app.privacyPolicyUrl`
- `brandingFoundation.app.termsUrl`
- `links.accountDeletionUrl`

React Native and Swift profile screens expose these values as external handoffs. Device QA must still confirm the links open correctly inside each private app build.

## Studio Onboarding Flow

1. In HQ, open the studio detail page and use the **Onboarding** tab.
2. Review **Studio App Package Requirements**:
   - Required inputs must be ready before package prep.
   - Recommended inputs should be completed before private distribution submission.
3. View/export the canonical onboarding manifest:
   - `pnpm onboarding:manifest -- --studioId <studio-id>`
4. Prepare local app package inputs from the manifest:
   - Dry run: `pnpm onboarding:apps -- --manifest releases/<studio-subdomain>/studio-onboarding-manifest.json --dry-run`
   - Apply prep outputs: `pnpm onboarding:apps -- --manifest releases/<studio-subdomain>/studio-onboarding-manifest.json`
5. Set mobile env (`mobile/.env.local`) from generated file when testing the React Native app locally.
6. Build iOS + Android binaries via EAS outside this manifest/prep flow.
7. Distribute as private apps:
   - iOS: Apple Custom Apps (Apple Business Manager)
   - Android: Managed Google Play private apps

The manifest and prep scripts generate requirements, env/config files, assets, and release briefs only. They do not run native builds, submit binaries, or upload anything to app stores.

## Release Model

- Feature/UI updates: EAS Update channels (`preview`, `production`)
- Native changes: rebuild/resubmit binaries for each studio app

## Compliance Notes

- Keep apps private-distribution to avoid public-store repetitive-content rejection.
- Maintain branded assets, legal text, and privacy policy per studio app metadata.
