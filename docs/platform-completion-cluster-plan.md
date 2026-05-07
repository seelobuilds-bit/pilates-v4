# Platform Completion Cluster Plan

Date: 2026-04-30
Branch: `codex/platform-launch-readiness`

## Purpose

Turn the large product-note dump into a controlled execution plan. This plan separates features that already exist from features that are partial or missing, and defines safe implementation clusters so subagents can work without stepping on each other or drifting into unrelated branches.

## Ground Rules

- Keep NYP/demo embed work out of this branch.
- Keep social/inspiration/TikTok deep integration out of this branch unless explicitly moved here.
- Do not rebuild existing systems. Harden and polish what already exists first.
- Prefer small vertical slices with tests over broad rewrites.
- Do schema-changing work only with explicit SQL, rollout order, and rollback notes.
- After each cluster: run `pnpm typecheck`, `pnpm --dir mobile typecheck` if mobile changed, targeted smoke tests, and `git diff --check`.

## Current Reality

Many items from the brain dump already exist but are not fully polished.

- `exists`: waitlist, client note history, teacher review moderation thresholds, multi-segment automation selection, forms/waiver signing flow, custom studio products, client profile commerce, communications tab sending, teacher inbox gating, HQ/global feature gates, teacher schedule date selector.
- `partial`: Growth Academy support/events/coaching, review automation semantics, class-type segmentation, stop-when-replied, booking flow builder parity, waitlist staff operations, cancellation reporting durability, store stock/fulfillment, tap-to-pay, currency consistency, reporting drilldowns/speed, mobile/native release readiness, HQ app generation UI.
- `missing or intentionally deferred`: real multi-Stripe account routing, real Stripe Terminal/Tap to Pay collection, full Klaviyo-style email builder, TikTok Shop OAuth/sync/webhooks, native app-store release automation.

## Cluster A: Launch Safety And Feature Visibility

Goal: make incomplete features safe to hide globally, per studio, per teacher, and on mobile/client/public surfaces.

Status:

- Global HQ feature visibility exists.
- Per-studio feature visibility exists.
- Dashboard route guards exist for many feature areas.
- Mobile workspace links are feature-aware.

Remaining work:

- Add feature-to-route/API/mobile matrix tests.
- Confirm every dashboard layout, API route, mobile route, and public booking surface respects the same gate.
- Confirm disabled features disappear rather than showing disabled UI.
- Confirm demo account visibility remains separate from live-studio feature visibility.

Suggested subagent ownership:

- Worker 1: route/API gate test matrix.
- Worker 2: mobile/workspace gate parity.
- Main agent: review matrix and run validation.

QA:

- Disable each feature globally in HQ and confirm it disappears from studio, teacher, client/mobile, and direct URL/API access.
- Re-enable globally, disable per studio, and repeat.
- Confirm demo configuration does not leak into live studio sessions.

## Cluster B: Scheduling, Booking, Waitlist, Credits, Cancellation Policy

Goal: make booking and schedule behavior consistent, time-safe, and auditable.

Already exists:

- Teacher web schedule date selector.
- Dynamic booking class/slot updates.
- Waitlist public join/claim flow.
- Non-refundable cancellation setting and reporting figures.
- Credit use in booking flow.

Remaining work:

- Create shared schedule time-range formatting and use it across studio/teacher cards and detail pages.
- Normalize timezone-safe slot filtering by studio/location timezone.
- Decide note alert semantics, then expose health/class/generic note counts consistently on studio and teacher schedule surfaces.
- Harden waitlist URLs, notification settings, staff visibility, and optional expiry/promotion sweeper.
- Route mobile/web/studio cancellations through one cancellation-policy service.
- Persist structured cancellation type/refund outcome instead of parsing text like `(NO_REFUND)`.
- Add structured credit ledger or equivalent booking-level credit movement data.
- Improve credit messaging in booking confirmation, account, and cancellation emails.

Suggested subagent ownership:

- Worker 1: shared schedule time display and note-alert API/UI parity.
- Worker 2: waitlist URL/settings/staff visibility.
- Worker 3: cancellation-policy unification and structured reporting fields.
- Main agent: credit ledger design review before schema work.

QA:

- Compare the same class on studio schedule card, studio detail, teacher schedule card, teacher detail, mobile schedule.
- Join waitlist, cancel a booking, confirm promoted client receives correct studio-branded link.
- Cancel inside and outside the non-refundable window on web and mobile.
- Book with credits, cancel with credits, confirm account and email copy explain the result.

## Cluster C: Clients, Inbox, Communications, Notes, Profile Commerce

Goal: make client profiles and messaging operationally useful and audit-safe.

Already exists:

- Client notes are first-class records with author/date/edit metadata.
- Client profile shows bookings, commerce, subscriptions/rebilling, purchases, and payment history.
- Communications tab can send real chat/email/SMS messages.
- Teacher inbox can be gated.
- Client store purchases can be assigned and charged.

Remaining work:

- Tighten teacher note edit rules. Decide whether teachers can edit only their notes or all shared notes for clients they teach.
- Decide whether to migrate legacy `staffNotes` into `ClientNote`.
- Add payment receipt/detail actions to profile payment history.
- Add clearer subscription/rebilling management actions.
- Add quick message pills/templates for teacher inbox.
- Mark inbound messages as read when opened.
- Persist sender user/role instead of reconstructing from `fromName`.
- Wire inert “Send Message” button in client profile to communications tab.
- Fix mobile bottom-safe padding where profile actions can sit behind nav.
- Make support widget avoid overlapping fixed compose/profile CTAs.

Suggested subagent ownership:

- Worker 1: notes permission hardening and migration plan.
- Worker 2: inbox read-state and quick message pills.
- Worker 3: client profile commerce/receipt/rebilling polish.
- Main agent: verify permissions and avoid changing message delivery semantics accidentally.

