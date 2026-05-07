# Deferred Platform Backlog

Date: 2026-05-05
Branch captured from: `codex/platform-launch-readiness`

This is the parking lot for the remaining non-blocking platform work so launch/onboarding work can stay focused. Do not treat this as abandoned; it is deliberately separated from the current multi-Stripe/native/onboarding completion pass.

## Social / Inspiration Branch Scope

Keep these on the separate social/inspiration worktree unless explicitly merged back later:

- Instagram/TikTok account connections for studios and teachers.
- Auto-DM flows, AI reply ideas, and Instagram SMS question handling.
- Inspiration tab deep integration with social media sources.
- TikTok Shop connection and teacher affiliate workflows.
- Social reporting expansion.

## Marketing / Growth Academy

- Module comments and private “Ask Current” questions.
- Weekly Q&A, workshops, and 1:1 content/social/growth training scheduling polish.
- Review automations after every X completed classes, including multi-class dedupe rules.
- Owner moderation setting for teacher reviews, e.g. 4-star-and-below approval and 5-star auto-publish.
- Segmenting campaigns by class/client type, e.g. reformer vs mat.
- Full HTML/email editor comparable to Klaviyo.
- Email/SMS visual preview with studio fonts/colors.

## Schedule / Booking Flow

- Teacher web schedule date selector.
- Generic-note alert icon on class/session cards, matching health-note alert prominence.
- Waitlist UX polish across web and mobile.
- Booking-flow configuration center for single purchases, weekly subscriptions, packs, courses, and vault subscriptions.
- Course/vault-specific embed flow.
- Dynamic booking flow validation for all class selections.
- Clearer credit communication throughout booking and cancellation flows.
- “Check people in” QA and operational polish.

## Client Profile / Communications

- Client profile communications tab should become the actual client chat thread with send/reply from profile.
- Notes should remain structured with author/timestamp/edit attribution and full permissions review.
- Continue tightening bookings/commerce/subscriptions profile layout and “show more” behavior.
- Currency audit across every client profile commerce display, including AUD/USD/EUR edge cases.

## Store / Commerce

- Public customer checkout for studio-created products needs final paid checkout/fulfillment flow if launch requires ecommerce, not just order/request flow.
- Product inventory editing after creation.
- Booking add-ons embedded directly into class booking, not just separate store links.
- Drinks/matcha/coffee add-ons with studio-custom copy inside booking embed.
- Tap-to-pay with native Stripe Terminal / Tap to Pay, rather than current pending/manual collection records.
- Stocking third-party brands and vendor/catalog workflows.
- Store revenue reporting integration.

## Reporting / Dashboard

- Major report drilldown redesign: cleaner graph UI, adjustable day/week/month/year/custom ranges.
- Reporting speed improvements and auto-refresh on owner login.
- Location filter for revenue reports.
- Hide reporting from teacher dashboards via owner setting.
- Instructor report columns and sortable views.
- Non-refundable cancellation revenue and cancellation fill-rate reporting.
- Option to include/exclude refunds in revenue.
- Investigate unexpected app reporting figures, e.g. “Today” showing inflated values.
- Remove dashboard/date-picker pink overlay and use studio color consistently.
- Leaderboard banner readability.

## Native / App Release Engineering

- Full EAS build automation and binary upload automation.
- App Store Connect / Play Console submission automation.
- CI lane for `xcodebuild` once local/CI Xcode is healthy.
- Device QA matrix for owner, teacher, and client roles.
- Push notification delivery QA on real iOS/Android devices per studio.
- More native-only screens where web handoff is currently acceptable for launch.

## Forms / Waivers

- Generated signed PDF artifact storage/attachment instead of link-only signed copy.
- Expanded legal evidence export/verification endpoint.
- Audit events for send/open/sign/resend/delete with provider IDs.
- Admin-proofing so signed responses remain immutable after signing.
- More custom form builder field types and conditional fields.

## General Platform

- Broad performance pass across dashboard, reporting, and booking pages.
- Full cron inventory and operational monitors.
- Complete mobile parity for any feature made first-class on web.
- Remove submenu scrollbar where possible without hurting smaller screens.
