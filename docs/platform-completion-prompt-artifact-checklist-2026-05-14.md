# Platform Completion Prompt-To-Artifact Checklist

Date: 2026-05-14
Branch: `codex/platform-completion-integration`
PR: https://github.com/seelobuilds-bit/pilates-v4/pull/185

This is the granular closeout map for the active platform-completion goal. It maps the original prompt requirements to concrete evidence, current state, and the exact meaning of "done".

This is not a production sign-off. The goal remains not complete until every row is either verified at the required level or deliberately accepted as blocked with the missing human, credential, provider, device, or account action.

## 2026-05-15 Staging-Only Continuation Update

Charlie has approved full staging-only continuation for the active platform-completion goal. This approval includes PR #185 staging-only work, staging env verification, staging SQL/RLS verification, staging-safe QA, authenticated staging QA, staging-only test data creation/modification, Stripe test-mode payments, test emails to approved test inboxes, staging automation tests, Instagram provider QA, and migration automation rehearsal if export files are available. TikTok, Twilio, React Native/Expo mobile builds, push/device QA, Apple/TestFlight signing, and Swift physical QA are skipped for now.

Hard boundaries remain unchanged: do not touch `main`, do not touch production, do not apply production SQL, do not deploy production, do not merge PR #184, do not run live payments, do not send real marketing blasts, and do not delete branches, worktrees, or files.

Current known state from the 2026-05-15 staging continuation:

- PR #185 was merged into `staging` only. Latest staging merge commit recorded in the continuation thread: `a4f099ff31e88a0d42d9f8260ef59fded0b2a318`.
- Post-merge staging SQL/RLS verification passed: 25 standalone SQL files checked, 119 public tables checked, 0 public tables with RLS disabled, and 0 flagged anon/authenticated grants.
- Core staging smoke passed for landing, login, demo booking/store, and protected debug Stripe boundary checks.
- Local env has staging database access, Stripe test-mode key, Resend key/webhook values, storage bucket names, and `NEXTAUTH_SECRET`.
- Local env has production database URLs, but production remains out of scope and must not be used.
- `SUPABASE_SERVICE_ROLE_KEY` is a placeholder locally, so Supabase admin/storage API checks need the real staging service-role key unless DB-level verification is enough.
- Vercel CLI is installed, authenticated, and linked to `soulflow/pilates-v4`. Use Vercel env listings for staging/Preview env presence and shape only; do not print secret values.
- Vercel Preview env listing confirms deployed env names for Supabase service role, Supabase private storage bucket, Stripe secret/publishable keys, Resend, NextAuth/JWT, automation/QStash, cron, demo studio settings, and Instagram social/trending configuration.
- Vercel env listing did not show Twilio env vars, TikTok OAuth env vars, Expo/EAS/mobile build tokens, Apple/TestFlight signing credentials, or explicit dual GBP/EUR Stripe account IDs.
- Charlie approved skipping TikTok, Twilio, React Native/Expo mobile builds, push/device QA, Apple/TestFlight signing, and Swift physical QA for now. Treat these as skipped current blockers, not blockers for the rest of staging QA.
- Staging DB is reachable and contains a usable `current-demo-admin` dataset: 1 owner, 6 active teachers, 64 active clients, 3 locations, 6 class types, future sessions, bookings, payments, email config, and SMS config.
- Existing helper scripts can generate authenticated NextAuth cookies for HQ admin, owner, and teacher from the staging DB plus `NEXTAUTH_SECRET`.
- Client/public booking credentials may require a staging-only test user/password reset or disposable client creation. Charlie has approved creating/modifying staging-only test data for this.
- Docs commit `bb76bc29` was pushed to `staging`; the fresh GitHub `CI` and `iOS Native Smoke` checks passed, while GitHub PR-based Reporting Smoke still fails on a localhost data-presence timeout.
- Post-docs-push staging SQL/RLS, public smoke, booking/payment route guard, owner flow, studio-content, strict deployed reporting, mobile API, and HQ API smoke reruns passed against staging. Mobile API required a staging-only demo owner/teacher credential refresh. No Expo/EAS/mobile build or device QA was run.
- 2026-05-16 resumed staging continuation on pushed commit `0d5bc8b0`: GitHub `CI`, `Reporting Smoke`, and `iOS Native Smoke` are green; `https://staging.thecurrent.app` rendered public, owner, teacher, client, embed, and HQ browser routes without obvious Prisma/runtime markers; staging SQL/RLS rerun passed with 25 SQL files, 119 public tables, 0 disabled RLS tables, and 0 flagged grants; public smoke, booking/payment/subscription boundary smoke, owner flow 6/0/0, studio-content 12/0/0, HQ page/API smoke, authenticated mobile API smoke 33/0/0, and current-route browser runtime smoke all passed. Follow-up docs-only evidence commit `83ecaaf3` also has green GitHub `CI`, `Reporting Smoke`, and `iOS Native Smoke`, and Vercel deployment `dpl_B1Pbmf9NSkj4SvK4ao8TzvZmmmRV` is Ready on `https://staging.thecurrent.app`.
- 2026-05-16 current provider setup checks: Stripe GBP/EUR connected test accounts remain active/charges-enabled/details-submitted and mapped to QA locations; the staging Stripe webhook includes every required handled event; account-scoped Stripe customers resolve separately in the GBP/EUR connected accounts; Resend `notify.thecurrent.app` is verified; Supabase `uploads-private` is private; Instagram owner/teacher provider status, OAuth-start callback generation, and webhook verification challenge pass; cron auth blocks anonymous requests and returns 200 for authorized leaderboards, review-request resync, automations, social trending ingest, and social hooks.
- Vercel Preview branch env nuance: `vercel env ls preview --scope soulflow` shows staging override keys for Stripe webhook, automation worker, and Instagram redirect configuration, and deployed runtime checks pass for those surfaces. `vercel env pull --environment=preview --git-branch staging` may still write empty local values for those branch override secrets; do not treat those local env-pull empties as deployed blockers unless the corresponding deployed runtime checks fail.
- Local `TEST_BOOKING_SUBDOMAIN=zenith` does not match a staging studio found during DB inspection. Use `current-demo-admin` unless Charlie provides a different target tenant.
- Stripe test-mode platform access works. `current-demo-admin` now has two real connected Stripe accounts represented by active location-assigned `StudioStripeAccount` rows: Northern Ireland/GBP account `acct_1TXLFIJz0l5vhl75` on `QA Northern Ireland GBP`, and Ireland/EUR account `acct_1TXLFRJw6CeZq6W1` on `QA Ireland EUR`.
- Stripe webhook setup is now complete for staging/test mode: endpoint `we_1TXKwyFYkU4eJD3SldyfctvJ` points to `https://pilates-v4-git-staging-soulflow.vercel.app/api/webhooks/stripe` with 10 required events, Vercel Preview branch `staging` has `STRIPE_WEBHOOK_SECRET`, and the staging Preview alias currently points to deployment `dpl_4zb77JavsUujkuc1dM7GYemNv4fp`.
- Dual GBP/EUR staging Stripe certification passed in test mode: deployed public booking created GBP and EUR PaymentIntents on the correct connected accounts, Stripe test-card confirmations succeeded, deployed payment confirmation created confirmed bookings, full refunds were issued in Stripe test mode, and deployed webhooks reconciled both payments to `REFUNDED` and both bookings to `CANCELLED`.
- Dual GBP/EUR reporting filters passed with additional unrefunded staging report probes: GBP location+currency reported `34` for `QA Northern Ireland GBP`, EUR location+currency reported `34` for `QA Ireland EUR`, and EUR currency-only isolated the Ireland row. The unfiltered combined multi-currency presentation still needs manual UI review before production.
- Account-scoped Stripe customer QA passed for approved client `seelobuilds@gmail.com`: the staging DB stores distinct connected-account mappings for GBP customer `cus_UWO4ogIaHr9wqJ` on `acct_1TXLFIJz0l5vhl75` and EUR customer `cus_UWPfLz2CUFFcya` on `acct_1TXLFRJw6CeZq6W1`; Stripe confirmed each customer exists in its own account and is missing from the opposite account.
- Resend local credentials are present. Resend API lists verified domain `notify.thecurrent.app` in `eu-west-1`, a staging marketing test-send to `charlie@thecurrent.app` returned Resend message `4ec70ba5-9638-45af-b8b4-b0381a625ebb` with `last_event=delivered`, and a follow-up staging owner test-send to approved inbox `seelobuilds@gmail.com` returned message `1c2eb34b-9170-4641-8113-98f118298601` with `last_event=delivered`.
- Resend inbound/reply-stop staging check passed for the signed webhook path: a signed inbound email event created inbound message `cmp72f5jb0005rh6la6myl32g`, linked it to sent job `cmp72ekgp0003apuzbott6rff`, and cancelled pending automation job `cmp72ekiy0005apuznmxoxy6t` with `skippedReason="Stopped because client replied"`. This used a staging-safe synthetic signed Resend event, so true mailbox-to-Resend body-fetch behavior remains manual/provider partial.
- Live staging forms/evidence QA passed: form request `cmp6y98h00013rvtk5amvy9fa` was emailed to `charlie@thecurrent.app`, opened, signed, stored in private Supabase bucket `uploads-private`, exported as verified JSON/PDF, and sent a delivered signed-copy email.
- Public store checkout expiry QA passed: staging QA product `cmp6ybj970005k0ui0i33cvau` created a GBP Stripe Checkout Session, and session expiry reconciled order `cmp6ybo6f001jrvtk0gff7z4b` to `CANCELLED` and payment `cmp6yboiz001nrvtkmtuspz5j` to `FAILED`.
- Hosted public store Checkout success now passes in Stripe test mode: order `ORD-20260515-5N2TDL` / `cmp72o3ub0004furo0oj5p5qe` redirected through hosted Stripe Checkout, returned to the staging account URL, and reconciled to `PROCESSING` / `paid`; app payment `cmp72o47m0008furo7y05iy3q` is `SUCCEEDED` with PaymentIntent `pi_3TXNj0Jz0l5vhl7518lZsC0Y` on connected account `acct_1TXLFIJz0l5vhl75`.
- Public account and owner store browser follow-up passed: staging-only login access for `seelobuilds@gmail.com` let the public account Orders tab show order `ORD-20260515-5N2TDL` as `PROCESSING` for `£5.00`; owner `/studio/store` showed `1 Pending Orders`, `£5.00 Revenue`, and the QA product. A fresh 2026-05-16 deployed browser check on `https://staging.thecurrent.app/current-demo-admin/account` also showed the public Orders tab rendering `Order items`, `Staging QA Water`, and `x1` for that order with 0 console/page errors; screenshot `/tmp/pilates-public-account-orders-line-items-staging.png`.
- Strict authenticated reporting regression smoke now passes against deployed staging with refreshed owner/teacher cookies and strict data/integrity enforcement: `TEST_REQUIRE_REPORT_DATA=1 TEST_REQUIRE_REPORT_INTEGRITY=1 TEST_FAIL_ON_SKIP=1 TEST_HTTP_TIMEOUT_MS=45000 node scripts/tests/reporting-regression-smoke.mjs` returned 24 passed, 0 failed, 0 skipped. The draft PR #184 dedicated Reporting Smoke workflow reached the integrity phase and failed from the shared 15-second HTTP timeout on `7e5b2b21`; after the reporting smoke workflows were tuned to `TEST_HTTP_TIMEOUT_MS=45000`, fresh GitHub reruns on `be8c1679` passed for Reporting Smoke, CI, and iOS Native Smoke. Use the refreshed-cookie staging rerun and the green GitHub reruns as current staging evidence; do not merge PR #184/main without approval.
- Booking failed-payment webhook QA passed: declined-card PaymentIntent `pi_3TXLqHJz0l5vhl750vFNKXvP` reconciled app payment `cmp6yi0n00021rvtk2g063rn6` to `FAILED`, and no booking was created.
- Booking recurring subscription QA originally failed on staging: the weekly recurring booking route returned `Could not initialize weekly subscription payment. Please try again.` Stripe creates an invoice with `confirmation_secret` but no expanded `payment_intent`. The invoice-refresh/`confirmation_secret` fix now passes on the staging alias `https://pilates-v4-git-staging-soulflow.vercel.app` with PaymentIntent `pi_3TXMl5Jz0l5vhl751NxLuk46`, booking `cmp70lq180008vs9wtqb6un3j`, and canceled test subscription `sub_1TXMl4Jz0l5vhl75qXK7XkO1`.
- EUR recurring subscription sample passed on staging with PaymentIntent `pi_3TXMpvJw6CeZq6W11HooNFaB`, app payment `cmp70rzjs000fvs9wxe2fycyg`, booking `cmp70s60p000jvs9w07ayee52`, connected account `acct_1TXLFRJw6CeZq6W1`, and canceled test subscription `sub_1TXMpvJw6CeZq6W1rnAlnr4Z`.
- Class pack and credit booking staging QA passed: 5-pack PaymentIntent `pi_3TXMrjJz0l5vhl751t1SPEB7`, app payment `cmp70uchf000vvs9w3d6rhhhk`, booking `cmp70ugkf000yvs9ws55amavv`, and credits 0 -> 4; credit booking `cmp70vtoa0011vs9wwcyhjfro` required no payment and moved credits 4 -> 3. Follow-up credit restore QA on booking `cmp7f8u9a000lhi30jrg3cd71` showed approved client profile credits 4 -> 3 -> 4 and cancellation returned `CREDIT_RESTORED`.
- Instagram webhook staging-safe checks passed: valid verification challenge returned 200/matched body, and invalid signed POST returned 401.
- Full automation cron plumbing passed safely: there were 0 pending automation jobs, `/api/cron/automations` returned 200 with `processed=0`, `sent=0`, `skipped=0`, and `failed=0`.
- Approved staging email QA recipient inboxes: `charlie@thecurrent.app` for owner/studio/teacher paths and `seelobuilds@gmail.com` for client/public booking paths. These may be used for booking confirmations, form request/signed-copy emails, test marketing/template sends, and inbox/reply checks where possible. Do not send to real customer lists or run real marketing blasts.
- Resend inbound route pre-resume check: unauthenticated GET to the deployed inbound endpoint returns 404, matching the route's production behavior. The signed inbound webhook/reply-stop path now passes on staging; true mailbox-to-Resend receiving/body-fetch behavior remains manual/provider partial.
- Twilio env vars are not present locally. Staging DB has verified SMS config rows, but SMS send/reply/STOP QA is skipped for now.
- Instagram provider config is present and the staging OAuth redirect override has been fixed for the `staging` Preview branch: authenticated owner provider status returns `instagram.ready=true`, webhook verify token is configured, QStash follow-up config is ready, trending library content is present, and authenticated studio/teacher OAuth-start probes return Instagram authorize URLs with a signed state and `redirectUri=https://pilates-v4-git-staging-soulflow.vercel.app/api/social-media/oauth/callback/instagram`. Full Instagram OAuth completion, Meta dashboard allowed-redirect confirmation, provider webhook event delivery, auto-DM, and manual dashboard QA remain provider-dashboard/manual blockers. TikTok OAuth/webhook/Shop QA is skipped for now.
- Migration automation is current-goal staging work if source/export files are available. No real local migration export files were found in the repo/workspace pre-resume scan; only synthetic login CSVs are present. If export files/source mapping remain missing, record migration as blocked and continue other staging QA.
- Swift physical/TestFlight QA is skipped for now. GitHub iOS Native Smoke remains the current Swift build/simulator evidence until mobile/Swift work is brought back into scope.
- Expo/EAS project was created for `@seelo/current-template` with project ID `c1b85739-4865-4662-928a-9fbfa0c583b4`, and EAS preview env vars were added for the staging API URL, `current-demo-admin` studio config, bundle/package IDs, and `EXPO_PROJECT_ID`. Do not run EAS/mobile builds for the current goal unless Charlie brings mobile back into scope.
- `prisma/synthetic-batches/current-demo-admin-logins.csv` exists with 26 login rows, and the staging DB has 1 owner, 6 teachers, and 64 clients with passwords for `current-demo-admin`. Authenticated mobile API smoke using owner, teacher, and client synthetic credentials passed with 33 passed, 0 failed, and 0 skipped. The staging-only owner credential was refreshed to match the synthetic credential record; do not print credentials in reports.
- Owner-authenticated deployed-staging browser/API QA passed 17/17 after the staging-only owner credential refresh, with no console/page errors: `/studio/marketing`, campaign/template/automation/segment creation pages, `/studio/settings/forms`, `/studio/class-flows`, `/studio/store`, and `/studio/store/catalog` returned 200 with expected text; `/api/studio/message-templates`, `/api/studio/campaigns`, `/api/studio/automations`, `/api/studio/segments`, `/api/studio/forms`, `/api/class-flows`, `/api/store`, and `/api/store/catalog` returned 200 with expected JSON shapes.
- Staging owner/client chat inbox QA passed without email/SMS sends: owner `CHAT` message `cmp7diptv0001otzmo1vt1nfj` was sent to synthetic client `charlotte.parker1@demo.com`, the public client inbox API returned 200 and showed it, client reply `cmp7div9v0003otzmrahj82lw` was posted through `/api/booking/current-demo-admin/inbox`, and the owner thread reload returned 200 with both new messages. Owner `/studio/inbox` rendered with expected inbox text and no console/page errors.

