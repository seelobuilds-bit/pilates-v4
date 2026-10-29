# Reformed and Riverflow app update — 29 October 2026

Version bump only. The app code is already on `main` (PR #291 and the October release, PR #296). No server change, no SQL, no payment code.

## What reaches members and owners

- Vault video folders in both apps (PR #295): iOS AVKit player, Android WebView player, ticks and watch tracking. Paid videos show a lock with no price, buy button or link (Apple 3.1.1 / 3.1.3(a), Google Play Payments policy).
- Owner "Switch view" (owner, teacher or member) and the owner screen fixes on iPhone and Android (PR #292).
- iPhone booking cards show the day and date (PR #291). Android already did.

## Versions

| App | Live before (checked 29 Oct) | This release |
| --- | --- | --- |
| iOS Reformed Pilates Studio | 1.0.10 (44), released 15 Oct | 1.0.11 (45) |
| iOS Riverflow Pilates | 1.0.3 (20), released 15 Oct | 1.0.4 (21) |
| Android Reformed Pilates Studio | 1.0.11 | 1.0.12 (EAS remote version code) |
| Android Riverflow | 1.0.4 | 1.0.5 (EAS remote version code) |

Public versions can be checked without signing in: `https://itunes.apple.com/lookup?id=<appStoreConnectAppId>&country=ie` and the Play listing page (grep `[[["1.0.x"]]`).

Store text (What's New, release notes, review notes) is in `ios-swift/app-store-metadata.json` and `mobile/google-play-metadata.json`.

## How the binaries are made

- iOS: Xcode archive with the Apple ID signed in to Xcode (automatic signing, `-allowProvisioningUpdates`), then export with `destination: upload`. `mobile/credentials.json` and an App Store Connect API key are still not on this Mac, so `pnpm release:ios:archive:<studio>` can't run.
- Android: `pnpm --dir mobile build:android:reformed` / `build:android:riverflow` (EAS cloud build, remote keystore). The `.aab` is uploaded by hand in Play Console (no Google Play service account for `eas submit`).
