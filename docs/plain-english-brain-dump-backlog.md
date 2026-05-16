# Plain-English Brain Dump Backlog

Date: 2026-05-13
Branch: codex/platform-completion-integration

This is the plain-English version of the remaining work from the brain dump. It separates items that are genuinely unfinished from items that exist and now have some local QA, but still need external/provider/device/manual validation.

## List 1: Still Needs To Be Built Or Finished

### Marketing, Growth Academy, And Social

- Polish and browser-QA the private “Ask Current” flow; access gating now has local coverage, but Current staff workflow and notification QA still need staging checks.
- Finish Growth Academy comments, workshops, Q&As, and 1:1 training flows so they feel intentional, not half-connected.
- Finish live Instagram/TikTok OAuth/provider testing, auto-DM production behavior, AI replies, and inspiration/social production QA. The code is in staging, but live provider credentials are still the blocker.
- Add TikTok Shop connection and teacher affiliate workflows later; this is intentionally not part of the current launch-critical path.
- Browser-QA the new campaign composer. Campaign create/edit now has raw HTML editing, live email preview, SMS preview, variable substitution, and studio color/font branded generated HTML with `pnpm test:marketing:editor` coverage.
- Browser-QA saved reusable marketing template management and campaign test-send controls. Templates now list/create/edit/detail/delete against live studio `MessageTemplate` records and can prefill campaigns, with `pnpm test:marketing:templates` coverage; one-recipient email/SMS test sends now have `pnpm test:marketing:test-send` coverage, but real delivery still needs provider QA.
- Browser-QA and policy-review explicit marketing consent before production marketing blasts. Campaigns and automations now filter/count only reachable opted-in email/SMS clients, append signed opt-out links, and clear SMS consent for STOP-style Twilio inbound replies with `pnpm test:marketing:reachability` coverage. The staging SQL is applied; production SQL rollout, provider QA, and final legal copy/policy still need human review before production blasts.
- Device-QA mobile marketing multi-segment create/detail behavior if mobile marketing management is launch-critical; API parity now has local coverage.

### Reviews And Automations

- Marketing automation stop conditions have stronger local coverage: client replies cancel later pending jobs in the same stop-on-reply run, and new bookings proactively cancel matching pending stop-on-booking follow-ups. Still needs staging/provider proof that real replies and real bookings stop future sends with deployed workers/webhooks.
- Staging-QA review automation after every X completed classes; local milestone/resync logic now exists.
- Verify review automations do not spam clients who attend multiple classes close together in deployed cron/provider conditions. The local helper now also recovers from concurrent review-request creation races by reusing the existing booking-scoped review instead of failing the cron run.
- Verify reviews store against the correct client profile and teacher profile with real staging data.
- Browser-QA owner review moderation settings. Owner-configured auto-publish thresholds now exist locally: for example, the default 5-star threshold publishes only 5-star reviews automatically while 4-star and below reviews wait for submitted-only owner moderation. It still needs staging browser/provider QA.
- Staging-QA “stop sending when replied/booked” with real delivery and pending job cancellation.

### Booking Flow

- Dedicated booking-flow settings now exist for single purchases, subscriptions, class packs, vault/course purchases, and course embeds; `pnpm test:booking:flow-config` covers the resolver/default/override logic. Still needs browser QA with real class/vault data before calling it fully complete.
- Separate vault/course booking embed exists at the tenant-prefixed route, for example `/current-demo-admin/embed/vault`; it now has an explicit empty state when no vault sections or offers are visible, and `pnpm test:booking:vault-embed` guards the route/settings contract. Staging browser QA passed for the demo tenant embed; repeat with real vault plans/courses when the launch catalog is final.
- Studio, teacher, public booking, and mobile schedule date filters now use studio/location local days with automated DST coverage; still do a browser sweep against real schedule data before treating timezone consistency as fully complete.
- Mobile cancellations now follow the same free/late/no-refund policy outcome as web, including credit restore/forfeit, waitlist promotion, and an in-app outcome message; client booking-list previews now show structured refund/credit outcomes before cancellation, and cancellation emails format refunds in the payment currency. Still verify with real client bookings, Stripe refunds, and waitlist emails on staging.
- React Native schedule list/detail now makes credit booking explicit: paid classes show when 1 credit will be used, paid classes with no credits hand off to web checkout, and the native booking action uses credits instead of sending every paid class to web checkout. Still needs physical iPhone/Android QA.
- Keep improving full credit visibility around booking checkout/profile history so clients understand exactly what credits they have and what will be charged.
- Complete waitlist UX polish across web and mobile; channel reachability rules now have focused local coverage, but real email/SMS/chat delivery still needs provider QA.
- Fully QA check-in flows and operational day-of-class behavior.