QA:

- Studio owner adds/edits note; teacher adds/edits permitted note; teacher cannot edit disallowed notes.
- Client replies by email; unread count changes; opening thread marks read.
- Send message from client profile; confirm it appears in communication history and outbound channel.
- Add product to client profile with card-on-file and in-store payment.

## Cluster D: Forms, Waivers, Signing, Evidence

Goal: make waivers legally safer and frictionless.

Already exists:

- Form templates, template content, custom fields, signature, signed snapshot/evidence, resend signed copy, template deletion without deleting sent forms, public token signing page, client profile attribution.

Remaining work:

- Manually QA end-to-end with a real test client and studio notify sender.
- Confirm templates can be updated after sending while sent/signed requests remain frozen.
- Confirm signed responses cannot be edited by admin after signing.
- Confirm all form emails send from studio notify domain unless custom domain is verified.
- Improve signed PDF/copy reliability if PDF rendering is not yet complete.
- Add automation attachment/selection for form/waiver on signup and other triggers if not fully complete.

Suggested subagent ownership:

- Worker 1: automation-to-form attachment audit and patch.
- Worker 2: form sender/domain and signed-copy QA.
- Main agent: legal/evidence flow review and SQL rollout verification.

QA:

- Create template, send to client, receive email, open token, sign, confirm profile status and frozen content.
- Update template after sending; confirm old request is unchanged.
- Resend signed copy.
- Try to edit a signed response from admin; confirm blocked.
- Trigger form via automation for new client signup.

## Cluster E: Marketing, Segments, Reviews, Growth Academy

Goal: make marketing workflows reliable without dragging the separate social/inspiration branch into this branch.

Already exists:

- Growth Academy module comments.
- Private Ask Current support conversations.
- Live event registration.
- 1:1 Growth coaching requests.
- Review-request trigger and review moderation thresholds.
- Segment builder and multi-segment automation picker.
- Email settings editor with raw HTML/preview.
- Stop-when-replied exists for email jobs.

Remaining work:

- Add notifications/threading polish to Growth Academy comments.
- Add proper open-thread/reply UX in Growth Academy support panel.
- Harden live-event registration transactionally and add attendance/export.
- Add scheduling/confirmation state to 1:1 Growth coaching.
- Fix review automation counting to use completed historical class milestones, not future active bookings.
- Ensure review resync honors multi-segment `targetSegments`.
- Surface teacher reviews on client profile if useful.
- Add class-type picker/modality tags for Reformer/Mat rather than brittle text matching.
- Add SMS consent/reachability filters.
- Make `stopOnReply` first-class and cancel pending email jobs when inbound replies arrive.
- Defer SMS reply stopping unless SMS inbound provider support is confirmed.
- Add automation HTML body/preview before attempting a true Klaviyo-style block editor.

Suggested subagent ownership:

- Worker 1: review automation semantics and tests.
- Worker 2: segment/class-type picker and SMS reachability filters.
- Worker 3: Growth Academy UX polish excluding social/inspiration integration.
- Main agent: stop-on-reply data model decision and email deliverability review.

QA:

- Automation sends review after every configured completed class count and attributes to correct teacher/client/class.
- Low-star review waits for approval; high-star review auto-publishes according to setting.
- Segment by class type/modality and verify preview count.
- Reply to automation email and confirm later steps are skipped/cancelled.

## Cluster F: Store, Payments, Products, Currency

Goal: make store/payment flows coherent before attempting multi-Stripe or TikTok.

Already exists:

- Custom studio products.
- Drinks/product embed visibility fields.
- Client purchase attribution for in-studio purchase.
- Card-on-file charge.
- In-store pending payment mode.
- Third-party brand fields.
- Store connections/affiliate primitives.
- Shared currency minor-unit helper for some payment routes.

Remaining work:

- Replace hardcoded `$` in store/cart/profile/payment UI with studio currency formatting.
- Fix remaining `/100` assumptions, including mobile payment detail.
- Add visible third-party-brand toggle and stronger product edit flow.
- Add stock decrement and fulfillment status transitions.
- Add proper image upload instead of URL-only where needed.
- Clarify drinks/matcha embed as add-on in booking checkout, not just standalone store embed.
- Implement real Stripe Terminal/Tap to Pay only as a separate payment-infrastructure slice.
- Keep TikTok Shop OAuth/sync/webhook/order import out of this branch unless explicitly moved.

Suggested subagent ownership:

- Worker 1: currency display/minor-unit consistency.
- Worker 2: product edit/third-party/stock polish.
- Worker 3: booking add-on embed/drinks checkout flow.
- Main agent: payment flow review and Stripe safety checks.

QA:

- USD, AUD, EUR, GBP studios show correct symbol/code everywhere in store/cart/profile.
- Zero-decimal currency does not multiply by 100 incorrectly.
- Product stock decreases after purchase and displays fulfillment status.
- Client purchase appears on profile with correct payment status.

## Cluster G: Reporting, Dashboard, Leaderboards

Goal: make reporting useful and fast enough without rewriting the whole analytics system in one pass.

Already exists:

- Responsive reports page.
- Metric drilldown modal.
- Location filter support for core reporting.
- Non-refundable cancellation count/revenue series.
- Teacher report visibility gate.
- Dashboard date controls.
- Quick link to teacher invite.

Remaining work:

- Split summary, series, and drilldown detail endpoints to improve speed.
- Add timing logs/query budget checks.
- Add server-backed detail-row endpoints for graph drilldowns.
- Mark marketing/social metrics as studio-wide or properly location-filter them.
- Replace text-parsed non-refundable reporting with structured cancellation fields.
- Add inline quick-add teacher modal if desired.
- Move leaderboard contrast treatment into active route and add foreground contrast helper.
- QA date picker/dropdown color against studio brand.

