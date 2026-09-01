# Riverflow Studio Change Register

Last updated: 2026-08-15  
Working branch: `codex/email-system-review`  
Primary source: “Email Walkthrough - Riverflow”, held on Aug 11 (year not stated in the transcript)  
Current stage: Light email UI/infrastructure pass completed locally; awaiting manual browser walkthrough

## Purpose

This is the running source of truth for Riverflow requests and CURRENT platform changes identified from:

1. the Aug 11 studio meeting transcript;
2. the upcoming manual product walkthrough;
3. code inspection, implementation, and QA.

The transcript contains descriptions of existing behaviour, proposed solutions, and promises to make changes. None of those statements prove that a feature currently works. An item only becomes `Confirmed`, `Ready for QA`, or `Verified` after it is checked in the current product.

No live payment configuration, production data change, or real customer email send is authorised by this register.

## Start Here — Simple To-Do List

This is the condensed working list. The detailed sections below explain each item when we need the full context.

### Email — Do First

- [x] Make automation variables render consistently with both `{variable}` and `{{variable}}` formats.
- [x] Show only the variables and presets that the selected automation trigger can actually supply.
- [x] Supply studio, booking-link, class date/time, location, and teacher values correctly to automation messages.
- [x] Keep the selected Marketing tab in the URL so returning from a template opens Templates rather than Automations.
- [x] Remove misleading inactive copy icons from template cards.
- [ ] Walk through Riverflow’s email screens and note what is currently broken or missing.
- [ ] Browser-check creating, saving, editing, and reusing email templates. The API/editor logic tests now pass.
- [ ] Fix automations so newly created ones appear and can be safely paused or deleted.
- [ ] Fix promotional booking buttons/links and class/review variables.
- [ ] Confirm signup, booking-confirmation, and password-reset emails are actually delivered correctly.
- [ ] Confirm the lawful email/SMS consent approach; do not pre-tick consent or send marketing to unapproved recipients.
- [ ] Build the priority flow: completed four-class intro offer → larger pack or membership.
- [ ] Build the single drop-in → four-class intro-offer flow.
- [ ] Decide whether and how to contact registered people who have never bought or booked anything.
- [ ] Add segment-based automation triggers and clear class/product dropdowns.
- [ ] Add simple campaign results: sent, failed, clicked, and bookings generated.
- [ ] Test everything with authorised test addresses before any real send.

### Payments

- [ ] Reconcile Riverflow’s dashboard sales, payouts received, Stripe-held funds, fees, and any missing amount.
- [ ] Confirm SumUp is still Riverflow’s chosen provider.
- [ ] Prepare and test SumUp onboarding in staging before making any live change.
- [ ] Verify payments, credits, memberships, refunds, and recurring charges work correctly with the provider-independent system.

### Booking and New Features

- [ ] Add physical voucher-code redemption for one free class.
- [ ] Decide whether vouchers use unique numbers or shared event codes.
- [ ] Add reporting showing which bookings came from each voucher/promotion.
- [ ] Add dedicated retreat/event booking pages and direct Riverflow links.
- [ ] Hide exact class attendance from clients while keeping it visible to staff and teachers.
- [ ] Make the mobile booking confirmation step impossible to miss.
- [ ] Add and verify terms/waiver acceptance with an audit record.
- [ ] Finish the class- and teacher-specific review flow.
- [ ] Confirm the Riverflow app’s real release status before preparing its launch email.

### Later / Not Part of the Immediate Email Work

- [ ] Birthday free-class automation, if Riverflow decides it wants it.
- [ ] Automated Instagram posts for classes with low bookings.
- [ ] Leaderboards.
- [ ] Any later switch from SumUp to Ryft.

### Decisions Needed During the Walkthrough

- [ ] What exactly counts as completing the four-class intro offer?
- [ ] Which pack or membership should that email promote?
- [ ] How long should each automation wait, and how many messages should it send?
- [ ] Should physical vouchers be individually numbered or shared by event/source?
- [ ] Should clients see only `Spaces available`/`Full`, or the remaining spaces when nearly full?
- [ ] Are Riverflow’s current marketing-consent records reliable enough to use?

## Status and Risk Legend

