# Riverflow and Reformed improvement plan

Sources: Riverflow email walkthrough (11 August 2026); exported `Current & Riverflow` and `Current & reformed` WhatsApp groups, including their attached media (28 July–27 August 2026); and the attached Reformed booking-system Word update (18 August 2026). Plan prepared and evidence audit completed 27 August 2026.

This is the **canonical living tracker** for Riverflow and Reformed improvements. Add new requests to the inbox in this file; do not create a separate list unless an item becomes large enough to need its own technical design or operational runbook.

**Friendly visual page:** [Open the Riverflow + Reformed tracker](./riverflow-reformed-tracker.html)

## How we use this tracker

- Refer to work by its stable `RRF-###` ID in chats, commits, QA notes, and decisions.
- Add new ideas or call notes to **New requests inbox** even if they are incomplete.
- Before implementation, promote an inbox item into the master tracker with a priority, scope, next action, and acceptance criteria.
- Update the master status and dated working log whenever an item materially changes.
- `Implemented locally` means code exists in this worktree; it does not mean deployed, configured, or accepted by a studio.

### Quick way to understand any item

1. Start with the customer case, such as `RF-CQ-002`. This is the real incident and evidence.
2. Follow its linked `RRF-###` item. That is the reusable fix, audit, configuration task, or controlled operation.
3. Read **Where to check** before doing anything. Most payment and membership cases start with a read-only comparison across CURRENT and the payment provider.
4. Follow **Next safe action**. A manual credit can help someone book, but it does not prove the payment or renewal problem is fixed.
5. Only close the case when **Done when** is satisfied and the evidence is recorded.

Action types used in this tracker:

- `Read-only audit` — inspect CURRENT and provider records; do not change credits, charges, memberships, or customer data.
- `Product change` — code or shared behaviour must change and pass staging QA.
- `Studio configuration` — the capability exists, but Riverflow/Reformed settings or wording need to be chosen and tested.
- `Controlled operation` — provider access, reconciliation, customer recovery, DNS, app-store, or production work requiring its normal approval and evidence.

### Intake rule for new issues and customer queries

When Charlie pastes new issues, call notes, screenshots, messages, or direct Riverflow/Reformed customer queries:

1. Preserve the original meaning and record the studio, source type, and date when known.
2. Inspect the codebase and available configuration **read-only**. Do not implement, deploy, send messages, change studio settings, touch payment accounts, or mutate data during an intake pass.
3. Check for an existing `RRF-###` item before creating anything new. Link duplicates and add the new evidence to the existing item.
4. Classify the issue using one of the labels below.
5. Record what was checked, the evidence found, uncertainty, customer impact, suggested priority, and the safest next action.
6. Only move from intake/audit to implementation when Charlie asks us to start that item.

Intake classifications:

- `Already built — needs confirmation` — code exists, but the reported journey/configuration still needs reproduction or staging acceptance.
- `Partly built` — some of the journey exists, but a clear requirement or edge case is missing.
- `Bug` — intended existing behaviour appears broken.
- `Studio configuration` — product support exists; Riverflow or Reformed setup/content is missing or incorrect.
- `Operations` — payment reconciliation, provider access, DNS, app-store, legal, or another controlled external process.
- `New shared feature` — reusable product behaviour does not exist.
- `Needs clarification` — the report is too incomplete or ambiguous to classify safely.
- `Duplicate / supporting evidence` — the issue belongs to an existing tracker item and strengthens or narrows it.

Customer privacy rule: this is a private local operational tracker. A customer's name may be recorded when it appeared in the supplied private chat and is needed to find and follow up the case. Do not copy emails, phone numbers, passwords, health details, payment credentials, transaction identifiers, or other unnecessary personal data. Every case must also have a stable reference such as `RF-CQ-001` or `RE-CQ-001`.

Status meanings:

- `Not started` — understood, but no implementation/configuration work has begun.
- `Discovery` — the desired outcome is known, but the product/configuration decision is not final.
- `Implemented locally` — code is written and locally verified; staging acceptance is still required.
- `Code available` — the platform capability already exists; studio configuration and QA remain.
- `Waiting for input` — needs studio content, provider access, legal wording, or explicit operational authority.
- `Accepted` — staging/live acceptance criteria are complete and evidence is recorded.

## Master tracker

