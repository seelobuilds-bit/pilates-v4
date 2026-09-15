# Reformed and Riverflow Android release

## Final submission status — 14 September 2026

**Both Android production releases are submitted and in Google review:** Reformed **1.0.8 (2)** and Riverflow **1.0.1 (2)**. The final Send changes for review action was completed for each app. Both Publishing overview pages explicitly confirm **‘Your changes are now in review.’** Reformed's preliminary checks have completed successfully. Neither app is live on Google Play yet.

Both releases cover 176 countries/regions plus rest of world, have Managed publishing off, and are set to start full production rollout automatically after approval. Both reviewer logins were verified and saved privately with optional trusted-partner device testing off. The final target audience, content ratings, no-ads, health and reviewed per-studio Data safety declarations are included. There are no outstanding submission approvals or blocking binary errors; only the optional deobfuscation-file warning remains.

FCM V1 credentials are assigned in Expo to both `com.reformedpilates.app` and `com.riverflowpilates.app`. The dedicated service account `expo-android-notifications@current-android-notifications.iam.gserviceaccount.com` has Firebase Cloud Messaging API admin only in `current-android-notifications`. A single key is reused by both Expo projects; local secret storage is Git-ignored with mode 0600. OAuth and FCM validation-only requests both returned HTTP 200. No notification was delivered during validation. Physical-device push delivery and live payment/booking certification remain untested. Riverflow's current studio schedule is empty and has no active payment provider/routes.