- `Requested` — the studio directly asked for the outcome.
- `Promised in meeting` — Charlie said it would be added or fixed; current state is not yet verified.
- `Existing behaviour claimed` — the meeting described it as present; it still needs checking.
- `Needs studio decision` — Riverflow must choose between materially different behaviours.
- `Needs product check` — inspect the current UI/code/data before deciding whether work remains.
- `Legal review required` — do not implement or send until the lawful approach is confirmed.
- `Future / out of current scope` — recorded so it is not lost, but not part of the immediate email work.
- `Decision recorded` — the meeting reached a clear decision that should be preserved.
- `Confirmed` / `In progress` / `Ready for QA` / `Verified` — implementation workflow states used after the walkthrough.

Risk is recorded as `Critical`, `High`, `Medium`, or `Low`. Priority reflects the studio’s urgency; risk reflects potential harm if handled incorrectly.

## Executive Summary

The main actionable themes are:

1. make the email builder safe and functional before Riverflow sends anything;
2. build conversion journeys for registered non-buyers, single-class buyers, and completed intro-offer clients;
3. resolve marketing-consent handling before enabling those journeys;
4. onboard Riverflow’s SumUp business account only after payment reconciliation and staged provider checks;
5. improve promotions, voucher redemption, booking confirmation UX, and event booking;
6. keep the mobile app, social automation, and leaderboards as separately tracked product work.

The studio explicitly described the completed four-class intro-offer conversion flow as its most important email automation.

---

## 1. Email System

### EMAIL-001 — Welcome and first-sign-up email

- **Status:** Requested; needs product and legal check
- **Priority / risk:** High / Medium
- **Source:** Transcript lines 39, 44, 191–200
- **Requested outcome:** Send a useful welcome message after account creation, including the Riverflow address or directions and basic account information.
- **Checks needed:** Separate strictly necessary service/onboarding content from promotional content. Confirm whether a welcome email already exists, which event triggers it, and whether it is sent once per client/studio.
- **Dependencies:** Riverflow address/directions, studio branding, booking link, sender/reply-to configuration, consent rules for any offers included in the message.

### EMAIL-002 — Registered but no booking or purchase follow-up

- **Status:** Requested and promised in meeting; legal review required
- **Priority / risk:** High / Critical
- **Source:** Transcript lines 39, 44, 95–96
- **Requested outcome:** Prompt people who created an account but have not booked and/or have not bought a class pack.
- **Checks needed:** The transcript switches between “zero bookings”, “never done anything”, and “has not bought a pack”. These are different audiences and must not be treated as one trigger. Confirm timing, entry event, stop conditions, and whether replies should stop the journey.
- **Legal constraint:** The Irish Data Protection Commission says the existing-customer marketing exception does not cover a prospective customer who did not complete a purchase. A promotional no-purchase journey therefore needs a confirmed lawful basis before activation.

### EMAIL-003 — Single drop-in buyer to intro-offer journey

- **Status:** Requested; needs product check
- **Priority / risk:** High / Medium
- **Source:** Transcript lines 79–96
- **Requested outcome:** Encourage a client who bought/attended a single class, but has not used the introductory offer, to buy the four-class intro offer.
- **Checks needed:** Decide whether eligibility is based on purchase, attendance, booking completion, or a combination. Exclude clients who already bought the intro offer, a normal pack, or a membership. Confirm offer eligibility rules and whether the intro product may legally/operationally be bought after a drop-in.

### EMAIL-004 — Completed intro offer to pack or membership journey

- **Status:** Requested; highest studio priority
- **Priority / risk:** Critical / Medium
- **Source:** Transcript lines 39, 43, 79–105
- **Requested outcome:** When a client completes the four-class intro offer and has not converted, send an automated sequence promoting the appropriate larger class pack or membership.
- **Checks needed:** Define “intro completed”: all four credits attended, all credits used including late cancel/no-show, pack expired, or another event. Confirm the products to promote, delay after completion, number of messages, stop conditions, re-entry rules, and clients to exclude.
- **Content needed:** Riverflow offer copy, graphics, destination product(s), standard price, any time-limited incentive, and sender/reply-to details.

### EMAIL-005 — Trigger an automation when a client joins a segment

- **Status:** Requested and promised in meeting; needs product check
- **Priority / risk:** High / Medium
- **Source:** Transcript lines 97–102
- **Requested outcome:** Allow a studio to build a segment and automatically start a journey when a client newly satisfies that segment’s rules.
- **Checks needed:** Confirm whether this trigger exists now. Specify polling/event behaviour, first activation for clients already in the segment, re-entry after leaving and rejoining, deduplication, backfill, and stop behaviour.

