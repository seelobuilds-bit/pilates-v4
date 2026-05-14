# Platform Completion Prompt-To-Artifact Checklist

Date: 2026-05-14
Branch: `codex/platform-completion-integration`
PR: https://github.com/seelobuilds-bit/pilates-v4/pull/185

This is the granular closeout map for the active platform-completion goal. It maps the original prompt requirements to concrete evidence, current state, and the exact meaning of "done".

This is not a production sign-off. The goal remains not complete until every row is either verified at the required level or deliberately accepted as blocked with the missing human, credential, provider, device, or account action.

Status values:

- PASS: implemented and covered by local, CI, staging, or documented evidence at the stated level.
- PARTIAL: implementation or automated coverage exists, but the prompt's full end-to-end standard is not met.
- BLOCKED: needs credentials, devices, provider dashboards, accounts, production approval, or human action.
- FUTURE: useful, but intentionally outside the current goal after explicit product decision.

## Resume Protocol / No-Loop Rules

Use this section when manually resuming the active platform-completion goal. The purpose is to move only toward real launch-readiness gates, not to create more meta-work.

1. Continue the goal only on real launch-readiness gates: staging merge readiness, staging SQL/RLS verification, authenticated staging QA, provider QA, real-device QA, dual-location GBP/EUR Stripe certification, or production readiness after explicit approval.
2. Do not keep creating extra docs, checklists, audit maps, or evidence files unless a real gate changes state.
3. Do not repeat checks unless code, config, SQL, branch head, provider setup, credentials, or target environment changed.
4. Do not push documentation-only commits unless they record a real completed gate or correct materially wrong launch-readiness evidence.
5. Do not trigger GitHub Actions unnecessarily. In particular, avoid pushing doc-only churn while the goal is blocked by external inputs.
6. If a step requires user approval, credentials, provider setup, Stripe accounts, staging accounts, real devices, production approval, or manual QA, record that blocker clearly, skip that item for now, and continue to the next unblocked real goal item.
7. Do not stop at the first blocker. Continue until every unblocked real launch-readiness item has either been completed or verified as already complete.
8. If PR #185 is ready for manual preview or staging merge approval, record that approval as a blocker, continue any other unblocked preparation work, and include it in the consolidated blocker report.
9. If all Codex-owned work is done and only provider/manual work remains, report the goal as blocked by external inputs instead of continuing to loop.
10. The goal is only complete when every checklist row is PASS, or explicitly accepted as BLOCKED/FUTURE by the user.
11. Production and `main` work are forbidden until explicitly approved.

## Priority Order On Resume

1. Wait for PR #185 checks to be green, then confirm latest status, head commit, mergeability, and checks.
2. Confirm PR #185 preview/manual review status.
3. If the user approves preview and staging merge, merge PR #185 into `staging` only.
4. After merge, rerun staging SQL/RLS verification.
5. Run staging-safe validation.
6. Run authenticated staging QA if credentials are available.
7. Run dual-location GBP/EUR Stripe QA if two connected test accounts and webhook credentials are available.
8. Run Resend/Twilio/provider QA only if credentials are available.
9. Run mobile/device QA only if devices, EAS access, or TestFlight/private distribution access is available.
10. For unavailable credentials, provider setup, Stripe/test accounts, staging accounts, devices, manual QA, or approvals, record the blocker, skip that item, and continue through the remaining unblocked real goal work.
11. When no unblocked work remains, give one consolidated blocker report instead of looping on extra docs, checklists, audit files, repeated checks, or tiny polish tasks.

## Blocker Handoff Format

When all unblocked work is complete, report blockers grouped by:

- Approval needed
- Credentials needed
- Provider setup needed
- Stripe/test accounts needed
- Device/manual QA needed
- Production approval needed

For each blocker, report only:

- What is blocked
- Why it is blocked
- What exact credential, account, device, or approval is needed
- What command or check will run once available
- Whether the goal should remain paused
- Whether anything is safe to merge now
- Whether production remains untouched

## Access / Blocker / Approval Matrix

Use this matrix as the canonical continuation map. When a row is blocked by approval, credentials, provider setup, test data, devices, or production access, record that row as blocked, skip it, and continue to the next unblocked real staging item. Do not stop at the first blocker.

### Approval-Only Blockers

| Item | Available / Missing / Unknown / Approval needed | Where it is configured or where to check it | What it is needed for | What test/action it unlocks | Whether it blocks PR #185 merge to staging | Whether it blocks current staging QA | Whether it blocks dual GBP/EUR certification | Whether it blocks production only | Exact action needed from Charlie |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Charlie's explicit approval to merge PR #185 into staging | Approval needed | GitHub PR #185 and this thread | Human release gate for staging integration | Merge PR #185 into `staging` only | Yes | No, unless staging QA is required only after merge | No | No | Say explicitly: "Approve merging PR #185 into staging." |
| Approval to run Stripe test-mode payments | Approval needed | This thread and Stripe staging/test dashboard | Payment/refund/subscription certification without live money | Execute Stripe test-mode booking, store, refund, subscription, and manual charge tests | No | Yes for payment paths | Yes | No | Approve Stripe test-mode payments and confirm test mode only. |
| Explicit confirmation that no live payments will be run | Approval needed | This thread | Payment safety guard | Proceed with only Stripe test-mode QA | No | Yes for payment paths | Yes | No | Confirm no live payments may be run during staging QA. |
| Approval to send test emails only | Approval needed | This thread and Resend staging/test domain | Email delivery and inbound QA safety guard | Run test form, marketing, booking, and notification email sends | No | Yes for email paths | No | No | Approve test-only email sends and no real customer sends. |
| Explicit confirmation that no real marketing blasts will be sent | Approval needed | This thread and marketing campaign UI | Marketing safety guard | Test single-recipient/send-to-test-inbox marketing only | No | Yes for marketing delivery | No | No | Confirm no real marketing blasts may be sent. |
| Approval to send test SMS only | Approval needed | This thread and Twilio staging/test number | SMS delivery and STOP/reply QA safety guard | Run test SMS, inbound reply, and STOP tests | No | Yes for SMS paths | No | No | Approve test-only SMS sends. |
| Approval to skip social provider QA if not launch-critical | Approval needed | This thread and launch scope decision | Scope decision for Instagram/TikTok blockers | Mark social provider QA blocked or future without stopping current staging QA | No | No if accepted as skipped/future | No | No | Decide whether Instagram/TikTok QA is launch-critical. |
| Approval to run staging automation tests | Approval needed | This thread, Vercel cron, external scheduler/QStash if used | Prevent unintended scheduled sends/jobs | Run staging automation/cron tests safely | No | Yes for automation paths | No | No | Approve staging automation test runs and any test-send limits. |
| Approval to build/test mobile preview builds | Approval needed | This thread, Expo/EAS, TestFlight/private release setup | Mobile QA execution gate | Build and install EAS preview builds or Swift private/TestFlight builds | No | Yes for mobile paths | Partial | No | Approve mobile preview build/test execution. |
| Approval to skip Swift physical/TestFlight QA if not launch-critical | Approval needed | This thread and launch scope decision | Scope decision for Swift native blockers | Mark Swift physical/TestFlight QA blocked or future | No | No if accepted as skipped/future | No | No | Decide whether Swift physical/TestFlight QA is launch-critical. |
| Approval on whether migration automation is part of this current goal or should be a future goal | Approval needed | This thread and migration launch scope | Scope boundary for competitor import work | Mark migration automation as current staging QA or future-goal item | No | Only if made current goal | No | No | Decide current-goal vs future-goal for migration automation. |
| Explicit production approval | Approval needed | This thread and production rollout plan | Any production access or change | Production SQL/RLS, env verification, deploy, smoke, monitoring | No | No | No | Yes | Explicitly approve production work when ready. |
| Production SQL/RLS application approval | Approval needed | This thread, production DB URL, SQL rollout checklist | Applying SQL to production | Run approved production SQL/RLS rollout and verifier | No | No | No | Yes | Approve production SQL/RLS application. |
| Production deploy approval | Approval needed | This thread, Vercel production deploy controls | Shipping code to production | Run production deploy | No | No | No | Yes | Approve production deploy. |
| Production smoke approval | Approval needed | This thread and production smoke plan | Production verification | Run production smoke tests | No | No | No | Yes | Approve production smoke tests. |
| 24-hour monitoring approval | Approval needed | This thread, logs/alerts/monitoring | Post-production observation | Start 24-hour monitoring window | No | No | No | Yes | Approve monitoring window and alert destination. |
| Approval to merge PR #184/main later | Approval needed | GitHub PR #184, `main`, production release plan | Main/production promotion after staging | Merge `staging` toward `main` later | No | No | No | Yes | Explicitly approve PR #184/main work later. |