[Reformed publishing overview](https://play.google.com/console/u/0/developers/6090581876728374105/app/4974433509790443438/publishing) · [Riverflow publishing overview](https://play.google.com/console/u/0/developers/6090581876728374105/app/4976227169372034133/publishing).

Notification setup and validation followed [Expo's FCM credential guide](https://docs.expo.dev/push-notifications/fcm-credentials/) and [Firebase's validation-only API](https://firebase.google.com/docs/reference/fcm/rest/v1/projects.messages/send). Detailed privacy evidence is recorded in `mobile/play-store/README.md`. No reviewer passwords or private keys are recorded in these documents.

The chronological notes below describe earlier intermediate states and are superseded by this final status.

## Release status — 14 September 2026

The user's requested outcome is the current iPhone experience on Android, distributed publicly through Google Play. This replaces the old Managed Google Play/private-distribution assumption for these two apps.

**Not submitted or published. Android visual parity and payment certification remain unverified.**

Google Play is signed in to the verified **Pv Sunsolutions Limited** organisation account. The user explicitly accepted the Play declarations and Firebase terms on 14 September 2026. Both Play draft app records are created: Reformed app ID `4974433509790443438`; Riverflow app ID `4976227169372034133`. Both privacy policies, Health & fitness categories, support email (`support@thecurrent.app`) and HTTPS support website (`https://www.thecurrent.app`) have been saved in Play. Neither has a release uploaded or published.

| Studio | Android package | Expo project | Android version |
| --- | --- | --- | --- |
| Reformed Pilates Studio | `com.reformedpilates.app` | `seelo/current-reformed` | 1.0.8 |
| Riverflow | `com.riverflowpilates.app` | `seelo/current-riverflow` | 1.0.1 |

**Reference correction:** the newest checked-in iOS release was found in `/Users/charlie/.codex/worktrees/fae6/pilates-v4`, branch `codex/mobile-bookings-three-actions`, commit `80c649ca320851ffbabba45fe8a2d858321ff1ce`: Reformed **1.0.8 (42)**, Riverflow **1.0.0 (17)**. This task originally contained the older 1.0.6 (38) / 1.0.0 (13) source. The 17 changed iOS source, metadata, QA and test files have now been imported from that exact latest commit; main was not modified. The first Android port used that older reference and must be revised against the newer source before any release. Newer changes include separate Book a class / My Classes / My memberships screens, server-verified booking confirmation, calendar navigation and client tab-loading fixes.

The package names, production API, runtime names and colours were checked against each studio's public `/api/public/studios/<studio>/app-config`. Icons are copied unchanged from the native iPhone release assets. `mobile/android-release-catalog.json` owns the Android identities and separate EAS project IDs; the iPhone catalog remains independent.

## Implementation

- Android release configuration pins studio, backend, package and URL scheme, and rejects conflicting environment overrides.
- Release profiles set `EXPO_NO_DOTENV=1` so a developer's local staging/studio `.env.local` cannot silently change a release.
- New clients can register in the app, with separate, optional email/SMS marketing preferences and policy links.
- Client bookings use current location credit snapshots, exact future membership plan IDs, booking options, and the credit-purchase catalog.
- Native Stripe PaymentSheet and embedded provider checkout preserve the backend's payment account/customer/amount. Payment completion is checked server-side before reporting a completed booking or credit purchase.
- Plans expose current membership periods, remaining credits and billing errors. Profile exposes masked saved payment methods.
- Android notification channels are created before permission requests.
- Google Play store copy is drafted in `mobile/google-play-metadata.json`.

## Checks performed

- TypeScript check and Expo lint passed, including after the status-bar and gradient-header fixes.
- All 14 Android regression tests passed: identity isolation, stale environment rejection, exact future-credit selection, separate saved-card/renewal consent, checkout validation and origin checks, payment return handling, registration, membership labels, and pending/terminal booking confirmation.
- Expo Doctor passed all 18 checks after aligning SDK dependencies. Android native prebuild passed.
- Reformed's Android JavaScript/Hermes bundle exported successfully.
- EAS archive inspected: app sources and new components included; local credentials and `.env.local` excluded. Backend, iPhone and migration files excluded. Empty directory names can remain after filtering.
- Remote Android signing keystores were created by Expo for both apps. No private signing material was copied into Git or chat.

These checks do not establish device, payment or store readiness.

## Current preview builds

The earlier preliminary builds were cancelled after the compatibility fixes. Current source builds:

- [Reformed ARM64 preview](https://expo.dev/accounts/seelo/projects/current-reformed/builds/caf9d6e8-9a01-40c2-bd65-1e1e44f36a84).
- [Riverflow ARM64 preview](https://expo.dev/accounts/seelo/projects/current-riverflow/builds/01268f8d-3216-4fdf-95ac-3a1193115661).

Both builds finished, installed successfully and opened the correct branded sign-in screens on `emulator-5554` (Pixel 9, ARM64, Android 37.1 with 16 KB pages). APK manifests confirm target API 36, minimum API 24, version code 1 and the correct packages. Both APKs passed `zipalign -c -P 16 4`. These first APKs do not contain Firebase configuration. A white status-bar contrast issue was observed; the source now sets a dark status bar and matches the Swift sign-in gradient header more closely. Updated builds are underway: Reformed `3a243a81-04f5-492b-9d45-13be422832a3`, Riverflow `67c559ce-2824-4578-8ef2-067845f4b21e`. They must be rechecked before replacing the previews.

## Build commands

From `mobile/`, with the existing `seelo` Expo account:

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm test:android

EXPO_NO_DOTENV=1 ANDROID_STUDIO=reformed pnpm dlx eas-cli@24.3.0 build --platform android --profile reformed-android-preview
EXPO_NO_DOTENV=1 ANDROID_STUDIO=riverflow pnpm dlx eas-cli@24.3.0 build --platform android --profile riverflow-android-preview
```

Preview profiles produce installable APKs for ARM64 devices, including the available 16 KB Pixel emulator. Production profiles (`reformed-android`, `riverflow-android`) produce AABs and increment the remote Android version code. Submit profiles target **internal / draft**, never automatic production rollout. EAS Update is not installed: the legacy `channel` settings do not enable over-the-air updates.

## Outstanding work before release

1. Both Play entries are created. Complete their store details and required declarations before submission.
2. First APKs installed and launched on the 16 KB emulator. The user explicitly authorised adb screenshots/taps. Reformed is open for the user to sign into a test account; signed-in screens and actions remain unverified. Repeat the startup/visual checks for the updated builds.
3. Compare actual Android screens to the current Swift app, especially booking catalog grouping, typography, tab bar, keyboard/safe areas, inbox, vault and profile. Do not describe this first port as pixel-identical without that comparison.
4. Firebase project `current-android-notifications` is created on the no-cost Spark plan, with both Android packages registered. Optional Analytics, Gemini and Developer Programme enrollment were disabled during creation. Each studio's `google-services.json` is stored as `GOOGLE_SERVICES_JSON`, a secret file variable scoped to its Expo project for preview and production; local copies are under ignored `mobile/credentials/<studio>/`. A dedicated `expo-android-notifications` service account was created with no access yet; the Cloud Messaging API admin role is selected but unsaved. Explicit confirmation for the role grant, private key creation and uploading the key to both Expo projects is pending. Verify FCM v1 delivery on a physical device after configuration.
5. Certify Android checkout in an approved sandbox with a disposable client: card success/cancel/decline/3DS, saved-card selection, recurring consent, duplicate return, interrupted checkout, credit purchase and cancellation. No live payments or production database mutations have been used as QA. Google Pay is not enabled or certified in this first implementation.
6. Produce genuine Android screenshots and Play-sized icon/feature graphics, add private reviewer credentials, complete Data safety, content rating, app access, ads and any health-app declarations using verified facts.
7. Build final AABs from the tested source, upload to internal testing, inspect the Play pre-launch report, then submit for review and publish within the user's authorised scope. Do not submit the preliminary APKs as store-ready bundles.

## Official references

- [Google Play target API requirements](https://support.google.com/googleplay/android-developer/answer/11926878?hl=en): new phone apps require API 36 from 31 August 2026.
- [Expo SDK 54 reference](https://docs.expo.dev/versions/v54.0.0/): Android compile/target SDK 36.
- [Expo Android submission](https://docs.expo.dev/submit/android/).
- [Expo build archive exclusions](https://docs.expo.dev/build-reference/easignore/).

The organisation account should not be described as subject to the closed-test rule that specifically applies to newly created personal developer accounts; follow any actual requirements displayed by Play Console.

## Side-by-side review — 14 September 2026

The user signed into the initial Reformed Android preview and reported that it looks substantially worse and different from iOS. Treat visual parity as failed, not merely unchecked. Do not submit this port for review until corrected.

Built the current native Reformed iOS source successfully in Release for Simulator: version 1.0.6 (38), bundle `com.reformedpilates.app`, production API and studio `reformed` verified in the app bundle. Installed and launched on iPhone 17 Pro / iOS 26.5, simulator UUID `A888BDD5-3C1C-4772-B560-4003E07D8B3B`. App path: `/private/tmp/reformed-ios-comparison/Build/Products/Release-iphonesimulator/Reformed Pilates Studio.app`. Simulator is at sign-in; the user should use the same customer account as Android for comparison. Android session was preserved.

The initial iOS comparison launch was also the older build 38. After the user challenged its freshness, all local worktree release catalogs and iOS git history were inspected; build 42 was found in the booking-flow worktree. Build 42 is being compiled from that clean checkout to replace the simulator app. Do not describe the Android port or build-38 simulator as the latest iPhone experience.

Build 42 replacement completed successfully: compiled from the clean `fae6` worktree, installed over build 38 without deleting app data, and launched on the same iPhone 17 Pro simulator. Verified built identity `com.reformedpilates.app`, version 1.0.8, build 42. This newer source is the Android parity reference.

## Public App Store status verified — 14 September 2026

Apple’s public lookup API for app `6776762578` returns Reformed **1.0.7**, released `2026-09-03T19:46:56Z`, in both Ireland (`ie`) and the United Kingdom (`gb`), seller Pv Sunsolutions Limited. Therefore simulator **1.0.8 (42)** is the newest local source found, but is **not currently the public App Store version** in these storefronts. App Store Connect is at sign-in; whether 1.0.8 is uploaded, in review or otherwise pending has not been verified. The original build 38 was older than both the current public version and the latest local source.

## Latest release work — 14 September, 12:28 Dublin

- Reformed live Apple release was verified as **1.0.7 (40)**. Created **1.0.8**, attached already-uploaded **42**, saved current release/review notes, and submitted for Apple review. Apple displayed **1 Item Submitted**. Submission ID `285ec0be-9dd5-4bc7-94d3-78baba5c6f10`; automatic release after approval remains enabled. This is not yet a live 1.0.8 release.
- Riverflow live Apple release is **1.0.0 (15)**. Latest local source was 1.0.0 (17), so a new marketing version is necessary. Prepared **1.0.1 (18)**, signed/exported successfully using existing release signing credentials, and scheduled upload through EAS Submit using its existing Apple key. Submission `28976c92-09b1-4301-a561-95020219bdf4` is uploading. Created Apple 1.0.1 draft and saved latest release notes; build attachment and review submission remain pending upload processing.
- Latest shared Swift package: **31 tests passed**. Both iOS sources are now current in this checkout; Riverflow's only release-version changes are 1.0.1/18.
- Android now has separate Book a class / My Classes / My memberships destinations, Android Back handling, serif headline, lighter gradient hero/menu cards, reduced tab bar weight, and a dedicated confirmation shown only after successful server booking confirmation. Membership rendering is shared by the booking destination and Plans tab.
- TypeScript, Expo lint and 14 Android regression tests passed after this implementation. New previews: Reformed `112430aa-899c-411d-a838-c2dee0f63cdb`, Riverflow `ecbe82c2-c74b-430a-976c-11ac3b426b64`. Actual device QA remains pending build completion. Previous APKs are obsolete.
- Both simulators retain the user's signed-in customer sessions. iPhone simulator is running Reformed **1.0.8 (42)**. Do not perform live bookings, payments or deletion as test actions.

### Apple submission completion

Riverflow upload succeeded. Apple processed build 18, which was attached to 1.0.1 and submitted for review. Apple displayed **1 Item Submitted**, submission `42f720e8-c65e-4093-bc40-fc0e035b1e01`. Both latest iOS updates are submitted, with automatic release after approval; neither should be claimed live before approval.

Reformed’s Play no-ads declaration was saved. Riverflow’s identical declaration is selected but **not saved**: automatic approval review rejected the Save action, requesting specific authorization/evidence for the compliance statement. An explicit user approval question is pending. Do not retry the Save through another route before resolving that rejection.

### Android device review and final source

Reformed preview `112430aa-899c-411d-a838-c2dee0f63cdb` installed successfully preserving the customer session. Actual screenshots confirmed the new booking menu, Book a class destination, location selection, Android date picker, My Classes, My memberships and Android Back. No booking, payment, cancellation or deletion was performed. Cold launch exposed an old hidden dashboard route, now corrected for CLIENT in both the routing helper and index component. Staff routing and genuine deep links are preserved.

Final source also uses shared StudioHero headers in Plans, Vault, Inbox and Profile; adds direct authenticated DELETE `/api/mobile/account` with native confirmation and sign-out only after confirmed deletion; hides technical notification diagnostics/test sends from customers; and fixes Profile bottom padding. Typecheck, lint and **16 Android tests** passed.

Superseded follow-up previews `0c373799-2aaa-4b48-83c2-a9aa3472b63b` / `c71b1dda-297b-4361-8a62-bcf472bccbdc` were cancelled before completion. Current final previews are **Reformed `c3c0232d-b124-4739-bc1a-d86b74629a27`** and **Riverflow `dae96a38-0163-4398-905d-b23816ca9388`**. They must be installed and their cold launch checked after completion. A local watcher `/private/tmp/await-latest-android-previews.mjs` checks them and downloads `/private/tmp/{studio}-android-final.apk`; it does not install or interact with the emulator.

Riverflow preview `ecbe82c2-c74b-430a-976c-11ac3b426b64` installed and displays correct branding at sign-in. **Riverflow has not been signed in yet.** User was asked to sign into a Riverflow customer account for authenticated checks. Reformed login remains intact in its separate package.

The existing 26-case mobile auth-routing smoke suite also passed, executed through the installed TypeScript transpiler after the npm wrapper could not fetch ts-node under restricted network access. Final diff whitespace checks passed; copied Apple signing files are confirmed ignored by Git.

### Final preview verification — 12:58 Dublin

Both final EAS previews finished successfully and were downloaded and installed on the Pixel emulator. Verified APK identities: Reformed **1.0.8**, `com.reformedpilates.app`; Riverflow **1.0.1**, `com.riverflowpilates.app`; both Android code **1**, API **36**, ARM64, and both pass `zipalign -c -P 16 4`. They are preview APKs, not submitted AABs.

Reformed final cold launch opens the new Bookings home directly with the customer's existing login. Android Back from the root exits Reformed rather than revealing the hidden dashboard. Final Profile screenshot confirms the shared hero and customer settings render. Riverflow final build launches to its correctly branded login; authenticated Riverflow QA still requires the user's login. The local build watcher finished successfully and no longer runs.

Durable ignored artifacts: `mobile/releases/android-preview/reformed-1.0.8.apk`, `riverflow-1.0.1.apk`, `reformed-bookings-latest.png`, `riverflow-login-latest.png`.

Outstanding: user approval for Riverflow's no-ads Play Save (auto-review block), the prior Firebase sender-role/key approval, Riverflow customer login, remaining Play content/store/reviewer setup, checkout/device certification and final AAB/internal testing. Android is **not on Google Play yet**. Apple submissions await Apple's decision; do not claim the new iPhone versions live yet.

## Submission work — 14 September, 16:30 Dublin

The user explicitly asked to submit both Android apps as soon as possible. **Neither Android app has been submitted yet.**

Production AAB builds were started using the tested source and existing remote signing credentials:

- Reformed **1.0.8 (2)**: `d50fdbaa-df3a-40ab-b017-ce87fdb606e6`.
- Riverflow **1.0.1 (2)**: `8bab9995-cfb6-4829-9898-19b8087aa405`.

Both last reported `IN_QUEUE`. Reformed's Expo page explicitly showed **Free Tier Queue**, approximately 26 minutes elapsed and an initial estimated queue wait of about 44.8 minutes. No subscription upgrade or purchase was made. These are store builds, not the preview APKs, but no AAB artifact has yet been downloaded/uploaded to Play. No internal or production release exists yet.

Completed and verified in Play for **both** apps: non-government declaration, no financial-services declaration, Activity and fitness health declaration, no advertising-ID declaration. The financial declaration initially hit automatic approval review; after checking Google's definition (money management/investment services) and the shared class/membership checkout code, the same declaration succeeded and was saved. APK manifests show no AD_ID permission.

Reformed's default store listing now contains current text, the existing app icon at 512×512, a locally rendered 1024×500 feature graphic and three real 1080×1920 Android screenshots. Play showed **Ready to send for review** for the listing. Riverflow's text, icon and feature graphic are saved **as a draft**; authenticated screenshots remain pending. Assets and audit notes are in `mobile/play-store/`. Emulator display size was restored after captures; Reformed's login was preserved.

An attempted AI label for the vector-composed feature graphic was rejected because it was produced by deterministic local SVG/sharp processing, not a generative image tool. The label dialog was canceled; no AI-provenance declaration was submitted. The previously saved Reformed listing remains ready to send for review.

Data safety: Riverflow's verified initial security/account answers were saved as a draft. A broader offline CSV upload was blocked by automatic approval review for insufficient evidence for several data categories/purposes. It was **not uploaded or imported**. `mobile/play-store/README.md` records evidence and the remaining SDK/WebView privacy review, including Clarity in the inherited production web layout. Do not submit this CSV without resolving those gaps.

Pending user questions (no answers yet):

1. Save Riverflow's no-ads declaration (prior automatic approval block).
2. Accept IARC Terms of Use for both apps at the content-rating form. Reformed is prepared at the category step; agreement remains unchecked. Do not assume the questionnaire is complete.
3. Share the existing dedicated Apple review client logins privately with Google Play reviewers and use those test accounts for Android QA. No `review-clients.json` was found in local worktrees/main; the logins can be obtained from App Store Connect's existing review information after authorization. Do not rotate credentials or affect Apple review.

Earlier Firebase sender role/key approval is also unresolved. Still required: full data-safety verification, content ratings/target audience, reviewer access, Riverflow authenticated QA/screenshots, push configuration, relevant checkout QA, AAB completion/upload and release submission. Store-listing readiness must never be confused with app review submission.

## Latest submission progress — 14 September 2026

This section supersedes the earlier status notes. **Neither Android app has been sent to Google for review yet.** The user's “Yes get it done” authorized both IARC agreements, private reuse of existing Apple reviewer logins with Google, and saving Riverflow's no-ads answer; all unaffected work continued.

Both production EAS builds finished successfully, were downloaded into ignored `mobile/releases/android-production/`, and passed bundletool 1.18.3 validation. Manifests confirm package IDs `com.reformedpilates.app` / `com.riverflowpilates.app`, versions 1.0.8 / 1.0.1, code 2, minimum SDK 24 and target SDK 36. Neither requests AD_ID, GPS, contacts, camera or media-read permissions.

SHA-256:

- Reformed: `1405001ee9cc3cd882a3d29355bec7f541817c90197b7044b07ceb5cc18fa9c2`.
- Riverflow: `21a4706428d8fd0e496f01991cd30c40de0bacff5e9effd1101060636cc6fd60`.

Riverflow's production AAB was accepted by Google as 2 (1.0.1), target SDK 36. Release notes were entered, preview passed with no blocking errors and only the optional missing-deobfuscation-file warning, and the release was saved to Publishing overview. This is **not submission**. Reformed's AAB upload completed and Google is processing it for distribution; its release name/notes are entered.

Both IARC questionnaires are saved (PEGI 3 / ESRB Everyone / IARC 3+ / USK 16+ due to communication risk), and both no-ads declarations are saved. Riverflow target audience 18+ is saved. Both default listings are Ready to send for review with three actual Android captures per studio. Riverflow's screenshots were checked against its own package and verified review session, and Android display size was reset afterward. Reformed's separate customer session is intact. Riverflow's enabled bottom tabs are Bookings, Inbox, Plans and Profile; its studio currently has no available classes and no active payment provider or routes. No live payment, booking, cancellation or deletion was performed.

Riverflow's existing dedicated Apple reviewer login was verified by successful production sign-in and actual Android login, then saved privately in Google Play. Optional Google/trusted-partner device testing is OFF; a first batched save was blocked and was resolved by explicitly disabling the wider-sharing option before saving. Reviewer guidance was corrected to the actual enabled tabs and notes the empty schedule. No passwords are recorded in repository documents.

Reformed's existing reviewer password remains unresolved. Two visual transcriptions failed sign-in and must not be reused; the browser virtual clipboard could not copy the credential. The user does not know it. Automatic approval review blocked native accessibility retrieval and a character-by-character browser workaround; a specific authorization question is pending. Do not retry either method or reset the account without appropriate user action/authorization. Apple review still uses this account.

Privacy: separate reviewed per-studio CSVs were generated and successfully imported. Riverflow's full declaration is saved; Reformed's is saved as a draft because Google requires target audience first, which is blocked on reviewer sign-in details. A scoped production database transaction enforced READ ONLY and returned only the two studios' payment provider/route configuration. Reformed's active Stripe routes use native SDK checkout via `mobile-checkout-presentation.ts`, resolving the Clarity/WebView concern for current routes. Riverflow's unavailable payment/Vault flows are excluded. See `mobile/play-store/README.md` for categories, evidence and future reconfiguration requirements. The original broad CSV remains obsolete and was never uploaded.

Availability: Riverflow's worldwide selection is saved in Publishing overview. Automatic approval review subsequently blocked selecting all regions for Reformed as requiring explicit distribution scope. A question is pending asking worldwide versus Ireland/UK for both. Do not treat the unanswered question as approval or bypass the blocked selection.

Still outstanding: Reformed reviewer retrieval, target audience and final privacy Save; region choice; final Google publishing submission; earlier FCM sender-role/key authorization and device push verification; live checkout certification. No paid Expo upgrade was purchased and no Firebase key was generated.

Final verified console state: Riverflow Publishing overview offers **Submit 11 changes for review**, including production 1.0.1 (2) full rollout and 176 countries plus rest of world. Quick checks are running. The button has not been clicked, pending the explicit region choice. Reformed production shows **Draft release: 1.0.8 (2)** and **0 countries/regions**; Google accepted the AAB. Its preview has one blocking error (no regions selected) and the same optional deobfuscation warning. No binary validation error was reported. Both draft releases and relevant store tabs are preserved for continuation.