| ID | Priority | Scope | Change or outcome | Status | Next action |
|---|---|---|---|---|---|
| RRF-001 | P0 | Riverflow operations | Reconcile dashboard receipts, provider settlements, holds, fees/refunds, and bank payouts | Not started | Obtain dated provider and bank settlement evidence; produce the reconciliation report |
| RRF-002 | P0 | Riverflow operations | Certify the chosen studio-owned payment-provider route | Waiting for input | Confirm provider/account and authorize sandbox onboarding; no live switch yet |
| RRF-003 | P0 | Shared product | Make mobile booking selection, confirmation, and success unmistakable | Not started | QA guided and schedule flows on narrow phones; capture the exact failure path |
| RRF-004 | P0 | Shared product + studio config | Hide quiet-class exact occupancy from the public | Code available | Choose Riverflow and Reformed display modes, then verify public vs staff views in staging |
| RRF-005 | P1 | Shared product | Studio-specific class-type and location selectors in segment rules | Implemented locally | Staging QA with real Riverflow and Reformed directory data |
| RRF-006 | P1 | Shared product | Segment by single, intro, pack, and membership purchase history | Implemented locally (partial) | Add exhausted/expired entitlement state, then QA legacy and provider-neutral data |
| RRF-007 | P1 | Shared product | Trigger an automation once when a client enters a saved segment | Not started | Define re-entry/deduplication semantics and durable job model |
| RRF-008 | P1 | Riverflow config | Welcome, no-booking, single-to-intro, intro-to-pack, win-back, and birthday flows | Waiting for input | Complete RRF-006/007 and obtain approved delays, offers, and copy |
| RRF-009 | P1 | Shared product | Attribute bookings, purchases, and defensible revenue to campaigns/automations | Not started | Define conversion windows and attribution rules before building reports |
| RRF-010 | P2 | Shared product + studio config | Flash offers and source-attributed physical vouchers | Code available | Configure a staging offer and test expiry, limits, refunds, and `?promo=` deep link |
| RRF-011 | P2 | Shared product | Direct retreat/event booking experience for occasional clients | Discovery | Decide prefiltered class-type route vs first-class event model |
| RRF-012 | P2 | Riverflow config/legal | Versioned waiver and terms acceptance with retrievable evidence | Waiting for input | Obtain studio-approved wording and decide when signing is required |
| RRF-013 | P3 | Per studio | Riverflow and Reformed app readiness and launch | Not started | Run independent configuration, payment, device, push, privacy, and store checklists |
| RRF-014 | P3 | Shared product | Owner-controlled low-fill social prompts without exposing exact attendance | Discovery | Revisit after booking and conversion flows are stable |
| RRF-015 | P1 | Shared product QA | Template creation, branded variables, contextual review links, test sends, and confirmation mail | Code available | Run an end-to-end staging matrix for both studios and record any remaining defects |
| RRF-016 | P1 | Shared product + studio content | Lawful consent acquisition/reconfirmation flow | Waiting for input | Define lawful audience and approved wording; never pre-tick or disguise marketing |
| RRF-017 | P2 | Riverflow config/shared routing | Riverflow domain and direct booking/promo/event links | Discovery | Inventory current DNS/domain state and define canonical URLs before any DNS change |
| RRF-018 | P0 | Shared product + operations | Guarantee that every successful pack or membership payment grants the correct credits exactly once | Discovery | Read-only trace the Riverflow paid-pack and Reformed membership examples through payment, webhook, order, and credit records; produce a safe repair and prevention plan |
| RRF-019 | P0 | Reformed operations | Reconcile and recover recurring memberships affected by the payment-account transition | Not started | Build a client-by-client exception report covering expected renewals, actual charges, credits, arrears, links sent, and recovery state before changing anything |
| RRF-020 | P1 | Shared product | Give staff a clear, screenshot-ready ledger showing which entitlement funded each booking and what every cancellation/refund changed | Code available | Join the existing cancellation/refund history to entitlement allocation, late-cancel rules, and remaining balances in one explainable view |
| RRF-021 | P1 | Shared product + roles | Let instructors start on their own classes, with an owner-controlled option to view the wider studio schedule read-only | Code available | Add the missing default/preference control and verify that cross-class actions remain blocked |
| RRF-022 | P1 | Shared product | Allow clients and authorised staff to reverse a scheduled membership pause before it starts | Code available | Add the missing unpause/reverse action with clear effective-date and audit evidence |
| RRF-023 | P1 | Shared product + migration | Make imported recurring series manageable and guarantee future schedule continuity | Code available | Audit legacy classes without a recurring-series identifier, repair the series mapping safely, and investigate Reformed's missing 8 September classes |
| RRF-024 | P1 | Shared product QA | Make password reset and the first login after reset dependable and friendly | Code available | Run production-like acceptance for expiry, reuse, temporary passwords, new-password login, and helpful errors |
| RRF-025 | P1 | Shared product | Let an already-booked client buy or waitlist for an additional place later | Code available | Test the exact later-add journey separately from multi-seat first checkout and close any remaining booking/waitlist gap |
| RRF-026 | P1 | Shared product + operations | Give customers automatic, provider-neutral payment receipts and let staff resend proof | Code available | Map the existing receipt URLs and payment-success mail to purchase, renewal, refund, and resend journeys; add what is missing |
| RRF-027 | P2 | Shared product + studio config | Connect and verify Meta and Google advertising measurement without weakening consent controls | Discovery | Define approved pixels/tags, consent gating, studio isolation, domains, and test events before adding any production identifier |
| RRF-028 | P1 | Reformed release | Move Reformed's locally demonstrated booking controls through staging and production acceptance | Implemented locally | Verify the 17-item handoff checklist below against the current build, record gaps, and release only the accepted items |
| RRF-029 | P1 | Shared product + Riverflow config | Allow a studio-approved intro offer after a drop-in while preventing a second intro purchase | Discovery | Confirm Riverflow's rule, then make intro eligibility configurable and test previous drop-in, previous intro, duplicate payment, and legacy purchase cases |

### Where to go by type of work

| Area | Relevant work | Start here | What to compare or decide |
|---|---|---|---|
| Customer payments and missing credits | RRF-001, RRF-002, RRF-018, RRF-019, RRF-020, RRF-026 | CURRENT studio dashboard → Clients → select the customer → Bookings & Commerce and Activity; then CURRENT payment reports and the matching provider dashboard | Payment amount/status, provider reference, CURRENT order, webhook/finalisation event, credit grant, manual credits, refund and receipt |
| Membership recovery and pauses | RRF-019, RRF-020, RRF-022 | Customer profile → membership/credit history; membership-arrangement record; provider recurring-payment record | Expected renewal, actual charge, plan status, credits granted, pause dates, links/messages sent and manual interventions |
| Public booking and intro rules | RRF-003, RRF-004, RRF-010, RRF-011, RRF-017, RRF-025, RRF-029 | Studio dashboard → Booking Flow; public booking link on a narrow phone; client purchase/booking history | What the customer sees, eligibility, capacity, confirmation, promo/event route and previous-purchase edge cases |
| Schedules and instructors | RRF-021, RRF-023, RRF-028 | Studio dashboard → Schedule/Classes; instructor login; imported class-series records | Own-versus-all view, role permissions, recurring-series identifier, future dates and imported LegitFit behaviour |
| Marketing and measurement | RRF-005–RRF-009, RRF-014–RRF-016, RRF-027 | Studio dashboard → Marketing → Segments, Automations, Campaigns and Templates; then provider delivery events and approved ad accounts | Audience rules, consent, send/delivery/open/click events, booking/purchase attribution, pixels/tags and studio isolation |
| Waivers, domains and apps | RRF-012, RRF-013, RRF-017 | Forms/waivers, domain/DNS account, app configuration and store dashboards | Approved content, versioned evidence, canonical links, studio-specific payment routing, privacy assets and release status |