Status values:

- PASS: implemented and covered by local, CI, staging, or documented evidence at the stated level.
- PARTIAL: implementation or automated coverage exists, but the prompt's full end-to-end standard is not met.
- BLOCKED: needs credentials, devices, provider dashboards, accounts, production approval, or human action.
- FUTURE: useful, but intentionally outside the current goal after explicit product decision.

## Resume Protocol / No-Loop Rules

Use this section when manually resuming the active platform-completion goal. The purpose is to move only toward real launch-readiness gates, not to create more meta-work.

1. Continue the goal only on real launch-readiness gates still in current scope: staging merge readiness, staging SQL/RLS verification, authenticated staging QA, provider QA, dual-location GBP/EUR Stripe certification, or production readiness after explicit approval.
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

1. Confirm the branch/worktree state and latest `staging` commit. PR #185 has already been merged to `staging`; do not repeat the merge and do not touch PR #184/main.
2. Use authenticated Vercel CLI access to check staging/Preview env presence/shape only and redact all values.
3. Use `current-demo-admin` as the default staging test tenant unless Charlie provides another target.
4. Generate HQ, owner, and teacher staging cookies from the staging DB/NEXTAUTH secret where needed.
5. Create or modify staging-only test data where needed to unblock client/public booking/forms/store/reporting QA.
6. Run staging-safe validation and authenticated staging QA.
7. Run dual-location GBP/EUR Stripe QA if two connected test accounts, webhook config, and location assignments are available; otherwise record the Stripe/account blocker and continue.
8. Run Resend/provider QA only when credentials and approved test inboxes are available; skip Twilio for now.
9. Run Instagram provider QA if credentials and dashboard setup are available; skip TikTok for now.
10. Run migration automation rehearsal if source/export files and mapping are available; otherwise record migration blockers and continue.
11. Skip React Native/Expo mobile builds, push/device QA, Apple/TestFlight signing, and Swift physical QA for now.
12. For unavailable credentials, provider setup, Stripe/test accounts, staging accounts, devices, manual QA, or approvals, record the blocker, skip that item, and continue through the remaining unblocked real goal work.
13. When no unblocked work remains, give one consolidated blocker report instead of looping on extra docs, checklists, audit files, repeated checks, or tiny polish tasks.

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
| Charlie's explicit approval to merge PR #185 into staging | Available | GitHub PR #185 and this thread | Human release gate for staging integration | PR #185 staging-only merge | No; PR #185 has already been merged to `staging` | No | No | No | No action now; do not repeat the merge. |
| Approval to run Stripe test-mode payments | Available | This thread and Stripe staging/test dashboard | Payment/refund/subscription certification without live money | Execute Stripe test-mode booking, store, refund, subscription, and manual charge tests | No | No for covered payment paths; hosted Checkout browser success remains manual | No for covered dual GBP/EUR certification paths | No | No approval action; live payments remain forbidden. |
| Explicit confirmation that no live payments will be run | Available | This thread | Payment safety guard | Proceed with only Stripe test-mode QA | No | No | No | No | No action; live payments remain forbidden. |
| Approval to send test emails only | Available | This thread and Resend staging/test domain | Email delivery and inbound QA safety guard | Run test form, marketing, booking, and notification email sends to approved test inboxes | No | No for approval; email paths still need execution | No | No | Use approved test inboxes only: `charlie@thecurrent.app` and `seelobuilds@gmail.com`. |
| Explicit confirmation that no real marketing blasts will be sent | Available | This thread and marketing campaign UI | Marketing safety guard | Test single-recipient/send-to-test-inbox marketing only | No | No | No | No | No action; real marketing blasts remain forbidden. |
| Approval to send test SMS only | Skipped for now | This thread and Twilio staging/test number | SMS delivery and STOP/reply QA safety guard | Twilio SMS send/reply/STOP QA later | No | No for current staging QA | No | No | No action now; revisit when Twilio is back in scope. |
| Instagram provider QA launch scope | Available/current goal | This thread and launch scope decision | Scope decision for Instagram blockers | Attempt Instagram provider QA when credentials/setup exist; otherwise record current-goal provider blocker and continue | No | Yes for Instagram provider QA only; do not block other unblocked staging QA | No | No | Provide Instagram dashboard setup if Vercel env is not enough. |
| Approval to run staging automation tests | Available | This thread, Vercel cron, external scheduler/QStash if used | Prevent unintended scheduled sends/jobs | Run staging automation/cron tests safely | No | Yes for automation paths until run | No | No | No approval action; provide scheduler/env/log access if missing. |
| Approval to build/test mobile preview builds | Skipped for now | This thread, Expo/EAS, TestFlight/private release setup | Mobile QA execution gate | Build and install EAS preview builds later | No | No for current staging QA | No | No | No action now; revisit when mobile is back in scope. |
| Swift physical/TestFlight QA launch scope | Skipped for now | This thread and launch scope decision | Scope decision for Swift native blockers | Swift physical/TestFlight QA later | No | No for current staging QA | No | No | No action now; revisit after Apple Developer/TestFlight access exists and Swift is back in scope. |
| Migration automation launch scope | Available/current goal | This thread and migration launch scope | Scope boundary for competitor import work | Attempt migration automation rehearsal if export files/source mapping exist; otherwise record blocker and continue | No | Yes for migration rehearsal only | No | No | Provide migration export files/source mapping if available. |
| Staging-only test data creation/modification | Available | This thread, staging DB, staging auth, scripts/seeds | Unblock client/public booking/forms/store/reporting QA without waiting for real credentials | Create/reset disposable staging-only users, tenant settings, forms, store products, bookings, report fixtures, and dual-location test data as needed | No | No; this unblocks staging QA | Yes for dual-location dataset/setup | No | No approval action; keep changes staging-only and report what was changed. |
| Explicit production approval | Approval needed | This thread and production rollout plan | Any production access or change | Production SQL/RLS, env verification, deploy, smoke, monitoring | No | No | No | Yes | Explicitly approve production work when ready. |
| Production SQL/RLS application approval | Approval needed | This thread, production DB URL, SQL rollout checklist | Applying SQL to production | Run approved production SQL/RLS rollout and verifier | No | No | No | Yes | Approve production SQL/RLS application. |
| Production deploy approval | Approval needed | This thread, Vercel production deploy controls | Shipping code to production | Run production deploy | No | No | No | Yes | Approve production deploy. |
| Production smoke approval | Approval needed | This thread and production smoke plan | Production verification | Run production smoke tests | No | No | No | Yes | Approve production smoke tests. |
| 24-hour monitoring approval | Approval needed | This thread, logs/alerts/monitoring | Post-production observation | Start 24-hour monitoring window | No | No | No | Yes | Approve monitoring window and alert destination. |
| Approval to merge PR #184/main later | Approval needed | GitHub PR #184, `main`, production release plan | Main/production promotion after staging | Merge `staging` toward `main` later | No | No | No | Yes | Explicitly approve PR #184/main work later. |

