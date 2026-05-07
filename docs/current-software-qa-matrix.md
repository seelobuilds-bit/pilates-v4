# Current Software QA Matrix

Date: 2026-05-07
Branch: codex/platform-launch-readiness

Status meanings:

- PASS: Tested in this branch and working locally.
- PARTIAL: Some automated/local coverage passed, but not true end-to-end.
- BLOCKED: Needs credentials, external provider setup, deployed URL, real device, or human account action.
- TODO: Still needs implementation or deliberate future work.

## Platform Gates And Build Health

| Area | Status | What Was / Will Be Tested | Notes |
| --- | --- | --- | --- |
| Prisma schema | PASS | `pnpm exec prisma validate` | Also multi-Stripe SQL has been applied locally. |
| Web TypeScript | PASS | `pnpm typecheck` | Passing after latest fixes. |
| Web production build | PASS | `pnpm build` | Passing locally. |
| Web lint | PARTIAL | `pnpm lint` | 0 errors, warnings remain for unused imports/vars. |
| Git diff whitespace | PASS | `git diff --check` | Passing. |
| React Native typecheck | PASS | `pnpm --dir mobile typecheck` | Passing. |
| React Native lint | PASS | `pnpm --dir mobile lint` | Passing. |
| Swift package build | PASS | `swift build` | Passing. |
| iOS app simulator build | PASS | `xcodebuild ... CurrentNativeApp ... iphonesimulator` | Passing after Xcode fix. |
| Swift tests | BLOCKED | `swift test` | No Swift test target exists yet. |

Latest local QA commands that passed:

- `pnpm exec prisma validate`
- `pnpm typecheck`
- `pnpm --dir mobile typecheck`
- `pnpm lint` with warnings only
- `pnpm --dir mobile lint`
- `pnpm build`
- `pnpm test:authz`
- `pnpm test:smoke`
- `pnpm test:smoke:owner` with authenticated owner cookie
- `pnpm test:smoke:studio-content` with authenticated owner cookie
- `pnpm test:booking` for `joy-pilates-demo` and `new-york-pilates-demo`
- `pnpm test:multi-stripe-routing`
- `pnpm test:feature-gates`
- `pnpm test:smoke:mobile`
- `pnpm test:smoke:mobile:routing`
- `pnpm test:smoke:mobile:auth-routing`
- `pnpm test:smoke:reporting`
- Authenticated `scripts/tests/reporting-regression-smoke.mjs`
- `scripts/tests/automation-review-logic.ts`
- `scripts/tests/waitlist-links-logic.ts`
- `scripts/tests/schedule-alerts-logic.ts`
- Headless desktop/mobile route render smoke across public, owner, and teacher pages
- Ad hoc forms lifecycle QA: create template, request, open, sign, evidence hash, immutable snapshot, delete template while signed request remains available
- `swift build`
- `xcodebuild -project ../CurrentNativeApp.xcodeproj -scheme CurrentNativeApp -configuration Debug -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' build`

## HQ / Admin

| Feature | Status | QA Scope | Notes |
| --- | --- | --- | --- |
| HQ dashboard | PARTIAL | Build/typecheck/API presence | Needs full browser role QA as HQ user. |
| HQ studios list/detail | PARTIAL | Routes build | Needs manual create/update/onboarding QA. |
| HQ global feature toggles | PARTIAL | Code/build checks | Needs browser QA: disable feature globally and verify studio/teacher/client disappear. |
| HQ studio-specific feature toggles | PARTIAL | Code/build checks | Needs browser QA per studio. |
| HQ onboarding manifest | PASS | Manifest export + `pnpm onboarding:apps --dry-run` | Dry-run passed for current demo. |
| HQ multi-Stripe account setup API | PARTIAL | Route/build/routing logic | Needs browser/API QA creating two connected accounts. |
| HQ sales/leads/demo requests | PARTIAL | Routes build | Needs live form submission QA and sales inbox check. |

## Authentication / Access