## New requests inbox

Add rough ideas here immediately. It is fine for a row to contain only a sentence; we will refine it together before promotion into the master tracker.

| Inbox ID | Studio | Request / observation | Source and date | Questions / notes |
|---|---|---|---|---|
| NEW-001 | — | _Add the next request here_ | — | — |

## Customer case register

Use `RF-CQ-###` for Riverflow and `RE-CQ-###` for Reformed. These are individual or clearly identified batch cases, not replacement backlog items. Names are included only so Charlie can find the affected account; sensitive contact, health, password, payment and transaction details are deliberately omitted.

| Case | Customer and date | Studio | What happened | Classification | Linked work | Current evidence / state | Next safe action |
|---|---|---|---|---|---|---|---|
| RF-CQ-001 | Lorna Mallon and Ruth Martin · 12 Aug | Riverflow | Each bought the €65 intro through public SumUp Appointments, received an arbitrary appointment, and had no matching CURRENT credits | Operations | RRF-002, RRF-018 | Screenshots show the external SumUp appointment confirmations and CURRENT profiles with zero credits; **open** | Reconcile both external payments and close, separate, or deliberately integrate the public SumUp appointment route |
| RF-CQ-002 | Fiona Tallon · 12 Aug | Riverflow | CURRENT showed €330 spent for a 20-class pack but zero credits and no active entitlement | Bug | RRF-018 | Account screenshot directly shows the payment/credit mismatch; **open and P0** | Trace payment, order, webhook and grant records read-only, then prepare an idempotent repair |
| RF-CQ-003 | Leona Halligan · reported 28 Jul | Riverflow | Paid for an intro offer but did not receive the four credits; staff added them manually | Bug | RRF-018 | Manual correction was reported, but the underlying payment-to-credit failure was not evidenced as fixed | Include in the paid-without-credit exception report and verify the manual grant did not mask another grant |
| RF-CQ-004 | Carole O'Neill · 28 Jul | Riverflow | Purchased the intro pack twice but received only four credits; another four-credit manual grant was proposed | Bug | RRF-018, RRF-029 | Duplicate intro payment and incomplete entitlement were identified in chat; no refund/eligibility decision was recorded | Reconcile both payments and grants, then confirm whether the second purchase is refunded or honoured under the agreed intro rule |
| RF-CQ-005 | Loraine, surname not supplied · 28 Jul | Riverflow | Bought a drop-in first and was then blocked from buying the intro, although Riverflow wanted that journey allowed | Partly built | RRF-029 | Current code still treats any previous booking as intro-ineligible; duplicate-intro protection exists, but the Riverflow exception does not | Confirm the studio rule and implement/test configurable post-drop-in intro eligibility |
| RF-CQ-006 | Kate Waldron · 29 Jul | Riverflow | Paid for four classes but received no credits; the studio associated the failure with Revolut and added credits manually | Bug | RRF-018 | Manual correction was authorised; no root-cause or automated exception evidence followed | Trace the original provider payment and ensure the manual grant did not create a later duplicate |
| RF-CQ-007 | Two unnamed potential clients · 6 Aug | Riverflow | Saw only the €65 intro price and believed there was no drop-in option | Studio configuration | RRF-017, RRF-029 | Drop-in wording was added to the public site and Riverflow accepted it; **appears resolved** | Recheck wording and purchase eligibility together during public-route acceptance |
| RF-CQ-008 | Several unnamed intro buyers · reported 28 Jul | Riverflow | The studio said multiple people from the previous week had paid without receiving credits and asked for a complete search | Duplicate / supporting evidence | RRF-018 | A chat reply said no further cases were spotted, but no saved exception report or client list was supplied | Run a dated provider-to-order-to-grant exception report rather than relying on the earlier chat assurance |
| RE-CQ-001 | Lorna Gilmore · 20 Aug | Reformed | Membership restart first showed raw checkout-fulfilment JSON; four credits then appeared, but the initial £55 charge was not visible | Bug | RRF-018, RRF-019 | Screenshots show the error, missing visible payment and later active membership/next-renewal screen; **reconciliation open** | Compare the arrangement, provider charge, order, credit grant and renewal schedule before collecting or crediting anything else |
| RE-CQ-002 | Lorna Gilmore · 10 Aug | Reformed | Existing eight-class membership appeared cancelled and blocked future booking; staff added credits manually | Bug | RRF-019, RRF-020 | Manual intervention is confirmed and later restart evidence is ambiguous | Treat both Lorna cases as one account history in the membership recovery report and explain the final balance |
| RE-CQ-003 | Lisa Clarke · 11 Aug | Reformed | Password reset still produced an invalid-password result; a temporary password was supplied | Already built — needs confirmation | RRF-024 | Reset/login code exists and local handoff says fixed, but no customer confirmation is recorded; the temporary credential is intentionally omitted here | Test reset and next-login safely, then record confirmation without retaining credentials |
| RE-CQ-004 | Oonagh Campbell · 18 Aug | Reformed | Membership link expired; she said she had replied but received no response and wanted a fresh route | Operations | RRF-019 | No proof of a refreshed link or completed arrangement appears later in the export; **open** | Find the account in the arrangement exception report, issue one owned next action, and record the outcome |
| RE-CQ-005 | Gabrielle McGloin · 26 Aug | Reformed | Told an instructor she had not been charged; the studio did not know whether CURRENT had contacted her | Bug | RRF-018, RRF-019 | No later response or charge/credit evidence appears in the export; **open** | Compare expected renewal, charge, order, credits and communication before contacting her |
| RE-CQ-006 | Tanya McCoy · 16 and 26 Aug | Reformed | Eight credits were added manually; her eight-pass membership later failed to renew, a promised second link did not arrive, and she could not tell membership credits from a separate class pack | Bug | RRF-018, RRF-019, RRF-020 | Screenshot confirms the manual credits, missed renewal, missing follow-up and entitlement-choice confusion; **open** | Reconcile the account as one case, restore the correct membership safely, and provide a clear credit-allocation explanation |
| RE-CQ-007 | Name not supplied · 24 Aug | Reformed | A paused member returned early, but neither the customer nor studio could unpause the membership | Partly built | RRF-022 | Pause scheduling exists; no reverse/unpause action was found; **open** | Identify the account outside this tracker, agree the effective date, and use an audited safe reversal once available |
| RE-CQ-008 | Ruth Hogan · 7 Aug | Reformed | Needed a receipt for a health-insurance claim; automatic receipts for all clients were requested | Partly built | RRF-026 | A receipt and future automation were promised, but no delivery confirmation appears in the export | Confirm whether Ruth received the receipt and test purchase, renewal, refund and staff-resend receipt journeys |
| RE-CQ-009 | At least four unnamed members · 10–17 Aug | Reformed | Members had not been charged or had no credits after promised recovery dates; staff repeatedly added credits manually | Duplicate / supporting evidence | RRF-018, RRF-019 | The batch complaint is explicit, but the affected-account list and final outcomes were never recorded | Build the client-by-client recovery exception report, including manual credits and arrears, before any more bulk action |