### Store And Commerce

- Provider-test public paid checkout for studio-created products. The web storefront now creates connected-account Stripe Checkout Sessions and reconciles paid/failed/expired/refunded order states, but still needs live staging Stripe Checkout, deployed webhook, refund, expired-session, stock-race, and connected-account routing QA.
- Browser-QA product inventory editing after creation; local inventory logic coverage now exists, deleting a store product now archives/unpublishes it instead of hard-deleting sold-product order history, and third-party/catalog stock is shown as vendor-managed instead of owner-editable.
- Browser-QA store fulfillment controls. Owner order status updates now support processing, shipped, and delivered transitions, and delivered orders mark line items fulfilled with `pnpm test:store:fulfillment` coverage.
- Staging/payment QA store stock reservation for public storefront orders, staff card-on-file purchases, staff in-studio pending purchases, and post-restock stock-state edges.
- Provider-test shared Stripe minor-unit conversion for zero-decimal currencies; local helper coverage now exists, but deployed Stripe test-mode still needs to confirm JPY/KRW/VND-style amounts end to end.
- Browser-QA booking add-ons directly inside the public and embedded booking checkout. The UI now surfaces products selected for booking embed, supports studio-custom labels, and adds drinks/extras to the paid public store cart.
- Provider-test drinks/matcha/coffee add-on purchase after booking with live Stripe Checkout and webhook reconciliation.
- Browser-QA third-party brand/vendor stock workflows. Custom products can be flagged as third-party, partner-brand counts are visible on the dashboard, and catalog partner stock now shows vendor-managed status/lead time with API coverage preventing studio inventory edits.
- Build true native Tap to Pay using Stripe Terminal/Tap to Pay SDK. Current code is not real native card-present collection; pending in-person collection records are now explicitly kept non-card-present, with `pnpm test:payments:tap-to-pay-placeholder` guarding against placeholder records being mistaken for reconciled card-present payments.

### Reporting

- Authenticated staging browser QA for report drilldowns; the owner UI now shows row-level details from the server endpoint locally, but it still needs a deployed role/session pass.
- Staging-QA store revenue in owner reporting against known paid/refunded store orders. Paid store orders now flow into owner revenue totals, six-month trends, source breakdowns, revenue drilldowns, and mobile owner revenue series locally; owner web reports now have net revenue vs gross sales modes, but staging still needs known-dataset browser validation across both modes.
- Browser-QA adjustable day/week/month/year/custom drilldown ranges for every report metric. The owner modal already applies common date range and granularity controls across all metrics, and UTC-safe day/week/month/year aggregation now has `pnpm test:reporting:drilldown-aggregation` coverage.
- Staging-QA reporting performance headers, query timing logs, and owner-report auto-refresh behavior. Owner reports already refresh on first load, filter changes, manual refresh, and focus/visibility return after a cooldown; server responses now include `Server-Timing` plus `X-Report-Duration-Ms`, and `pnpm test:reporting:performance` covers timing/header/log payload formatting.
- Browser-QA report location filters with real multi-location data. Owner report queries now carry selected location IDs into summary and drilldown requests, class/bookings/client/cancellation report queries filter by location, and store revenue is limited to connected Stripe accounts assigned to the selected location with `pnpm test:reporting:location-filters` coverage.
- Browser-QA richer instructor report columns and sorting. Owner/demo reports already show classes, students, attendance, fill rate, retention, revenue, rating, trend, and specialties; shared sort/toggle helpers now have `pnpm test:reporting:instructors` coverage across every sortable column.
- Browser-QA non-refundable cancellation revenue and cancellation fill-rate reporting with a known cancellation dataset. Owner reports already surface kept revenue and capacity share, the server/drilldown/series calculations now share one helper, and `pnpm test:reporting:non-refundable-cancellations` covers excluded refunded/non-policy cancellations.
- Browser-QA the net revenue/gross sales selector in owner reports and confirm revenue drilldowns match the selected mode with real refunded payments.
- Browser-QA app reporting values, especially “today,” against a known dataset. Preset report ranges now use calendar-day windows instead of rolling 24-hour windows, and `pnpm test:reporting:date-range` covers `days=1` plus multi-day preset boundaries.
- Browser-QA leaderboard contrast on desktop/mobile. The active route now normalizes leaderboard colors and uses a covered readable-foreground helper for accent text and panels, but visual inspection against real configured colors still remains.

### Client Profiles And Communications