### Credential / Account Blockers

| Item | Available / Missing / Unknown / Approval needed | Where it is configured or where to check it | What it is needed for | What test/action it unlocks | Whether it blocks PR #185 merge to staging | Whether it blocks current staging QA | Whether it blocks dual GBP/EUR certification | Whether it blocks production only | Exact action needed from Charlie |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Staging HQ login | Available | Synthetic staging-only HQ user `qa-hq-staging@thecurrent.app` and refreshed staging HQ session/cookie | HQ feature toggles, studio setup, account status | Authenticated HQ staging browser/API QA | No | No for covered HQ browser/API smoke | No | No | No action now; refresh HQ cookie only if the session expires. |
| Staging owner login | Available | Existing staging owner session/cookie for `current-demo-admin` | Owner dashboard, reports, store, marketing, forms, Stripe settings | Authenticated owner browser/API QA | No | No for covered owner/report/store/forms/Stripe checks | No for covered dual GBP/EUR certification | No | No action now; refresh owner cookie only if the session expires. |
| Staging teacher login | Available | Existing staging teacher session/cookie for `current-demo-admin`; refreshed after the latest staging alias move | Teacher schedule, class flow, inbox, reports, notes | Authenticated teacher staging QA | No | No for covered teacher schedule/API/browser checks | No | No | No action now; refresh teacher cookie only if the session expires after another deployment/alias move. |
| Staging client login | Available | Staging-only client login for approved inbox `seelobuilds@gmail.com` | Booking, profile, forms, store, inbox, payments | Authenticated client staging QA | No | No for covered client/store/mobile checks | No for covered dual GBP/EUR certification | No | No action now; refresh client login only if the session expires. |
| Demo studio/test user login | Available | `current-demo-admin` staging/demo tenant and seeded synthetic users | Demo isolation and demo feature visibility QA | Authenticated demo role sweep | No | No for covered staging QA | No | No | No action now. |
| Public booking test user | Available | Approved test inboxes `charlie@thecurrent.app` and `seelobuilds@gmail.com` | Public booking, checkout, waitlist, forms | End-to-end public booking QA | No | No for covered booking/checkout/form checks | No for covered dual GBP/EUR certification | No | No action now. |
| Mobile auth/test token or credentials | Available for API; mobile builds skipped | Mobile smoke credentials for owner/teacher/client in `current-demo-admin` | Mobile API role QA; not physical-device QA | Owner/teacher/client mobile API smoke | No | No for covered mobile API smoke | No | No | No action now; keep Expo/device builds future unless mobile returns to scope. |
| Embed test access | Available | Public staging embed routes for `current-demo-admin` | Booking/vault embed QA | Public and embedded booking/vault checks | No | No for covered embed render checks | No | No | No action now. |
| Owner report access | Available | Existing staging owner session/cookie with reports enabled | Owner report browser QA | Report dashboard/drilldown/currency checks | No | No for covered owner report browser/API checks | No for covered filtered GBP/EUR and combined-presentation checks | No | No action now. |
| Teacher report access | Available | Existing staging teacher session/cookie and teacher report feature flag | Teacher report visibility and gating | Teacher report QA | No | No for covered teacher report browser/API checks | No | No | No action now; broader report presentation polish remains non-blocking. |
| Mobile report access | Available for API; device QA skipped | Mobile credentials/tokens and report-enabled tenant | Mobile owner/teacher/client report API checks | Mobile reporting API QA | No | No for covered mobile API smoke | No | No | No action now; device report QA remains future with mobile builds. |
| Expo/EAS access | Available but skipped for now | Expo account `seelo`, project `@seelo/current-template` | React Native preview builds | EAS build/install QA later | No | No for current staging QA | No | No | No action now; do not run mobile builds unless mobile is brought back into scope. |
| EAS project configured | Available but skipped for now | Expo project ID `c1b85739-4865-4662-928a-9fbfa0c583b4`; EAS preview env | Mobile preview build readiness | EAS build and device install QA later | No | No for current staging QA | No | No | No action now; keep as future/mobile follow-up evidence. |
| Apple developer access | Skipped for now | Apple Developer team/App Store Connect | Swift signing/private release/TestFlight | Signed iOS/private release QA later | No | No for current staging QA | No | No | Paid Apple Developer account needed later. |
| Signing/team access | Skipped for now | Xcode project signing settings, Apple Developer team | Native iOS device/TestFlight build | Archive/sign/install QA later | No | No for current staging QA | No | No | Revisit after Apple Developer account exists. |
| TestFlight/private release access | Skipped for now | App Store Connect/TestFlight or private distribution | Swift iOS beta QA | TestFlight/private install QA later | No | No for current staging QA | No | No | Revisit after Apple Developer account exists. |
| Production DB URL/access | Missing/Approval needed | Production secret store and SQL rollout env | Production SQL/RLS verification | Production verifier/apply steps | No | No | No | Yes | Provide only after production approval. |
| Production DB URL/access is needed later only | Available | Production remains out of current staging scope | Keep current work staging-only | Prevents production access during staging QA | No | No | No | Yes | Do not provide/use until production phase is approved. |

### Provider Setup Blockers