### Customer case handling guide

| Case | Why this matters | Where to check | Who acts | Done when |
|---|---|---|---|---|
| RF-CQ-001 | Two customers paid on a route outside CURRENT, so money, appointments and credits have different sources of truth | SumUp → Sales and Appointments for both purchases; CURRENT → each client → Bookings & Commerce and Activity | CURRENT operations with Riverflow confirming the intended checkout route | Both payments and entitlements are reconciled, unwanted appointments are handled, one canonical public route is confirmed and Riverflow knows how future external sales behave |
| RF-CQ-002 | A €330 successful purchase with zero credits is a high-value trust and accounting failure | CURRENT → Fiona → Bookings & Commerce and Activity; payment report; matching provider transaction; credit-grant record | CURRENT engineering/operations, read-only first | The payment/order/grant chain is explained, correct credits exist exactly once, and an automated exception would catch the same failure |
| RF-CQ-003 | Manual credits let Leona book but can hide a delayed grant or unresolved provider failure | CURRENT → Leona → payment, activity and credit history; matching provider transaction | CURRENT operations | The original payment and manual grant are reconciled, no duplicate exists and the underlying failure is assigned or fixed |
| RF-CQ-004 | A duplicate intro payment needs both a money decision and a credit/eligibility decision | CURRENT → Carole → purchase and credit history; both provider payments; refund history; Riverflow intro policy | CURRENT operations plus Riverflow owner decision | Both payments are accounted for, the second purchase is either safely honoured or refunded, and future duplicate intro purchases are prevented clearly |
| RF-CQ-005 | The public promise says a drop-in customer can still buy the intro, while current eligibility treats any prior booking as disqualifying | Riverflow Booking Flow; public checkout; Loraine's purchase/booking history; intro eligibility code/config | Riverflow confirms policy; CURRENT builds/tests it | A previous drop-in does not block the intro when Riverflow allows it, a previous intro still blocks another intro, and messages are clear |
| RF-CQ-006 | Kate's manual credits solve the immediate booking problem but not the reported provider-to-credit failure | CURRENT → Kate → commerce/activity/credits; matching Revolut/provider transaction; grant records | CURRENT operations | Provider payment and grant are reconciled, the correct balance exists once and any provider-specific defect has evidence and an owner |
| RF-CQ-007 | Hidden drop-in wording can lose price-sensitive prospects before they enter the booking journey | Riverflow public pricing/landing pages on phone and desktop; Booking Flow offer visibility | Riverflow content owner with CURRENT QA | Drop-in and intro choices are visible, wording matches the real eligibility rule and the public links are verified |
| RF-CQ-008 | Several unknown affected buyers means the known names may be only a sample | Provider sales export for the reported dates compared with CURRENT payments/orders/credit grants | CURRENT operations | A saved exception report identifies every paid-without-credit case for the period, including a recorded zero-result if none remain |
| RE-CQ-001 | Lorna received credits while the first charge was unclear, creating possible free credits, duplicate collection or later dispute | CURRENT → Lorna → membership, commerce, activity and credit history; arrangement record; Stripe charge and webhook | CURRENT operations | Initial charge, four credits and next renewal form one consistent timeline with no missing or duplicate money/credits |
| RE-CQ-002 | Manual credits and a cancelled-looking plan make Lorna's real membership balance hard to trust | Same Lorna account history, including plan status before and after the restart, manual credits and future bookings | CURRENT operations | One final membership state and balance is documented, future booking works and manual credits are accounted for in the explanation |
| RE-CQ-003 | A failed reset blocks the customer and staff should never need to retain or share passwords | Password-reset request, token expiry/reuse result, password update and next login in a safe test account; then confirm Lisa can access her account | CURRENT product/QA | Lisa confirms access or an equivalent production-like acceptance passes; no temporary credential is retained in the tracker |
| RE-CQ-004 | An expired link plus missed follow-up can leave a willing member uncharged and unable to book | CURRENT → Oonagh → membership-arrangement status and outbound messages; provider payment state | CURRENT operations | Oonagh has one valid completed arrangement or a recorded alternative outcome, and the contact/result is logged |
| RE-CQ-005 | The studio cannot answer whether Gabrielle should have been charged or contacted | CURRENT → Gabrielle → recurring plan, expected renewal, payments, credits and messages; provider charge history | CURRENT operations | Charge/credit/communication state is reconciled and Gabrielle receives one accurate, recorded resolution |
| RE-CQ-006 | Tanya's renewal, manual credits, missing link and separate pack are one combined account dispute, not four isolated symptoms | CURRENT → Tanya → recurring plan, payment links, manual grants, bookings and entitlement allocation; provider charges | CURRENT operations with product support for allocation clarity | Membership is restored or deliberately closed, all credits have a source, the missing communication is resolved and Tanya can understand which balance a booking uses |
| RE-CQ-007 | Without unpause, a returning member can remain blocked or be billed/granted on the wrong dates | Identify the member privately; CURRENT membership pause schedule; provider recurring plan; owner/client pause controls | CURRENT product plus authorised studio operator | The pause is reversed once with correct effective, billing and credit dates, and both client and staff can see the result |
| RE-CQ-008 | A missing receipt affects a real reimbursement claim and shows the general receipt journey may be incomplete | CURRENT → Ruth → last payment and receipt URL; transactional email delivery; staff resend route | CURRENT operations/product | Ruth's receipt delivery is confirmed and purchase, renewal, refund and resend receipt tests pass for both studios |
| RE-CQ-009 | Repeated manual credits across several members can hide arrears, duplicates and inconsistent membership states | Reformed recurring-membership exception report across expected renewals, provider charges, orders, credits, arrangements, messages and manual grants | CURRENT operations with Reformed reviewing the affected list | Every affected member has a named outcome, balances and arrears are explained, and no unresolved account remains hidden in the batch |

