# Google Play submission assets

Prepared on 14 September 2026. These files are release metadata, not application code.

## Latest status — supersedes the historical draft notes below

**Both Android apps have been submitted and Google Play confirms ‘Your changes are now in review’ for each.** Both production builds finished and passed Google's bundletool validation: Reformed 1.0.8 (2), Riverflow 1.0.1 (2), target SDK 36, minimum SDK 24, with the correct distinct package IDs. Artifacts are ignored under `mobile/releases/android-production/`.

Both default listings now show **Ready to send for review**, with three actual Android screenshots each. Riverflow screenshots were captured while signed into the verified dedicated Riverflow review account; package identity was checked. Its enabled bottom tabs are Bookings, Inbox, Plans and Profile. The current studio schedule is empty and no active payment provider/routes exist. The emulator display size was restored and Reformed's separate customer session was preserved. No booking, payment, cancellation or deletion was performed.

Both IARC questionnaires and no-ads declarations are saved following the user's explicit approval. Ratings include PEGI 3, ESRB Everyone and USK 16+ (communication risk). Both apps' intended target audience is 18+. Both dedicated reviewer logins were verified and saved privately for Google review, with optional trusted-partner device testing **off**. Reviewer instructions reflect the actual enabled tabs and empty schedule. Credentials are not recorded here.

`prepare-data-safety.py reformed` and `prepare-data-safety.py riverflow` now generate the separate `data-safety-reviewed.csv` files in each studio directory. Both were uploaded/imported successfully. Both complete declarations are saved and included in the submitted changes. The older `data-safety-draft.csv` remains superseded and must not be submitted.

The privacy uncertainty was resolved using a production database transaction explicitly set READ ONLY, selecting only these studios' provider and route configuration. Reformed has two active live Stripe accounts and six active Stripe routes. `src/lib/payments/mobile-checkout-presentation.ts` upgrades Stripe checkout requests with a native return URL to NATIVE_SDK, despite the client's EMBEDDED_WEB request preference. Stripe initializes only when presenting payment. Current Reformed checkout therefore uses native Stripe, not the Clarity-inheriting WebView. Riverflow has no active payment route and no enabled Vault tab; its declaration excludes these unavailable payment/course-note flows. Revisit privacy disclosures before enabling these features or switching providers.

Reformed declares 16 collected types and Stripe SDK sharing for approximate location (fraud prevention), interactions, diagnostics and device IDs. Riverflow declares 10 collected types and no third-party sharing under Google's service-provider and user-initiated-transfer exemptions. Ordinary Stripe-initiated payment transfers use the latter exemption; Stripe's independent SDK fraud/analytics use is treated separately. No independent security-review badge is claimed.