| Item | Available / Missing / Unknown / Approval needed | Where it is configured or where to check it | What it is needed for | What test/action it unlocks | Whether it blocks PR #185 merge to staging | Whether it blocks current staging QA | Whether it blocks dual GBP/EUR certification | Whether it blocks production only | Exact action needed from Charlie |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| NI/GBP Stripe connected test account | Available | Stripe Connect test dashboard and app payment settings | GBP location payment routing | NI booking/store/refund/subscription tests | No | No for setup; recurring subscription fix now passes on the staging alias | No for completed booking/refund/report filters | No | No account action; account `acct_1TXLFIJz0l5vhl75` is charges-enabled in test mode. |
| Ireland/EUR Stripe connected test account | Available | Stripe Connect test dashboard and app payment settings | EUR location payment routing | Ireland booking/store/refund/subscription tests | No | No for setup; GBP recurring subscription fix now passes on the staging alias; EUR recurring still useful to sample if launch-critical | No for completed booking/refund/report filters | No | No account action; account `acct_1TXLFRJw6CeZq6W1` is charges-enabled in test mode. |
| Both accounts charges-enabled in test mode | Available | Stripe connected account capability/status plus successful test-mode charges/refunds | Test payments on both accounts | PaymentIntent/Checkout Session confirmation | No | No | No | No | No action now; successful GBP/EUR charges, refunds, recurring subscriptions, and manual charges proved both test accounts can process. |
| Stripe staging webhook endpoint | Available | Stripe dashboard webhook endpoint for staging deployment | Deployed webhook reconciliation | Payment success/failure/refund/subscription/store checkout event QA | No | No for setup; still must be exercised by test payments | Yes until certified | No | No action; endpoint `we_1TXKwyFYkU4eJD3SldyfctvJ` configured. |
| Stripe staging webhook signing secret | Available | Vercel Preview branch `staging` env | Signed webhook verification | Deployed webhook QA | No | No for setup; still must be exercised by test payments | Yes until certified | No | No action; staging Preview redeployed after env add. |
| Webhook events configured for payment success/failure/refund/subscription/store checkout | Available | Stripe dashboard webhook event selection | Full payment reconciliation | Webhook success/failure/refund/subscription/store QA | No | No for setup; still must be exercised by test payments | Yes until certified | No | No action; 10 required event types configured. |
| Location-to-Stripe-account assignment | Available | Studio/HQ payment settings and DB records | Correct account routing by location | NI/GBP and Ireland/EUR payment routing tests | No | No | No | No | No action now; staging payments routed NI/GBP to `acct_1TXLFIJz0l5vhl75` and Ireland/EUR to `acct_1TXLFRJw6CeZq6W1`. |
| Account default/fallback configuration | Available | Studio/HQ payment settings, DB records, and routing evidence | Prevent wrong-account fallback | Default/fallback routing and ambiguity checks | No | No | No | No | No action now; dual-account routing and fallback-sensitive payment paths passed on staging. |
| Test card/payment method availability | Available | Stripe test card docs and staging Stripe mode | Test-mode payments | Booking/store/subscription/manual charge tests | No | No for cards; hosted store Checkout success remains manual/browser-blocked | No for completed booking/refund/report filters | No | No card action; `pm_card_visa` and declined-card test methods were used successfully. |
| Ability to inspect Stripe dashboard for connected-account customer/payment/refund records | Available/PARTIAL | Stripe API evidence and connected-account IDs; dashboard screenshots optional | Verify account-scoped customer/payment/refund records | Dual-account evidence capture | No | No | No | No | No action for current staging QA; Stripe API/account-scoped evidence is recorded, while dashboard screenshots remain optional/manual before production. |
| Supabase private evidence storage bucket | Missing/Unknown | Supabase storage buckets and staging env | Legal evidence PDF artifact storage | Form signing/storage/resend evidence QA | No | Yes for forms evidence QA | No | No | Confirm/create private evidence bucket. |
| Supabase storage env vars configured for staging | Missing/Unknown | Staging env vars and Supabase project settings | Durable form artifact upload | Live signed-PDF storage verification | No | Yes for forms evidence QA | No | No | Configure staging storage env vars. |
| Resend staging/test domain | Available | Resend API/dashboard and staging env | Email delivery | Form, booking, marketing, notification email QA | No | Yes for email paths until tested | No | No | Use verified `notify.thecurrent.app`; provide approved test inboxes before sending. |
| Resend verified sender/domain status | Available | Resend domain verification dashboard | Correct sender routing | Sender-domain and delivery checks | No | Yes for email paths until tested | No | No | Verified domain found: `notify.thecurrent.app`. |
| Resend inbound routing | Missing/Unknown | Resend inbound route config/webhook | Email replies into inbox/automation stop | Inbound email reply QA | No | Yes for inbox/automation email paths | No | No | Configure/provide inbound routing. |
| Twilio staging/test number | Skipped for now | Twilio console and staging env | SMS send/reply/STOP | SMS delivery and inbound reply QA later | No | No for current staging QA | No | No | No action now; revisit when Twilio is back in scope. |
| Twilio credentials for staging | Skipped for now | Staging env and Twilio console | SMS provider access | Test SMS sends and inbound webhook checks later | No | No for current staging QA | No | No | No action now; revisit when Twilio is back in scope. |
| Twilio inbound webhook configured | Skipped for now | Twilio console webhook URL | STOP/reply handling | Inbound SMS and automation-stop QA later | No | No for current staging QA | No | No | No action now; revisit when Twilio is back in scope. |
| Instagram staging/test credentials | Partial/Unknown | Instagram/Meta app dashboard and staging env | Instagram OAuth/social flows | Instagram OAuth/webhook/auto-DM QA | No | Only if launch-critical | No | No | Vercel env can start OAuth with the current staging redirect; Meta dashboard access/allowed redirects are still needed if Instagram is launch-critical. |
| Instagram OAuth redirect configured | Available/PARTIAL | Vercel Preview env and Meta app OAuth redirect settings | OAuth callback correctness | Instagram OAuth QA | No | Only if launch-critical | No | No | Staging Preview branch env now returns the current staging callback for studio and teacher OAuth-start; confirm the same callback is allowed in the Meta app dashboard before real OAuth completion. |
| Instagram webhook configured | Missing/Unknown | Meta app webhook settings | Provider event handling | Instagram webhook QA | No | Only if launch-critical | No | No | Configure staging Instagram webhook. |
| TikTok staging/test credentials | Skipped for now | TikTok developer app and staging env | TikTok OAuth/social flows | TikTok OAuth/webhook QA | No | No for current staging QA | No | No | No action now; revisit when TikTok is back in scope. |
| TikTok OAuth/webhook setup | Skipped for now | TikTok developer dashboard | TikTok callbacks/events | TikTok provider QA | No | No for current staging QA | No | No | No action now; revisit when TikTok is back in scope. |
| Vercel CLI/env access | Available | Local authenticated `vercel` CLI linked to `soulflow/pilates-v4` | Staging env verification without printing secrets | Verify deployed staging env names/presence and scheduler-related configuration | No | No for env listing; individual missing provider vars may still block provider QA | Partial | No | No action for CLI access; continue redacting values. |
| Vercel cron/staging scheduler configured | Unknown | `vercel.json`, Vercel dashboard, staging scheduler settings | Scheduled automation/review jobs | Cron/scheduler staging QA | No | Yes for automation cron QA | No | No | Confirm through Vercel CLI/dashboard once access is available. |
| External scheduler/QStash if needed | Unknown | QStash/external scheduler dashboard and env | Routes not covered by Vercel cron | External automation job QA | No | Yes for automation cron QA | No | No | Confirm whether external scheduler is used and provide access/config. |
| Automation cron env vars | Missing/Unknown | Staging env vars and cron inventory | Safe cron execution | Staging cron tests | No | Yes for automation cron QA | No | No | Configure/provide cron env vars. |
| Ability to verify scheduled jobs | Missing/Unknown | Vercel/external scheduler logs | Evidence that jobs actually run | Scheduled job verification | No | Yes for automation cron QA | No | No | Provide scheduler log access or exported run evidence. |
| Push notification credentials | Skipped for now | Expo/EAS, APNs/FCM, staging env | Device push registration/delivery | Push token/tap-route QA later | No | No for current staging QA | No | No | No action now; revisit when mobile/push is back in scope. |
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
| Feature visibility settings configured | Available | HQ/studio feature visibility settings | Feature gate QA | Hidden/visible role sweep | No | No for covered demo/global/studio checks | No | No | Current demo feature visibility non-leakage was verified on staging; only exhaustive visual sweeps remain optional/manual. |
| Forms configured | Available | Staging form template/request/evidence path in `current-demo-admin` | Forms send/sign/evidence QA | Form lifecycle staging QA | No | No for covered form send/sign/evidence checks | No | No | No action now. |
| Products/store configured | Available | Staging QA store product/order data in `current-demo-admin` | Store checkout/inventory QA | Public/store/add-on payment tests | No | No for covered store checkout/add-on checks | No for covered store/add-on payment certification | No | No action now. |
| Credits/class packs/memberships configured | Available/Partial | Studio pricing/credits/membership settings | Booking, subscriptions, credit restore/forfeit QA | Credits, packs, memberships, cancellation checks | No | No for covered recurring/class-pack/credit/restore paths; mobile-device UX remains future | No for covered dual-location subscription/payment certification | No | Covered recurring subscription, class-pack/credit bookings, and credit restore/profile movement on staging; continue only mobile-device UX or paid-provider refund presentation if launch-critical. |
| Migration source/export status configured | Missing/Unknown | Migration plan/export files | Migration scope decision and import QA | Migration dry-run/import validation if in scope | No | Only if current-goal migration is required | No | No | Provide migration source/export status or mark future goal. |
| Known staging dataset for reports | Available | Staging DB/test studio dataset and owner report APIs | Reliable report totals and drilldowns | Report accuracy and currency separation QA | No | No | No for covered dual-currency filtered certification | No | No action now for GBP/EUR reporting. |
| Ability to compare NI/GBP vs Ireland/EUR reporting | Available | Dual-location staging dataset and report APIs | Dual-currency reporting certification | GBP-only/EUR-only/combined report checks | No | No | No for covered filtered certification | No | No action now. |
| Ability to test combined reports without silently mixing currencies | Available | Known dataset and reporting UI/API | Mixed-currency safety | Combined report QA | No | No | No | No | Owner UI exposes `GBP`/`EUR` only and no all-currency option; no action now. |
| Real studio export files | Missing | Secure export location | Migration import QA | Client/member/subscription/booking/form import tests | No | Yes for migration rehearsal only | No | No | Provide real export files or accept migration as blocked for this run. |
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
| Physical iPhone access | Skipped for now | Real iPhone and install path | React Native and Swift iOS QA | iPhone owner/teacher/client/Swift checks later | No | No for current staging QA | No | No | No action now; revisit when mobile/Swift is back in scope. |
| Physical Android access | Skipped for now | Real Android and install path | React Native Android QA | Android owner/teacher/client checks later | No | No for current staging QA | No | No | No action now; revisit when mobile is back in scope. |
| Mobile owner/teacher/client credentials | Skipped for now | Staging auth/mobile env | Mobile role QA | Device role checks later | No | No for current staging QA | No | No | No action now; revisit when mobile is back in scope. |
| Device log access if needed | Skipped for now | Xcode/Console/Android logs/EAS logs | Debugging device-only failures | Device bug triage later | No | No for current staging QA | No | No | No action now; revisit when mobile/Swift is back in scope. |
| Physical iPhone for Swift | Skipped for now | Real iPhone and signed Swift build | Swift app device QA | Swift physical-device checks later | No | No for current staging QA | No | No | No action now; revisit when Swift is back in scope. |
| Xcode/iOS simulator issue on local Mac noted as local-only blocker | Skipped for now | Local Mac Xcode/CoreSimulator state; GitHub iOS Native Smoke | Prevent local simulator loop | Use GitHub iOS Native Smoke as existing evidence | No | No for current staging QA | No | No | No action now; mobile/Swift is out of current scope. |
| Confirmation that GitHub iOS Native Smoke is acceptable until local Xcode is fixed | Available for skipped mobile scope | This thread and PR #185 GitHub checks | Swift simulator evidence substitution | Keep Swift as future/skipped without local Xcode loop | No | No for current staging QA | No | No | No action now. |
| Test inboxes | Available | Email provider/test inboxes | Email delivery evidence | Form, booking, marketing, notification delivery QA | No | No for setup; email QA still needs execution | No | No | Use `charlie@thecurrent.app` for owner/studio/teacher and `seelobuilds@gmail.com` for client/public booking. |
| Test phone number | Skipped for now | Twilio-verified test recipient/phone | SMS delivery/reply evidence | SMS send, STOP, reply tests later | No | No for current staging QA | No | No | No action now; revisit when Twilio is back in scope. |
| STOP/reply testing ability | Skipped for now | Twilio test number/recipient and inbound webhook | Consent and automation stop QA | STOP/reply SMS checks later | No | No for current staging QA | No | No | No action now; revisit when Twilio is back in scope. |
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
| TikTok Shop beyond provider OAuth/webhooks | Missing/PARTIAL | TikTok Shop/provider dashboard | TikTok commerce launch | TikTok Shop QA | No | No unless separately made launch-critical | No | No | Treat TikTok Shop commerce certification as future unless Charlie explicitly adds it. |
| Migration work beyond available export-file rehearsal | Missing/PARTIAL | Migration exports/source-specific import plan | Automated migration pipeline beyond the current staging rehearsal | Extended import automation and reconciliation | No | No; current goal covers migration rehearsal only when source/export files are available | No | No | Treat unavailable/no-export migration work as blocked or future after recording it. |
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
3. Staging HQ, owner, teacher, client, demo, public booking, and embed test access. Mobile access is skipped for now.
4. Test tenant/studio data with feature settings, classes, forms, products, credits, memberships, and reports dataset.
5. Resend/Supabase storage/scheduler access for provider-backed staging paths, or explicit skip/future decisions for non-critical paths. Twilio is skipped for now.
6. Mobile, push, device, Apple/TestFlight, and Swift physical QA are skipped for now.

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
3. Authenticated staging QA, provider QA, and dual GBP/EUR certification are complete or explicitly accepted as blocked/future. Mobile/device/Swift physical QA is already accepted as skipped for now.
4. Production DB URL/access and production SQL/RLS application are approved.
5. Production env vars are verified.
6. Production deploy, production smoke, and 24-hour monitoring are approved.
7. PR #184/main merge is explicitly approved later.