## 30-day customer and issue audit — 28 July to 27 August 2026

### What needs attention first

1. **Money and credits:** RRF-018 and RRF-019 are the immediate priority. Before changing data, produce read-only exception reports for successful payments without credits, renewals that did not charge, links that failed or expired, and manual credits already added.
2. **One Riverflow checkout route:** the evidence shows customers could buy through SumUp Appointments outside CURRENT. Decide whether that route is closed, clearly separated, or deliberately integrated; do not let owners assume an external appointment sale automatically creates CURRENT credits.
3. **Explain every balance:** finish RRF-020 so staff can show a customer exactly which membership or pack funded each booking and what a late cancellation, refund, or manual change did.
4. **Release the Reformed fixes properly:** the attached Word update demonstrates local work. It is not proof that the same behaviour is live, so RRF-028 owns a real staging/live acceptance pass.

### Confirmed or resolved during the chat window

These records are kept so resolved reports are not accidentally re-added as open feature work.

| Studio | Report | Evidence status | Follow-up |
|---|---|---|---|
| Reformed | One-off dashboard client-side error on 30 July | Owner confirmed it was sorted after a refresh | Reopen only if it recurs with a reproducible path |
| Riverflow | Client profile could not be edited | Edit UI/API exists and the team supplied a working screenshot on 5 August; no repeat complaint followed | Include in normal regression QA, not a new backlog item |
| Riverflow | Website showed only the intro offer and omitted the €25 drop-in wording | Team said the wording was live on 6 August and the owner accepted the update | Recheck the public page during RRF-017 URL acceptance |
| Riverflow | Missing instructor headshots | Team said the supplied images were uploaded on 6–7 August | Recheck during app/site asset QA |
| Reformed | Creating a free class failed | Team reported a fix on 21 August and the owner replied that it was sorted | Keep as resolved evidence; retain a regression test if available |
| Riverflow | Public site exposed exact class bookings | Configurable code exists; team changed it on 22 August and the owner confirmed the result | RRF-004 remains open only for independent Riverflow/Reformed acceptance |

### Reformed local-demo rollout checklist

The attached `Reformed_Booking_System_Update_for_Tommy.docx` uses “DONE” for local demo work. In this tracker, those items stay **implemented locally / needs acceptance** until verified in the current staging and live journeys.

| # | Requested behaviour | Tracker owner | Current read-only evidence | Remaining acceptance |
|---|---|---|---|---|
| 1 | Cancelled clients remain visible in the class record | RRF-020, RRF-028 | Cancellation records and refund status render in the current class page | Verify both studios, roles, and legacy records |
| 2 | Book more than one place in the first checkout | RRF-025, RRF-028 | Quantity support exists in booking UI and APIs | Test limits, credits, payment, cancellation, and mobile |
| 3 | Cancel one occurrence or all future repeating classes | RRF-023, RRF-028 | Controls exist when classes have a recurring-series identifier | Repair and test imported LegitFit series that lack that identifier |
| 4 | Clearly show refunded versus not refunded | RRF-020, RRF-028 | Current class page displays refund outcome | Verify cash, card, credit, late-cancel, and failed-refund cases |
| 5 | Show who cancelled, when, what was returned, and which package changed | RRF-020, RRF-028 | Much of the cancellation evidence exists | Join it into one screenshot-ready entitlement explanation |
| 6 | Use clear UK/Irish dates and times | RRF-028 | Studio timezone/date helpers exist | Verify DST, mobile, email, app, and export surfaces |
| 7 | Mark first-time and returning attendees, with prior count | RRF-028 | Current class page contains first/prior-class evidence | Accept with real legacy and multi-location histories |
| 8 | Show which clients bought products | RRF-006, RRF-028 | Product reporting includes purchases, holders, credits, and recent purchasers | Check provider-neutral and legacy purchase records |
| 9 | Let staff manage the waitlist | RRF-028 | Waitlist routes and class controls exist | Role, notification, ordering, and capacity acceptance |
| 10 | Offer the next person a place when capacity opens | RRF-028 | Waitlist promotion capability exists | Verify retries, expiry, competing claims, and notifications |
| 11 | Instructors may view the wider schedule without managing other classes | RRF-021 | Teacher API returns the studio schedule and limits management to owned classes | Add the requested default-to-own-classes preference and verify permissions |
| 12 | Password-reset link works | RRF-024 | Reset endpoints and UI exist | Production-like expiry, reuse, and error acceptance |
| 13 | New password works on the next login | RRF-024 | Local handoff says fixed; current login/reset code exists | Complete the end-to-end acceptance matrix |
| 14 | Branded Reformed app is available | RRF-013 | Chat says app work was in progress, not accepted | Finish device, payment, push, privacy, and store evidence |
| 15 | Report product popularity | RRF-006, RRF-028 | Current reports expose product purchases and holders | Confirm the owner-facing definition and ranking period |
| 16 | Add website/social advertising tracking | RRF-027 | CURRENT's own analytics exist; no Meta pixel or Google ad tag integration was found | Design consent-safe, studio-isolated configuration and acceptance |
| 17 | An already-booked client can join the same class waitlist for another place | RRF-025, RRF-028 | Current waitlist route does not reject solely because a booking exists | Test the exact later-add customer journey and edge cases |

