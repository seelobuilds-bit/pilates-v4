# Reformed and Riverflow mobile release — 15 September 2026

Source of truth for the shipped code: `main` at PR #232 (merges `codex/mobile-bookings-three-actions`, `codex/android-play-release` and #231). Before this PR the live apps had been built from those two side lines and a scratch worktree; main lagged the stores.

## What changed for customers

- Book 2–10 spaces in one class (each space is its own booking, shown as "Space n of m").
- Live availability on every class, formatted per the studio's availability-display setting.
- "Join waitlist" on full classes; promotion and booking after a cancellation.
- The client booking view follows the studio's booking-flow settings (default view, view toggle, credit-only purchases, hidden classes/teachers, booking window). Reformed's schedule-only setting now applies in the apps.
- Paid booking action reads "Book class".

## App Store (iOS, Swift apps)

| App | Version | Uploaded | Status on 15 Sep |
| --- | --- | --- | --- |
| Reformed Pilates Studio | 1.0.9 (43) | 16:26 via Xcode account signing | Submitted to App Review at 16:33 |
| Riverflow Pilates | 1.0.2 (19) | 16:30 via Xcode account signing | Version 1.0.2 created with release notes; build attachment and submission pending Apple processing |

Signing notes: the local App Store Connect API key file was missing, so both archives used the Apple ID signed in to Xcode with automatic signing (`xcodebuild archive -allowProvisioningUpdates`, export `destination: upload`). A development profile was required, so the paired iPhone (Charlie iPhone, `00008140-000834AE21FB001C`) was registered in Certificates, Identifiers & Profiles. An API key named "Claude release 2026-09-15" (`BZKL69H3L7`) was created but its private key could not be stored locally; it should be revoked.

## Google Play (Android, Expo app)

EAS production builds started 15 Sep (remote keystores, remote version codes → 3):

- Reformed 1.0.9 — `https://expo.dev/accounts/seelo/projects/current-reformed/builds/ab96ec9e-54d1-4e6f-8a02-6788064195f7`
- Riverflow 1.0.2 — `https://expo.dev/accounts/seelo/projects/current-riverflow/builds/892bc0ea-e07f-449a-ab1e-99228db57e7b`

Upload the finished `.aab` files in the Play Console (Production → Create new release), as done for the 14 Sep submissions which were still in Google review.

## Backend

Production and staging carry `main` at PR #232. New endpoints: `POST /api/mobile/schedule/book-seats`, `POST /api/mobile/schedule/waitlist`; `GET /api/mobile/schedule` and `GET /api/mobile/schedule/[sessionId]` return `bookingSettings`, availability and waitlist fields.