Suggested subagent ownership:

- Worker 1: reporting endpoint split and timing instrumentation.
- Worker 2: drilldown detail endpoint/data table.
- Worker 3: dashboard/leaderboard visual polish.
- Main agent: reporting correctness review against existing tests.

QA:

- Load reports on seeded heavy studio and record response times.
- Click every metric drilldown and verify graph/table data matches headline.
- Apply location filter and verify every supported metric changes correctly.
- Confirm teacher report hidden when disabled.

## Cluster H: Native Apps And HQ App Onboarding

Goal: polish the existing native foundations and make HQ onboarding operational.

Already exists:

- Expo React Native app with auth/bootstrap/workspace/push hooks/screens.
- Swift iOS foundation with project config, app shell, bootstrap client.
- HQ onboarding manifest export.
- Scripts for app assets, RN variant, Swift config, release brief.

Remaining work:

- Run real React Native build/type/device QA.
- Add route-gate parity tests for mobile.
- Add xcodebuild CI for Swift.
- Remove/replace preview data in Swift core tabs.
- Finish native feature availability mapping.
- Add HQ “Generate app package” job UI with artifact status, validation errors, and release checklist links.
- App Store / Play Store automation remains a separate release-engineering phase.

Suggested subagent ownership:

- Worker 1: React Native route/type/build parity.
- Worker 2: Swift compile/foundation polish.
- Worker 3: HQ app generation job UI.
- Main agent: app-store compliance checklist review.

QA:

- Owner/teacher/client login on mobile.
- Feature disabled in HQ disappears from mobile workspace and blocked APIs.
- Push notification tap routes to correct screen.
- Generate app package from HQ and verify produced assets/config/brief.

## Multi-Stripe Architecture

Status: missing and intentionally too large for this launch-readiness patch.

Required future design:

- Add `StudioStripeAccount` with studio, location, currency, business label, account id, status, default flags.
- Add location/currency routing rules.
- Update Connect onboarding to support multiple accounts.
- Update booking, store, manual charge, refunds, webhooks, account sessions, reporting, and reconciliation.
- Add currency-specific dashboards/reports or explicit reporting currency switcher.
- Define migration/backfill for existing `Studio.stripeAccountId` and `stripeCurrency`.

This should be a dedicated branch and migration plan, not mixed into the current launch-readiness cleanup.

## Recommended Execution Order

1. Finish launch safety: feature gate matrix tests and SQL readiness.
2. Fix currency consistency and remaining minor-unit assumptions.
3. Fix schedule/time/waitlist/cancellation policy parity.
4. Finish forms manual QA and automation attachment checks.
5. Polish client profile communications, notes permissions, receipts, and inbox read state.
6. Fix review automation semantics and segment picker gaps.
7. Harden store products, stock, fulfillment, and booking add-ons.
8. Improve reporting speed/drilldowns and leaderboard/dashboard polish.
9. Native/HQ app onboarding polish.
10. Separate branches for multi-Stripe and TikTok/social/inspiration deep integration.

## Immediate Next Safe Slice

The first safe implementation slice was completed on 2026-05-01:

1. Currency consistency:
   - Replace hardcoded store/payment `$` display.
   - Fix mobile payment detail `/100` assumptions.
   - Add small helper tests.

2. Schedule consistency:
   - Shared session time-range helper.
   - Use it on studio/teacher schedule cards and details.

3. Review automation correctness:
   - Completed-class milestone counting.
   - Multi-segment review resync.

Validation completed for this slice:

- `pnpm typecheck`
- `pnpm --dir mobile typecheck`
- `TS_NODE_BASEURL=. npx ts-node -r tsconfig-paths/register --compiler-options '{"module":"CommonJS"}' scripts/tests/automation-review-logic.ts`
- `pnpm test:reporting:classes && pnpm test:vault:response && pnpm test:smoke:mobile:routing`
- `git diff --check`

Remaining QA for this slice:

- Manually verify storefront, cart, studio store, catalog, demo store/payments, and mobile payment detail with USD, EUR/GBP/AUD, and a zero-decimal currency like JPY.
- Manually compare the same class on studio schedule card, studio detail, teacher schedule card, and teacher detail.
- Test a review automation configured for every X completed classes with multiple segments.

The next safe implementation slice is:

1. Feature gate matrix tests:
   - Verify global/per-studio feature gates across dashboard route guards, core APIs, and mobile workspace links.

2. Inbox/profile polish:
   - Mark inbound messages read when opened.
   - Add quick message pills/templates for teacher inbox.
   - Wire the inert client profile "Send Message" button to the communications tab.

3. Forms automation/send QA hardening:
   - Confirm form/waiver automation attachment behavior.
   - Confirm form sending uses notify/custom-domain rules consistently.

This second safe slice was completed on 2026-05-01:

- Added static feature-gate matrix coverage with `pnpm test:feature-gates`.
- Wired the client profile "Send Message" action to the communications tab.
- Added teacher inbox quick-message pills.
- Marked inbound messages opened when studio, teacher, or mobile team users open a client thread.
- Hardened linked form/waiver automations:
  - Automation-linked form requests no longer send their own generic notification before the automation message.
  - Missing email/phone skips before creating a form request.
  - SMS/non-email waiver automations skip safely.
  - Forms must be enabled before a form template can be attached to an automation.

Validation completed for this second slice:

- `pnpm typecheck`
- `pnpm --dir mobile typecheck`
- `pnpm exec prisma validate`
- `pnpm test:feature-gates`
- `TS_NODE_BASEURL=. npx ts-node -r tsconfig-paths/register --compiler-options '{"module":"CommonJS"}' scripts/tests/automation-review-logic.ts`
- `pnpm test:reporting:classes && pnpm test:vault:response && pnpm test:smoke:mobile:routing`
- `TEST_BASE_URL=http://localhost:3100 pnpm test:integration`
- `git diff --check`