### EMAIL-006 — Safe class/product criteria in segments

- **Status:** Requested and promised in meeting; needs product check
- **Priority / risk:** High / Medium
- **Source:** Transcript lines 79–100, 102
- **Requested outcome:** Replace free-text class-type matching with Riverflow-specific dropdowns and support rules such as “has attended intro but has not bought/attended anything else”.
- **Checks needed:** The transcript mixes class types, offers, packs, purchases, and attendance. The data model and UI must represent them separately. Avoid fragile spelling/capitalisation matching and define how archived or renamed products behave.

### EMAIL-007 — Repair reusable email templates

- **Status:** API/editor logic confirmed locally; ready for browser QA
- **Priority / risk:** Critical / Medium
- **Source:** Transcript lines 102, 106, 218, 234
- **Requested outcome:** Create, save, select, edit, and reuse email templates, including seasonal campaigns.
- **Completed locally (2026-08-15):** Confirmed the real template create/edit/delete APIs, branded shared editor, campaign template loading, tenant scoping, and feature gates through focused automated tests. Fixed Marketing tab return navigation and removed misleading inactive copy controls from template cards.
- **Checks still needed:** Reproduce the original Riverflow browser flow, verify persistence against a local/test database, and confirm how saved templates should be selected for multi-step automations. The meeting also questioned unexpected template UI, so confirm intended presets during the walkthrough.

### EMAIL-008 — Automation creation and management state

- **Status:** Existing behaviour claimed but demo was inconclusive; needs product check
- **Priority / risk:** High / Medium
- **Source:** Transcript lines 68–70
- **Requested outcome:** A newly created automation must reliably appear in the automation list and support pause/resume and deletion without losing history or causing duplicate sends.
- **Checks needed:** Verify Riverflow tenant isolation, list refresh, draft/active status, scheduling, pause semantics, and safe deletion.

### EMAIL-009 — Context-aware class and review variables

- **Status:** Implemented locally; ready for browser QA
- **Priority / risk:** High / High
- **Source:** Transcript lines 48–68
- **Requested outcome:** Only expose and resolve `class name`, class booking data, and `review link` when the selected trigger supplies a specific class/attendance context.
- **Completed locally (2026-08-15):** Scoped toolbar variables and presets by trigger; restricted the review URL to review-request automations; added lifecycle/form variables only where available; aligned class `date`/`time` names; supplied studio and booking-link values; and made delivery resolve both the visual builder’s single braces and legacy double braces.
- **Checks still needed:** Confirm preview and saved-message behaviour in the browser with representative local/test records. Review-specific product decisions remain in REVIEW-001.

### EMAIL-010 — Repair promotion link variables and buttons

- **Status:** Broken in meeting; needs product check
- **Priority / risk:** Critical / High
- **Source:** Transcript lines 108–114
- **Requested outcome:** Insert a working promotional booking link into text or a button, open the intended product, and apply the selected discount automatically.
- **Checks needed:** Reproduce the variable/button insertion issue; prevent links from applying a promotion to an ineligible product; handle expiry, redemption limits, location, logged-out users, and mobile deep links.

### EMAIL-011 — Campaign reporting and booking conversion attribution

- **Status:** Requested and promised in meeting; needs product and studio decision
- **Priority / risk:** High / Medium
- **Source:** Transcript lines 115–125
- **Requested outcome:** Show sent, delivered/failed, opens, clicks, and bookings attributable to a campaign. Put an easy-to-scan summary on the campaign list as well as campaign detail.
- **Checks needed:** Confirm whether Riverflow also wants recipient-level engagement (“which specific customers”) or only aggregates. Define the booking attribution window and whether attribution is based on link click, promo code, last touch, or another model. Treat opens as approximate because of email privacy features.

### EMAIL-012 — Riverflow branding and personalisation

- **Status:** Existing behaviour claimed; needs product check
- **Priority / risk:** High / Medium
- **Source:** Transcript lines 48–68
- **Requested outcome:** Use Riverflow’s logo, colours, studio name, location, and client variables rather than demo/CURRENT branding.
- **Checks needed:** Verify tenant-safe rendering in builder preview, test sends, and real queued messages. Confirm fallback values and handling of missing client data.