### Credential / Account Blockers

| Item | Available / Missing / Unknown / Approval needed | Where it is configured or where to check it | What it is needed for | What test/action it unlocks | Whether it blocks PR #185 merge to staging | Whether it blocks current staging QA | Whether it blocks dual GBP/EUR certification | Whether it blocks production only | Exact action needed from Charlie |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Staging HQ login | Missing | Staging auth/HQ user records, secure credential store | HQ feature toggles, studio setup, account status | Authenticated HQ staging QA | No | Yes | Partial | No | Provide HQ staging login/cookie or create a test HQ user. |
| Staging owner login | Missing | Staging auth owner user, secure credential store | Owner dashboard, reports, store, marketing, forms, Stripe settings | Authenticated owner browser/API QA | No | Yes | Yes | No | Provide owner staging login/cookie. |
| Staging teacher login | Missing | Staging auth teacher user, secure credential store | Teacher schedule, class flow, inbox, reports, notes | Authenticated teacher staging QA | No | Yes | No | No | Provide teacher staging login/cookie. |
| Staging client login | Missing | Staging auth client user, secure credential store | Booking, profile, forms, store, inbox, payments | Authenticated client staging QA | No | Yes | Yes | No | Provide client staging login/cookie. |
| Demo studio/test user login | Missing | Demo studio auth records and demo tenant config | Demo isolation and demo feature visibility QA | Authenticated demo role sweep | No | Yes | No | No | Provide demo studio test credentials/cookies. |
| Public booking test user | Missing | Staging test client or public signup path | Public booking, checkout, waitlist, forms | End-to-end public booking QA | No | Yes | Yes | No | Provide or create a disposable public booking test user. |
| Mobile auth/test token or credentials | Missing | Mobile smoke env vars, staging auth, secure credential store | React Native role QA and mobile API smoke | Owner/teacher/client mobile staging QA | No | Yes | Partial | No | Provide mobile owner/teacher/client credentials or tokens. |
| Embed test access | Missing | Staging embed route, demo/current tenant, optional embed auth/test data | Booking/vault embed QA | Public and embedded booking/vault checks | No | Yes | Partial | No | Provide target tenant/subdomain and any embed access requirements. |
| Owner report access | Missing | Owner staging login and report permissions | Owner report browser QA | Report dashboard/drilldown/currency checks | No | Yes | Yes | No | Provide owner account with report access. |
| Teacher report access | Missing | Teacher staging login and teacher report feature flag | Teacher report visibility and gating | Teacher report QA | No | Yes | No | No | Provide teacher account with report access or confirm feature disabled. |
| Mobile report access | Missing | Mobile credentials/tokens and report-enabled tenant | Mobile owner/teacher report checks | Mobile reporting QA | No | Yes | Partial | No | Provide mobile report-capable credentials. |
| Expo/EAS access | Missing | Expo/EAS project/team | React Native preview builds | EAS build/install QA | No | Yes for mobile QA | Partial | No | Provide Expo/EAS access or build artifacts. |
| EAS project configured | Missing/Unknown | Expo/EAS project settings | Mobile preview build readiness | EAS build and device install QA | No | Yes for mobile QA | Partial | No | Confirm/configure the EAS project. |
| Apple developer access | Missing | Apple Developer team/App Store Connect | Swift signing/private release/TestFlight | Signed iOS/private release QA | No | Only if Swift launch-critical | No | No | Provide Apple developer access or signed build. |
| Signing/team access | Missing | Xcode project signing settings, Apple Developer team | Native iOS device/TestFlight build | Archive/sign/install QA | No | Only if Swift launch-critical | No | No | Provide signing team access or signed build. |
| TestFlight/private release access | Missing | App Store Connect/TestFlight or private distribution | Swift iOS beta QA | TestFlight/private install QA | No | Only if Swift launch-critical | No | No | Provide TestFlight/private release access. |
| Production DB URL/access | Missing/Approval needed | Production secret store and SQL rollout env | Production SQL/RLS verification | Production verifier/apply steps | No | No | No | Yes | Provide only after production approval. |
| Production DB URL/access is needed later only | Available | Production remains out of current staging scope | Keep current work staging-only | Prevents production access during staging QA | No | No | No | Yes | Do not provide/use until production phase is approved. |

### Provider Setup Blockers