| Feature | Status | QA Scope | Notes |
| --- | --- | --- | --- |
| Owner login | PASS | Mobile API smoke owner login + authenticated route smoke | Web rendered owner pages passed via session cookie. |
| Teacher login | PASS | Mobile API smoke teacher login + authenticated route smoke | Web rendered teacher pages passed via session cookie. |
| Client login | PASS | Booking browser login + mobile client smoke | Client booking login worked locally. |
| Feature-gated direct routes | PASS/PARTIAL | `pnpm test:feature-gates` | Automated matrix passed; still worth spot-checking UI hiding manually. |
| Demo account isolation | PARTIAL | Build/code present | Needs regression QA for previous “demo account takeover” issue. |

## Booking / Payments / Stripe

| Feature | Status | QA Scope | Notes |
| --- | --- | --- | --- |
| Public booking UI | PASS/PARTIAL | Browser render smoke + booking API E2E | Full no-credit card UI checked via API E2E rather than manual Stripe Elements browser card form. |
| Booking PaymentIntent creation | PASS | Real API call on Joy connected account | Connected account matched. |
| Stripe test card confirmation | PASS | Stripe API confirmed PaymentIntent | Used test mode. |
| Stripe success webhook | PASS | Signed local webhook to `/api/webhooks/stripe` | Payment updated to `SUCCEEDED`. |
| Confirm-payment booking creation | PASS | Real API call after payment success | Booking became `CONFIRMED`. |
| Stripe refund webhook | PASS | Real refund + signed webhook | Payment became `REFUNDED`; booking became `CANCELLED`. |
| Multi-Stripe routing helper | PASS | `pnpm test:multi-stripe-routing` | Pure routing coverage passed. |
| Multi-location multi-account live QA | BLOCKED | Need test studio with two connected accounts/locations | Not yet manually verified. |
| Staging/prod webhooks | BLOCKED | Need public deployed endpoints and Stripe dashboard secrets | Local webhook passed. |
| Native Tap to Pay | TODO | Needs Stripe Terminal/Tap to Pay SDK | Current implementation is not true native Tap to Pay. |

## Schedule / Classes

| Feature | Status | QA Scope | Notes |
| --- | --- | --- | --- |
| Studio schedule | PARTIAL | Desktop/mobile route render + API tests | Needs browser create/edit/cancel/check-in QA. |
| Teacher schedule | PARTIAL | Desktop/mobile route render + API tests | Date selector and note alert need manual QA. |
| Class types | PARTIAL | Routes build | Needs browser create/edit/pill styling/currency QA. |
| Waitlist | PARTIAL | Logic test planned/current | Needs browser/mobile join/claim/cancel QA. |
| Generic note alert | PARTIAL | Schedule alert logic test planned/current | Needs UI QA. |

## Clients / Profiles

| Feature | Status | QA Scope | Notes |
| --- | --- | --- | --- |
| Client list/profile | PARTIAL | Desktop/mobile client list render + API tests | Needs deeper profile create/edit/comms QA. |
| Structured client notes | PARTIAL | Components/routes exist | Needs create/edit/author/timestamp QA. |
| Bookings and commerce tabs | PARTIAL | UI exists | Needs manual layout QA for show more and no duplicate content. |
| Client communications tab | TODO/PARTIAL | Some messaging routes exist | Needs true chat-thread send/reply from profile. |
| Client subscriptions/rebilling | PARTIAL | Routes/data exist | Needs profile QA and Stripe subscription QA. |

## Marketing / Automations / Segments

| Feature | Status | QA Scope | Notes |
| --- | --- | --- | --- |
| Campaigns | PARTIAL | Routes build | Needs create/edit/send QA. |
| Segments | PARTIAL | Routes/UI exist | Needs multi-segment selection and preview QA. |
| Automations | PARTIAL | Logic tests planned/current | Needs trigger/send/stop-condition QA. |
| Form/waiver automation attachment | PARTIAL | Routes exist | Needs full automation send/sign QA. |
| Review automation after X classes | TODO | Not complete | Future work. |
| Klaviyo-style editor | TODO | Not complete | Future work. |

## Forms / Waivers