### EMAIL-013 — Verify standard transactional email delivery

- **Status:** Existing behaviour claimed; needs product check
- **Priority / risk:** Critical / High
- **Source:** Transcript lines 181–190
- **Requested outcome:** Reliably send signup/account, booking confirmation, and password-reset emails so a client can distinguish a completed booking from an incomplete selection.
- **Checks needed:** Inspect actual Riverflow send events and delivery status without contacting real clients. Confirm confirmation only fires after a committed booking, includes correct class/time/location/cancellation link, and is not suppressed as marketing.

### EMAIL-014 — Safe preview, test-send, and activation workflow

- **Status:** Existing behaviour claimed; meeting advised no sends until fixed
- **Priority / risk:** Critical / Critical
- **Source:** Transcript lines 114, 218, 233–234
- **Requested outcome:** Preview with representative data, send a test to an authorised address, validate links/mobile layout, and explicitly activate or schedule only after approval.
- **Checks needed:** Ensure draft/test actions cannot contact a segment or real customer accidentally. Production/live sends remain out of scope without explicit approval.

### EMAIL-015 — Birthday free-credit journey

- **Status:** Idea raised; needs studio decision
- **Priority / risk:** Low / Medium
- **Source:** Transcript lines 76–78
- **Requested outcome:** Potentially grant or promote a free birthday class credit.
- **Checks needed:** Decide whether this is wanted, eligibility, expiry, annual deduplication, tax/accounting treatment, consent, and whether the credit is granted automatically or only after redemption.

### EMAIL-016 — Riverflow app-launch message

- **Status:** Requested concept; blocked by app release and consent decision
- **Priority / risk:** Medium / High
- **Source:** Transcript lines 208–214
- **Requested outcome:** Once the Riverflow app is genuinely live, tell eligible clients where to download it and that bookings may be easier in the app.
- **Checks needed:** Do not label the message “transactional” merely to bypass consent. Confirm audience, lawful basis, app-store URLs, platform targeting, and release status before drafting or sending.

---

## 2. Consent, Privacy, and Client Onboarding

### CONSENT-001 — Marketing email/SMS preference capture and historical contacts