| Item | Available / Missing / Unknown / Approval needed | Where it is configured or where to check it | What it is needed for | What test/action it unlocks | Whether it blocks PR #185 merge to staging | Whether it blocks current staging QA | Whether it blocks dual GBP/EUR certification | Whether it blocks production only | Exact action needed from Charlie |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| NI/GBP Stripe connected test account | Missing | Stripe Connect test dashboard and app payment settings | GBP location payment routing | NI booking/store/refund/subscription tests | No | Yes for payment QA | Yes | No | Create/provide GBP connected test account. |
| Ireland/EUR Stripe connected test account | Missing | Stripe Connect test dashboard and app payment settings | EUR location payment routing | Ireland booking/store/refund/subscription tests | No | Yes for payment QA | Yes | No | Create/provide EUR connected test account. |
| Both accounts charges-enabled in test mode | Unknown | Stripe connected account capability/status pages | Test payments on both accounts | PaymentIntent/Checkout Session confirmation | No | Yes for payment QA | Yes | No | Confirm both connected accounts are charges-enabled in test mode. |
| Stripe staging webhook endpoint | Missing/Unknown | Stripe dashboard webhook endpoint for staging deployment | Deployed webhook reconciliation | Payment success/failure/refund/subscription/store checkout event QA | No | Yes for payment QA | Yes | No | Configure/provide staging Stripe webhook endpoint. |
| Stripe staging webhook signing secret | Missing | Stripe dashboard webhook signing secret in staging env | Signed webhook verification | Deployed webhook QA | No | Yes for payment QA | Yes | No | Provide/configure staging webhook signing secret. |
| Webhook events configured for payment success/failure/refund/subscription/store checkout | Missing/Unknown | Stripe dashboard webhook event selection | Full payment reconciliation | Webhook success/failure/refund/subscription/store QA | No | Yes for payment QA | Yes | No | Configure required Stripe webhook event set. |
| Location-to-Stripe-account assignment | Missing/Unknown | Studio/HQ payment settings and DB records | Correct account routing by location | NI/GBP and Ireland/EUR payment routing tests | No | Yes for payment QA | Yes | No | Assign each test location to its intended Stripe test account. |
| Account default/fallback configuration | Missing/Unknown | Studio/HQ payment settings and DB records | Prevent wrong-account fallback | Default/fallback routing and ambiguity checks | No | Yes for payment QA | Yes | No | Configure/confirm the default/fallback account behavior. |
| Test card/payment method availability | Available/Unknown | Stripe test card docs and staging Stripe mode | Test-mode payments | Booking/store/subscription/manual charge tests | No | Yes for payment QA | Yes | No | Confirm allowed test card/payment methods. |
| Ability to inspect Stripe dashboard for connected-account customer/payment/refund records | Missing | Stripe dashboard access | Verify account-scoped customer/payment/refund records | Dual-account evidence capture | No | Yes for payment QA | Yes | No | Provide Stripe dashboard read access or screenshots/exports. |
| Supabase private evidence storage bucket | Missing/Unknown | Supabase storage buckets and staging env | Legal evidence PDF artifact storage | Form signing/storage/resend evidence QA | No | Yes for forms evidence QA | No | No | Confirm/create private evidence bucket. |
| Supabase storage env vars configured for staging | Missing/Unknown | Staging env vars and Supabase project settings | Durable form artifact upload | Live signed-PDF storage verification | No | Yes for forms evidence QA | No | No | Configure staging storage env vars. |
| Resend staging/test domain | Missing/Unknown | Resend dashboard and staging env | Email delivery | Form, booking, marketing, notification email QA | No | Yes for email paths | No | No | Provide/configure Resend staging/test domain. |
| Resend verified sender/domain status | Missing/Unknown | Resend domain verification dashboard | Correct sender routing | Sender-domain and delivery checks | No | Yes for email paths | No | No | Verify sender/domain or confirm notify-domain fallback. |
| Resend inbound routing | Missing/Unknown | Resend inbound route config/webhook | Email replies into inbox/automation stop | Inbound email reply QA | No | Yes for inbox/automation email paths | No | No | Configure/provide inbound routing. |
| Twilio staging/test number | Missing/Unknown | Twilio console and staging env | SMS send/reply/STOP | SMS delivery and inbound reply QA | No | Yes for SMS paths | No | No | Provide/configure Twilio staging/test number. |
| Twilio credentials for staging | Missing | Staging env and Twilio console | SMS provider access | Test SMS sends and inbound webhook checks | No | Yes for SMS paths | No | No | Configure staging Twilio credentials. |
| Twilio inbound webhook configured | Missing/Unknown | Twilio console webhook URL | STOP/reply handling | Inbound SMS and automation-stop QA | No | Yes for SMS paths | No | No | Configure Twilio inbound webhook to staging. |
| Instagram staging/test credentials | Missing | Instagram/Meta app dashboard and staging env | Instagram OAuth/social flows | Instagram OAuth/webhook/auto-DM QA | No | Only if launch-critical | No | No | Provide Instagram staging/test app credentials. |
| Instagram OAuth redirect configured | Missing/Unknown | Meta app OAuth redirect settings | OAuth callback correctness | Instagram OAuth QA | No | Only if launch-critical | No | No | Configure staging redirect URI. |
| Instagram webhook configured | Missing/Unknown | Meta app webhook settings | Provider event handling | Instagram webhook QA | No | Only if launch-critical | No | No | Configure staging Instagram webhook. |
| TikTok staging/test credentials | Missing | TikTok developer app and staging env | TikTok OAuth/social flows | TikTok OAuth/webhook QA | No | Only if launch-critical | No | No | Provide TikTok staging/test credentials. |
| TikTok OAuth/webhook setup | Missing/Unknown | TikTok developer dashboard | TikTok callbacks/events | TikTok provider QA | No | Only if launch-critical | No | No | Configure TikTok staging OAuth/webhook. |
| Vercel cron/staging scheduler configured | Unknown | `vercel.json`, Vercel dashboard, staging scheduler settings | Scheduled automation/review jobs | Cron/scheduler staging QA | No | Yes for automation cron QA | No | No | Confirm staging scheduler setup. |
| External scheduler/QStash if needed | Unknown | QStash/external scheduler dashboard and env | Routes not covered by Vercel cron | External automation job QA | No | Yes for automation cron QA | No | No | Confirm whether external scheduler is used and provide access/config. |
| Automation cron env vars | Missing/Unknown | Staging env vars and cron inventory | Safe cron execution | Staging cron tests | No | Yes for automation cron QA | No | No | Configure/provide cron env vars. |
| Ability to verify scheduled jobs | Missing/Unknown | Vercel/external scheduler logs | Evidence that jobs actually run | Scheduled job verification | No | Yes for automation cron QA | No | No | Provide scheduler log access or exported run evidence. |
| Push notification credentials | Missing/Unknown | Expo/EAS, APNs/FCM, staging env | Device push registration/delivery | Push token/tap-route QA | No | Yes for mobile push QA | No | No | Provide/configure push credentials. |
| Production env var verification | Approval needed | Vercel production env and provider dashboards | Production deploy readiness | Production smoke/provider checks | No | No | No | Yes | Approve and provide production env verification access later. |

### Test Data Blockers

| Item | Available / Missing / Unknown / Approval needed | Where it is configured or where to check it | What it is needed for | What test/action it unlocks | Whether it blocks PR #185 merge to staging | Whether it blocks current staging QA | Whether it blocks dual GBP/EUR certification | Whether it blocks production only | Exact action needed from Charlie |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Test tenant/studio data | Missing/Unknown | Staging DB/HQ studio setup | Authenticated role, booking, store, forms, reports QA | End-to-end staging QA | No | Yes | Yes | No | Identify or seed the staging test tenant/studio. |
| Test studio shell | Missing/Unknown | HQ/staging studio list | Studio onboarding and dual-location setup | Create/configure launch-like test studio | No | Yes | Yes | No | Provide target test studio or approve creating one. |
| Owner assigned | Missing/Unknown | Studio membership/role records | Owner dashboard/payment/report QA | Owner role checks | No | Yes | Yes | No | Assign/provide owner for test studio. |
| Teachers added | Missing/Unknown | Studio staff records | Teacher schedule/class/inbox QA | Teacher role checks | No | Yes | No | No | Add/provide teacher test users. |
| Classes/class types added | Missing/Unknown | Studio schedule/class type records | Booking, waitlist, reporting, mobile schedule QA | Class booking and reporting checks | No | Yes | Yes | No | Seed classes and class types. |
| Two locations created | Missing/Unknown | Studio location settings | Dual-location currency/account routing | NI/GBP and Ireland/EUR certification | No | Yes for dual-location paths | Yes | No | Create/confirm two locations. |
| NI/GBP location configured | Missing/Unknown | Studio location settings and currency | GBP routing/reporting | NI booking/store/refund/report QA | No | Yes for payment/report QA | Yes | No | Configure Northern Ireland location with GBP. |
| Ireland/EUR location configured | Missing/Unknown | Studio location settings and currency | EUR routing/reporting | Ireland booking/store/refund/report QA | No | Yes for payment/report QA | Yes | No | Configure Ireland location with EUR. |
| Branding configured | Missing/Unknown | Studio branding settings | Visual QA, forms/email/mobile branding | Branding sweep and app package QA | No | Yes for visual/signoff QA | No | No | Configure or confirm test studio branding. |
| Feature visibility settings configured | Missing/Unknown | HQ/studio feature visibility settings | Feature gate QA | Hidden/visible role sweep | No | Yes | No | No | Set expected feature visibility for the test tenant. |
| Forms configured | Missing/Unknown | Studio forms settings | Forms send/sign/evidence QA | Form lifecycle staging QA | No | Yes | No | No | Create or identify test forms/waivers. |
| Products/store configured | Missing/Unknown | Studio store/product settings | Store checkout/inventory QA | Public/store/add-on payment tests | No | Yes | Yes for store/add-on payment certification | No | Seed store products and inventory. |
| Credits/class packs/memberships configured | Missing/Unknown | Studio pricing/credits/membership settings | Booking, subscriptions, credit restore/forfeit QA | Credits, packs, memberships, cancellation checks | No | Yes | Yes for subscription/payment certification | No | Seed pricing, credits, packs, memberships. |
| Migration source/export status configured | Missing/Unknown | Migration plan/export files | Migration scope decision and import QA | Migration dry-run/import validation if in scope | No | Only if current-goal migration is required | No | No | Provide migration source/export status or mark future goal. |
| Known staging dataset for reports | Missing | Staging DB/test studio dataset | Reliable report totals and drilldowns | Report accuracy and currency separation QA | No | Yes for report QA | Yes | No | Provide/seed known report dataset. |
| Ability to compare NI/GBP vs Ireland/EUR reporting | Missing | Known dual-location staging dataset | Dual-currency reporting certification | GBP-only/EUR-only/combined report checks | No | Yes for report QA | Yes | No | Seed comparable transactions for both locations. |
| Ability to test combined reports without silently mixing currencies | Missing | Known dataset and reporting UI/API | Mixed-currency safety | Combined report QA | No | Yes for report QA | Yes | No | Provide dataset with both GBP and EUR transactions. |
| Real studio export files | Missing | Secure export location | Migration import QA | Client/member/subscription/booking/form import tests | No | Only if migration is in current goal | No | No | Provide real export files or mark migration future. |
| Competitor source: Mindbody / Momence / LegitFit / Other | Unknown | Migration plan | Parser/source-specific import path | Migration mapping/dry-run | No | Only if migration is in current goal | No | No | Identify source system. |
| Client/member export | Missing | Migration export package | Client/member import | Migration QA | No | Only if migration is in current goal | No | No | Provide client/member export. |
| Membership/class pack/credit export | Missing | Migration export package | Membership/credits import | Migration QA | No | Only if migration is in current goal | No | No | Provide membership/class pack/credit export. |
| Subscription/payment export | Missing | Migration export package | Billing/subscription migration | Migration QA | No | Only if migration is in current goal | No | No | Provide subscription/payment export. |
| Historical booking export | Missing | Migration export package | Historical attendance/report migration | Migration QA | No | Only if migration is in current goal | No | No | Provide historical booking export. |
| Waiver/form export | Missing | Migration export package | Form/evidence migration | Migration QA | No | Only if migration is in current goal | No | No | Provide waiver/form export. |
| Consent/GDPR fields | Missing/Unknown | Migration export and legal mapping | Marketing/contact consent correctness | Consent import QA | No | Only if migration is in current goal | No | No | Provide consent/GDPR fields and mapping decision. |