Remaining QA for this second slice:

- Disable global/per-studio feature gates and manually verify hidden sidebar/page/API behavior.
- Open a studio inbox/client thread with inbound messages and verify unread count clears after refresh.
- Open a teacher inbox thread and verify quick message pills populate the composer correctly.
- Create an email automation with a linked form and confirm the client receives one automation email containing the form link, not a separate generic form email.
- Try a linked waiver on SMS and confirm the job skips with a clear reason.

## Third Safe Slice Completed 2026-05-01

Scope completed:

- Waitlist hardening:
  - Added shared studio/app link helpers.
  - Waitlist claim links now use configured app base plus `/{subdomain}/book?claim=...` instead of hardcoded studio subdomains.
  - Booking management links now use the same base helper.
  - Waitlist promotion checks tenant notification settings and client reachability before creating a notified hold.
  - Claim lookup can advance/notify the next waitlist client after expiry processing.

- Store product/stock polish:
  - Custom products can store finite variant stock quantities.
  - Stock of `0` marks custom product variants out of stock.
  - Third-party brand toggle and brand labeling are exposed in the custom product flow.
  - Studio/public/mobile store surfaces return and display finite stock where available.
  - Public cart controls cap quantities when finite stock is known.
  - Public checkout validates stock and requires a variant when variants exist.
  - Staff client-profile store purchases decrement finite stock for card-on-file success and restore stock on Stripe failure.

- Client notes and receipts:
  - Teacher note editing is restricted to notes authored by that teacher.
  - Shared notes UI hides edit actions when `canEdit` is false.
  - Client purchase/payment history shows order-detail, payment-record, and receipt links when available.
  - Demo client and demo schedule mirrors were synced to match accepted studio behavior.

Validation completed for this third slice:

- `pnpm typecheck`
- `pnpm --dir mobile typecheck`
- `pnpm exec prisma validate`
- `pnpm test:feature-gates`
- `TS_NODE_BASEURL=. npx ts-node -r tsconfig-paths/register --compiler-options '{"module":"CommonJS"}' scripts/tests/automation-review-logic.ts`
- `npx ts-node --compiler-options '{"module":"CommonJS"}' scripts/tests/waitlist-links-logic.ts`
- `pnpm test:reporting:classes && pnpm test:vault:response && pnpm test:smoke:mobile:routing`
- `TEST_BASE_URL=http://localhost:3100 pnpm test:integration`
- `git diff --check`

Integration caveats:

- Booking deep assertions skipped locally because default `TEST_BOOKING_SUBDOMAIN=zenith` is not present.
- Authenticated reporting regression checks skipped locally because `TEST_OWNER_COOKIE` and `TEST_TEACHER_COOKIE` were not supplied.

Remaining QA for this third slice:

- Waitlist: join full class, cancel a booking, receive claim link, claim before expiry, confirm next person is notified after expiry/cancel.
- Waitlist settings: email-only, SMS-only, chat-only, and all-off behavior.
- Store: create custom product with finite stock, set stock to `0`, verify public and staff purchase flows block/cap correctly.
- Store: card-on-file staff purchase decrements stock; failed charge restores stock.
- Client profile: teacher can edit own note but not another user's note; owner can still edit studio notes.
- Client profile commerce: verify order/payment/receipt links land on useful pages.

## Fourth Safe Slice Completed 2026-05-01

Scope completed:

- Schedule polish:
  - Added shared schedule alert counting for health notes and general client notes.
  - Teacher schedule date input now ignores invalid/empty date values.
  - Teacher schedule now includes quick week-day chips for easier date navigation.
  - Generic notes now show amber warning/exclamation treatment alongside red health warnings.
  - Studio schedule cards/list/detail now surface health/note warning counts.

- Teacher reporting visibility:
  - Confirmed `Studio.teacherReportsEnabled` already exists and is exposed in studio settings.
  - Mobile bootstrap now returns teacher inbox/report visibility from studio settings.
  - Mobile home quick actions and report fetching now respect teacher report visibility.
  - Global HQ `reportsEnabled` remains layered on top.

- Review automation/moderation:
  - Confirmed every-X-completed-classes review automation already exists via `Automation.reviewRequestFrequency`.
  - Confirmed review attribution already uses booking -> class session -> teacher and client/profile ids.
  - Confirmed owner moderation threshold already exists via `StudioAppConfig.reviewAutoPublishMinRating`.
  - Added API-side clamping for review request frequency and review auto-publish threshold.

- Class type UI polish:
  - Replaced hardcoded dollar icon with the studio currency symbol on class type admin surfaces.
  - Cleaned assigned-teacher specialty chips to a calmer neutral pill style.

Validation completed for this fourth slice:

- `pnpm typecheck`
- `pnpm --dir mobile typecheck`
- `pnpm exec prisma validate`
- `pnpm test:feature-gates`
- `TS_NODE_BASEURL=. npx ts-node -r tsconfig-paths/register --compiler-options '{"module":"CommonJS"}' scripts/tests/automation-review-logic.ts`
- `npx ts-node --compiler-options '{"module":"CommonJS"}' scripts/tests/waitlist-links-logic.ts`
- `npx ts-node --compiler-options '{"module":"CommonJS"}' scripts/tests/schedule-alerts-logic.ts`
- `pnpm test:reporting:classes && pnpm test:vault:response && pnpm test:smoke:mobile:routing`
- `TEST_BASE_URL=http://localhost:3100 pnpm test:integration`
- `git diff --check`

Integration caveats remain:

- Booking deep assertions skipped locally because default `TEST_BOOKING_SUBDOMAIN=zenith` is not present.
- Authenticated reporting regression checks skipped locally because `TEST_OWNER_COOKIE` and `TEST_TEACHER_COOKIE` were not supplied.