### Audit boundaries and confidence rules

- No production database, provider account, studio setting, DNS record, app-store listing, or customer record was changed during this intake.
- A chat reply such as “I will check/fix this” is **not** completion evidence. Owner confirmation, inspected code, and staging/live proof are recorded separately.
- The 18 August Word file was rendered and checked page by page. Its “DONE” labels describe a local demo, not a live release.
- The 6 August voice note was transcribed locally. Its main requirement is captured in RRF-020; no customer identity or health detail was retained.
- A linked external Google Sheet was not opened because it was not included in the export and would require separate permission to access a private external resource. The Word update was reviewed, but it is not assumed to be a complete copy of that sheet.
- Current-code checks prove that a capability exists in this worktree; they do not prove studio configuration, historical data quality, provider delivery, or production deployment.

## Dated working log

| Date | Item | Update | Evidence / remaining work |
|---|---|---|---|
| 2026-08-27 | Tracker | Converted the Riverflow transcript into this shared Riverflow/Reformed backlog | Transcript mapped into RRF-001–017 |
| 2026-08-27 | RRF-004 | Public availability counts made configurable on current `main` | Studio configuration and staging acceptance remain |
| 2026-08-27 | RRF-005 | Added studio-backed class-type/location segment selectors and readable saved labels | Focused regression, lint, and full typecheck passed; staging QA remains |
| 2026-08-27 | RRF-006 | Added initial single/intro/pack/membership purchase-history conditions | Focused regression, lint, and full typecheck passed; entitlement-state and staging QA remain |
| 2026-08-27 | WhatsApp audit | Reviewed both groups and their included media for 28 July–27 August; recorded 17 named or clearly identified customer cases and promoted RRF-018–029 | Chat promises were not counted as completion; live payment/configuration evidence still requires controlled follow-up |
| 2026-08-27 | Reformed handoff audit | Rendered and reviewed all four pages of the attached booking-system Word update, then mapped all 17 items to the tracker | Local “DONE” work is owned by RRF-028 until staging/live acceptance is recorded |
| 2026-08-27 | Customer visibility correction | Added customer names, dates, current state and linked work to the private case register and friendly page | Contact details, credentials, transaction identifiers and health details remain omitted |
| 2026-08-28 | Plain-English guidance | Added why each customer case matters, where to check, who acts, the next safe action and objective closure evidence; added a work-area navigation guide | Friendly page now opens the same explanation when a customer or work item is selected |

## Decision log

| Date | Decision | Reason |
|---|---|---|
| 2026-08-27 | Marketing consent stays explicit and default-off | Pre-ticked consent and marketing disguised as transactional communication are not acceptable rollout assumptions |
| 2026-08-27 | Do not introduce a three-hour booking cutoff for Riverflow now | The call concluded late bookings are valuable while the studio is new; keep monitoring |
| 2026-08-27 | Promotions and voucher limits must be server-enforced | Prevent oversubscription, reuse, and retry/concurrency errors |
| 2026-08-27 | Avoid guessable sequential unique voucher codes | Use a source/batch code with limits or securely generated unique codes |
| 2026-08-27 | Retreats must reuse the canonical booking/payment ledger | Avoid separate client, payment, refund, and reporting truth |
| 2026-08-27 | Build shared product behaviour by default | Riverflow/Reformed differences belong in studio configuration unless requirements genuinely diverge |
| 2026-08-27 | Treat chat promises as unverified until evidence exists | Several issues had a promised fix or date but no confirmation, so promise text cannot safely close work |
| 2026-08-27 | Treat local-demo “DONE” as implemented locally, not released | The attached Reformed document explicitly says the main and production versions were untouched |
| 2026-08-27 | Keep external SumUp Appointments sales distinct from CURRENT checkout records | External appointment purchases cannot be assumed to trigger CURRENT orders or credits without an intentional integration |
| 2026-08-27 | Keep a customer's name in the private case register when it is needed for follow-up | Case IDs alone made the real customer incidents difficult to find; names are useful operationally, while unnecessary sensitive details remain excluded |

## Outcome

Turn the call into a dependable conversion and booking journey for Riverflow, while making every platform change reusable by Reformed and the other studios. Riverflow-specific copy, offers, legal text, domains, provider credentials, and app-store assets remain configuration or operational work rather than hard-coded product behaviour.

## Decisions and guardrails

- Marketing email and SMS consent remains explicit and default-off. Do not pre-tick consent, disguise marketing as transactional mail, or contact opted-out clients with a marketing campaign. A consent-confirmation message needs approved wording and a lawful audience before it is sent.
- No live payment-provider, production database, outbound campaign, DNS, or app-store change is part of an ordinary code pass. Those require their normal staging verification and explicit production authority.
- Promotions must be enforced server-side with atomic redemption limits; UI-only scarcity is not sufficient.
- Conversion audiences must be based on durable purchase/attendance facts, not capitalization-sensitive free text.