### Approval-Only Blockers Charlie Can Clear Immediately

- Approve PR #185 merge into `staging`.
- Approve Stripe test-mode payments and confirm no live payments.
- Approve test-only emails and confirm no real marketing blasts.
- Approve staging automation tests.
- Decide whether social provider QA is launch-critical or can be skipped/future.
- Decide whether migration automation is current-goal or future-goal.
- Later only: approve production SQL/RLS, production deploy, production smoke, monitoring, and PR #184/main work.

### Blockers That Need Credentials / Accounts / Devices

- HQ, owner, teacher, client, demo, public booking, and embed staging access.
- Test studio/tenant data, staff, classes, locations, forms, products, credits, memberships, report dataset, and migration exports if in scope.
- Two Stripe connected test accounts, webhook endpoint/signing secret, test payment methods, and Stripe dashboard access.
- Supabase private evidence bucket/storage env.
- Resend staging/test domain, verified sender/domain, inbound routing, and approved test inboxes are available for delivery checks; true mailbox-to-Resend receiving/body-fetch behavior remains manual/provider partial.
- Instagram staging credentials and webhook/OAuth setup if Vercel env/dashboard setup is not enough.
- Vercel/external scheduler access/logs and cron env vars.

### Blockers That Should Become Future Goals Unless Charlie Says Otherwise

- True native Tap to Pay implementation.
- React Native/Expo mobile builds, push/device QA, Apple/TestFlight signing, and Swift physical QA.
- Twilio SMS send/reply/STOP QA.
- TikTok Shop launch certification.
- TikTok OAuth/webhook QA.
- Full competitor migration automation/import reconciliation.
- Public app store submission and production private app rollout beyond staging QA.
- Production/main promotion before staging/provider/Stripe gates pass.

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
| Studio app foundation docs | `docs/studio-branding-app-foundation.md` inspected; app package dry-runs pass, and a staging-env demo artifact generation run produced manifest/assets/Expo env/Swift config/release brief to `/tmp/pilates-current-demo-app-prep-20260516-fixed`. | PASS/PARTIAL | Attach real launch-studio artifacts after onboarding data is final; do not block current staging QA on mobile/device release execution. |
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
| `pnpm test:multi-stripe-routing` | Passed locally and in CI; staging now also has two connected Stripe test accounts and deployed webhook reconciliation evidence. | PASS/PARTIAL | Staging test-mode routing is covered for booking/refund/failure/subscription/manual charge/store/reporting; production/live account review remains production-only. |
| Full reporting regression suite | Reporting tests and CI quality pass; strict authenticated staging rerun with refreshed owner/teacher cookies passed 24/0/0 with data and integrity required. Fresh GitHub reruns on `be8c1679` passed for dedicated Reporting Smoke, CI, and iOS Native Smoke after the reporting smoke timeout was tuned to 45 seconds. | PASS/PARTIAL | Manual report presentation review remains useful before production, but the PR-based reporting timeout is no longer a current blocker. |
| Mobile smoke suite | Local/preview invalid-token and route smoke pass; role checks skip without credentials. | PARTIAL | Provide mobile role credentials/tokens and run on staging. |
| Booking/payment/subscription tests | Booking flow, currency, cancellation, add-on, and multi-Stripe logic pass. Staging booking payment success, refund, failed payment, GBP/EUR recurring subscription create/confirm, 5-pack purchase, credit booking, hosted store Checkout success/expiry, and dual-currency report filters pass. | PASS/PARTIAL | Manual report/dashboard presentation review remains. |
| Forms lifecycle tests | Evidence, audit, storage-path, public security, live private storage, and approved-inbox Resend delivery pass. | PASS/PARTIAL | Manual browser polish and production rollout remain. |
| Marketing/automation tests | Editor, templates, reachability, test-send logic, review automation, staging automation cron auth, and signed inbound reply-stop behavior pass. | PASS/PARTIAL | Real SMS delivery remains skipped; true mailbox-to-Resend receiving/body-fetch behavior remains manual/provider partial. |
| Store/payment tests | Inventory, reservations, checkout, fulfillment tests pass. Deployed Stripe Checkout expiry and hosted success both reconcile through staging. Staging browser review now shows the paid order in public account, owner Store Orders, and owner client-commerce surfaces. | PASS/PARTIAL | Deeper receipt/provider polish remains useful before production. |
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
| Demo-account feature visibility | Demo visibility config, resolver, SQL, and tests exist. Staging reversible HQ settings QA temporarily disabled `storeEnabled` for demo accounts only: `current-demo-admin` lost Store module/API access, non-demo `reformed-ukauseed1` kept Store access, and the original settings were restored. | PASS | No action now for current staging QA; broader role visual sweeps remain optional/manual. |
| Reports visibility | Feature-gate tests, mobile/report route guards, owner report browser QA, and teacher `/teacher/reports` staging browser/API QA. | PASS/PARTIAL | Device/mobile visual QA remains future; owner and teacher web report access no longer block current staging QA. |
| Inbox visibility | Teacher inbox disable and mobile gates covered; staging teacher browser QA for `/teacher/inbox`, `/api/teacher/clients`, and `/api/teacher/inbox` passed after `d18ef638`. | PASS/PARTIAL | Real inbox send/read/unread QA and provider replies remain partial. |
| Community visibility | Feature gate/source coverage. | PASS/PARTIAL | Authenticated browser/mobile sweep. |
| Leaderboards visibility | Feature/source coverage, presentation tests, and authenticated staging desktop/mobile browser/API QA. | PASS | Owner staging QA loaded `/studio/leaderboards` on desktop and mobile, confirmed the visible Leaderboards heading, no Prisma/runtime markers, `/api/leaderboards?type=STUDIO` and `/api/leaderboards?type=TEACHER` both 200 with 4 rows, and no visible/clickable sidebar footer overlap after `9f2105b7`. |
| Marketing visibility | Feature/API/mobile gates and marketing tests. | PASS/PARTIAL | Real provider delivery and browser QA. |
| Social visibility | Feature gates hide surfaces; Vercel Preview has Instagram env names; TikTok is skipped for now. | PARTIAL/BLOCKED | Instagram OAuth/webhook QA if dashboard setup is available. |
| Forms visibility | Global forms-off API/mobile checks and SQL applied. | PASS/PARTIAL | Authenticated browser and live send/sign QA. |
| Store visibility | Route/mobile/store tests pass; staging demo-only disable hid Store for `current-demo-admin` without leaking to `reformed-ukauseed1`, and normal store checkout/browser QA passes after restore. | PASS | No action now for current staging QA. |
| Vault visibility | Vault embed and mobile vault wiring covered. | PASS/PARTIAL | Browser QA with real vault courses/plans. |
| Class-flow visibility | Teacher contribution gates covered. | PASS/PARTIAL | Teacher browser/mobile visual QA. |
| Booking/waitlist/reviews/payments/subscriptions/mobile links | Local route/helper/mobile gates covered. | PASS/PARTIAL | Authenticated role and provider-backed staging QA. |
| Direct API access blocked when disabled | Feature-gate tests cover direct routes/helpers. | PASS/PARTIAL | Staging authenticated/disabled API probes. |