- **Status:** Legal review required; unsafe meeting proposal must not be implemented as stated
- **Priority / risk:** Critical / Critical
- **Source:** Transcript lines 191–208
- **Requested outcome:** Riverflow wants to know which existing contacts want special offers and to capture email/SMS preferences during signup.
- **Unsafe proposal in transcript:** Send marketing to every contact as a “transactional” message and pre-tick email/SMS consent so users must opt out.
- **Required correction:** Do not disguise marketing as transactional. Where consent is the legal basis, pre-ticked boxes, silence, or inactivity are not valid consent. A limited existing-customer exception may apply only when all required conditions are met, including a completed sale, similar own services, an opt-out at collection and in every message, and the applicable time limit.
- **Checks needed:** Audit the current consent records, collection wording, timestamps/source, unsubscribe/suppression behaviour, separate email and SMS preferences, and whether Riverflow can demonstrate the relevant lawful basis for each audience.
- **Authoritative guidance:** [Irish DPC — Rules for Direct Electronic Marketing](https://www.dataprotection.ie/en/organisations/rules-electronic-and-direct-marketing) and [Irish DPC — When explicit consent is required](https://www.dataprotection.ie/en/faqs/direct-marketing/consent-explicitly-required-all-cases-electronic-direct-marketing).

### CONSENT-002 — Terms, conditions, and waiver acceptance

- **Status:** Requested; existing behaviour claimed; needs legal content and product check
- **Priority / risk:** High / High
- **Source:** Transcript lines 159–170
- **Requested outcome:** Require a client to affirmatively accept Riverflow’s terms and health/risk waiver during signup or first use, with the full text available to read.
- **Checks needed:** Confirm current implementation, who owns/provides the wording, acceptance timing, versioning, audit evidence, re-acceptance after material changes, treatment of minors, accessibility, and whether booking/payment must be blocked until accepted.
- **Constraint:** A template from another studio can be a drafting aid, not legal approval for Riverflow.

---

## 3. Payment System and Financial Reconciliation

### PAY-001 — Onboard Riverflow’s SumUp business account

- **Status:** Direction agreed in meeting; requires authorised staged onboarding
- **Priority / risk:** Critical / Critical
- **Source:** Transcript lines 14–21, 34–38, 233
- **Requested outcome:** Use Riverflow’s existing SumUp business account as its near-term payment provider and provide a clear list of credentials/information Riverflow must supply.
- **Checks needed:** Confirm the final provider choice is still SumUp; use sandbox/staging first; identify merchant account, currency, location, API/webhook access, recurring/saved-card support, refunds, payout routing, credential owner, and required certification. Never paste secrets into this document or chat.
- **Decision context:** Revolut, PayPal, Stripe, and future Ryft were discussed, but Riverflow already has SumUp and the meeting leaned toward using it.

### PAY-002 — Reconcile dashboard sales, payouts, and Stripe-held funds

- **Status:** Direct financial concern; investigation promised; unresolved in transcript
- **Priority / risk:** Critical / Critical
- **Source:** Transcript lines 25–33
- **Requested outcome:** Give Riverflow an explicit reconciliation showing where all money is and why the dashboard appears roughly €2,000–€2,500 ahead of amounts received.
- **Known claims to verify:** Approximately €750 may be held by Stripe until “next October”; approximately €1,500 was otherwise unexplained; normal payouts may lag three or four days.
- **Checks needed:** Confirm dates, currencies, gross sales, fees, refunds, disputes, rolling/terminal balances, payout batches, bank settlement dates, Stripe reserves, and any amounts processed through a backup account. Do not infer the answer from the transcript.

### PAY-003 — Verify provider-independent payments, credits, and memberships

- **Status:** Existing behaviour claimed; needs regression evidence
- **Priority / risk:** Critical / Critical
- **Source:** Transcript lines 12, 34–38, 210–222
- **Requested outcome:** Payment processing, the internal credit ledger, memberships, and mobile clients must continue to work when the configured provider changes.
- **Checks needed:** Confirm the abstraction exists in the current branch and validate purchases, idempotent webhooks, credits, recurring charges, refunds, failures, provider switching, and reconciliation before Riverflow migration.

### PAY-004 — Future Ryft path and UK incorporation dependency

- **Status:** Platform/provider decision; not a current Riverflow change
- **Priority / risk:** Low for this register / High if activated
- **Source:** Transcript lines 12–38
- **Recorded context:** Ryft onboarding was delayed by underwriting and possible UK-company requirements. The meeting suggested switching to Ryft later if approved.
- **Checks needed:** Keep Riverflow’s SumUp plan independent from any speculative Ryft timeline. A later live switch requires a separate decision, staged certification, data-migration plan, and explicit authority.

---

## 4. Promotions, Discounts, and Physical Vouchers

### PROMO-001 — Time- and quantity-limited intro-conversion offer

- **Status:** Requested; existing promotion tools demonstrated; needs product check
- **Priority / risk:** High / High
- **Source:** Transcript lines 103–114, 201–203
- **Requested outcome:** Target completed-intro clients with a short promotion such as €20 off a €150 ten-class pack for 24 hours and/or for the first 10 or 20 buyers.
- **Checks needed:** Verify start/end times, timezone, eligible products and locations, total redemption limit, per-client limit, concurrency at the final redemption, promo-link application, expiry messaging, refunds, and conversion reporting.

### PROMO-002 — Redeem physical vouchers in the booking flow

- **Status:** Requested and promised in meeting; needs studio decision and product design
- **Priority / risk:** High / High
- **Source:** Transcript lines 127–146
- **Requested outcome:** A person scans Riverflow’s QR code, signs up or identifies themselves, enters a voucher code in the booking embed, and receives one free drop-in class/credit valued at €25.
- **Checks needed:** Decide between individually numbered single-use vouchers (`001`, `002`, etc.) and one shared event/source code with a total usage cap. Define expiry, eligible class/location, one-per-client rules, code guessing/sharing protection, redemption atomicity, cancellation/refund restoration, and treatment of existing clients.

### PROMO-003 — Promotion/voucher source attribution

- **Status:** Requested and promised in meeting; needs reporting design
- **Priority / risk:** Medium / Medium
- **Source:** Transcript lines 139–146
- **Requested outcome:** Report which clients and how many bookings or purchases came from each event/source promotion code.
- **Checks needed:** Confirm whether Riverflow needs individual voucher attribution, event-level attribution, or both. Add export/segment support only after the source model is agreed.

---

## 5. Booking, Classes, and Events

### BOOK-001 — Dedicated retreat/event booking

- **Status:** Requested and promised in meeting; needs product design
- **Priority / risk:** High / High
- **Source:** Transcript lines 147–158
- **Requested outcome:** Sell a monthly three-hour Sunday retreat (reformer, breathwork, lunch, etc.) directly through Riverflow with a dedicated page/link, without forcing occasional event attendees into a normal membership journey.
- **Checks needed:** Decide whether events are a distinct product or a class type; define capacity, pricing, taxes, credits, attendee data, waiver, cancellation/refund policy, schedule, confirmation/reminder emails, guest checkout/account creation, and how the event appears in web and app navigation.

### BOOK-002 — Riverflow custom domain and direct booking links

- **Status:** Promised in meeting; needs product/configuration check
- **Priority / risk:** High / Medium
- **Source:** Transcript lines 151–158
- **Requested outcome:** Use a Riverflow-branded domain/path and direct links that open the specific retreat, promotion, or booking destination.
- **Checks needed:** Confirm the domain, DNS ownership, TLS, canonical URLs, redirects, tenant isolation, logged-out flow, and web-to-app deep-link fallback.

### BOOK-003 — Hide exact public class occupancy

- **Status:** Requested and promised in meeting; needs studio decision on display rule
- **Priority / risk:** High / Medium
- **Source:** Transcript lines 173–180
- **Requested outcome:** Staff and teachers can see the real booking count, while clients do not see that a class has zero or very few attendees.
- **Checks needed:** Choose the public wording/threshold: only `Spaces available`/`Full`, or reveal `2 spaces`/`3 spaces` only when nearly full. Check schedule, detail page, checkout, embed, app, waitlist, accessibility, caching, and race conditions.

### BOOK-004 — Make mobile booking confirmation unmistakable

- **Status:** Requested; solution not yet decided
- **Priority / risk:** Critical / High
- **Source:** Transcript lines 181–190
- **Requested outcome:** Prevent clients from selecting a class, failing to scroll to the confirmation control, and incorrectly believing they are booked.
- **Options raised:** Auto-scroll/focus the confirmation section, use a separate confirmation step, or present a clearer sticky/visible confirm action. A confirmation email helps after success but cannot fix an incomplete booking.
- **Checks needed:** Reproduce on supported phone sizes; observe the full flow; avoid unexpected jumps; preserve optional selections; clearly distinguish selected, processing, confirmed, failed, and waitlisted states.

### BOOK-005 — Do not add a three-hour booking cutoff for now

- **Status:** Decision recorded
- **Priority / risk:** N/A / Low
- **Source:** Transcript lines 171–172
- **Decision:** Keep late bookings open because Riverflow is new and receives useful last-minute bookings. Do not implement the proposed three-hour lockout unless Riverflow revisits the decision.

---

## 6. Reviews and Reputation

### REVIEW-001 — Class- and teacher-specific review flow

- **Status:** Incomplete in meeting; promised for repair; needs product/studio decision
- **Priority / risk:** High / High
- **Source:** Transcript lines 50–68
- **Requested outcome:** After a completed class, send a review/follow-up link tied to the correct class and teacher and attach the feedback to the appropriate record.
- **Checks needed:** Clarify whether this is private studio feedback, a teacher rating, a public review funnel, or a route to Google reviews. Define visibility, low-rating handling, moderation, anonymity, retention, and whether clients may review only attended classes. Do not expose a generic review variable where no class context exists.

---

## 7. Mobile App

### APP-001 — Release and validate the Riverflow app

- **Status:** Timeline promised in meeting; needs current release check
- **Priority / risk:** High / Critical
- **Source:** Transcript lines 208–225
- **Requested outcome:** Make the Riverflow app available so clients can book more comfortably than through a web link.
- **Checks needed:** Confirm platforms, branding, store accounts, build/review status, payment-provider behaviour, authentication, booking flow, deep links, analytics, privacy disclosures, and actual release URLs. The meeting’s “next week” estimate is historical and not evidence of release.

---

## 8. Social Media and Longer-Term Features

### SOCIAL-001 — Automated low-occupancy social posts

- **Status:** Preliminary future feature; out of immediate scope
- **Priority / risk:** Low / High
- **Source:** Transcript lines 172–173, 226–230
- **Requested concept:** Use studio-branded graphics to post available classes to Instagram when occupancy is low, with a direct booking link and configurable lead time/threshold.
- **Checks needed:** Full product design, account authorisation, approval/draft mode, templates, frequency caps, occupancy privacy, stale-post removal, platform API rules, failures, and studio-level opt-in.

### ROADMAP-001 — Studio/client leaderboards

- **Status:** Mentioned only; future / out of current scope
- **Priority / risk:** Not established / Not assessed
- **Source:** Transcript lines 226–232
- **Recorded context:** Leaderboards were mentioned as an exciting feature perhaps one or two months away, but Riverflow did not define or request a specific implementation in this meeting.

---

## Ambiguity and Verification Queue

Resolve these during the manual walkthrough, code inspection, or a focused studio decision. Do not guess where the answer changes behaviour or risk.

1. **Meeting date:** What year was the Aug 11 meeting?
2. **Current-state drift:** Which promised “tonight”, “tomorrow”, or “next week” changes were actually implemented after the meeting?
3. **Non-buyer audience:** Does Riverflow mean no booking, no completed booking, no purchase, no attendance, or some combination?
4. **Intro completion:** Is completion based on purchase, four attendances, zero remaining credits, or expiry?
5. **Conversion target:** Which exact pack(s) and/or membership should the completed-intro flow promote?
6. **Journey timing:** Delays, message count, quiet hours, stop conditions, reply handling, re-entry, and frequency caps are unspecified.
7. **Segment trigger:** How should existing members, re-entry, backfill, and deduplication work?
8. **Campaign attribution:** What counts as a booking “from” an email, and for how long after a click/send?
9. **Recipient analytics:** Does Riverflow want named recipient-level open/click data or only aggregate reporting?
10. **Review destination:** Private feedback, teacher score, studio review, Google review, or a staged combination?
11. **Low reviews:** What did “filter out low reviews” mean, and who may see or act on that data?
12. **Voucher model:** Individually numbered single-use codes or shared event/source codes with a cap?
13. **Retreat product:** Class type or first-class event product, and what payment/cancellation rules apply?
14. **Occupancy display:** Binary availability or exact remaining spaces only below a threshold?
15. **Booking UX:** Auto-scroll, separate step, sticky confirmation, or another mobile interaction?
16. **Consent:** What consent and soft-opt-in evidence exists for every current contact, separately for email and SMS?
17. **Terms/waiver:** Who supplies legally reviewed Riverflow wording and when must clients re-accept?
18. **Payment reconciliation:** Which live merchant/bank sources contain the authoritative sales, balance, and payout data?
19. **SumUp onboarding:** Which SumUp capabilities Riverflow needs now, especially recurring payments and saved cards?
20. **App release:** Which platforms and store listings are in scope, and is any Riverflow build currently submitted or live?

## Recorded Dependencies and Guardrails

- Email conversion flows depend on correct client/product/attendance data and compliant marketing eligibility.
- Promotional deep links depend on correct discount enforcement in the payment/booking path.
- The app-launch email depends on verified app availability.
- Event messages depend on an event product, booking destination, and cancellation policy.
- SumUp onboarding and live payout inspection require explicit authority and the payment-provider onboarding workflow; staging/sandbox comes first.
- Real customer sends, live provider changes, and production data mutations are excluded until explicitly authorised.
- Secrets, API keys, access tokens, bank details, and full customer data must not be added to this register.

## Provisional Work Order

This sequence will be revised after the walkthrough:

1. reproduce and inventory Riverflow’s current email builder, templates, automation list, variables, consent, and transactional delivery;
2. resolve the consent/legal design before activating marketing audiences;
3. repair blocking email bugs and establish safe preview/test-send controls;
4. specify and implement the completed-intro journey, then the single-class and eligible non-buyer journeys;
5. add segment-entry automation and reliable product/class rule builders;
6. verify promo links, flash-offer limits, and conversion reporting;
7. separately reconcile Riverflow’s funds and prepare staged SumUp onboarding;
8. design voucher redemption, retreat booking, occupancy privacy, and mobile confirmation UX;
9. assess app, social automation, and longer-term roadmap work separately.

## Walkthrough Corrections

Use this section when the manual walkthrough contradicts or refines the transcript. Preserve the original transcript item and record the verified correction here.

_No walkthrough corrections recorded yet._

## Manual QA — Light Email Pass

Use a local or test studio owner account only. Create clearly named `QA` templates and draft automations. Do not activate an automation, schedule a campaign, send a test message, or use a real customer address during this walkthrough.

### 1. Marketing Navigation

- [ ] Open `/studio/marketing?tab=templates`; confirm **Templates** is selected.
- [ ] Refresh; confirm the Templates tab remains selected.
- [ ] Select another Marketing tab; confirm the URL changes to the matching `?tab=` value.
- [ ] Return to Templates and open a template card; confirm the whole card opens the editor and there is no misleading copy button.
- [ ] Select **Back to Templates**; confirm it returns to the Templates tab rather than Automations.

### 2. Template Create, Save, and Edit

- [ ] Create an email template named `QA - Email Template` with a subject and at least one content block.
- [ ] Insert `{{firstName}}` into text and `{{bookingLink}}` into a button.
- [ ] Confirm the preview uses the test studio’s name, logo, colours, and sample client/link values.
- [ ] Save; confirm the template detail page opens without an error.
- [ ] Refresh; confirm the subject, content, blocks, and branding remain intact.
- [ ] Edit the subject/body, save again, and confirm the changes survive another refresh.
- [ ] Select **Use in Campaign**; confirm a draft campaign opens with the template content. Do not continue to scheduling or sending.

### 3. Trigger-Specific Automation Variables

Open **New Automation** and change the trigger without saving until the final draft check.

- [ ] **Client Signs Up:** confirm first name, last name, studio name, and booking link are available; class and review variables are not.
- [ ] **Class Reminder:** confirm class name, date, time, location, and teacher are available; review link is not.
- [ ] **Review Request:** confirm class variables and review link are available.
- [ ] **Client Inactive:** confirm inactive days, last activity date, and last booking date are available; the Win-back preset contains no unresolved class variable.
- [ ] **Membership Expiring:** confirm membership name/type, expiry date/time, and days-before-expiry are available.
- [ ] Select a linked form/waiver; confirm form title and form link become available. Remove it; confirm those variables disappear.

### 4. Builder and Preview

- [ ] Insert a supported variable into a heading/text block and confirm the preview substitutes a readable sample value.
- [ ] Insert a supported URL variable into a button and confirm the preview button has a safe sample URL.
- [ ] Switch between desktop and mobile preview widths and confirm content remains readable.
- [ ] Switch between Builder, Text, and HTML modes; confirm existing content is not unexpectedly erased.
- [ ] Confirm a Welcome automation cannot insert a review link or class-specific variable from the toolbar.

### 5. Draft Automation Safety

- [ ] Create one automation named `QA - Variable Rendering` with a delay greater than zero and one email step.
- [ ] Confirm creation returns to Marketing and the draft appears in the Automations list.
- [ ] Open **Configure** and confirm its trigger, content, variables, and delay reload correctly.
- [ ] Save an edit and confirm the automation still appears.
- [ ] Do **not** activate the automation or toggle its status during this QA.

### 6. Result

- [ ] Record every mismatch under **Walkthrough Corrections** with the page, trigger, expected result, and actual result.
- [ ] If all checks pass, change EMAIL-007 and EMAIL-009 from `Ready for browser QA` to `Verified`.
- [ ] Delete only the `QA` template, campaign draft, and automation draft created during this walkthrough.

## Implementation and Verification Record

For every implemented item, record the environment, test data, result, and evidence. Real customer emails and live financial actions require explicit approval.

### 2026-08-15 — Light email UI/infrastructure pass

- **Environment:** Local worktree on `codex/email-system-review`; no deployment, production access, live data, or real sends.
- **Implemented:** Trigger-aware automation variables/presets, compatible variable rendering, complete common booking/lifecycle variables, accurate review-link visibility, persistent Marketing tab navigation, and clearer template cards.
- **Automated checks passed:** `test:marketing:automation-template`, `test:marketing:editor`, `test:marketing:templates`, `test:marketing:campaign-delivery-rendering`, `test:marketing:test-send`, `test:automation:review`, and `test:automation:trigger-settings-ui`.
- **Static checks passed:** Focused ESLint and full `tsc --noEmit`.
- **Still required:** Manual browser walkthrough and local/test-database QA before marking EMAIL-007 or EMAIL-009 `Verified`.