## Current platform baseline

The following capabilities already exist in the current codebase, but studio configuration and live QA may still be required:

- Branded marketing automations, campaigns, reusable templates, test sends, saved-segment targeting, campaign exclusions, open/click tracking, and reply/booking stop behaviour.
- Review-request automations linked to completed classes and teachers.
- Studio-scoped promotions with start/end times, maximum redemptions, per-client limits, eligible purchase types, booking-code entry, and `?promo=` deep links.
- Default-off email/SMS consent stored per client, with preference management and unsubscribe handling.
- Forms/waivers with versioned signing evidence.
- Booking confirmation transactional email infrastructure.
- Public availability display is configurable as exact counts, low-availability only, or availability/full only. The current `main` commit adds this control.

Treat each item above as "implemented, needs studio acceptance" until it passes Riverflow and Reformed staging QA.

## Prioritized delivery backlog

### P0 — trust, money, and booking completion

1. **RRF-001 — Riverflow payout reconciliation (operations)**
   - Reconcile dashboard gross receipts, provider settlements, fees/refunds, the stated held balance, and bank payouts in one dated report.
   - Acceptance: every euro is categorized as paid out, pending provider settlement, held, refunded, failed, or an explained reporting-timing difference.

2. **RRF-002 — Payment-provider onboarding and certification (operations)**
   - Confirm Riverflow's intended provider and account ownership, then run sandbox/staging checkout, webhook, refund, saved-card, and recurring-payment certification before any live switch.
   - Reformed stays on its independently certified route; provider credentials and routing must never leak across studios.

3. **RRF-003 — Mobile booking completion clarity (shared product)**
   - Test schedule and guided booking on narrow phones. Selecting a slot must reveal a persistent selected-state summary and an obvious next/confirm action without a hidden below-the-fold dependency.
   - Acceptance: a client cannot reasonably mistake "selected" for "booked"; success state and confirmation email are both observable.

4. **RRF-004 — Public occupancy privacy (shared product, implemented)**
   - Set Riverflow to `availability_only` or `low_only` after owner review; keep owner/teacher exact occupancy unchanged.
   - Acceptance: the public surface does not expose a quiet class's exact attendance, while full/available status remains clear.

### P1 — Riverflow conversion engine

5. **RRF-005 — Reliable segment builder choices (shared product, first implementation slice)**
   - Replace free-text class-type and location values with studio-scoped selectors.
   - Acceptance: owners cannot miss an audience because of spelling or capitalization, and the same UI works for Riverflow and Reformed.

6. **RRF-006 — Durable purchase-state segmentation (shared product, initial purchase-history rules implemented)**
   - Conditions for purchased intro offer, single class, pack, and membership now support "has purchased" / "has not purchased". Exhausted/expired entitlement state remains to be added.
   - Acceptance: Riverflow can express all three audiences without approximating purchases from class names:
     - signed up + zero bookings;
     - single-class buyer + no intro purchase;
     - intro buyer whose intro entitlement is exhausted/expired + no later pack or membership.

7. **RRF-007 — Segment-entry automation trigger (shared product)**
   - Start an automation once when a client newly enters a saved segment, with durable deduplication and re-entry rules.
   - Acceptance: the intro-conversion flow starts at the correct lifecycle moment rather than only when an unrelated booking/signup event happens.

8. **RRF-008 — Riverflow lifecycle automations (studio configuration)**
   - Welcome/directions after signup.
   - No-booking reminder after an agreed delay, stopping immediately on booking.
   - Single-class to intro-offer follow-up.
   - Intro exhausted to pack/membership sequence (highest commercial priority).
   - 30-day win-back and optional birthday benefit.
   - Acceptance: each flow has an owner-approved audience preview, copy, delay, stop conditions, test recipient evidence, and no real send until approved.

9. **RRF-009 — Conversion attribution (shared product)**
   - Report recipients who booked or purchased after a campaign/automation, including conversion count/rate and attributable revenue where defensible.
   - Acceptance: the campaign list and detail view answer "who converted, to what, and how much" without treating opens/clicks as purchases.

### P2 — offers, vouchers, events, and legal setup

10. **RRF-010 — Flash offer and physical voucher rollout (configuration + QA)**
    - Configure short-lived offers with server-enforced limits and direct promo links.
    - Use one code per source/event or batch, not guessable sequential single-use codes, unless unique codes are generated and imported securely.
    - Acceptance: eligible purchase, expiry, total limit, per-client limit, attribution, redemption, release, and refund behaviour pass staging tests.

11. **RRF-011 — Retreat/event deep links (shared product discovery)**
    - Decide whether retreats are special class types in the normal booking flow or need a first-class event entity. Do not create a second booking/payment ledger.
    - Near-term acceptance: a URL opens a prefiltered retreat experience and supports occasional clients without forcing membership.

12. **RRF-012 — Riverflow waiver and terms rollout (studio/legal configuration)**
    - Obtain studio-approved wording, publish a versioned form, require it at the correct journey point, and retain signing evidence.
    - Acceptance: the owner can see signed/missing status and retrieve immutable evidence. Product code must not invent legal wording.

### P3 — launch and growth

13. **RRF-013 — Riverflow and Reformed app readiness**
    - Run each studio's app configuration, assets, payment routing, device, push, privacy, and store-review checklist independently.
    - Send an app-launch campaign only to a lawful audience after download links are live and verified.

14. **RRF-014 — Low-fill social prompts**
    - Keep as a later growth experiment after booking and conversion flows are stable. Require owner-controlled thresholds, approval mode, and no public exact attendance count.

### Cross-cutting QA and configuration