## Phase 2: Booking, Schedule, Waitlist, Credits, Cancellation

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| Single purchases, subscriptions, class packs | `pnpm test:booking:flow-config` covers offer resolution; staging single payments pass; recurring subscription creation/confirmation, 5-pack purchase, and credit booking pass on the staging alias. | PASS/PARTIAL | Hosted/manual browser checkout paths remain useful before production. |
| Vault/course purchases and course embeds | `pnpm test:booking:vault-embed`; tenant-prefixed `/current-demo-admin/embed/vault` rendered on staging. | PASS/PARTIAL | The stale global-style `/embed/vault?studio=current-demo-admin` resolves `subdomain=embed` and should not be used as evidence. Browser QA with real published courses/plans remains useful when the launch catalog is final. |
| Dynamic booking flow by class/slot | Booking flow config tests cover class overrides; staging owner schedule/class-type QA created, edited, rendered, and deactivated a temporary booking-flow-configured class type and class session. | PASS/PARTIAL | Booked-client/checkout permutations remain useful before production, but owner class type/session create/edit/detail/cancel paths have staging evidence. |
| Date selector/timezone consistency | `pnpm test:schedule:timezone` covers local date/DST helpers; staging owner/teacher/public browser and mobile API probes passed on 2026-05-15. | PASS | Studio schedule/detail, teacher schedule/detail, public booking, and mobile schedule date-only filtering have staging evidence. Email booking confirmations have Resend delivery evidence; SMS remains skipped/future with Twilio. |
| Health note/generic note indicators | Schedule alert logic plus staging owner/teacher booked-client browser/API QA pass. | PASS/PARTIAL | Owner and teacher schedule detail both surfaced the booked client's health and class note indicators/text for class `cmp7eoimo0005ksg73z75qeb5`; check-in workflow polish remains useful but no longer blocks current staging QA. |
| Waitlist join/claim/expiry/promotion/staff visibility | Deployed staging flow passed for `current-demo-admin`: capacity-one class `cmp7f0x6w0007tcb8zwtut2b4`, waitlist entry `cmp7f16bg0008hi30mmjxi0mj`, cancellation promotion from booking `cmp7f11ia0005hi304jhw6lb7`, claim booking `cmp7f5c9e000hhi300323h2ez`, staff-visible claimed booking, and expired hold `cmp7f5dp40007slj7p6g1hodd` becoming `EXPIRED`. | PASS/PARTIAL | Mobile-device/Twilio delivery remain skipped/future. First claim-detail fetch hit a transient staging Prisma `P2028` pool timeout and passed on retry, so monitor for recurrence but do not block current staging QA on it. |
| Credits before/after booking/cancellation/profile/email | Mobile credit booking and cancellation policy tests pass; deployed staging credit restore/profile movement passed for booking `cmp7f8u9a000lhi30jrg3cd71` with credits 4 -> 3 -> 4 and `refundStatus=CREDIT_RESTORED`. | PASS/PARTIAL | Mobile-device UX and paid-provider refund presentation remain skipped/future or production-adjacent; current staging credit movement is covered. |
| Cancellation policy and reporting attribution | Cancellation policy and reporting cancellation tests pass. | PASS/PARTIAL | Real Stripe refund/no-refund and report drilldown QA. |

## Phase 3: Clients, Profiles, Inbox, Communications

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| Structured client notes | `pnpm test:client-notes`, UI/routes, and staging owner/teacher role QA pass. | PASS | Owner created note `cmp7doc6r0005otzm9ofhjuwx`; teacher saw it with `canEdit=false` and could not edit it; teacher created/edited own note `cmp7doex70007otzm7b5b0s5r`; owner saw both notes; owner and teacher client profile pages rendered without console/page errors. |
| Compact bookings/commerce tabs | `pnpm test:client-profile:commerce` passes. | PASS/PARTIAL | Browser layout QA with real payments/subscriptions. |
| Client subscriptions/rebilling profile visibility | Approved client `charlie@thecurrent.app` returned active booking plan `cmp6zn0a5000go3p0py2ctctg` from `/api/booking/current-demo-admin/my-subscriptions` and rendered the public account Plans tab with the weekly GBP subscription, class, teacher, location, price, and cancel action. | PASS/PARTIAL | Do not cancel the active evidence plan unless a future run explicitly needs cancellation UX; provider/live subscription management remains production-only. |
| Currency display in profile commerce | Currency propagation tests pass. | PASS/PARTIAL | Multi-currency staging dataset QA. |
| Actual client chat thread and send from profile | Communications/inbox tests pass. | PASS/PARTIAL | Real inbound replies and unread clearing on staging. |
| Teacher inbox disable/quick pills/mobile spacing | Feature gate and layout tests pass. | PASS/PARTIAL | Browser/mobile visual QA and real sends. |
| Support widget avoids CTA overlap | `pnpm test:support-widget:layout` passes; staging owner browser spot-check loaded `/studio/clients/cmp6x9t3y0008rvtkgfaw708k` and `/studio/clients` at 390x844 and 375x667. | PASS/PARTIAL | Bottom-of-scroll profile/list actions had 0 launcher overlaps and the opened support panel stayed inside the mobile viewport. The launcher remains a floating overlay while scrolling, so keep general visual polish as non-blocking. |

## Phase 4: Forms, Waivers, Signing, Legal Evidence

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| Required form fields | Builder/lifecycle evidence tests and UI exist; deployed staging manual request `cmp7mn10v00031msoyzn6m8kv` for approved inbox `charlie@thecurrent.app` rendered and signed every required public field type (`text`, `textarea`, `checkbox`, `select`, `date`, `email`, `phone`, `signature`, `signed_date`). An intentional empty submit returned 400 `QA short answer is required`; completed answers persisted with signed date `2026-05-16`. | PASS | No action for current staging QA. |
| Template edit/delete freezes sent/signed forms | Forms lifecycle/evidence tests pass; staging required-fields template `cmp7mmx9p00011msooxp8rd19` was archived after request `cmp7mn10v00031msoyzn6m8kv` completed and the signed request/evidence remained readable/exportable. | PASS | No action for current staging QA. |
| Send to profile/automation/signup and resend signed copy | Completed staging request `cmp6y98h00013rvtk5amvy9fa` already had delivered request/signed-copy evidence; follow-up owner resend-signed-copy returned `ok=true` for approved inbox `charlie@thecurrent.app` and created manual `SIGNED_COPY_SENT` audit event `cmp7fs4gj000012wihx57dipc` with copy/PDF URLs. Scoped deployed automation attachment QA also passed: automation `cmp7ngxrl000b89zfmjg1rwq8` sent Resend-delivered message `c2354e1c-23e7-442e-9c77-fef93e878a81` with generated form request `cmp7nh9i90004tsibke14hd3z`, and the public form was signed into submission `cmp7nhlum000atsibnw31dxhw` with private evidence storage/audit events. | PASS | No action for current staging QA; signup-triggered form delivery remains optional/future unless launch-critical. |
| Sender domain rules | `pnpm test:email-routing` passes. | PASS/PARTIAL | Verified Resend domain/inbox QA. |
| Secure token/no double sign/admin immutability | Forms evidence tests pass; deployed staging signing completed through the public token for request `cmp7mn10v00031msoyzn6m8kv`, then returned completed/submitted state with immutable evidence hash `6504c8861e5f123c726f4c1a83c7a05b54e522d64949380f53970c62f95ffe89`. | PASS/PARTIAL | Duplicate-sign lock is covered locally; no current staging blocker unless manual browser re-sign proof is required. |
| Signer metadata/timestamps | Audit/evidence tests pass; staging record inspection confirmed completed submission `cmp7mndk600071msonwc2o6v7`, signed evidence JSON, signed date `2026-05-16`, and request audit events for `REQUEST_SENT`, `REQUEST_OPENED`, `REQUEST_SIGNED`, `EVIDENCE_PDF_STORED`, `SIGNED_COPY_SENT`, and `EVIDENCE_EXPORTED`. | PASS | No action for current staging QA. |
| Immutable snapshot, hash, audit log, PDF artifact | Forms evidence/storage/audit tests pass; staging evidence JSON export verified true for request `cmp7mn10v00031msoyzn6m8kv`, PDF export returned 1,677 bytes, and private storage emitted `EVIDENCE_PDF_STORED`. | PASS | No action for current staging QA; production legal/storage review remains production-only. |
| Public signing page branding/mobile | Fresh staging-only manual request `cmp7fo5tx0001kfjkr3mgjezs` rendered `/forms/a0e149bb-add2-4755-bdfe-8d70116e9359` on deployed desktop and mobile, public API returned 200, request moved to `OPENED`, required fields/signature/submit CTA rendered, and screenshots were captured. | PASS | No action for current staging QA. |