### Device / Manual QA Blockers

| Item | Available / Missing / Unknown / Approval needed | Where it is configured or where to check it | What it is needed for | What test/action it unlocks | Whether it blocks PR #185 merge to staging | Whether it blocks current staging QA | Whether it blocks dual GBP/EUR certification | Whether it blocks production only | Exact action needed from Charlie |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| PR #185 Vercel preview usable | Available/PARTIAL | PR #185 Vercel preview URL | Manual preview review and smoke | Human preview approval, unauth/public checks | No if still usable | No for credentialed QA once access exists | No | No | Review preview manually and report issues/approval. |
| Whether any manual GitHub review/approval is required | Unknown | GitHub PR #185 review/branch protection UI | Merge readiness | Resolve GitHub review gate | Yes if required | No | No | No | Check PR review requirements or approve if owner review is needed. |
| Physical iPhone access | Missing | Real iPhone and install path | React Native and Swift iOS QA | iPhone owner/teacher/client/Swift checks | No | Yes for device QA | Partial | No | Provide physical iPhone or screenshots/logs from one. |
| Physical Android access | Missing | Real Android and install path | React Native Android QA | Android owner/teacher/client checks | No | Yes for device QA | Partial | No | Provide physical Android or screenshots/logs from one. |
| Mobile owner/teacher/client credentials | Missing | Staging auth/mobile env | Mobile role QA | Device role checks | No | Yes for mobile QA | Partial | No | Provide mobile role credentials. |
| Device log access if needed | Missing/Unknown | Xcode/Console/Android logs/EAS logs | Debugging device-only failures | Device bug triage | No | Only if failures occur | No | No | Provide logs or screen recordings if device issues appear. |
| Physical iPhone for Swift | Missing | Real iPhone and signed Swift build | Swift app device QA | Swift physical-device checks | No | Only if Swift launch-critical | No | No | Provide iPhone and install route for Swift build. |
| Xcode/iOS simulator issue on local Mac noted as local-only blocker | Available | Local Mac Xcode/CoreSimulator state; GitHub iOS Native Smoke | Prevent local simulator loop | Use GitHub iOS Native Smoke until local Xcode fixed | No | No if GitHub CI accepted | No | No | No action unless local simulator evidence is required; then update Xcode/simulator. |
| Confirmation that GitHub iOS Native Smoke is acceptable until local Xcode is fixed | Approval needed | This thread and PR #185 GitHub checks | Swift simulator evidence substitution | Continue without local Xcode rerun | No | Only if Swift simulator evidence required | No | No | Confirm GitHub iOS Native Smoke is acceptable for now. |
| Test inboxes | Missing | Email provider/test inboxes | Email delivery evidence | Form, booking, marketing, notification delivery QA | No | Yes for email QA | No | No | Provide test inbox addresses/access. |
| Test phone number | Missing | Twilio-verified test recipient/phone | SMS delivery/reply evidence | SMS send, STOP, reply tests | No | Yes for SMS QA | No | No | Provide safe test phone number. |
| STOP/reply testing ability | Missing/Unknown | Twilio test number/recipient and inbound webhook | Consent and automation stop QA | STOP/reply SMS checks | No | Yes for SMS QA | No | No | Confirm test number can send replies/STOP. |
| Ability to verify scheduled jobs | Missing/Unknown | Scheduler logs | Cron/manual QA evidence | Cron validation | No | Yes for automation QA | No | No | Provide log access or screenshots. |

### Production-Only Blockers

| Item | Available / Missing / Unknown / Approval needed | Where it is configured or where to check it | What it is needed for | What test/action it unlocks | Whether it blocks PR #185 merge to staging | Whether it blocks current staging QA | Whether it blocks dual GBP/EUR certification | Whether it blocks production only | Exact action needed from Charlie |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Whether main/production must remain untouched | Available | This thread and release guardrails | Scope safety | Keeps current work staging-only | No | No | No | Yes | No action; continue leaving `main` and production untouched. |
| Whether PR #184 must remain untouched | Available | GitHub PR #184 and this thread | Prevent accidental main promotion | Keeps main/production out of current goal | No | No | No | Yes | No action; do not touch PR #184. |
| Production SQL is still blocked by approval | Approval needed | This thread and production SQL/RLS rollout | Production DB changes | Production SQL/RLS apply/verify | No | No | No | Yes | Approve production SQL only after staging completion. |
| Production DB URL/access | Missing/Approval needed | Production secret store | Production verifier and SQL rollout | Production DB checks | No | No | No | Yes | Provide only after explicit production approval. |
| Production env var verification | Approval needed | Vercel production env/provider dashboards | Production readiness | Production smoke/provider checks | No | No | No | Yes | Approve production env verification later. |
| Production deploy approval | Approval needed | This thread/Vercel production | Production release | Production deploy | No | No | No | Yes | Approve production deploy later. |
| Production smoke approval | Approval needed | This thread/production smoke plan | Post-deploy validation | Production smoke | No | No | No | Yes | Approve production smoke later. |
| 24-hour monitoring approval | Approval needed | Monitoring/logging/alert channels | Launch observation | 24-hour monitoring | No | No | No | Yes | Approve monitoring later. |
| Approval to merge PR #184/main later | Approval needed | GitHub PR #184 | Main promotion | Merge to `main` after staging and production approval | No | No | No | Yes | Approve PR #184/main work later. |

### PR / Branch / Staging SQL State