| Feature | Status | QA Scope | Notes |
| --- | --- | --- | --- |
| Template creation | PASS/PARTIAL | API lifecycle QA | Browser modal typing still should be manually checked. |
| Template edit/delete | PASS | API lifecycle QA | Sent/signed request snapshot stayed immutable after template edit/delete. |
| Send form request | PASS/PARTIAL | Manual delivery-channel request QA | Live Resend delivery still needs staging/prod inbox verification. |
| Public signing page | PASS/PARTIAL | Public API sign lifecycle QA | Visual browser QA still useful. |
| Signed evidence | PASS/PARTIAL | Evidence hash generated on signed request | Legal evidence export/PDF still future work. |
| Signed PDF artifact | TODO | Not complete | Future work. |
| Resend signed copy | PARTIAL | Route exists | Needs email delivery QA. |

## Store / Commerce

| Feature | Status | QA Scope | Notes |
| --- | --- | --- | --- |
| Store dashboard | PARTIAL | Desktop/mobile route render + API build checks | Needs create/edit/purchase QA. |
| Studio-created products | PARTIAL | Routes/components exist | Needs create/edit/publish/purchase QA. |
| Client profile product purchase | PARTIAL | Components/routes exist | Needs card-on-file and in-store payment QA. |
| Public store | PARTIAL | Routes build | Needs checkout/payment QA if launch-critical. |
| Store currency handling | PARTIAL/PASS | Type/build and previous route checks | Needs manual currency audit. |
| Product inventory editing | TODO | Not complete | Future work. |
| Booking add-ons | TODO | Not complete | Future work. |

## Reporting / Analytics / Leaderboards

| Feature | Status | QA Scope | Notes |
| --- | --- | --- | --- |
| Studio reports | PASS/PARTIAL | Full reporting logic suite + authenticated regression | Fixed booking status total mismatch; UI drilldowns still need redesign. |
| Mobile reports | PASS/PARTIAL | Mobile smoke owner/teacher/client reports passed | Accuracy still needs dataset checks. |
| Reporting currency filter | PARTIAL | Code exists | Needs multi-currency studio QA. |
| Report drilldowns | TODO/PARTIAL | Existing UI not final | User already flagged visual quality. |
| Leaderboards | PARTIAL | Tests planned/current | Banner visual QA remains. |
| Website analytics/Clarity | PARTIAL | Routes/build | Need deployed heatmap verification. |

## Class Flows / Training / Growth Academy

| Feature | Status | QA Scope | Notes |
| --- | --- | --- | --- |
| Studio class flows | PARTIAL | Desktop/mobile route render + API shape smoke | Needs browser category/content QA. |
| Teacher class flow contribution | PARTIAL | Desktop/mobile route render + API shape smoke | Needs owner toggle off/on QA. |
| Training requests | PARTIAL | Routes/components exist | Needs request/schedule QA. |
| Growth Academy live event registration | PARTIAL | Routes exist | Needs browser QA. |
| Private Ask Current | TODO/PARTIAL | Needs product completion | Future work. |
| Social inspiration integration | BLOCKED/TODO | Separate branch | Do not merge until ready. |

## Inbox / Communications

| Feature | Status | QA Scope | Notes |
| --- | --- | --- | --- |
| Studio inbox | PARTIAL | Owner route render + mobile inbox API | Needs send/receive/browser QA. |
| Teacher inbox | PARTIAL | Teacher route render + mobile inbox API | Needs disabled setting and send preset QA. |
| Client inbox/mobile inbox | PARTIAL | Mobile smoke passed inbox endpoints | Needs real message delivery/reply QA. |
| Email replies | BLOCKED/PARTIAL | Needs provider/inbound webhook QA | Need verify reply routing to studio inbox. |
| SMS/voice | BLOCKED/PARTIAL | Twilio env/provider needed | Needs live provider QA. |

## Native Mobile Apps

| Feature | Status | QA Scope | Notes |
| --- | --- | --- | --- |
| React Native app compile quality | PASS | typecheck/lint | Passed. |
| React Native API compatibility | PASS/PARTIAL | Mobile smoke owner/teacher/client | Good API coverage, not device UI. |
| Swift app compile quality | PASS | simulator build | Passed. |
| Real iOS device QA | BLOCKED | Needs device/TestFlight | Not done. |
| Real Android device QA | BLOCKED | Needs Android build/device | Not done. |
| Push notifications | BLOCKED | Needs device/provider credentials | Not done. |
| App store submission | BLOCKED/TODO | Needs signing/App Store Connect/Play Console | Future release work. |