## Phase 5: Marketing, Reviews, Growth Academy, Social

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| Campaign create/edit/detail, segments, preview, HTML, templates, test send | Marketing editor/template/reachability/test-send tests pass; deployed owner test-send delivered to approved inbox `seelobuilds@gmail.com` with Resend message `1c2eb34b-9170-4641-8113-98f118298601` and left campaign count unchanged at 2. | PASS/PARTIAL | Email test-send path is covered for approved inboxes; Twilio/SMS is skipped for now. Broader provider/manual delivery review remains optional unless launch-critical. |
| Automations stop on reply/booked and pending cancellation | Automation review tests pass; staging signed inbound Resend webhook cancelled the later pending job in the same run after a client reply; stop-on-booking cancellation is covered by regression tests. | PASS/PARTIAL | True mailbox-to-Resend receiving/body-fetch behavior and broader manual provider delivery review remain partial. |
| SMS consent/reachability | Marketing reachability and Twilio STOP logic covered locally. | FUTURE/PARTIAL | Twilio send/reply/STOP QA is skipped for now. |
| Reviews after X classes, anti-spam, attribution, moderation | Automation review and teacher review tests pass; deployed staging review-request cron/provider QA passed after `09d27de3` fixed long automation reply aliases. Scoped QA automation `cmp7n7mdq0009wkytsasspp2m` queued job `cmp7n7rn30002hvi2zb215fg0` for completed booking `cmp7n7lme000bhvi2l1sj6bsu`, created requested review `cmp7n7r300001hvi2j4kbx5wz`, sent message `cmp7n7wrl0004hvi2trvwedyq` to approved inbox `charlie@thecurrent.app`, and Resend message `621273b2-2ef0-4a21-ab60-06fe50bacb30` reached `last_event=delivered`. | PASS | No action for current staging QA; true reply mailbox body-fetch remains provider/manual partial. |
| Growth Academy comments/private Ask Current/events/coaching/export | Deployed staging owner/teacher/HQ Growth Academy QA passed for module `cmp7fg3sx000130zcjmduhv5r`, teacher registration, owner/teacher comments `cmp7fgk7i000rhi30w48xco91`/`cmp7fglxj000thi30sbdozwar`, teacher Ask Current conversation `cmp7fgpck000uhi30f9ljikcs`, HQ reply `cmp7fgvry000xhi30rq9nmt70`, priority `HIGH`, and status `RESOLVED`; owner, teacher, and HQ browser pages rendered expected text with screenshots. | PASS/PARTIAL | Provider notifications/export polish and in-house training scheduling mutation QA remain useful but do not block current staging continuation unless launch-critical. |
| Instagram OAuth, auto-DM, AI replies, provider webhooks | Vercel Preview has Instagram env names; feature gates exist; studio and teacher OAuth-start return Instagram authorize URLs with client ID, signed state, and the current staging callback. | BLOCKED/PARTIAL | Vercel staging redirect is fixed; real OAuth completion, Meta dashboard allowed redirects, provider webhook event delivery, auto-DM, and manual dashboard QA still require Meta/provider dashboard access if launch-critical. |
| TikTok OAuth, auto-DM, AI replies, provider webhooks | Feature gates exist. | FUTURE/PARTIAL | TikTok is skipped for now. |
| Inspiration tagging/timestamped chronological class-flow refs | Social/inspiration work exists per QA matrix. | PARTIAL/BLOCKED | Provider-backed browser QA. |
| TikTok Shop | Not live-certified. | FUTURE/PARTIAL | Skipped for now. |

## Phase 6: Store, Commerce, Products, Payments, Currency

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| Studio products create/edit/archive/publish/image/variants/inventory/third-party | Store inventory tests and UI exist; deployed staging lifecycle QA created custom product `cmp7lwpgs000113bgnofl0un4` / studio product `cmp7lwqd6000413bgetpsek4v`, verified public store visibility, patched price/title/stock/booking-add-on fields, rendered owner catalog detail with external image URL and 0 console/page errors after `4e13e6a4`, then archived the studio product so it ended inactive and hidden from public store/booking embeds. | PASS/PARTIAL | Core staging lifecycle is covered; broader launch catalog polish remains optional/manual. |
| Stock decrement/out-of-stock/fulfillment | Store reservation/fulfillment tests pass. | PASS/PARTIAL | Live checkout failure/success webhook QA. |
| Public store listing/detail/cart/checkout/success/failure/profile attribution | Store checkout logic passes; staging hosted Stripe Checkout success and expiry both reconcile through deployed webhooks. Public account Orders, owner Store Orders, owner client-commerce, and fresh `/api/store` evidence all show paid order `ORD-20260515-5N2TDL`, `£5.00`, `PROCESSING` / `paid`, connected account `acct_1TXLFIJz0l5vhl75`, and `1 x Staging QA Water`. | PASS/PARTIAL | Deeper receipt/provider polish remains useful before production; this no longer blocks current staging QA. |
| Staff purchase/card on file/in-store/manual/rollback/receipt | Routes/components exist; staging GBP/EUR card-on-file manual charges passed after PR #187. | PASS/PARTIAL | GBP manual charge `cmp7258zu0001rh6ld0u4ax6z` and EUR manual charge `cmp7257pp0001gj6ww2jagro4` succeeded on their respective connected test accounts. Deeper receipt/presentation polish remains useful before production. |
| Booking add-ons | `pnpm test:booking:add-ons` passes; staging public booking checkout browser QA shows `Staging QA Water` add-on with Add control. | PASS/PARTIAL | Live add-on payment/provider polish remains useful before production. |
| Currency USD/CAD/AUD/GBP/EUR/NZD/zero-decimal | `pnpm test:currency` passes. | PASS/PARTIAL | Real Stripe confirmation for GBP/EUR and zero-decimal paths. |
| True Tap to Pay | Placeholder guard exists. | BLOCKED/TODO | Implement and QA Stripe Terminal/Tap to Pay SDK path if launch-critical. |

## Phase 7: Multi-Stripe Accounts And Dual GBP/EUR Studio

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| Enable multi-Stripe and add/label/disable accounts | API/settings logic exists; routing tests pass; staging HQ stripe-account API returns the GBP/EUR test accounts and HQ onboarding manifest reports payment readiness. | PASS/PARTIAL | Manual browser review of account add/disable settings remains useful before production. |
| Assign account by location/currency/default | `pnpm test:multi-stripe-routing`; dual-location runbook. | PASS/PARTIAL | Northern Ireland/GBP and Ireland/EUR staging setup with real accounts. |
| Booking/store/manual/subscription/refund/failed-payment routing | Staging booking success, refund, failed-payment, GBP/EUR recurring subscription create/confirm, 5-pack purchase, credit booking, card-on-file manual charge, non-refundable cancellation, store Checkout success/expiry, and dual-currency filtered/combined-presentation report checks pass. | PASS/PARTIAL | Production/live-account review remains production-only. |
| Account-scoped client Stripe customer | Multi-Stripe tests cover helper logic; staging DB/Stripe QA confirmed approved client `seelobuilds@gmail.com` has distinct GBP customer `cus_UWO4ogIaHr9wqJ` on `acct_1TXLFIJz0l5vhl75` and EUR customer `cus_UWPfLz2CUFFcya` on `acct_1TXLFRJw6CeZq6W1`, each missing from the opposite connected account. | PASS | No action now for staging test mode; production/live-account review remains production-only. |
| Webhook reconciliation by account | Booking refund, failed-payment, recurring, manual-charge, no-refund cancellation, and store Checkout success/expiry all have deployed staging evidence. | PASS/PARTIAL | Production/live account review remains production-only. |
| Reports separate location/currency and avoid silent mixing | Reporting location/currency tests pass; staging GBP/EUR filtered API/browser probes now have active report data for both currencies; owner UI exposes explicit `GBP`/`EUR` options only and no all-currency option. Fresh 2026-05-16 probes returned GBP revenue `13255`, EUR revenue `75`, internal combined total `13330`, a GBP store drilldown row for `ORD-20260515-5N2TDL`, and no GBP store rows in the EUR drilldown. | PASS | No action now for staging test mode; production/live review remains production-only. |
| Mobile bootstrap receives payment/location/currency | Mobile tests cover route/bootstrap helpers. | PARTIAL | React Native and Swift staging/device QA. |
| Safe to use live today | Staging-certified only. | PASS/PARTIAL | The dual GBP/EUR runbook is satisfied for staging/test mode. Production/live use still requires explicit production approval, production SQL/env/webhook verification, live-account checks, production smoke, and monitoring. |

## Phase 8: Reporting, Dashboard, Analytics, Leaderboards

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| Clickable drilldowns with graph/table/ranges | Reporting drilldown tests and UI wiring exist; authenticated staging owner Revenue drilldown loaded remote detail rows on 2026-05-15. | PASS | Keep broader manual presentation polish optional; no current staging blocker for owner revenue drilldown. |
| Revenue/bookings/attendance/fill/retention/instructors/marketing/social/cancellations/refunds/location/currency | Reporting suite and matrix list coverage; fresh staging API/browser cross-checks verified GBP, EUR, combined internal totals, GBP store revenue attribution, and separate GBP/EUR no-refund cancellation drilldowns. | PASS/PARTIAL | Dashboard/mobile device visual QA remains skipped/future; current staging web/API reporting blockers are cleared. |
| Performance split/timing logs/auto-refresh | Reporting performance tests and headers/logs exist; deployed owner report control QA passed after `57458f7d`; fresh store/reporting browser QA on 2026-05-16 rendered GBP and EUR report views with 0 console/page errors. | PASS/PARTIAL | Agreed response-time targets remain product/operator polish before production. |
| Dashboard colors/date pickers/quick actions | Authenticated staging owner browser QA passed after `57458f7d` fixed dashboard timezone hydration; docs-head deployment `https://pilates-v4-i72ashj6e-soulflow.vercel.app` is now assigned to the canonical staging alias. | PASS | `/studio` rendered Dashboard, Today's Overview, Add Client, Add Class, View Schedule, Messages, Marketing, and Reports quick actions with 0 console/page errors; `/studio/reports` rendered the report controls with 0 console/page errors. A final quick alias sanity check on the docs-head deployment still returned `/studio` 200 with Dashboard/Add Client visible and 0 console/page errors. Screenshots: `/tmp/pilates-owner-dashboard-visual-fixed-alias-staging.png`, `/tmp/pilates-owner-reports-controls-fixed-alias-staging.png`. |
| Website analytics and Clarity | Local analytics tests passed; deployed staging root loaded Clarity and first-party website analytics tracked custom QA event `staging_website_analytics_qa_1778882540509`. | PASS/PARTIAL | Staging verified `script#microsoft-clarity`, the `clarity.ms/tag/w4af4j7le3` script, `window.clarity`, `/api/studio/website-analytics`, `/api/analytics/script/[trackingId]`, and `/api/analytics/track`. The expected unauthenticated public booking `/me` 401 remains non-blocking noise when no client cookie exists. Production heatmap/dashboard review remains production-only. |
| Leaderboards contrast/banner/readability | Leaderboard tests plus authenticated staging desktop/mobile browser/API QA pass. | PASS | Staging screenshots `/tmp/pilates-leaderboards-desktop-staging.png` and `/tmp/pilates-leaderboards-mobile-staging.png` captured readable leaderboard surfaces; page/API checks passed and the sidebar footer remained the top clickable element where visible. |