Remaining QA for this fourth slice:

- Teacher web schedule: select dates using input and chips; verify invalid/empty date does not break list.
- Studio and teacher schedule: create health note and generic note clients, then verify red/amber warning treatment appears on cards/list/detail.
- Studio setting: disable teacher reports, verify teacher mobile home/report actions disappear or show disabled state.
- Review automation: configure every 5 classes; verify a completed-class milestone creates the review request for the correct teacher/client.
- Review moderation: set approval threshold, submit low-star and high-star reviews, verify low-star remains pending while high-star auto-publishes.
- Class type admin: check non-USD studio currency and assigned teacher specialty chips.

## Fifth Safe Slice Completed 2026-05-02

Scope completed:

- Teacher inbox visibility / mobile privacy:
  - Confirmed `Studio.teacherInboxEnabled` already exists.
  - Mobile teacher client list/detail now redacts email and phone when teacher inbox is disabled.
  - Mobile teacher client search no longer searches email/phone when teacher inbox is disabled.
  - Mobile People list/detail hides message CTAs/contact fields for teachers when teacher inbox is disabled.

- Booking-flow/public API wiring:
  - Public studio API now returns sanitized studio `bookingFlowConfig`.
  - Public class-types API now returns effective class booking flow, resolving class-type override over studio default.
  - Public sessions API includes effective `classType.bookingFlowConfig`.
  - Existing booking embed/payment/free-booking APIs were confirmed already wired through `resolveClassBookingFlow`.
  - Vault embed was confirmed to respect studio vault visibility/headline/subheadline toggles.

- Reporting polish:
  - Renamed non-refundable cancellation labels to match actual behavior:
    - `Non-refundable Revenue Kept`
    - `Non-refundable Capacity Share`
  - Drilldown copy now clarifies grouping by class date.
  - Larger reporting semantics were documented as future work rather than patched unsafely.

- Email editor quick improvement:
  - Existing message template HTML editor now has a live rendered preview beside the HTML source editor.
  - This is not a full drag/drop email builder, but materially improves editing without adding risky architecture.

Validation completed for this fifth slice:

- `pnpm typecheck`
- `pnpm --dir mobile typecheck`
- `pnpm exec prisma validate`
- `pnpm test:feature-gates`
- `TS_NODE_BASEURL=. npx ts-node -r tsconfig-paths/register --compiler-options '{"module":"CommonJS"}' scripts/tests/automation-review-logic.ts`
- `npx ts-node --compiler-options '{"module":"CommonJS"}' scripts/tests/waitlist-links-logic.ts`
- `npx ts-node --compiler-options '{"module":"CommonJS"}' scripts/tests/schedule-alerts-logic.ts`
- `pnpm test:reporting:studio-report-payload`
- `pnpm test:reporting:booking-summary`
- `pnpm test:reporting:trend-series`
- `pnpm test:reporting:classes`
- `pnpm test:vault:response`
- `pnpm test:smoke:mobile:routing`
- `git diff --check`

Remaining QA for this fifth slice:

- Disable teacher inbox and verify teacher mobile People list/detail hides contact/message actions while owner still sees them.
- Check public API `studio`, `class-types`, and `sessions` responses include booking flow config and do not leak raw invalid config.
- Confirm booking embed still shows correct single/subscription/pack choices for studio and class override cases.
- Review reporting labels and drilldown copy on owner reports.
- Open message template HTML editor and confirm live preview updates while editing.

Future/larger gaps intentionally not patched here:

- Full Klaviyo-style drag/drop email builder.
- Real paid vault/course checkout architecture.
- Non-refundable cancellation metrics by cancellation timestamp instead of class date.
- Reporting invalid/inactive `locationId` validation hardening.

## Sixth Safe Slice Completed 2026-05-02

Scope completed:

- Native/mobile app readiness:
  - Expo-generated default iOS bundle IDs and Android package names now remain valid for numeric-leading studio slugs.
  - `prepare:studio` rejects explicit invalid bundle/package IDs.
  - iOS config declares `usesNonExemptEncryption: false` for standard HTTPS/platform crypto export-compliance handling.
  - Mobile README documents identifier constraints.

- HQ onboarding app manifest:
  - Canonical HQ onboarding manifest now includes `appPackageRequirements`.
  - HQ studio Onboarding tab shows app package readiness, missing required inputs, recommended metadata, generated timestamp, refresh, and copyable prep commands.
  - Manifest API uses `Cache-Control: no-store` and inline JSON filename headers.
  - No native build automation or app-store upload implementation was added.

- SQL/schema rollout readiness:
  - Confirmed current schema delta needs the two form SQL files:
    - `prisma/sql/add_form_request_submission_versioning.sql`
    - `prisma/sql/add_form_signed_evidence.sql`
  - Confirmed feature gates/settings/store/custom product/embed fields already have SQL coverage.
  - No database migrations were run.

Validation completed for this sixth slice:

- `pnpm typecheck`
- `pnpm --dir mobile typecheck`
- `pnpm exec prisma validate`
- `pnpm test:feature-gates`
- `TS_NODE_BASEURL=. npx ts-node -r tsconfig-paths/register --compiler-options '{"module":"CommonJS"}' scripts/tests/automation-review-logic.ts`
- `npx ts-node --compiler-options '{"module":"CommonJS"}' scripts/tests/waitlist-links-logic.ts`
- `npx ts-node --compiler-options '{"module":"CommonJS"}' scripts/tests/schedule-alerts-logic.ts`
- `pnpm --dir mobile lint`
- `pnpm --dir mobile prepare:studio -- --slug 123-pilates --name '123 Pilates' --dry-run`
- `pnpm test:reporting:classes && pnpm test:vault:response && pnpm test:smoke:mobile:routing`
- `TEST_BASE_URL=http://localhost:3100 pnpm test:integration`
- `git diff --check`