| Item | Available / Missing / Unknown / Approval needed | Where it is configured or where to check it | What it is needed for | What test/action it unlocks | Whether it blocks PR #185 merge to staging | Whether it blocks current staging QA | Whether it blocks dual GBP/EUR certification | Whether it blocks production only | Exact action needed from Charlie |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| PR #185 latest checks green | Available/PARTIAL | GitHub PR #185 checks: `quality`, Vercel, Vercel Preview Comments, iOS Native Smoke | Merge readiness | Merge approval once manually reviewed | Yes if stale/red before merge | No | No | No | Recheck before merge; Charlie approval still required. |
| Whether PR #185 can be merged into staging without touching main | Available | PR #185 base is `staging`; PR #184 is separate `staging` -> `main` | Safe staging-only merge | Merge PR #185 to `staging` only | No | No | No | No | No action except keep PR #184/main untouched. |
| Whether staging merge is blocked by branch protection | Unknown | GitHub PR #185 merge box/branch protection UI | Merge execution | Resolve protection/review gates | Yes if protection blocks | No | No | No | Check/clear branch protection requirements if merge box blocks. |
| Whether latest local commits are pushed | Available at last evidence | `git status --branch`, `git log`, GitHub PR #185 head | PR currency | Keeps PR #185 current | Yes if unpushed required commits exist | No | No | No | Confirm before merge; push only if PR head is behind local docs/code. |
| Whether GitHub Actions are passing/running/failing | Available/PARTIAL | GitHub PR #185 checks | Merge readiness | Merge approval after green checks | Yes if running/failing | No | No | No | Recheck checks immediately before merge. |
| Whether any manual GitHub review/approval is required | Unknown | GitHub PR #185 review/merge box | Merge readiness | Resolve review gate | Yes if required | No | No | No | Approve or request required reviewer if GitHub requires it. |
| Staging SQL/RLS already verified | Available | `pnpm db:verify:sql-rls` evidence; local QA evidence doc | Staging DB readiness | Staging-safe app checks | No | No until PR merge changes staging state | Partial | No | No action now; rerun after PR #185 merges. |
| Whether staging SQL/RLS must be rerun after PR #185 merges | Available | SQL/RLS verifier and rollout checklist | Post-merge staging validation | Rerun staging SQL/RLS verifier | No | Yes after merge before final staging sign-off | Partial | No | Allow rerun after staging merge. |
| Whether any staging SQL is still missing | Unknown/PARTIAL | SQL/RLS verifier, staging DB, rollout checklist | Staging schema correctness | Detect/apply missing staging SQL | No unless app errors/schema gaps appear | Yes if verifier fails | Partial | No | After merge, rerun verifier and approve staging-only SQL if missing. |
| Whether production SQL is still blocked by approval | Approval needed | Production rollout guardrails | Production readiness only | Production SQL/RLS apply/verify | No | No | No | Yes | Approve only during production phase. |

### Future-Goal Items That Should Not Block Current Platform Completion

| Item | Available / Missing / Unknown / Approval needed | Where it is configured or where to check it | What it is needed for | What test/action it unlocks | Whether it blocks PR #185 merge to staging | Whether it blocks current staging QA | Whether it blocks dual GBP/EUR certification | Whether it blocks production only | Exact action needed from Charlie |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| True native Tap to Pay | Missing/TODO | Stripe Terminal/Tap to Pay SDK workstream | Real card-present collection | Native Tap to Pay implementation/QA | No | No unless launch-critical | No | No | Decide if Tap to Pay is future; current placeholders must remain honest. |
| TikTok Shop | Missing/PARTIAL | TikTok Shop/provider dashboard | TikTok commerce launch | TikTok Shop QA | No | No unless launch-critical | No | No | Decide if TikTok Shop is future. |
| Full competitor migration automation | Missing/PARTIAL | Migration exports/source-specific import plan | Automated migration pipeline | Import dry-run and reconciliation | No | No unless Charlie makes it current scope | No | No | Decide future goal vs current goal. |
| App store submission/public release | Missing/TODO | App Store Connect/Play Console/release docs | Public native app distribution | Store submission QA | No | No for staging web QA | No | Production/release only | Treat as future release unless explicitly approved. |
| Production/main promotion | Approval needed | PR #184/main/production rollout plan | Production launch | Main merge/deploy/smoke/monitoring | No | No | No | Yes | Future phase after staging/provider/device gates and explicit approval. |

## Next Continuation Instructions

When this work continues later:

1. Work only on PR #185 and `staging` unless Charlie explicitly approves production or `main`.
2. If an item is blocked by approval, credentials, provider setup, test accounts, devices, or production access, record it and continue to the next unblocked real goal item.
3. Do not stop at the first blocker.
4. Do not loop on extra docs, polish, repeated checks, or tiny cleanup.
5. Continue until every unblocked real staging item has been attempted.
6. At the end, produce one consolidated blocker report.
7. Do not touch production, `main`, or PR #184 without explicit approval.

## Minimum Gates By Outcome

### Minimum Things Needed To Merge PR #185 Into Staging

1. PR #185 latest checks are green on the current head.
2. PR #185 Vercel preview is usable enough for Charlie's manual review.
3. Latest local commits that matter to PR #185 are pushed.
4. GitHub merge box is not blocked by branch protection, running checks, failing checks, or required review.
5. Charlie explicitly approves merging PR #185 into `staging`.
6. Confirm PR #185 targets `staging` and can merge without touching `main` or PR #184.

### Minimum Things Needed To Complete Staging QA

1. PR #185 merged to `staging`, or Charlie explicitly decides which staging QA can run on the PR preview before merge.
2. Staging SQL/RLS verifier rerun after the merge.
3. Staging HQ, owner, teacher, client, demo, public booking, mobile, and embed test access.
4. Test tenant/studio data with feature settings, classes, forms, products, credits, memberships, and reports dataset.
5. Resend/Twilio/Supabase storage/scheduler access for provider-backed staging paths, or explicit skip/future decisions for non-critical paths.
6. Physical/mobile access if mobile QA is part of the current staging sign-off.

### Minimum Things Needed To Certify The Dual GBP/EUR Studio

1. Two staging locations: Northern Ireland using GBP and Ireland using EUR.
2. Two Stripe connected test accounts, charges-enabled in test mode.
3. Location-to-Stripe-account assignments plus default/fallback configuration reviewed.
4. Staging Stripe webhook endpoint and signing secret with required payment, checkout, refund, subscription, and failure events.
5. Test client, test payment method, and dashboard access to inspect connected-account customers/payments/refunds.
6. Known reporting dataset that can prove NI/GBP and Ireland/EUR stay separate and combined views do not silently mix currencies.
7. Approval to run Stripe test-mode payments only and explicit confirmation that no live payments will be run.

### Minimum Things Needed Before Production / Main

1. Charlie explicitly approves production and `main` work.
2. Staging merge is complete and post-merge staging SQL/RLS passes.
3. Authenticated staging QA, provider QA, dual GBP/EUR certification, and required device QA are complete or explicitly accepted as skipped/future.
4. Production DB URL/access and production SQL/RLS application are approved.
5. Production env vars are verified.
6. Production deploy, production smoke, and 24-hour monitoring are approved.
7. PR #184/main merge is explicitly approved later.

### Approval-Only Blockers Charlie Can Clear Immediately

- Approve PR #185 merge into `staging`.
- Approve Stripe test-mode payments and confirm no live payments.
- Approve test-only emails and confirm no real marketing blasts.
- Approve test-only SMS.
- Approve staging automation tests.
- Approve mobile preview builds.
- Confirm GitHub iOS Native Smoke is acceptable until local Xcode/CoreSimulator is fixed.
- Decide whether social provider QA is launch-critical or can be skipped/future.
- Decide whether Swift physical/TestFlight QA is launch-critical or can be skipped/future.
- Decide whether migration automation is current-goal or future-goal.
- Later only: approve production SQL/RLS, production deploy, production smoke, monitoring, and PR #184/main work.

### Blockers That Need Credentials / Accounts / Devices

