# Plain-English Brain Dump Backlog

Date: 2026-05-07
Branch: codex/platform-launch-readiness

This is the plain-English version of what is still left from the brain dump. It separates items that are truly not finished from items that exist but still need proper QA/polish.

## List 1: Still Needs To Be Built Or Finished

### Marketing, Growth Academy, And Social

- Add a proper private “Ask Current” flow so studio owners/teachers can message us privately from Growth Academy modules.
- Finish Growth Academy comments, workshops, Q&As, and 1:1 training flows so they feel intentional, not half-connected.
- Finish Instagram/TikTok account connections, auto-DM flows, AI replies, and inspiration/social integrations on the separate social branch.
- Add TikTok Shop connection and teacher affiliate workflows later; this is intentionally not part of the current launch branch.
- Add a proper Klaviyo-style HTML/email editor and visual preview for email/SMS.
- Add studio-font/studio-color previews inside email/SMS sending.

### Reviews And Automations

- Add review automation after every X completed classes.
- Make sure review automations do not spam clients who attend multiple classes close together.
- Store reviews against the correct client profile and teacher profile.
- Add owner moderation settings, for example 4 stars and below require approval, 5 stars publish automatically.
- Add “stop sending when replied” across marketing automations where applicable.

### Booking Flow

- Build a dedicated booking-flow settings area for single purchases, subscriptions, class packs, vault/course purchases, and course embeds.
- Add a separate vault/course booking embed flow.
- Keep improving credit communication so clients understand exactly what credits they have and what will be charged.
- Complete waitlist UX polish across web and mobile.
- Fully QA check-in flows and operational day-of-class behavior.

### Store And Commerce

- Finish public paid checkout for studio-created products if we want customer ecommerce live at launch.
- Add product inventory editing after creation.
- Add booking add-ons directly inside the booking flow, for example “add coffee after class”.
- Add drinks/matcha/coffee add-ons with studio-custom text in embed settings.
- Add third-party brand/vendor stock workflows.
- Add store revenue into reporting.
- Build true native Tap to Pay using Stripe Terminal/Tap to Pay SDK. Current code records pending/manual tap-to-pay style payments, but it is not real native card-present collection yet.

### Reporting

- Redesign report drilldowns; current graphs/drilldowns still need a proper UI pass.
- Add adjustable day/week/month/year/custom ranges for every report metric.
- Add reporting speed improvements and auto-refresh on owner login.
- Add location filters for revenue reports.
- Add richer instructor report columns and sorting.
- Add non-refundable cancellation revenue and cancellation fill-rate reporting.
- Add include/exclude refunds option in revenue.
- Investigate any inflated app reporting values, especially “today” showing unexpectedly high numbers.

### Client Profiles And Communications

- Turn the client profile communications tab into the actual client chat thread with send/reply from the profile.
- Continue tightening client profile layout for bookings, commerce, subscriptions, and payment history.
- Audit every client profile money display for the correct currency.

### Forms And Waivers

- Generate actual signed PDF artifacts, not only signed online records/links.
- Attach/store signed PDFs and make resend-copy work with the generated signed copy.
- Add expanded legal evidence export/verification.
- Add audit events for sent/opened/signed/resent/deleted forms with provider IDs.
- Add more form-builder field types and conditional fields.
- Make sure the Wave 7 SQL files are applied before any staging/prod deploy. The local QA found missing columns for signed evidence and request-linked submissions until these SQL files were applied.

### Native Apps And Release Operations

- Add full EAS build automation and binary upload automation for React Native/Android.
- Add App Store Connect and Play Console submission automation.
- Add CI lane for iOS builds.
- Run real-device QA for iOS and Android owner, teacher, and client roles.
- QA push notifications on real devices per studio.
- Add more native screens where the app still hands off to web.

### General Platform

- Do a broad performance pass across dashboard, reporting, and booking pages.
- Create a full cron inventory and operational monitor list.
- Finish mobile parity for all first-class web features.
- Remove submenu scrollbars where possible without breaking small screens.
- Continue visual polish for dropdown overlays/date pickers so studio color is used consistently.

## List 2: Exists Now, But Still Needs Full QA Or Polish

### Multi-Stripe Accounts

- The local connected-account Stripe payment, webhook success, refund webhook, and booking confirmation flow passed.
- Still needs staging/prod webhook setup and staging/prod verification with public webhook URLs.
- Still needs a real multi-location, multi-account studio QA where location A routes to account A and location B routes to account B.

### Forms And Waivers

- Templates, requests, signing page, signed evidence, resend-copy routes, and profile attribution exist.
- Local API lifecycle passed for creating, opening, signing, immutable snapshots, and deleting the template while the signed request remained available.
- Still needs manual browser QA for the modal/form-builder typing experience and the public signing page visuals.
- Still needs real email delivery QA through Resend/notify domains.

### Store

- Studio-created products, custom products, profile purchases, store APIs, mobile store APIs, and currency fixes exist.
- Still needs full customer ecommerce checkout QA if public store checkout is launch-critical.
- Staff charge/card-on-file flows need more live test coverage with saved payment methods.

### Class Flows And Training

- Class flow categories/content and teacher contribution controls exist.
- Still needs manual QA for owner vs teacher permissions, teacher UI matching owner UI, category creation, content creation, and disabled setting hiding teacher contribution UI.

### Marketing Segments And Automations

- Segment APIs/UI and automation form attachments exist.
- Still needs manual QA for campaign editing, segment selection, multiple segments, stop conditions, and form/waiver automation sends.

### Inbox And Messaging

- Studio, teacher, client/mobile inbox routes and feature gates exist.
- Still needs manual QA for actual send/receive behavior, replies, teacher inbox disable behavior, and client profile communication tab.

### Reporting

- Reporting APIs and mobile reporting routes exist and typecheck/build.
- Authenticated local reporting regression passed after fixing a booking-status total mismatch.
- Still needs manual UX QA and accuracy checks against known datasets.

### Feature Visibility / HQ Toggles

- Global and studio-level feature gates exist for major modules.
- Still needs manual QA to verify every disabled feature disappears from studio, teacher, client/mobile navigation and direct URL access.

### Native Apps

- React Native/Expo typecheck/lint passed.
- Swift package and iOS simulator app build passed.
- Still needs real-device testing, app-store archive/signing, Android build, and app submission checks.