Integration caveats remain:

- Booking deep assertions skipped locally because default `TEST_BOOKING_SUBDOMAIN=zenith` is not present.
- Authenticated reporting regression checks skipped locally because `TEST_OWNER_COOKIE` and `TEST_TEACHER_COOKIE` were not supplied.

Remaining QA for this sixth slice:

- HQ studio Onboarding tab: verify app package readiness card, missing/recommended inputs, manifest refresh, and copied prep commands.
- Run `mobile prepare:studio` with a real studio slug/name and confirm generated env/checklist outputs.
- EAS/prebuild QA still required before app-store submission.
- Real-device push notification QA required with production credentials.
- Before staging/prod rollout, preflight form submission duplicates before running `add_form_request_submission_versioning.sql`.

Future/larger gaps intentionally not patched here:

- Automated App Store / Play Store submission.
- Native `/ios` or `/android` workspace review, because this repo currently relies on Expo/EAS generation.
- Multi-Stripe architecture remains a separate migration/branch.

## Seventh Safe Slice Completed 2026-05-02

Scope completed:

- Dashboard/general visual polish:
  - Added Teacher as a dashboard quick action.
  - Shared select/dropdown hover/active styling changed from pink/violet to neutral muted styling.
  - Select viewport no longer locks to trigger height, reducing cramped one-row dropdown scrolling.
  - Dropdown/submenu height is capped and visual scrollbars are hidden while preserving scrollability.

- Leaderboard readability:
  - Top leaderboard banner/cards now use stronger contrast, borders, shadows, and readable text.
  - Dynamic leaderboard colors were removed from foreground score/rank text where they could become low contrast.
  - Scoring/ranking/API/feature gates were unchanged.

- Client profile commerce/subscription sanity:
  - Confirmed client profile has consolidated `Bookings & Commerce` with show-more behavior.
  - Purchases/payment history is chronological and avoids duplicating store order payments as separate payment rows.
  - Store order rows include quantity, product, variant, and line total.
  - Payment display uses currency minor-unit conversion instead of hardcoded `/100`.
  - Profile store charges use studio Stripe currency/minor-unit helper.
  - Product variants require explicit selection and stock bounds are surfaced/enforced.

- SQL idempotency polish:
  - `add_store_custom_products_and_embed_offers.sql` now guards `Product_createdByStudioId_fkey` creation so reruns do not fail on an existing constraint.

Validation completed for this seventh slice:

- `pnpm typecheck`
- `pnpm --dir mobile typecheck`
- `pnpm exec prisma validate`
- `pnpm test:feature-gates`
- `TS_NODE_BASEURL=. npx ts-node -r tsconfig-paths/register --compiler-options '{"module":"CommonJS"}' scripts/tests/automation-review-logic.ts`
- `npx ts-node --compiler-options '{"module":"CommonJS"}' scripts/tests/waitlist-links-logic.ts`
- `npx ts-node --compiler-options '{"module":"CommonJS"}' scripts/tests/schedule-alerts-logic.ts`
- `pnpm test:reporting:client-entity`
- `pnpm test:reporting:entity-response`
- `pnpm test:reporting:classes`
- `pnpm test:vault:response`
- `pnpm test:smoke:mobile:routing`
- `git diff --check`

Remaining QA for this seventh slice:

- Dashboard quick actions: verify Teacher action appears and routes correctly.
- Dropdowns/selects: verify hover/active states look neutral and no key dropdowns become awkward after shared primitive changes.
- Leaderboards: verify top banner/cards are readable on desktop/mobile.
- Client profile commerce: verify show-more sections, store order item rows, receipt links, subscription/rebilling rows, and non-USD/zero-decimal currency display.
- Store purchase panel: verify explicit variant selection and stock bounds.

Known remaining risk:

- Refund display still depends on the existing stored `refundedAmount` convention, which appears inconsistent across the app and should be handled in a dedicated payment/refund data cleanup.

## Final Manual QA Checklist Draft

Run this only after the branch is merged to staging and all SQL has been applied to staging.

1. Global/HQ feature gates:
   - Disable each global feature in HQ and verify studio, teacher, client web, and mobile surfaces hide or block it.
   - Disable per-studio features separately and verify only that studio is affected.
   - Verify demo-account visibility remains separate from production/studio visibility.

2. Forms/waivers:
   - Create/edit/publish/delete a template.
   - Send waiver to a new client by email from notify domain.
   - Open link in a clean browser, complete required fields, sign, submit.
   - Verify signed evidence/copy on client profile.
   - Verify template edits do not mutate already-sent/signed snapshots.
   - Resend signed copy.
   - Attach form to automation and verify only one email is sent.

3. Class flows/training:
   - Owner creates category/content.
   - Teacher cannot see contribution UI when disabled.
   - Teacher can create categories/content like owner when enabled.
   - Request training and schedule in-house training appear in the correct list.
   - Date/time inputs are normal and requests persist.

4. Store/client commerce:
   - Enable/disable store and booking embed visibility.
   - Create custom product with stock, third-party brand, variant, and embed label.
   - Customer storefront/cart respects stock and variant selection.
   - Staff adds product to client with payment method on file and in-store payment.
   - Client profile shows purchases/payment history/subscriptions without duplicated rows.
   - Non-USD and zero-decimal currency displays are correct.

5. Waitlist/booking/schedule:
   - Join full-class waitlist.
   - Cancel booking and verify next client receives claim link.
   - Claim before expiry and verify capacity/booking result.
   - Verify no silent notified holds when all notification channels are unavailable.
   - Verify schedule card/detail times match for studio and teacher.
   - Verify health notes and generic notes show warning treatment.