- Client profile communications already has a shared thread with direct chat/email/SMS send; still verify real inbound email/SMS replies and browser read/unread behavior on staging.
- Client profile bookings, subscriptions/rebilling, and purchases/payment history now collapse after four rows with local regression coverage; still do staging browser layout QA with real high-volume profiles.
- Client profile commerce now avoids duplicating store-order payments in generic payment history and carries vault course/store payment currency into the displayed rows; still audit live Stripe subscription/refund/currency cases with real provider data.
- The dashboard shell now reserves mobile bottom safe-area spacing so the floating support widget does not cover final profile/action controls; `pnpm test:support-widget:layout` guards the contract, but still do a real mobile browser spot-check on profile and inbox pages.

### Forms And Waivers

- Verify generated signed evidence PDFs land in private Supabase storage on staging/prod; on-demand PDF export and app-level upload attempts now exist, but live storage needs provider QA.
- Make resend-copy delivery prove the generated PDF link reaches the client in real email.
- Add expanded external legal evidence verification beyond the current JSON/PDF evidence hash export.
- `add_client_form_audit_events.sql` is now applied to staging. Next, staging-QA append-only form audit events for sent/opened/signed/resent/evidence-exported forms with provider IDs where available; production SQL rollout remains pending until final production approval.
- Browser/staging-QA the public form abuse-protection layer. Same-origin POST checks and per-IP in-memory throttles now cover public form open, public form submit, and evidence verification with `pnpm test:public-request-security`; production-grade edge/WAF limits still need deployment review.
- Add more form-builder field types and conditional fields.
- Keep running the read-only SQL/RLS verifier against each staging/prod database before deploys; it now checks standalone SQL expectations and public-table RLS coverage, but it does not replace human rollout approval.
- Run `pnpm qa:provider-preflight:report` before staging sign-off and production smoke. The report lists the exact missing provider credentials, dashboard setup, real-device checks, role QA evidence, and production monitoring sign-offs; strict `pnpm qa:provider-preflight` should stay blocked until those items are genuinely complete.

### Native Apps And Release Operations

- Add full EAS build automation and binary upload automation for React Native/Android.
- Add App Store Connect and Play Console submission automation.
- Keep the new iOS native CI workflow green on staging/main PRs. The workflow now targets both branches, the static workflow guard passes locally, and PR #185 has green GitHub-hosted iOS Native Smoke evidence.
- Mobile profile compliance links now have local coverage: shared bootstrap emits an account-deletion URL, React Native Profile exposes support/privacy/terms/account deletion from bootstrap metadata, Swift Profile decodes the same deletion handoff with backwards compatibility, and the web account destination shows a non-destructive deletion request panel with the policy link plus prefilled support email. Real device verification and app-store metadata sign-off still remain.
- Run real-device QA for iOS and Android owner, teacher, and client roles.
- QA push notifications on real devices per studio.
- Add more native screens where the app still hands off to web.
- Device-QA the new native client Store listing/detail path. Client Store routing is now enabled when `storeEnabled` is on, clients only receive active products from enabled stores, and product detail hands off to the existing web checkout. A true fully native checkout still remains future work.
- Run the enriched HQ app package prep flow against a real launch studio and attach the generated app-package summary to the studio release packet.
- Run simulator/device UX QA for Swift feature-gated tabs after the native FeatureAvailability parity and backwards-compatible decoding update. GitHub-hosted iOS Native Smoke is green, but local simulator reruns on this Mac still need Xcode/CoreSimulator component updates.

### General Platform

- Do a broad performance pass across dashboard, reporting, and booking pages.
- Verify the cron inventory and operational monitor list in staging/prod. `docs/operational-cron-inventory.md` now lists every cron route, Vercel schedule, required secret, and monitor expectation with `pnpm test:cron-inventory` coverage; live scheduler/alert configuration still needs environment verification.
- Finish mobile parity for all first-class web features.
- Remove submenu scrollbars where possible without breaking small screens.
- Continue visual polish for dropdown overlays/date pickers so studio color is used consistently.
- Browser-QA the new demo-specific feature visibility controls. The HQ controls and resolver layer now exist, local regression coverage proves demo overrides do not leak into live studios, and staging SQL is applied; production SQL rollout remains pending until final production approval.

## List 2: Exists Now, But Still Needs Full QA Or Polish

### Feature Visibility / HQ Toggles

- Global and studio-level feature gates exist for major modules.
- Demo-specific feature gates now exist as a separate HQ-controlled layer that applies only to the configured demo studio.
- Local runtime checks passed for global forms off, studio marketing off, and studio social off.
- The automated feature-gate matrix now checks 13 feature keys, 16 dashboard route guards, 17 mobile links, 96 route/helper checks, and teacher-inbox Social tab hiding when Social is disabled.
- `pnpm test:demo-feature-visibility` covers demo-only feature visibility layering and live-studio non-leakage.
- Direct Vault module, enrollment, subscription-plan, and mobile/client-vault APIs have been added to feature-gate coverage on `codex/platform-completion-safety-sql-rls`.
- A read-only SQL/RLS verifier now checks required standalone SQL schema effects plus public-table RLS and flagged anon/authenticated grants with `pnpm db:verify:sql-rls`; it also reports the new form audit-event SQL as a pending additive rollout until the table is applied.
- Still needs a full human browser sweep to verify every hidden module disappears cleanly from studio, teacher, client/mobile navigation and direct URL access.
- Demo-specific visibility now has an HQ-controlled layer with local non-leakage coverage; it still needs SQL rollout and browser QA.