## Phase 9: React Native / Expo

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| Owner workspace/dashboard/schedule/clients/reports/inbox/store/payments/marketing/social/forms | Mobile route/type/lint tests pass. | FUTURE/PARTIAL | Skipped for current goal; run EAS/device owner QA when mobile is back in scope. |
| Teacher schedule/class details/clients/notes/inbox/reports/class flows/social/Growth | Route/gate tests pass. | FUTURE/PARTIAL | Skipped for current goal; run device QA with teacher credentials later. |
| Client bookings/plans/store/inbox/profile/forms | Client store/vault/compliance tests pass. | FUTURE/PARTIAL | Skipped for current goal; run device QA with client credentials later. |
| Feature gates/branding/typography/privacy/terms/push/multi-Stripe | Mobile tests cover several gates and links. | FUTURE/PARTIAL | Skipped for current goal; run EAS builds, push token/tap routing, device QA, and multi-currency bootstrap QA later. |
| EAS iOS/Android preview and production builds | EAS project/env now exist, but builds are not run. | FUTURE/PARTIAL | Skipped for current goal; run preview builds when mobile is back in scope. |

## Phase 10: Swift iOS

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| Live bootstrap/auth/session/role nav/feature flags/branding/links | Swift foundation tests/build and CI smoke pass. | FUTURE/PARTIAL | Skipped for current goal; simulator visual QA and physical iPhone QA later. |
| Schedule/reports/inbox/class flows/store/payments/handoff | Foundation/navigation exists. | FUTURE/PARTIAL | Skipped for current goal; role-path QA and web handoff verification later. |
| Bundle/icon/splash/privacy/terms/support/deletion/review notes | Compliance docs and metadata wiring exist. | FUTURE/PARTIAL | Skipped for current goal; Apple private/TestFlight setup later. |
| Swift build/test | `swift build` and `swift test` pass. | PASS | Rerun after Swift changes. |
| Local iOS simulator build | Blocked by local CoreSimulator/Xcode mismatch. | FUTURE/BLOCKED | Skipped for current goal; update Xcode/iOS simulator components later if needed. |
| Physical iPhone/TestFlight/private distribution | Not run. | FUTURE/BLOCKED | Skipped for current goal; requires paid Apple Developer account/devices later. |

## Phase 11: HQ Onboarding And App Generation

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| Studio creation/migration source/branding/typography/app config/readiness checklist | Manifest/app package dry-runs pass for demo studio; staging-env artifact generation to `/tmp` passes for `current-demo-admin` with app package ready, no validation errors, and both GBP/EUR Stripe test accounts included. | PASS/PARTIAL | Real studio onboarding QA with actual launch-studio locations, staff, email, social, and migration data remains future/manual. |
| Manifest, Expo env/config, Swift plist/xcconfig, assets, release brief, status | Staging-env artifact generation created `studio-onboarding-manifest.json`, app assets, `.env.studio.current-demo-admin`, release checklist, Swift plist/xcconfig, and `mobile-release-brief.md` under `/tmp/pilates-current-demo-app-prep-20260516-fixed`; the CLI exporter now selects `multiStripeAccountsEnabled` and `stripeAccounts` so payment readiness matches the HQ onboarding API. | PASS/PARTIAL | Mobile builds/devices/TestFlight remain skipped/future; repeat artifact generation for the real launch studio when mobile release returns to scope. |
| Current staff can onboard without tribal knowledge | Docs/checklists improved. | PARTIAL | Human dry-run with real studio and migration data. |
| Competitor/member import automation | Not currently launch-certified. | FUTURE/PARTIAL | Future goal unless user makes import automation part of immediate launch. |

## Provider, Device, Manual, And Production Gates

| Requirement | Evidence | State | Done means / next action |
| --- | --- | --- | --- |
| Authenticated staging role QA | HQ browser/API smoke, owner smoke, studio-content smoke, reporting smoke, authenticated mobile owner/teacher/client API smoke, and teacher web reports/schedule/inbox browser QA pass on staging. Fresh 2026-05-16 current-route reruns on `0d5bc8b0` passed owner flow 6/0/0, studio-content 12/0/0, HQ page/API smoke, mobile API 33/0/0, and browser runtime smoke for public booking/embed/vault/store, owner dashboard/store/reports/settings-forms/social, teacher dashboard/reports/class-flows/social, client account/store/book/embed, and HQ pages with 0 runtime-smoke failures. Follow-up docs-only head `83ecaaf3` is also green in GitHub and Ready on Vercel. | PASS/PARTIAL | Manual device visual QA remains skipped/future; embed-specific user checks are covered for the demo tenant and should be repeated for the real launch tenant when data is final. |
| Stripe test mode with webhooks | Staging webhook, two connected test accounts, dual GBP/EUR PaymentIntents, booking confirmation, full refund, recurring subscriptions, failed payment, manual charge, non-refundable cancellation, store Checkout success/expiry, account-scoped store revenue, and filtered reporting checks passed. | PASS/PARTIAL | Production/live account review remains production-only. |
| Double Stripe GBP/EUR live-certification | NI/GBP and Ireland/EUR test accounts are charges-enabled and mapped to QA locations; deployed booking payment/refund flow, recurring subscriptions, manual charges, non-refundable cancellations, store checkout, account-scoped customer/store reporting, and filtered reporting checks passed for both currencies. | PASS/PARTIAL | Staging test-mode certified for filtered flows; production live readiness still needs production approval and real/live account review. |
| Resend delivery/inbound replies | Verified `notify.thecurrent.app`; marketing test-send, booking confirmations, form request, and signed-copy email delivered to approved inboxes, including follow-up marketing message `1c2eb34b-9170-4641-8113-98f118298601` to `seelobuilds@gmail.com`. A 2026-05-16 provider check still reports `notify.thecurrent.app` verified. Signed inbound Resend webhook created an inbound message and cancelled pending automation follow-up `cmp72ekiy0005apuznmxoxy6t`. | PASS/PARTIAL | True mailbox-to-Resend receiving/body-fetch behavior remains manual/provider partial. |
| Twilio SMS send/reply | Consent/STOP logic tests pass. | FUTURE/PARTIAL | Skipped for current goal; revisit when Twilio is back in scope. |
| Instagram live OAuth/webhooks | Authenticated staging provider status reports Instagram ready, webhook token configured, QStash configured, and trending content present. Studio and teacher OAuth-start return Instagram authorize URLs with the current staging callback, and the staging-safe webhook verification challenge returns 200. | PARTIAL/BLOCKED | Vercel staging redirect is fixed; real OAuth completion, Meta dashboard allowed redirects, webhook delivery, and auto-DM/manual dashboard QA still require Meta/provider dashboard access if launch-critical. |
| TikTok live OAuth/webhooks | Feature gates exist. | FUTURE/PARTIAL | Skipped for current goal. |
| Expo push delivery | Not run. | FUTURE/PARTIAL | Skipped for current goal. |
| Real iPhone/Android QA | Not run. | FUTURE/PARTIAL | Skipped for current goal. |
| Swift physical iPhone/private release | Not run. | FUTURE/PARTIAL | Skipped for current goal. |
| Production SQL/RLS | Not touched. | BLOCKED | Explicit production approval and production DB URL. |
| Production smoke and 24h logs | Not run. | BLOCKED | Only after current staging/provider/Stripe gates pass and production is explicitly approved. |

## Minimal Next Actions Before Any Live Dual-Currency Studio

1. PR #185 is already merged to `staging`; do not repeat this merge and do not touch PR #184/main.
2. Post-merge staging SQL/RLS verifier has passed; rerun only if SQL/config changes.
3. HQ, owner, teacher, client, and public booking/API access are available for `current-demo-admin`; embed/manual browser checks can continue where useful.
4. Dual Northern Ireland/GBP and Ireland/EUR Stripe test-mode booking/refund/store/reporting certification has passed on staging.
5. Continue targeted checks for true mailbox-to-Resend receiving/body-fetch behavior only if launch-critical and manual browser surfaces where still useful. If Instagram is launch-critical, the Vercel staging redirect is now fixed; next confirm the callback in Meta dashboard allowed redirects, then run real OAuth/dashboard/webhook checks.
6. Keep Twilio, TikTok, React Native/Expo mobile builds, push/device QA, Apple/TestFlight signing, and Swift physical QA as future/skipped items for now.
7. Migration automation rehearsal is future/blocked until real export files/source mapping are provided.
8. The GitHub PR-based Reporting Smoke timeout lane has passed after the 45-second timeout tune; current deployed-staging strict reporting evidence also passes. PR #184/main still must not be merged without approval.
9. Only then consider production SQL/RLS, production deploy, production smoke, and 24-hour log monitoring after explicit production approval.
