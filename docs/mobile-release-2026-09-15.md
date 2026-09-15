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
| Riverflow Pilates | 1.0.2 (19) | 16:30 via Xcode account signing | Submitted to App Review at 16:41 |

Signing notes: the local App Store Connect API key file was missing, so both archives used the Apple ID signed in to Xcode with automatic signing (`xcodebuild archive -allowProvisioningUpdates`, export `destination: upload`). A development profile was required, so the paired iPhone (Charlie iPhone, `00008140-000834AE21FB001C`) was registered in Certificates, Identifiers & Profiles. An API key named "Claude release 2026-09-15" (`BZKL69H3L7`) was created but its private key could not be stored locally, so it was revoked the same day.

## Google Play (Android, Expo app)

EAS production builds started 15 Sep (remote keystores, remote version codes → 3):

- Reformed 1.0.9 — `https://expo.dev/accounts/seelo/projects/current-reformed/builds/ab96ec9e-54d1-4e6f-8a02-6788064195f7`
- Riverflow 1.0.2 — `https://expo.dev/accounts/seelo/projects/current-riverflow/builds/892bc0ea-e07f-449a-ab1e-99228db57e7b`

Both builds finished at 17:03 and were uploaded by hand in the Play Console (Production → Create new release), because Play uploads need a Google service account that does not exist yet.

| App | Release | Status on 15 Sep |
| --- | --- | --- |
| Reformed Pilates Studio | 3 (1.0.9) | Submitted for review (replaced the 14 Sep review of 1.0.8) |
| Riverflow | 3 (1.0.2) | Submitted for review (replaced the 14 Sep review of 1.0.1) |

Both releases roll out to 100% once Google approves them. To let `eas submit` upload future builds, create a Google Play service account with release access and store its JSON key outside the repo.

## Backend

Production and staging carry `main` at PR #232. New endpoints: `POST /api/mobile/schedule/book-seats`, `POST /api/mobile/schedule/waitlist`; `GET /api/mobile/schedule` and `GET /api/mobile/schedule/[sessionId]` return `bookingSettings`, availability and waitlist fields.