- HQ, owner, teacher, client, demo, public booking, mobile, and embed staging access.
- Test studio/tenant data, staff, classes, locations, forms, products, credits, memberships, report dataset, and migration exports if in scope.
- Two Stripe connected test accounts, webhook endpoint/signing secret, test payment methods, and Stripe dashboard access.
- Supabase private evidence bucket/storage env.
- Resend staging/test domain, verified sender/domain, inbound routing, and test inboxes.
- Twilio staging/test number, credentials, inbound webhook, and test phone number.
- Instagram/TikTok staging credentials and webhook/OAuth setup if launch-critical.
- Vercel/external scheduler access/logs and cron env vars.
- Expo/EAS access, physical iPhone, physical Android, push credentials, Apple developer/signing/TestFlight access, and device logs if needed.

### Blockers That Should Become Future Goals Unless Charlie Says Otherwise

- True native Tap to Pay implementation.
- TikTok Shop launch certification.
- Full competitor migration automation/import reconciliation.
- Public app store submission and production private app rollout beyond staging QA.
- Production/main promotion before staging/provider/device gates pass.

## Do Not Do

- Do not touch production.
- Do not touch `main`.
- Do not apply production SQL.
- Do not merge PR #184.
- Do not merge PR #185 without user approval.
- Do not run live payments.
- Do not send real marketing, email, or SMS.
- Do not delete branches, worktrees, or files.
- Do not keep adding docs or checklists just because the goal is blocked.

## Current Head And Guardrails

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| Work from staging, not main | PR #185 targets `staging`; branch is `codex/platform-completion-integration`. | PASS | Keep PR #185 targeting `staging`; do not merge to `main` first. |
| Keep PR #184/main untouched | PR #184 remains `staging` -> `main`; no main merge performed. | PASS | Only revisit after PR #185 is merged to `staging` and staging is revalidated. |
| Do not delete unrelated branches/worktrees/files | `codex/preview-homepage`, `feature/nyp-custom-embed-theme`, worktrees, and `figma-instagram-grid.js` are preserved. | PASS | Continue preserving unless user explicitly approves cleanup. |
| Current PR health | PR #185 `quality`, Vercel, Vercel Preview Comments, and Swift package/simulator CI passed on the latest inspected evidence head. | PASS/PARTIAL | Recheck the current PR head before merge; green PR is necessary but not sufficient for launch because provider/device/manual gates remain. |
| Production untouched | Production SQL/RLS, deployment, and smoke were not run. | PASS | Do not touch production until staging/provider/device gates pass and user explicitly approves. |

## Named Files And Docs

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| `docs/current-software-qa-matrix.md` | Updated with local/CI/staging SQL evidence and blockers. | PASS | Keep updated after every staging/provider/device pass. |
| `docs/plain-english-brain-dump-backlog.md` | Used to distinguish product backlog from current launch blockers. | PASS/PARTIAL | Reconcile again after provider QA so future items are cleanly separated. |
| `docs/sign-off-report.md` | Explicitly says this is not production sign-off. | PASS/PARTIAL | Convert to launch sign-off only after staging, providers, devices, and production smoke. |
| `docs/sql-rollout-checklist.md` | SQL/RLS rollout and verifier coverage documented. | PASS/PARTIAL | Rerun after PR #185 merges to `staging`; production only after approval. |
| `docs/platform-completion-cluster-plan.md` | Cluster structure inspected and executed through integration branch. | PASS/PARTIAL | No further cluster splitting needed unless new implementation work starts. |
| Mobile release docs | `docs/mobile-private-apps.md`, `docs/mobile-private-release-runbook.md`, and `docs/mobile-compliance-checklist.md` inspected. | PARTIAL | Must be completed with EAS builds, devices, store/private release setup. |
| Swift foundation docs | `docs/swift-ios-foundation.md` records Swift bootstrap/navigation foundation. | PASS/PARTIAL | Add real-device/TestFlight evidence when available. |
| Studio app foundation docs | `docs/studio-branding-app-foundation.md` inspected; app package dry-runs pass. | PARTIAL | Attach real studio launch artifacts after onboarding data is final. |
| Dual-location Stripe runbook | `docs/dual-location-gbp-eur-stripe-qa-runbook.md` created and linked. | PASS/PARTIAL | Execute it on staging with two real connected Stripe test accounts. |
| Local QA evidence ledger | `docs/platform-completion-local-qa-evidence-2026-05-14.md` records latest local/preview evidence. | PASS/PARTIAL | Append provider/device/staging-auth evidence later. |

## Required Local Commands And CI Gates

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| `pnpm exec prisma validate` | Passed locally and in PR #185 CI. | PASS | Rerun after schema changes. |
| `pnpm typecheck` | Passed locally and in PR #185 CI. | PASS | Rerun after TypeScript changes. |
| `pnpm lint` | Passed locally and in PR #185 CI. | PASS | Rerun after code changes. |
| `pnpm build` | Passed locally and in PR #185 CI. | PASS | Rerun before merge/release. |
| `pnpm --dir mobile typecheck` | Passed locally and in PR #185 CI. | PASS | Rerun after mobile changes. |
| `pnpm --dir mobile lint` | Passed locally and in PR #185 CI. | PASS | Rerun after mobile changes. |
| `pnpm test:feature-gates` | Passed locally and in CI. | PASS/PARTIAL | Still needs authenticated browser role sweep. |
| `pnpm test:multi-stripe-routing` | Passed locally and in CI. | PASS/PARTIAL | Still needs two real connected Stripe accounts and webhooks. |
| Full reporting regression suite | Reporting tests and CI quality pass. | PASS/PARTIAL | Still needs authenticated staging known-dataset browser/API QA. |
| Mobile smoke suite | Local/preview invalid-token and route smoke pass; role checks skip without credentials. | PARTIAL | Provide mobile role credentials/tokens and run on staging. |
| Booking/payment/subscription tests | Booking flow, currency, cancellation, add-on, and multi-Stripe logic pass. | PARTIAL | Real Stripe checkout, subscription, refund, and webhook QA still required. |
| Forms lifecycle tests | Evidence, audit, storage-path, and public security tests pass. | PASS/PARTIAL | Live storage and Resend delivery remain. |
| Marketing/automation tests | Editor, templates, reachability, test-send logic, review automation pass. | PASS/PARTIAL | Real email/SMS delivery and reply stop behavior remain. |
| Store/payment tests | Inventory, reservations, checkout, fulfillment tests pass. | PASS/PARTIAL | Live Stripe checkout and webhook reconciliation remain. |
| `git diff --check` | Passed after latest doc edits. | PASS | Rerun before every commit. |
| PR #185 CI | `quality`, Vercel, Vercel Preview Comments, and Swift CI pass. | PASS/PARTIAL | Check again after every push and before merge. |

## Staging Database / SQL / RLS

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| Apply demo feature visibility SQL | `prisma/sql/add_demo_feature_visibility_config.sql` applied to staging only. | PASS | Reverify after merge to `staging`; production later only with approval. |
| Apply marketing consent SQL | `prisma/sql/add_client_marketing_consent.sql` applied to staging only. | PASS | Reverify after merge to `staging`; production later only with approval. |
| Apply form audit events SQL | `prisma/sql/add_client_form_audit_events.sql` applied to staging only. | PASS | Reverify after merge to `staging`; production later only with approval. |
| Fix `PlatformSetting.demoFeatureVisibilityConfig` P2022 on staging | Staging SQL applied and Prisma validate/SQL rollout coverage passed. | PASS/PARTIAL | Confirm through PR #185 preview authenticated paths after merge/credentials. |
| Standalone SQL coverage | `pnpm test:sql-rollout-coverage` passes. | PASS | Keep every `prisma/sql/add_*.sql` in verifier/checklist. |
| Public table RLS | Staging verifier checked 119 public tables with 0 RLS disabled and 0 flagged grants. | PASS/PARTIAL | Rerun against staging after PR #185 merge; production later only with approval. |
| Production SQL/RLS | Production was not touched. | BLOCKED | Needs explicit production approval and production DB URL. |