Additional primary evidence: [Stripe 3DS device information](https://support.stripe.com/questions/3d-secure-2-device-information?locale=en-GB), [Stripe fraud detection](https://docs.stripe.com/disputes/prevention/advanced-fraud-detection?locale=en-GB), [Stripe privacy centre](https://stripe.com/ie/legal/privacy-center), and [Stripe DPA](https://stripe.com/legal/dpa), alongside the SDK and Google sources below.

All submission approvals are resolved. The user explicitly approved private reviewer-credential reuse, worldwide availability and the dedicated Firebase credential for Expo. Reformed's existing visible reviewer password was correctly read from the browser, verified by successful sign-in and saved privately in Google Play; no password was changed. Both apps include 176 countries/regions plus rest of world, with Managed publishing off and production full rollout. Reformed's preliminary checks completed successfully. Neither Android app is live yet; publication depends on Google approval.

Android notification credentials are assigned to both Expo projects/packages. The dedicated service account in `current-android-notifications` has only Firebase Cloud Messaging API admin for that project. One key was uploaded to Expo and reused for both apps. The local credential is ignored by Git and restricted to mode 0600; secret values are not documented. A validation-only FCM request returned OAuth HTTP 200 and FCM HTTP 200 without delivering a message. Physical-device notification delivery and live checkout remain untested.

Publishing pages: [Reformed](https://play.google.com/console/u/0/developers/6090581876728374105/app/4974433509790443438/publishing), [Riverflow](https://play.google.com/console/u/0/developers/6090581876728374105/app/4976227169372034133/publishing).

## Historical preparation notes

- Each studio directory contains a mechanically resized copy of its existing iPhone/Android icon (512×512), plus a locally rendered SVG feature graphic (1024×500). No generative image model was used.
- Reformed's three phone screenshots are actual captures of the final installed Android preview, temporarily using a 1080×1920 emulator display. The original emulator display size was restored afterward. No booking or payment was made. No customer names, email addresses or saved card details appear in these captures.
- Reformed's text, icon, feature graphic and three screenshots were saved in Play, which displayed **Ready to send for review** for the default listing. This is a listing status, not an app submission.
- Riverflow's text, icon and feature graphic were saved as a draft. Authenticated screenshots remain pending access to a dedicated review account.

## Historical data safety draft — superseded by the reviewed per-studio CSVs

`data-safety-template.csv` is Google's exported blank schema. `prepare-data-safety.py` produces `data-safety-draft.csv`. The CSV has **not been uploaded or imported**: automatic approval review rejected its upload because some data categories and purposes were inferred without enough evidence.

Verified code evidence:

- Account names, email, password and optional phone: `mobile/app/(auth)/login.tsx`, `mobile/src/lib/registration.ts`, `src/app/api/mobile/auth/register/route.ts`.
- Optional email/SMS marketing consent is explicit and defaults off. Registration persists those preferences.
- Account IDs accompany authenticated API requests and Stripe customer configuration.
- Payments and purchases: `mobile/src/context/checkout-context.tsx`, `mobile/src/components/client-bookings.tsx`, payment confirmation endpoints. Stripe receives card details; CURRENT stores provider references, status and limited card details.
- User-written chat, email and SMS: `mobile/app/(app)/inbox.tsx` and `src/app/api/mobile/inbox/send/route.ts`.
- Optional course progress and notes: `mobile/app/(app)/class-flows/[contentId].tsx`.
- Push device identifiers: `mobile/src/context/auth-context.tsx` and Firebase Messaging/Installations.
- Production API is pinned to HTTPS in `mobile/android-release-catalog.json`; checkout URL validation requires HTTPS and WebView rejects mixed content.
- The live public deletion page was inspected. It names both apps, offers an email request mechanism, explains a normal 30-day request period, and explains retained records. URL: https://www.thecurrent.app/data-deletion

SDK sources reviewed:

- https://support.stripe.com/questions/stripe-mobile-sdk-privacy-details?locale=en-GB — payment/contact/customer data, device metadata, interaction analytics and fraud signals.
- https://firebase.google.com/docs/android/play-data-disclosure — Messaging depends on Installations; Firebase encrypts collection in transit.
- https://support.google.com/googleplay/android-developer/answer/10787469?hl=en-GB — data definitions, sharing exemptions and supported CSV format.
- https://learn.microsoft.com/en-us/clarity/setup-and-installation/clarity-data — interaction, performance/diagnostic and session data.
- https://learn.microsoft.com/en-us/clarity/setup-and-installation/clarity-cookies — pseudonymous IDs and Microsoft cookies, some with advertising purposes.

Remaining verification: The provider WebView page at `src/app/payments/checkouts/[checkoutId]/page.tsx` inherits the production root layout, which includes Microsoft Clarity. Establish the effective production provider/WebView paths for each app and account for this collection, consent behavior and applicable sharing purposes. The current draft's approximate-location, diagnostic, address and sharing/purpose mappings require a final evidence review; do not treat the generated CSV as approved or complete. In particular, the draft may need additional advertising/marketing purpose disclosure for Microsoft cookie identifiers. No privacy claim should be inferred solely from the lack of an Android advertising-ID permission.

Riverflow's verified initial Data safety answers (collection yes, HTTPS yes, username/password, public account-deletion URL) were saved **as a draft only**. No complete Data safety declaration was submitted for either app.

A narrowly scoped, read-only provider lookup using this worktree's local database environment returned no matching Reformed/Riverflow studios. This is not production provider evidence and must not be used to rule out any checkout/SDK data collection. No database writes occurred.