6. Marketing/segments/automations:
   - Create multi-segment campaign and edit campaign after creation.
   - Create automation with segment dropdown, stop-on-reply, stop-on-booking, and linked form.
   - Review request every X completed classes sends to correct client/teacher.
   - Low-star review moderation threshold works.
   - HTML email template live preview updates while editing.

7. Inbox/communications:
   - Studio client profile Send Message opens Communications tab.
   - Teacher inbox quick-message pills populate composer.
   - Disable teacher inbox and verify teacher web/mobile contact/message surfaces disappear.
   - Replies route back into the correct studio/client conversation.

8. Reporting/leaderboards/dashboard:
   - Reports load on desktop/mobile and owner login refreshes data.
   - Teacher reporting disabled hides/blocks teacher report surfaces.
   - Location filter works.
   - Non-refundable cancellation labels/drilldowns make sense.
   - Leaderboard top banner/cards are readable.
   - Dashboard quick Teacher action routes correctly.
   - Shared dropdown/select hover and scroll behavior look clean.

9. Mobile/HQ app onboarding:
   - HQ studio onboarding manifest shows app package readiness and copyable commands.
   - Run studio mobile prepare dry run and inspect generated checklist/env output.
   - Mobile owner/teacher/client workspaces respect feature gates.
   - Push routing smoke still passes.

10. SQL/prod readiness:
   - Apply all missing staging SQL first.
   - Confirm staging schema matches Prisma.
   - Before prod, preflight duplicate form submissions before requestId backfill.
   - Apply prod SQL in the documented order.
   - Confirm HQ login and core dashboards after SQL.

## Eighth Safe Slice Completed 2026-05-05

Scope completed:

- Booking/check-in/credits integrity:
  - Web credit-backed cancellations no longer fail as missing payment records.
  - Web credit bookings restore 1 credit only inside the free-cancellation window; late/no-refund cancellations forfeit the credit.
  - Web cancellation writes booking cancellation and credit restoration transactionally.
  - Mobile credit-backed non-payment cancellations restore 1 credit.
  - Mobile booking/reactivation rechecks capacity and credits inside a row-locked class-session transaction before decrementing credits or confirming booking.
  - Mobile auto-renew pack trigger uses the locked current credit balance.

- Payments/refunds/revenue consistency:
  - Mobile payment list/detail now treats stored `refundedAmount` as major currency units, matching current refund writers.
  - Payment amount, net amount, Stripe fee, and application fee continue using minor-unit conversion.
  - Refund totals use stored refund amount directly, falling back to converted full payment amount only when no refund amount exists.
  - No Stripe architecture or schema redesign was attempted.

- Cron/automation job safety:
  - Automation retry idempotency now suppresses sends only when an existing automation message has a terminal success status.
  - Prior `QUEUED` or `FAILED` message rows no longer incorrectly mark a retrying job as sent.
  - Failed provider attempts mark their message row as `FAILED` while the automation job can retry.
  - Batch worker recovers stale `PROCESSING` jobs older than 15 minutes back to `PENDING`.
  - Pure automation review/idempotency predicates moved to `src/lib/automation-job-logic.ts` for easier testing.
  - Automation worker runbook documents safeguards and operational gaps.

Validation completed for this eighth slice:

- `pnpm typecheck`
- `pnpm --dir mobile typecheck`
- `pnpm exec prisma validate`
- `pnpm test:feature-gates`
- `npx ts-node --compiler-options '{"module":"CommonJS"}' scripts/tests/automation-review-logic.ts`
- `npx ts-node --compiler-options '{"module":"CommonJS"}' scripts/tests/waitlist-links-logic.ts`
- `npx ts-node --compiler-options '{"module":"CommonJS"}' scripts/tests/schedule-alerts-logic.ts`
- `pnpm test:reporting:revenue`
- `pnpm test:reporting:revenue-summary`
- `pnpm test:reporting:client-entity`
- `pnpm test:reporting:entity-response`
- `pnpm test:reporting:classes`
- `pnpm test:vault:response`
- `pnpm test:smoke:mobile:routing`
- `git diff --check`

Remaining QA for this eighth slice:

- Credit booking: book with credit, cancel inside free window, verify credit restores.
- Credit booking: cancel late/no-refund, verify booking cancels but credit is forfeited.
- Mobile booking: attempt concurrent booking/reactivation near capacity and verify no oversell.
- Mobile payments: verify refunded amount display for full and partial refunds in USD and non-USD studios.
- Automation worker: simulate failed send, retry, and stale processing job recovery in staging.

Known larger gaps intentionally not patched:

- Bookings do not persist explicit `usedCredit`; credit usage is inferred from `paymentId == null && paidAmount > 0`.
- Mobile booking still does not support waitlist claims.
- Revenue reports do not yet expose a configurable include/exclude refunds setting.
- `Payment.amount` and `Payment.refundedAmount` use mixed conventions: amount minor units, refundedAmount major units.
- External provider idempotency keys and cron endpoint route-level tests remain future operational hardening.

## Ninth Safe Slice Completed 2026-05-05

Scope completed after the rate-limit continuation:

- Marketing campaign targeting:
  - Removed random/mock recipient counts from campaign creation.
  - Campaign location counts now come from active clients with bookings at each location.
  - Campaign create/update validates selected location belongs to the studio.
  - Campaign send now actually filters recipients by selected location instead of only storing `locationId`.

- Class flows/training correctness:
  - Teacher service requests now submit preferred dates instead of silently discarding them.
  - Teacher request cards show preferred dates and scheduled windows.
  - Preferred date-only values are stored at noon UTC to avoid previous-day drift in negative timezones.
  - Owner request detail preferred dates render with UTC date formatting.
  - Mobile class-flow tab visibility now matches owner workspace links.