### HQ Onboarding And App Packages

- The HQ onboarding manifest now includes app package validation errors, planned artifact status, release checklist links, payment readiness, and copyable operator commands.
- The local app prep runner now creates `releases/<studio>/app-package-prep-summary.json` on real runs so generated artifacts and remaining blockers can be audited.
- Current validation covered manifest export for the demo studio and dry-run app prep; real launch packaging still needs operator-run artifact generation, EAS/native builds, and device QA.

### Multi-Stripe Accounts

- The local connected-account Stripe payment, webhook success, refund webhook, booking confirmation flow, and `pnpm test:multi-stripe-routing` passed.
- The SQL/RLS verifier now checks multi-Stripe tables, account-scoped columns, and the key account foreign key in the currently configured database.
- The real studio launch path must explicitly cover the Northern Ireland GBP location and Ireland EUR location with two connected Stripe accounts, separate customer mappings where needed, correct booking/store/manual/subscription routing, original-account refunds/cancellations, deployed webhook reconciliation, and location/currency-separated reports.
- Still needs staging/prod webhook setup and staging/prod verification with public webhook URLs.
- Still needs a real multi-location, multi-account studio QA where location A routes to account A and location B routes to account B.

### Forms And Waivers

- Templates, requests, signing page, signed evidence, resend-copy routes, and profile attribution exist.
- Browser modal typing/save passed through `/studio/settings/forms`.
- Local lifecycle passed for creating, opening, signing, immutable snapshots, and deleting the template while the signed request remained available.
- Live Resend delivery from `subdomain@notify.thecurrent.app` still needs staging/prod inbox verification.
- The current evidence record now has JSON/generated PDF export, standalone hash verification, same-origin/throttled public POST guards, app-level append-only audit event writes, and private signed-PDF artifact upload attempts when Supabase storage is configured. It is not court-grade until audit SQL is rolled out and live storage/provider delivery is verified.

### Store

- Studio-created products, custom products, profile purchases, store APIs, mobile store APIs, and currency fixes exist.
- User said store is okay for now, so deeper commerce expansion is deferred.
- Public customer ecommerce checkout is implemented for the web storefront, but still needs full Stripe/provider checkout QA before it can be marked complete.
- Staff charge/card-on-file flows need more live test coverage with saved payment methods.

### Class Flows And Training

- Class flow categories/content and teacher contribution controls exist.
- API QA passed: disabled teacher contribution blocks category/content creation, enabled allows teacher category/content creation, disabling blocks again.
- Still needs browser UI QA that teacher UI feels identical enough to studio admin UI and the category button/content placement is correct.

### Marketing Segments And Automations

- Segment APIs/UI and automation form attachments exist.
- API QA passed for preview, two segment creation, campaign create/detail/edit, automation create/detail/edit, and stop-condition fields.
- Still needs browser UI QA and real send/delivery QA.

### Inbox And Messaging

- Studio, teacher, client/mobile inbox routes and feature gates exist.
- Teacher inbox unread counts now use the shared inbox unread summary and clear immediately when a thread is opened.
- Structured client notes now have local regression coverage for author metadata, timestamps, edit metadata, owner scope, teacher own-note permissions, and legacy `staffNotes` display.
- Still needs manual QA for actual send/receive behavior, provider replies, teacher inbox disable behavior, and client profile communication tab.

### Reporting

- Reporting APIs and mobile reporting routes exist and typecheck/build.
- Authenticated local reporting regression passed after fixing a booking-status total mismatch.
- Paid store order revenue now appears in owner web/mobile reporting totals, trends, revenue source rows, and revenue drilldowns with local regression coverage.
- Still needs manual UX QA and accuracy checks against known datasets.

### Native Apps

- React Native/Expo typecheck/lint passed.
- Swift package tests, Swift package build, and GitHub-hosted iOS Native Smoke passed; local simulator reruns on this Mac are blocked by Xcode/CoreSimulator platform setup.
- Authenticated mobile API smoke passed for owner, teacher, and client.
- Native client Store listing/detail now exists with client-safe API filtering and web checkout handoff.
- Still needs real-device testing, app-store archive/signing, Android build, push notification checks, and app submission checks.