15. **RRF-015 — Marketing and transactional-message reliability**
    - Verify template creation/editing, studio branding, supported variables, contextual class/teacher review links, test sends, booking confirmations, and failure visibility.
    - Acceptance: Riverflow and Reformed each pass a documented staging matrix without sending to real audiences.

16. **RRF-016 — Consent acquisition/reconfirmation**
    - Design a clear opt-in journey and studio-approved wording for clients whose consent state is unknown or off.
    - Acceptance: the audience and lawful basis are approved, the choice is not preselected, preference evidence is stored, and opt-out is immediate.

17. **RRF-017 — Riverflow domain and direct routes**
    - Confirm the canonical Riverflow public, booking, promo, and retreat URLs; support direct routes without duplicating booking logic.
    - Acceptance: verified links open the expected experience on mobile/desktop, and any DNS change follows its controlled rollout.

### Customer-reported reliability work from the WhatsApp audit

18. **RRF-018 — Payment-to-credit integrity**
    - Prove that each successful payment grants the right entitlement exactly once, even across retries, delayed webhooks, link restarts, and provider differences.
    - Acceptance: the known Riverflow and Reformed examples are explained and safely repaired; automated checks detect paid-without-credit and duplicate-grant exceptions.

19. **RRF-019 — Reformed recurring-membership recovery**
    - Reconcile expected renewals against actual provider charges, CURRENT orders, credits, failed/expired links, manual interventions, and arrears.
    - Acceptance: every affected membership has an owner, evidence-backed state, recovery action, and communication record; current recurring revenue can be compared with the agreed historical baseline.

20. **RRF-020 — Explainable entitlement and cancellation ledger**
    - Show which pack or membership funded a booking, why that entitlement was selected, and how attendance, late cancellation, refund, or manual adjustment affected the balance.
    - Acceptance: staff can give a customer a clear screenshot without reconstructing the story from separate pages.

21. **RRF-021 — Instructor schedule preference**
    - Default instructors to their own classes while allowing an owner-approved read-only wider view.
    - Acceptance: the preference persists, the current instructor's classes are immediately visible, and no action on another instructor's class is authorised.

22. **RRF-022 — Reverse a scheduled membership pause**
    - Let a client or authorised owner cancel an upcoming pause with a clearly stated effective date.
    - Acceptance: billing and credit dates remain correct, the action is audited, and retrying cannot create duplicate changes.

23. **RRF-023 — Imported recurring classes and schedule continuity**
    - Repair legacy series identity so one/future cancellation controls work, and diagnose missing future timetable dates.
    - Acceptance: imported and native series behave consistently and an automated check flags unexpected schedule gaps.

24. **RRF-024 — Password recovery acceptance**
    - Verify reset requests, link expiry/reuse, password update, and next login across web/mobile routes.
    - Acceptance: valid resets work once, invalid states show a helpful message, and no staff member needs to retain a customer's password.

25. **RRF-025 — Additional-place booking and waitlist**
    - Support a client who returns after an existing booking to add another place or waitlist for it.
    - Acceptance: capacity, price/credits, ownership of each place, partial cancellation, waitlist promotion, and notifications are correct.

26. **RRF-026 — Automatic receipts and payment proof**
    - Give customers a receipt after eligible payments and let staff retrieve/resend it, without coupling the experience to one provider.
    - Acceptance: purchase, renewal, refund, and no-payment journeys have the correct communication and audit evidence.

27. **RRF-027 — Meta and Google advertising measurement**
    - Add studio-scoped, consent-aware identifiers and events only after the event model and domains are agreed.
    - Acceptance: test events reach the correct studio account, consent choices are honoured, and no identifier leaks between studios.

28. **RRF-028 — Reformed local-demo release acceptance**
    - Work through the 17-row checklist above against the current branch, staging, and then production.
    - Acceptance: every row has pass/fail evidence, unresolved gaps return to their owning `RRF-###` item, and production rollout/rollback is recorded.

29. **RRF-029 — Intro eligibility after a drop-in**
    - Let a studio choose whether a client may buy its intro after a previous single/drop-in purchase, while still preventing a second intro purchase and handling duplicate payment safely.
    - Acceptance: Riverflow's agreed rule works for no-history, prior drop-in, prior intro, cancelled booking, duplicate checkout and legacy records, with a clear customer message for every ineligible case.

## Recommended execution order

1. Start with read-only exception reports for RRF-018 and RRF-019. Reconcile payments, renewals, credits, failed/expired links, and manual credits before repairing any record.
2. Resolve RRF-002's external SumUp Appointments ambiguity and complete RRF-001's Riverflow payout reconciliation using dated provider/bank evidence.
3. Stage and accept RRF-020, RRF-024 and RRF-029 so staff can explain balances, customers can recover access, and Riverflow's intro-after-drop-in promise is true in checkout.
4. Run the RRF-028 checklist; close the exact gaps in RRF-021, RRF-022, RRF-023, and RRF-025 without treating the local handoff as production proof.
5. Complete RRF-015 campaign-delivery/open/click acceptance and RRF-026 receipt acceptance for both studios.
6. Resume the conversion roadmap: accept RRF-005/RRF-004/RRF-003, finish RRF-006/RRF-007, then configure RRF-008 and define RRF-009.
7. Configure and test RRF-010 promotions/vouchers; decide RRF-011/RRF-017 routing; publish RRF-012 only after approved legal wording; schedule RRF-013/RRF-027 through their controlled release checklists.

## Definition of done for any Riverflow/Reformed rollout

- Studio isolation and role authorization verified.
- Desktop and narrow-mobile journeys checked.
- Audience preview and consent filters checked before any communication.
- Transactional and marketing messages are clearly separated.
- No duplicate automation sends or promotion redemptions under retry/concurrency.
- Relevant focused tests, typecheck, and staging smoke pass.
- Owner-facing configuration and rollback/pause path documented.
- Production mutation or external send occurs only with explicit approval.