- Forms/email hardening:
  - Verified custom email domains now flip `useFallback` off automatically when Resend reports verified.
  - Soft-deleted form templates can no longer be updated through the client-scoped template route.
  - Automation form attachments reuse only active `SENT`/`OPENED` requests, not already completed signed forms.
  - Form request and signed-copy email HTML now escapes owner-entered title/message/studio strings.
  - Public signing page renders the studio logo when available.
  - Signed-copy resend now returns a send failure to the admin; signing itself remains completed even if copy delivery fails, and logs the delivery failure.

- Booking/waitlist/store safety:
  - Web credit bookings now decrement credits atomically with a `credits > 0` guard to prevent concurrent overspend.
  - Staff card-on-file store purchases preflight Stripe account/config before creating order/payment records.
  - Waitlist promotion now skips unreachable clients instead of letting the queue get stuck behind them.
  - Mobile schedule detail waitlist count now includes only waiting and unexpired notified entries.

Validation completed for this ninth slice:

- `pnpm typecheck`
- `pnpm --dir mobile typecheck`
- `pnpm exec prisma validate`
- `git diff --check`
- `pnpm test:feature-gates`
- `npx ts-node --compiler-options '{"module":"CommonJS"}' scripts/tests/automation-review-logic.ts`
- `npx ts-node --compiler-options '{"module":"CommonJS"}' scripts/tests/waitlist-links-logic.ts`
- `npx ts-node --compiler-options '{"module":"CommonJS"}' scripts/tests/schedule-alerts-logic.ts`
- `pnpm test:reporting:revenue`
- `pnpm test:reporting:revenue-summary`
- `pnpm test:reporting:client-entity`
- `pnpm test:reporting:entity-response`
- `pnpm test:reporting:classes`
- `pnpm test:vault:response`
- `pnpm test:smoke:mobile:routing`
- `TEST_BASE_URL=http://localhost:3100 pnpm test:integration`

Integration caveats:

- Booking/payment/subscription deep assertions skipped because local `TEST_BOOKING_SUBDOMAIN=zenith` does not exist.
- Authenticated reporting route checks skipped because `TEST_OWNER_COOKIE` / `TEST_TEACHER_COOKIE` are not set.

Still intentionally deferred / not safely patched in this branch:

- Full public store checkout payment collection and stock reservation/decrement after real payment confirmation.
- Native Stripe Terminal / real Tap-to-Pay collection.
- Multi-Stripe account and per-location currency routing.
- Mobile waitlist join/leave/claim UI and API wrappers.
- Full signed PDF artifact generation/attachment for waivers; current signed copy is a locked signed form link plus evidence hash.
- Full Klaviyo-style drag/drop email editor.
- Social/TikTok/Inspiration deep integration, which remains separate-branch work.
- Paid vault/course bundled checkout architecture.
- Broad Stripe minor-unit normalization across every legacy webhook/booking route; current launch countries mostly use decimal currencies, but zero-decimal currency support needs a dedicated payment-data cleanup.

## Launch Completion Slice: Multi-Stripe + Native App Readiness

Status: implemented in the current branch on 2026-05-05, pending manual QA and database SQL rollout.

What changed:

- Added `StudioStripeAccount` as the normalized connected-account table for studios with multiple currencies/locations.
- Added `ClientStripeCustomer` so each client can have the correct Stripe customer ID per connected account, avoiding cross-account customer ID collisions.
- Added `Payment.stripeConnectedAccountId`, `ClientBookingPlan.stripeConnectedAccountId`, and `VaultSubscriber.stripeConnectedAccountId` so follow-up actions use the same connected account as the original charge.
- Added `prisma/sql/add_multi_stripe_accounts.sql` for production/staging rollout and legacy backfills.
- Added shared routing helper `src/lib/studio-stripe-accounts.ts` and pure routing test coverage.
- Routed connected-account selection through booking PaymentIntent/subscription creation, confirmation, refunds, class cancellation refunds, mobile manual charges, studio manual charges, store profile charges, vault subscription intents, subscription cancellation/resume, and Stripe webhooks.
- Added HQ API support for creating/listing per-studio Stripe accounts at `/api/hq/studios/[studioId]/stripe-accounts`.
- Added payment-account readiness into the HQ onboarding manifest and generated mobile release brief.
- Kept React Native and Swift app prep on the existing shared codebases.

Validation run:

- `pnpm exec prisma validate`
- `pnpm exec prisma generate`
- `pnpm typecheck`
- `pnpm --dir mobile typecheck`
- `pnpm test:multi-stripe-routing`
- `swift build` from `ios-swift/CurrentNativeFoundation`

Known validation environment issue:

- Full `xcodebuild` for `ios-swift/CurrentNativeApp.xcodeproj` is blocked by the local Xcode install failing to load `IDESimulatorFoundation`. The Swift package compiles; the remaining blocker is local Xcode setup (`xcodebuild -runFirstLaunch` or reinstall/update Xcode) before simulator/device build validation.

Manual QA required before production:

- Apply `prisma/sql/add_multi_stripe_accounts.sql` to staging and confirm Prisma client is generated/deployed with the schema.
- Create a studio with two locations and two connected Stripe accounts from HQ.
- Assign account A to location A/currency A and account B to location B/currency B.
- Book a class at each location and confirm each PaymentIntent returns the matching `connectedAccountId`.
- Confirm resulting `Payment.stripeConnectedAccountId` is stored.
- Cancel/refund each booking and confirm the refund is created on the same connected account.
- Test card-on-file and tap-to-pay/manual pending charge from studio and mobile with a location selected.
- Test vault subscription create/confirm/cancel/resume and confirm `VaultSubscriber.stripeConnectedAccountId` is stored.
- Generate the HQ onboarding manifest and mobile release brief for the studio, then verify payment readiness and app identifiers are correct.