## Phase 1: Platform Safety And Feature Visibility

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| HQ global toggles | Feature gate matrix and runtime checks pass. | PASS/PARTIAL | Authenticated browser role sweep proves all hidden/blocked. |
| Per-studio toggles | Marketing/social studio-off runtime checks pass. | PASS/PARTIAL | Authenticated owner/teacher/client/mobile checks on staging. |
| Demo-account feature visibility | Demo visibility config, resolver, SQL, and tests exist. | PASS/PARTIAL | Staging demo and live-studio browser QA proves no leakage. |
| Reports visibility | Feature-gate tests and mobile/report route guards. | PASS/PARTIAL | Authenticated web/mobile role QA. |
| Inbox visibility | Teacher inbox disable and mobile gates covered. | PASS/PARTIAL | Real inbox send/read/unread QA. |
| Community visibility | Feature gate/source coverage. | PASS/PARTIAL | Authenticated browser/mobile sweep. |
| Leaderboards visibility | Feature/source coverage and presentation tests. | PASS/PARTIAL | Browser contrast/layout QA. |
| Marketing visibility | Feature/API/mobile gates and marketing tests. | PASS/PARTIAL | Real provider delivery and browser QA. |
| Social visibility | Feature gates hide surfaces; provider env missing. | PARTIAL/BLOCKED | Instagram/TikTok credentials and OAuth/webhook QA. |
| Forms visibility | Global forms-off API/mobile checks and SQL applied. | PASS/PARTIAL | Authenticated browser and live send/sign QA. |
| Store visibility | Route/mobile/store tests pass. | PASS/PARTIAL | Live checkout and browser QA. |
| Vault visibility | Vault embed and mobile vault wiring covered. | PASS/PARTIAL | Browser QA with real vault courses/plans. |
| Class-flow visibility | Teacher contribution gates covered. | PASS/PARTIAL | Teacher browser/mobile visual QA. |
| Booking/waitlist/reviews/payments/subscriptions/mobile links | Local route/helper/mobile gates covered. | PASS/PARTIAL | Authenticated role and provider-backed staging QA. |
| Direct API access blocked when disabled | Feature-gate tests cover direct routes/helpers. | PASS/PARTIAL | Staging authenticated/disabled API probes. |

## Phase 2: Booking, Schedule, Waitlist, Credits, Cancellation

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| Single purchases, subscriptions, class packs | `pnpm test:booking:flow-config` covers offer resolution. | PASS/PARTIAL | Browser and live Stripe checkout/subscription QA. |
| Vault/course purchases and course embeds | `pnpm test:booking:vault-embed`; `/embed/vault` exists. | PASS/PARTIAL | Browser QA with real courses and embed. |
| Dynamic booking flow by class/slot | Booking flow config tests cover class overrides. | PASS/PARTIAL | Browser QA on staging schedule/class detail. |
| Date selector/timezone consistency | `pnpm test:schedule:timezone` covers local date/DST helpers. | PASS/PARTIAL | Compare studio schedule, class detail, teacher schedule/detail, public booking, mobile, email/SMS. |
| Health note/generic note indicators | Logic/UI exists per QA matrix. | PARTIAL | Browser owner/teacher schedule QA with real flagged clients. |
| Waitlist join/claim/expiry/promotion/staff visibility | Notification and cancellation promotion logic covered. | PARTIAL | End-to-end waitlist flow with email/SMS/chat on staging. |
| Credits before/after booking/cancellation/profile/email | Mobile credit booking and cancellation policy tests pass. | PARTIAL | Real profile credit movement, refund/cancel email copy, and mobile device QA. |
| Cancellation policy and reporting attribution | Cancellation policy and reporting cancellation tests pass. | PASS/PARTIAL | Real Stripe refund/no-refund and report drilldown QA. |

## Phase 3: Clients, Profiles, Inbox, Communications

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| Structured client notes | `pnpm test:client-notes` and UI/routes exist. | PASS/PARTIAL | Owner/teacher browser permission QA. |
| Compact bookings/commerce tabs | `pnpm test:client-profile:commerce` passes. | PASS/PARTIAL | Browser layout QA with real payments/subscriptions. |
| Currency display in profile commerce | Currency propagation tests pass. | PASS/PARTIAL | Multi-currency staging dataset QA. |
| Actual client chat thread and send from profile | Communications/inbox tests pass. | PASS/PARTIAL | Real inbound replies and unread clearing on staging. |
| Teacher inbox disable/quick pills/mobile spacing | Feature gate and layout tests pass. | PASS/PARTIAL | Browser/mobile visual QA and real sends. |
| Support widget avoids CTA overlap | `pnpm test:support-widget:layout` passes. | PASS/PARTIAL | Mobile viewport browser spot-check. |

## Phase 4: Forms, Waivers, Signing, Legal Evidence

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| Required form fields | Builder/lifecycle evidence tests and UI exist. | PASS/PARTIAL | Browser create/send/sign QA with every field. |
| Template edit/delete freezes sent/signed forms | Forms lifecycle/evidence tests pass. | PASS/PARTIAL | Staging browser QA with profile records. |
| Send to profile/automation/signup and resend signed copy | Routes and tests partially cover send/resend. | PARTIAL | Real Resend delivery and automation/signup QA. |
| Sender domain rules | `pnpm test:email-routing` passes. | PASS/PARTIAL | Verified Resend domain/inbox QA. |
| Secure token/no double sign/admin immutability | Forms evidence tests pass. | PASS/PARTIAL | Staging sign/admin browser QA. |
| Signer metadata/timestamps | Audit/evidence tests pass. | PASS/PARTIAL | Live record inspection after staging sign. |
| Immutable snapshot, hash, audit log, PDF artifact | Forms evidence/storage/audit tests pass. | PASS/PARTIAL | Supabase private bucket upload/resend/export verification. |
| Public signing page branding/mobile | Functional path exists. | PARTIAL | Visual QA on staging/mobile. |

## Phase 5: Marketing, Reviews, Growth Academy, Social

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| Campaign create/edit/detail, segments, preview, HTML, templates, test send | Marketing editor/template/reachability/test-send tests pass. | PASS/PARTIAL | Browser QA and real Resend/Twilio test send. |
| Automations stop on reply/booked and pending cancellation | Automation review tests pass. | PASS/PARTIAL | Real inbound reply and booking event on staging. |
| SMS consent/reachability | Marketing reachability and Twilio STOP logic covered locally. | PASS/PARTIAL | Real Twilio send/reply/STOP QA. |
| Reviews after X classes, anti-spam, attribution, moderation | Automation review and teacher review tests pass. | PASS/PARTIAL | Staging cron/provider delivery QA. |
| Growth Academy comments/private Ask Current/events/coaching/export | Support/Growth Academy tests cover core registration/private access. | PARTIAL | Browser UX, notifications, exports, and staff workflow QA. |
| Instagram OAuth, TikTok OAuth, auto-DM, AI replies, provider webhooks | Provider env missing; feature gates exist. | BLOCKED | Provide Instagram/TikTok app credentials and webhook setup. |
| Inspiration tagging/timestamped chronological class-flow refs | Social/inspiration work exists per QA matrix. | PARTIAL/BLOCKED | Provider-backed browser QA. |
| TikTok Shop | Not live-certified. | BLOCKED/PARTIAL | Provide TikTok Shop credentials and decide launch scope. |

## Phase 6: Store, Commerce, Products, Payments, Currency

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| Studio products create/edit/archive/publish/image/variants/inventory/third-party | Store inventory tests and UI exist. | PASS/PARTIAL | Browser QA with image upload and real products. |
| Stock decrement/out-of-stock/fulfillment | Store reservation/fulfillment tests pass. | PASS/PARTIAL | Live checkout failure/success webhook QA. |
| Public store listing/detail/cart/checkout/success/failure/profile attribution | Store checkout logic passes. | PARTIAL | Real Stripe checkout and profile/order browser QA. |
| Staff purchase/card on file/in-store/manual/rollback/receipt | Routes/components exist. | PARTIAL | Staging Stripe/provider QA. |
| Booking add-ons | `pnpm test:booking:add-ons` passes. | PASS/PARTIAL | Browser and live checkout QA. |
| Currency USD/CAD/AUD/GBP/EUR/NZD/zero-decimal | `pnpm test:currency` passes. | PASS/PARTIAL | Real Stripe confirmation for GBP/EUR and zero-decimal paths. |
| True Tap to Pay | Placeholder guard exists. | BLOCKED/TODO | Implement and QA Stripe Terminal/Tap to Pay SDK path if launch-critical. |

## Phase 7: Multi-Stripe Accounts And Dual GBP/EUR Studio

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| Enable multi-Stripe and add/label/disable accounts | API/settings logic exists; routing tests pass. | PARTIAL | Browser/API QA with two real connected test accounts. |
| Assign account by location/currency/default | `pnpm test:multi-stripe-routing`; dual-location runbook. | PASS/PARTIAL | Northern Ireland/GBP and Ireland/EUR staging setup with real accounts. |
| Booking/store/manual/subscription/refund/failed-payment routing | Logic coverage exists for routing and currency helpers. | PARTIAL/BLOCKED | Real Stripe payment/refund/subscription/webhook QA. |
| Account-scoped client Stripe customer | Multi-Stripe tests cover helper logic. | PASS/PARTIAL | Verify customer IDs per connected account in Stripe dashboard and DB. |
| Webhook reconciliation by account | Local webhook logic exists. | PARTIAL/BLOCKED | Deploy staging webhook and reconcile events from both accounts. |
| Reports separate location/currency and avoid silent mixing | Reporting location/currency tests pass. | PASS/PARTIAL | Known staging dataset with GBP/EUR report comparison. |
| Mobile bootstrap receives payment/location/currency | Mobile tests cover route/bootstrap helpers. | PARTIAL | React Native and Swift staging/device QA. |
| Safe to use live today | Not live-certified. | BLOCKED | Must pass `docs/dual-location-gbp-eur-stripe-qa-runbook.md` first. |

## Phase 8: Reporting, Dashboard, Analytics, Leaderboards

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| Clickable drilldowns with graph/table/ranges | Reporting drilldown tests and UI wiring exist. | PASS/PARTIAL | Authenticated browser QA on staging. |
| Revenue/bookings/attendance/fill/retention/instructors/marketing/social/cancellations/refunds/location/currency | Reporting suite and matrix list coverage. | PASS/PARTIAL | Known staging dataset and cross-check against dashboard/mobile. |
| Performance split/timing logs/auto-refresh | Reporting performance tests and headers/logs exist. | PASS/PARTIAL | Staging timing review against real dataset and targets. |
| Dashboard colors/date pickers/quick actions | UI exists. | PARTIAL | Browser visual QA. |
| Leaderboards contrast/banner/readability | Leaderboard tests pass. | PASS/PARTIAL | Desktop/mobile visual QA. |

## Phase 9: React Native / Expo

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| Owner workspace/dashboard/schedule/clients/reports/inbox/store/payments/marketing/social/forms | Mobile route/type/lint tests pass. | PARTIAL | EAS build and physical iPhone/Android owner QA. |
| Teacher schedule/class details/clients/notes/inbox/reports/class flows/social/Growth | Route/gate tests pass. | PARTIAL | Device QA with teacher credentials and feature toggles. |
| Client bookings/plans/store/inbox/profile/forms | Client store/vault/compliance tests pass. | PARTIAL | Device QA with client credentials. |
| Feature gates/branding/typography/privacy/terms/push/multi-Stripe | Mobile tests cover several gates and links. | PARTIAL/BLOCKED | EAS builds, push token/tap routing, device QA, multi-currency bootstrap QA. |
| EAS iOS/Android preview and production builds | Not run. | BLOCKED | Requires Expo/EAS credentials and release approval. |

## Phase 10: Swift iOS

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| Live bootstrap/auth/session/role nav/feature flags/branding/links | Swift foundation tests/build and CI smoke pass. | PASS/PARTIAL | Simulator visual QA and physical iPhone QA. |
| Schedule/reports/inbox/class flows/store/payments/handoff | Foundation/navigation exists. | PARTIAL | Role-path QA and web handoff verification. |
| Bundle/icon/splash/privacy/terms/support/deletion/review notes | Compliance docs and metadata wiring exist. | PARTIAL | Apple private/TestFlight setup and review packet. |
| Swift build/test | `swift build` and `swift test` pass. | PASS | Rerun after Swift changes. |
| Local iOS simulator build | Blocked by local CoreSimulator/Xcode mismatch. | BLOCKED | Update Xcode/iOS 26.5 simulator components or rely on GitHub CI until fixed. |
| Physical iPhone/TestFlight/private distribution | Not run. | BLOCKED | Requires Apple/devices/human approval. |

## Phase 11: HQ Onboarding And App Generation

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| Studio creation/migration source/branding/typography/app config/readiness checklist | Manifest/app package dry-runs pass for demo studio. | PASS/PARTIAL | Real studio onboarding QA with actual locations, staff, Stripe, email, social, app config. |
| Manifest, Expo env/config, Swift plist/xcconfig, assets, release brief, status | Dry-run scripts pass and docs record commands. | PASS/PARTIAL | Generate real artifacts when studio data is final. |
| Current staff can onboard without tribal knowledge | Docs/checklists improved. | PARTIAL | Human dry-run with real studio and migration data. |
| Competitor/member import automation | Not currently launch-certified. | FUTURE/PARTIAL | Future goal unless user makes import automation part of immediate launch. |

## Provider, Device, Manual, And Production Gates

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| Authenticated staging role QA | Preview unauth smoke passes; authenticated checks skipped. | BLOCKED | Provide HQ/owner/teacher/client/demo/embed credentials/cookies. |
| Stripe test mode with webhooks | Local logic/webhook coverage only. | BLOCKED | Configure staging Stripe webhook and two connected test accounts. |
| Double Stripe GBP/EUR live-certification | Runbook exists; logic tests pass. | BLOCKED | Execute NI/GBP and Ireland/EUR runbook end to end. |
| Resend delivery/inbound replies | Email routing tests pass. | BLOCKED | Provide verified staging domain/inbound route/test inboxes. |
| Twilio SMS send/reply | Consent/STOP logic tests pass. | BLOCKED | Provide Twilio credentials, webhook, and test phone numbers. |
| Instagram/TikTok live OAuth/webhooks | Feature gates exist. | BLOCKED | Provide provider app credentials/webhook setup. |
| Expo push delivery | Not run. | BLOCKED | Provide Expo credentials and physical devices. |
| Real iPhone/Android QA | Not run. | BLOCKED | Run EAS preview builds on devices. |
| Swift physical iPhone/private release | Not run. | BLOCKED | Apple signing/TestFlight/private release setup. |
| Production SQL/RLS | Not touched. | BLOCKED | Explicit production approval and production DB URL. |
| Production smoke and 24h logs | Not run. | BLOCKED | Only after staging/provider/device gates pass. |

## Minimal Next Actions Before Any Live Dual-Currency Studio

1. Merge PR #185 to `staging` only after explicit approval.
2. Rerun SQL/RLS verifier against staging after merge.
3. Seed or provide authenticated HQ, owner, teacher, client, demo, public booking, mobile, and embed test access.
4. Configure two Stripe connected test accounts: Northern Ireland/GBP and Ireland/EUR.
5. Execute `docs/dual-location-gbp-eur-stripe-qa-runbook.md`.
6. Verify Resend and Twilio delivery/reply behavior.
7. Run authenticated staging browser QA for feature gates, booking, forms, store, marketing, inbox, and reports.
8. Run React Native iPhone/Android and Swift iPhone QA.
9. Decide whether competitor import automation is required for this studio launch or becomes the next goal.
10. Only then consider production SQL/RLS, production deploy, production smoke, and 24-hour log monitoring.
