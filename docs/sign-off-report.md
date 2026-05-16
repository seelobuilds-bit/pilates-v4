# Release Sign-Off Report

Date: 2026-05-14
Project: Pilates v4
Branch: codex/platform-completion-integration
Commit: latest `origin/staging` plus integrated platform-completion clusters

## Summary

Release is **not yet ready for main merge or production**. PR #185, PR #186, and PR #187 are merged to `staging`; post-merge staging SQL/RLS verification passed, authenticated staging/API checks passed where credentials are available, Resend approved-inbox delivery passed, dual GBP/EUR Stripe test-mode booking/refund/webhook/recurring/manual-charge/non-refundable-cancellation certification passed, and HQ onboarding app-package artifact generation now passes for the demo studio with both GBP/EUR test accounts included. Production/main remain blocked, migration exports are missing, Instagram still needs provider-dashboard OAuth/webhook/manual behavior evidence if launch-critical, and TikTok/Twilio/mobile-device/Apple/Swift physical QA are explicitly skipped for now.

This is not a production sign-off. Production still requires provider/webhook verification, explicit confirmation that the target staging and production databases have every required SQL file applied, and approved production smoke. TikTok, Twilio, React Native/Expo mobile builds, push/device QA, Apple/TestFlight signing, and Swift physical QA are skipped for now and should not block the current staging continuation.

## Continuation And Blocker Map

The canonical access/blocker/approval map is in `docs/platform-completion-prompt-artifact-checklist-2026-05-14.md` under "Access / Blocker / Approval Matrix". Use that matrix before continuing staging QA.

Continuation rules:

1. Work only on PR #185 and `staging` unless Charlie explicitly approves production or `main`.
2. Record any approval, credential, provider setup, test account, test data, device, manual QA, or production-only blocker and continue to the next unblocked staging item.
3. Do not stop at the first blocker.
4. Do not loop on extra docs, polish, repeated checks, or tiny cleanup.
5. At the end, produce one consolidated blocker report.
6. Do not touch production, `main`, or PR #184 without explicit approval.

Minimum blockers by outcome:

- PR #185 staging merge: complete. PR #185 merged into `staging` at `a4f099ff31e88a0d42d9f8260ef59fded0b2a318`; `main` and PR #184 remain untouched.
- Staging QA: post-merge SQL/RLS, owner/studio/reporting smoke, HQ API smoke, public booking smoke, and authenticated owner/teacher/client mobile API smoke passed. Remaining staging QA is targeted provider/manual coverage, not merge readiness.
- Dual GBP/EUR certification: complete for staging test mode. Two charges-enabled connected test accounts, QA locations, account assignments, webhook endpoint/signing secret/events, GBP/EUR test payments, booking confirmations, refunds, and webhook reconciliation passed.
- Production/main: remains production-only and blocked until Charlie explicitly approves production SQL/RLS, env verification, deploy, smoke, monitoring, and later PR #184/main work.

## Completed Remediation Scope

- Launch-readiness QA matrix and plain-English deferred backlog refreshed.
- Social/Growth Academy routes now respect the HQ/studio social feature gate.
- Studio dashboard quick actions and report datapoints now respect feature visibility for inbox, marketing, and reports.
- Feature-gate matrix expanded to cover social feature keys, studio/teacher dashboard guards, mobile links, and gated social API routes.
- Demo-specific feature visibility now has a separate HQ-controlled config layer that applies only to the configured demo studio after global and studio-level visibility.
- Forms, class-flow teacher contribution, marketing segments, mobile smoke, multi-Stripe routing, build, typecheck, lint, and RLS/schema readiness were rechecked locally.
- Native iOS has a dedicated macOS CI workflow for Swift package and simulator app builds when iOS files change, and the workflow now targets both `staging` and `main` PRs.
- HQ onboarding manifest/app package readiness now surfaces validation errors, expected artifacts, release checklist links, payment readiness, and prep commands; a staging-env demo artifact run generated the manifest, assets, Expo env, Swift config, release checklist, and release brief into `/tmp/pilates-current-demo-app-prep-20260516-fixed` with `appPackageReady=true`, `validationErrors=[]`, and both GBP/EUR Stripe test connected accounts included.
- Swift native feature availability now matches the bootstrap payload, decodes newly added flags with backwards-compatible defaults, and role tabs hide disabled modules before simulator/device QA.
- Added a read-only `pnpm db:verify:sql-rls` verifier for required standalone SQL expectations and public-table RLS coverage.
- Platform completion Cluster B started: schedule date-only filters now resolve against studio/location timezones instead of server-local midnight, with dedicated DST regression coverage.
- Cluster B cancellation work continued: web/mobile cancellation policy outcomes now share credit restore/forfeit semantics; mobile cancellation also triggers waitlist promotion, cancellation email paths, and in-app outcome messaging. Client booking-list previews now include structured refund/credit policy data before cancellation, and cancellation emails use payment-currency formatting for refund amounts.
- Integrated the validated client communications, forms evidence, Growth Academy support/registration, marketing/review automation, store inventory/reservation, mobile route gate, multi-Stripe customer scoping, waitlist notification, and leaderboard ordering clusters into `codex/platform-completion-integration`.
- Forms evidence now includes on-demand signed evidence PDF export, signed-copy emails include the evidence PDF link, and signing attempts private signed-PDF artifact storage when Supabase storage is configured; live staging storage verification, approved-inbox delivery, and automation-triggered form attachment/signing have passed, while production legal/storage/provider review remains production-only.
- Forms now attempt append-only audit-event recording for request sent, first opened, signed, signed-copy sent, and evidence exported. The additive SQL table has been applied to staging; deployed staging required-field signing recorded sent/opened/signed/PDF-stored/signed-copy/export audit events, while production rollout plus final legal review remain required before production sign-off.
- React Native route parity tightened: client Plans is now accepted by the app route guard, teacher Reports/Inbox tabs respect teacher feature flags, client Vault list/detail use live client-vault APIs, and native client Store now exposes client-safe listing/detail screens with web checkout handoff.
- React Native schedule credit booking tightened: schedule list/detail now receive available-credit action metadata, explain whether a paid class will use 1 credit or needs web checkout, and call the native booking endpoint when credits are available.
- Mobile compliance link parity tightened: shared bootstrap now emits an account-deletion URL, React Native Profile exposes support/privacy/terms/account deletion from bootstrap metadata, Swift Profile decodes the same deletion handoff while staying backwards-compatible with older link payloads, and the web account destination now shows an explicit non-destructive deletion request panel with policy and prefilled support email handoff.
- Teacher inbox feature visibility tightened: the teacher inbox remains hidden/blocked when owner-disabled, and the embedded Social tab now hides when Social is disabled rather than exposing a dead provider surface.
- GitHub `quality` now runs the mobile client Store regression and the iOS native workflow guard before the production build step.
- Reporting drilldown hardening continued: `/api/studio/reports/metrics/[metricId]` returns server-backed metric metadata, summary, series, and row-level detail rows for the core owner report metrics, and the owner report modal now fetches and displays those rows using the selected period/location/currency.
- Commerce currency hardening started: booking/subscription payment creation, confirmation, class-pack auto-renew, session readback, admin cancellation refunds, and Stripe webhook refund/invoice paths now use the shared Stripe minor-unit helper instead of hardcoded `/100` or `*100` math.
- Public store checkout hardening started: customer storefront orders now create connected-account Stripe Checkout Sessions, link to STORE-origin Payment rows, redirect from the cart to Stripe, and reconcile paid, failed, expired, and refunded order states through Stripe webhooks.
- Booking add-on hardening started: public and embedded booking checkout now surface products marked for booking embed, including drinks/extras with studio-custom labels, and add them to the Stripe-backed public store cart.
- Reporting commerce attribution continued: paid store orders now flow into owner web/mobile revenue totals, previous-period comparisons, six-month trends, revenue source rows, and revenue drilldown rows. Owner web reports now support net revenue vs gross sales modes so refunded amounts can be excluded or included consistently in totals, series, and drilldowns.
- Store dashboard stat alignment continued: web and mobile store revenue cards now sum paid order totals instead of nullable studio earnings, matching the checkout/reporting gross-sales view.
- Reporting non-refundable cancellation metrics now share one covered calculation path for owner summary, trend series, and drilldown rows, including exclusion of refunded or non-policy cancellations.
- Reporting instructor table sorting now uses a shared covered helper across live and demo owner reports, including all richer instructor columns.
- Reporting performance observability now adds `Server-Timing` and `X-Report-Duration-Ms` headers plus structured load/build/fallback timing logs to owner report responses; the owner report page already auto-loads and refreshes on filters/manual return-to-tab behavior.
- Owner dashboard/report visual QA found and fixed a staging React hydration error: `57458f7d` makes owner dashboard class date/time labels use the studio timezone, the fixed Vercel deployment was assigned to the staging-only alias, and `/studio` plus `/studio/reports` now render owner quick actions and report controls with zero console/page errors on the canonical staging URL.
- Website analytics/Clarity staging QA passed: Clarity loads on the deployed root page, the owner website analytics config/script endpoints respond, and a staging custom event posted through `/api/analytics/track` appeared in owner website analytics recent events. Production heatmap/dashboard review remains production-only.
- Latest staging SQL/RLS verification after the reporting-timeout workflow tune passed with 25 standalone SQL files checked, 119 public tables checked for RLS, 0 public tables with RLS disabled, and 0 flagged anon/authenticated grants. Production SQL/RLS was not run.
- Reporting preset date windows now use calendar-day boundaries so one-day/today-style requests start at local midnight instead of including the previous 24 hours.
- Leaderboard contrast hardening now normalizes configured colors and chooses readable foreground text for accent panels and text accents in the active studio leaderboard route.
- Tap-to-pay truth-in-product hardening now keeps pending in-person collection records non-card-present until a real Stripe Terminal/Tap to Pay SDK collection path can reconcile provider evidence.

## Validation Results

- `pnpm typecheck`: pass.
- `pnpm lint`: pass with 0 errors and 0 warnings after warning-baseline cleanup.
- `pnpm test:currency`: pass.
- `pnpm exec prisma validate`: pass.
- `SQL_RLS_DATABASE_URL="$SQL_RLS_DATABASE_URL" pnpm db:verify:sql-rls`: pass against staging on 2026-05-14 after applying `add_demo_feature_visibility_config.sql`, `add_client_marketing_consent.sql`, and `add_client_form_audit_events.sql`. Latest run checked 25 standalone SQL files, 119 public tables, 0 public tables with RLS disabled, and 0 flagged anon/authenticated grants. Production was not touched.
- `pnpm db:verify:sql-rls` rerun with `SQL_RLS_DATABASE_URL` forced to the staging direct URL after the reporting-timeout workflow tune: pass, again checking 25 standalone SQL files, 119 public tables, 0 public tables with RLS disabled, and 0 flagged anon/authenticated grants. Production was not touched.
- 2026-05-16 current staging SQL/RLS rerun using the Vercel Preview database URL: pass, again checking 25 standalone SQL files, 119 public tables, 0 public tables with RLS disabled, and 0 flagged anon/authenticated grants. Production was not touched.
- 2026-05-16 resumed staging continuation on `0d5bc8b0`: GitHub `CI`, `Reporting Smoke`, and `iOS Native Smoke` passed; `https://staging.thecurrent.app` was usable without obvious Prisma/runtime errors across public, owner, teacher, client, embed, and HQ browser routes; public smoke, booking/payment/subscription boundary smoke, owner flow 6/0/0, studio-content 12/0/0, HQ API/browser smoke, authenticated mobile API 33/0/0, staging SQL/RLS, provider setup smoke, and cron auth smoke all passed. Follow-up docs-only evidence commit `83ecaaf3` also has green GitHub `CI`, `Reporting Smoke`, and `iOS Native Smoke`; Vercel deployment `dpl_B1Pbmf9NSkj4SvK4ao8TzvZmmmRV` is Ready and aliased to `https://staging.thecurrent.app`. Production, `main`, and PR #184 were not touched.
- 2026-05-16 Vercel/current-route smoke: `https://staging.thecurrent.app` pointed to Ready deployment `dpl_3JbK2u26K1RfJgMGgSpGf1UXdV8X` for docs commit `c0ff5ab2`; `/`, `/current-demo-admin`, public booking, embed, store, account, tenant vault embed `/current-demo-admin/embed/vault`, demo store, and book-demo routes returned 200 without Prisma/runtime markers.
- 2026-05-16 current authenticated browser/API smoke: owner flow passed 6/0/0, studio-content surface passed 12/0/0, HQ pages/APIs returned 200, authenticated mobile API smoke passed 33/0/0, and a browser role sweep passed for owner dashboard/schedule/inbox/marketing/social/store/reports/settings-forms, teacher dashboard/schedule/inbox/reports/class-flows/social, client account/book/store/embed, and tenant vault embed using existing demo credentials.
- 2026-05-16 provider setup checks: GBP/EUR Stripe connected test accounts are active/charges-enabled/details-submitted and mapped to QA locations; the staging Stripe webhook is enabled with all events handled by the deployed route; Resend `notify.thecurrent.app` is verified; Supabase `uploads-private` is private; deployed cron auth blocked anonymous requests and returned 200 for authorized leaderboards, review-request resync, and automations.
- `pnpm qa:provider-preflight:report`: report-only provider/device readiness preflight. It enumerates the exact env/evidence flags still required for SQL/RLS, Stripe, Resend, Twilio, Supabase evidence storage, automation cron, Instagram, TikTok, Expo/mobile, Swift/private release, authenticated staging QA, and production smoke. Strict `pnpm qa:provider-preflight` remains blocked until those credentials, dashboards, devices, and sign-offs are actually present.
- `pnpm test:platform-audit`: pass. Static guard confirms the completion audit covers named docs, phases 1-11, required local QA gates, provider/device blockers, mobile/native codebases, package scripts, and CI workflow evidence.
- PR #185 was merged to `staging` at `a4f099ff31e88a0d42d9f8260ef59fded0b2a318`; later staging QA/doc commits continue from that merge.
- Post-merge staging smoke: `TEST_BASE_URL=https://pilates-v4-git-staging-soulflow.vercel.app TEST_HTTP_TIMEOUT_MS=25000 pnpm test:smoke` passed.
- Post-merge public booking smoke: `TEST_BASE_URL=https://pilates-v4-git-staging-soulflow.vercel.app TEST_BOOKING_SUBDOMAIN=current-demo-admin TEST_HTTP_TIMEOUT_MS=25000 pnpm test:booking` passed.
- Post-docs-push staging SQL/RLS, public smoke, and booking/payment/subscription guard reruns passed against `https://pilates-v4-git-staging-soulflow.vercel.app`; SQL/RLS again checked 25 SQL files, 119 public tables, 0 disabled RLS tables, and 0 flagged grants.
- Authenticated owner/studio/reporting smoke: owner flow 6/6 passed, studio-content 12/12 passed, and strict authenticated reporting smoke against deployed staging passed with refreshed owner/teacher cookies, data required, integrity required, and skip failure enabled: 24 passed, 0 failed, 0 skipped.
- Authenticated mobile API smoke: synthetic `current-demo-admin` owner/teacher/client logins passed with 33 passed, 0 failed, 0 skipped.
- Authenticated mobile API smoke was rerun after a staging-only demo credential refresh for owner `demo@thecurrent.app` and teacher `amelia.ross@demo.com`; the rerun passed 33/0/0 for owner, teacher, and client `seelobuilds@gmail.com`. Expo/EAS builds and physical-device QA remain skipped.
- HQ API smoke: HQ settings, studios, users, sales leads, leaderboards, onboarding manifest, and stripe account APIs returned 200 on staging.
- Fresh HQ API smoke with current route names returned 200 for settings, studios, users, sales leads, leaderboards, onboarding manifest, and stripe-account APIs.
- HQ app-package CLI generation now matches the HQ onboarding API for payments: `current-demo-admin` manifest generation to `/tmp/pilates-current-demo-app-prep-20260516-fixed` returned payment readiness true, multi-Stripe enabled, default GBP account `acct_1TXLFIJz0l5vhl75`, and EUR account `acct_1TXLFRJw6CeZq6W1`.
- Dual GBP/EUR Stripe test-mode certification: GBP account `acct_1TXLFIJz0l5vhl75` and EUR account `acct_1TXLFRJw6CeZq6W1` are active/charges-enabled in Stripe test mode, mapped to QA locations, and verified through deployed booking payment confirmation, full refund, and webhook reconciliation.
- Account-scoped Stripe customer separation: approved client `seelobuilds@gmail.com` has separate customers `cus_UWO4ogIaHr9wqJ` on GBP account `acct_1TXLFIJz0l5vhl75` and `cus_UWPfLz2CUFFcya` on EUR account `acct_1TXLFRJw6CeZq6W1`; each customer exists in its own connected account and returns `resource_missing` in the opposite account.
- Resend staging delivery: `notify.thecurrent.app` verified; marketing test-send to `charlie@thecurrent.app` delivered with Resend message `4ec70ba5-9638-45af-b8b4-b0381a625ebb`. Follow-up owner test-send to approved inbox `seelobuilds@gmail.com` also delivered with Resend message `1c2eb34b-9170-4641-8113-98f118298601`; campaign count stayed unchanged before/after, so no real campaign blast was sent.
- Resend inbound/reply-stop staging check: signed inbound webhook created inbound message `cmp72f5jb0005rh6la6myl32g`, linked to sent job `cmp72ekgp0003apuzbott6rff`, and cancelled pending automation job `cmp72ekiy0005apuznmxoxy6t` with `skippedReason="Stopped because client replied"`. True mailbox-to-Resend body-fetch behavior remains manual/provider partial.
- Live forms/evidence delivery: form request `cmp6y98h00013rvtk5amvy9fa` was emailed to `charlie@thecurrent.app`, opened, signed, stored as a private PDF artifact in `uploads-private`, exported as verified JSON/PDF, and sent a delivered signed-copy email.
- Supabase storage check: staging has public `uploads` and private `uploads-private` buckets; live signed-form PDF storage passed.
- Store checkout expiry: public store checkout created a GBP Stripe Checkout Session for QA product `cmp6ybj970005k0ui0i33cvau`; expiring it reconciled order `cmp6ybo6f001jrvtk0gff7z4b` to `CANCELLED` and payment `cmp6yboiz001nrvtkmtuspz5j` to `FAILED`.
- Hosted store Checkout success: order `ORD-20260515-5N2TDL` / `cmp72o3ub0004furo0oj5p5qe` completed via hosted Stripe Checkout and returned to the staging account URL; the app reconciled it to `PROCESSING` / `paid`, with app payment `cmp72o47m0008furo7y05iy3q` `SUCCEEDED`, PaymentIntent `pi_3TXNj0Jz0l5vhl7518lZsC0Y`, connected account `acct_1TXLFIJz0l5vhl75`.
- Public account and owner store browser review: staging-only login access for `seelobuilds@gmail.com` allowed the public account Orders tab to show `ORD-20260515-5N2TDL` as `PROCESSING` for `£5.00`; owner `/studio/store` showed `1 Pending Orders`, `£5.00 Revenue`, and the QA product. A fresh 2026-05-16 owner Store Orders browser check also showed `ORD-20260515-5N2TDL` as `PROCESSING` / `Payment paid`, while `/api/store` confirmed the same order contains `1 x Staging QA Water`.
- Deeper embed/store/profile browser review: booking/account/vault embeds rendered without runtime markers, public product detail rendered `Staging QA Water`, public booking checkout rendered `Staging QA Water` as an add-on, owner client commerce showed `ORD-20260515-5N2TDL` with `1 x Staging QA Water`, `£5.00`, `PROCESSING`, `Order details`, and `Payment record`, and owner Store Orders showed the same order with linked paid payment.
- Booking failed-payment path: declined-card PaymentIntent `pi_3TXLqHJz0l5vhl750vFNKXvP` reconciled app payment `cmp6yi0n00021rvtk2g063rn6` to `FAILED`, and no booking was created.
- Recurring booking subscription path: originally failed on staging because Stripe returned invoice `confirmation_secret` without expanded `payment_intent`. A follow-up invoice-refresh/`confirmation_secret` fix now passes on the staging alias `https://pilates-v4-git-staging-soulflow.vercel.app` by creating and confirming PaymentIntent `pi_3TXMl5Jz0l5vhl751NxLuk46`, creating booking `cmp70lq180008vs9wtqb6un3j`, and canceling test subscription `sub_1TXMl4Jz0l5vhl75qXK7XkO1` after verification.
- EUR recurring subscription path: staging sample routed to connected account `acct_1TXLFRJw6CeZq6W1`, created PaymentIntent `pi_3TXMpvJw6CeZq6W11HooNFaB`, app payment `cmp70rzjs000fvs9wxe2fycyg`, booking `cmp70s60p000jvs9w07ayee52`, and canceled test subscription `sub_1TXMpvJw6CeZq6W1rnAlnr4Z` after verification.
- Class pack and credit path: 5-pack PaymentIntent `pi_3TXMrjJz0l5vhl751t1SPEB7` created booking `cmp70ugkf000yvs9ws55amavv` and moved credits 0 -> 4; subsequent credit booking `cmp70vtoa0011vs9wwcyhjfro` required no payment and moved credits 4 -> 3.
- Instagram webhook staging-safe check: valid verification challenge passed and invalid signed POST returned 401.
- Automation runner: 0 pending jobs and `/api/cron/automations` returned 200 with `processed=0`, `sent=0`, `skipped=0`, and `failed=0`.
- Instagram provider status: authenticated staging provider status reports Instagram ready and TikTok missing; studio and teacher OAuth-start return Instagram authorize URLs with client ID, signed state, and the current staging callback. Public smoke and booking/payment/subscription guard smoke passed again after the staging alias moved to the redeployed Preview. Real OAuth completion, Meta dashboard allowed-redirect confirmation, webhook event delivery, auto-DM, and manual dashboard QA remain blocked/partial if Instagram is launch-critical. TikTok remains skipped.
- GitHub PR-based Reporting Smoke for the `staging` -> `main` launch-readiness workflow failed on `7e5b2b2171fdbef2bf9970e4bc5edd142975266a` from the same shared 15-second HTTP timeout class, this time after the logic suite, report pages, seeded-data checks, and studio consistency checks passed. Commit `be8c16791538c6516c3d24424a78fc47df371072` set `TEST_HTTP_TIMEOUT_MS=45000` for the dedicated Reporting Smoke workflow and CI `Reporting smoke` step, matching the strict deployed-staging rerun that already passes 24/0/0. Fresh GitHub reruns on `be8c1679` passed: Reporting Smoke `25944574387`, CI `25944574388`, and iOS Native Smoke `25944574389`.
- Cron staging check: `pnpm test:cron-inventory` passed, `/api/cron/leaderboards` and `/api/cron/review-requests?limit=1` returned 200 with cron auth.
- `pnpm test:sql-rollout-coverage`: pass. Static guard confirms every standalone `prisma/sql/add_*.sql` file is represented in the SQL/RLS verifier and rollout checklist, including form request versioning and signed evidence storage.
- PR #185 `quality` workflow now explicitly includes Prisma schema validation, whitespace, feature-gate, currency, multi-Stripe, booking-flow config, vault embed, cancellation policy, schedule timezone, waitlist notification, client communications/inbox, support/Growth Academy, teacher review, forms evidence/storage/audit/security, store reservation, booking add-on, mobile schedule credit booking, mobile marketing/invoice gates, provider-preflight, SQL rollout coverage, and platform-audit guards.
- `pnpm onboarding:manifest -- --studioId cmmfcmhps0002iunvpv87ctds --out /tmp/current-demo-onboarding-manifest.json`: pass.
- `pnpm onboarding:apps -- --manifest releases/current-demo-admin/studio-onboarding-manifest.json --dry-run`: pass.
- 2026-05-16 staging-env app-package artifact generation to `/tmp/pilates-current-demo-app-prep-20260516-fixed`: pass for manifest, app assets, Expo env, Swift plist/xcconfig, release checklist, and mobile release brief.
- `pnpm build`: pass.
- `pnpm test:feature-gates`: pass.
- `pnpm test:multi-stripe-routing`: pass.
- `swift test` in `ios-swift/CurrentNativeFoundation`: pass.
- `swift build` in `ios-swift/CurrentNativeFoundation`: pass.
- GitHub-hosted `iOS Native Smoke` Swift package and simulator app build: pass.
- Fresh local `xcodebuild -scheme CurrentNativeApp ... -destination 'generic/platform=iOS Simulator' build`: blocked by this Mac's CoreSimulator/Xcode platform mismatch (`CoreSimulator is out of date`; iOS 26.5 platform not installed).
- Authenticated mobile smoke on `http://localhost:3100`: 33 passed, 0 failed, 0 skipped.
- Runtime feature-gate checks: global forms off, studio marketing off, and studio social off passed.
- Forms browser/API lifecycle QA passed locally.
- Class-flow teacher contribution off/on/off API QA passed locally.
- Marketing multi-segment campaign/automation API QA passed locally.
- Marketing automation stop-condition hardening continued: stop-on-booking pending jobs are now proactively cancelled when a matching client books, stop-on-reply remains scoped to later pending jobs in the same run, booking-scoped teacher review creation now recovers from concurrent cron races, and GitHub `quality` now runs the automation review regression.
- Marketing editor hardening continued: campaign create/edit now uses a shared email/SMS composer with raw HTML editing, live sandboxed email preview, SMS preview, variable substitution, and studio color/font branded generated HTML.
- Marketing template management hardening continued: saved message templates now use live studio-scoped APIs for list/create/detail/edit/delete, campaign prefill uses those templates instead of hard-coded fixtures, and campaign/automation template linking now validates studio ownership plus email/SMS channel before storing `templateId`.
- Marketing test-send hardening continued: campaign create/detail now expose owner-only one-recipient email/SMS test sends through a marketing-gated API that uses studio routing, renders preview variables, labels outbound tests, and avoids campaign stat mutation. Deployed staging email test-send to `seelobuilds@gmail.com` returned delivered Resend message `1c2eb34b-9170-4641-8113-98f118298601` from `Atelier Current <current-demo-admin@notify.thecurrent.app>` with campaign count unchanged.
- Studio email sender routing now has a dedicated regression for the notify-domain fallback and verified-custom-domain rule. Form request records persist the resolved sender, form request/signed-copy client emails use studio routing, and automation emails use short job-id reply aliases so Resend accepts reply-to addresses while inbound replies can still resolve the automation job. Live Resend delivery to approved inboxes passed, including review-request automation message `621273b2-2ef0-4a21-ab60-06fe50bacb30` and form-attachment automation message `c2354e1c-23e7-442e-9c77-fef93e878a81`; signed inbound webhook/reply-stop behavior passed, while true mailbox-to-Resend receiving/body-fetch behavior remains manual/provider partial.
- Marketing reachability and consent hardening continued: `Client` now has default-off email/SMS marketing opt-in fields, owner/client signup/profile surfaces can record consent, campaign plus automation sends filter by reachability and consent before sending/counting, signed public opt-out links clear email/SMS consent, and the Twilio SMS inbound webhook clears consent for STOP-style replies while cancelling reply-sensitive automations. The staging SQL is applied; browser QA, provider delivery QA, and legal copy/policy review remain required before production blasts.
- Teacher review moderation hardening continued: owner-configured auto-publish thresholds are exposed in studio settings, default 5-star publishing keeps 4-star and below reviews private until approval, and the moderation API now rejects direct approve/reject attempts unless the review was actually submitted with a rating. This still needs staging browser/provider QA.
- Operational cron readiness continued: `docs/operational-cron-inventory.md` now inventories all five cron routes, Vercel schedules, required secrets, and launch monitoring expectations, with `pnpm test:cron-inventory` added to CI. Staging/prod scheduler and alert verification remain required.
- Store archive safety continued: owner product deletion now archives/unpublishes the studio product and removes it from booking add-ons instead of hard-deleting rows that sold order items still reference. Deployed staging lifecycle QA created, patched, browser-rendered, and archived custom product `cmp7lwpgs000113bgnofl0un4` / studio product `cmp7lwqd6000413bgetpsek4v`; the archived product ended inactive, hidden from booking embeds, and absent from the public store API.
- Store fulfillment hardening continued: owner store orders can now move through processing, shipped, and delivered states from the dashboard, and delivered orders mark order line items fulfilled. `pnpm test:store:fulfillment` was added alongside CI store inventory/checkout coverage; browser and live payment-path QA remain required.
- Store vendor-stock hardening continued: custom product creation preserves brand names and third-party flags, the store dashboard now surfaces booking add-on/drink/partner-brand counts, and third-party catalog products show vendor-managed availability and lead time while API inventory edits remain limited to studio-created products. Deployed staging lifecycle QA confirmed studio-created product image/title/price/stock/add-on updates render on public and owner store surfaces with 0 console/page errors after the catalog detail external-image fix.
- Client profile commerce hardening continued: bookings, subscriptions/rebilling, and purchase/payment history remain compact behind show-more controls, store order payment rows are deduplicated from generic payment history, vault/store commerce rows preserve their relevant currency, and detail/receipt actions are covered by `pnpm test:client-profile:commerce`. Staging browser/profile QA now shows the paid store order, line item, currency, status, and detail/payment controls; deeper receipt/provider polish remains useful before production.
- Public client account order history now carries payment/studio currency from the orders API and formats totals through the shared currency helper instead of a hardcoded dollar symbol.
- Current configured database RLS/schema check: `pnpm db:verify:sql-rls` now verifies required standalone SQL expectations, multi-Stripe tables/columns, form evidence/snapshot columns, feature visibility columns, waitlist notification controls, teacher module toggles, and public-table RLS.
- `pnpm test:schedule:timezone`: pass.
- `pnpm test:cancellation:policy`: pass, including structured client booking-list cancellation policy coverage and payment-currency cancellation email formatting guard.
- `pnpm test:waitlist:notifications`: pass.
- `pnpm test:client-profile:communications`: pass.
- `pnpm test:client-profile:commerce`: pass.
- `pnpm test:mobile-schedule-credit-booking`: pass.
- `pnpm test:inbox:conversations`: pass.
- `pnpm test:forms:evidence`: pass.
- `pnpm test:forms:audit`: pass.
- `pnpm test:automation:review`: pass.
- `pnpm test:marketing:editor`: pass.
- `pnpm test:marketing:templates`: pass.
- `pnpm test:marketing:test-send`: pass.
- `pnpm test:marketing:reachability`: pass.
- `pnpm test:teacher-reviews`: pass.
- `pnpm test:support-conversations`: pass.
- `pnpm test:support-widget:layout`: pass.
- `pnpm test:client-notes`: pass.
- `pnpm test:growth-academy:registration`: pass.
- `pnpm test:store:inventory`: pass.
- `pnpm test:store:inventory-reservations`: pass.
- `pnpm test:store:checkout`: pass.
- `pnpm test:booking:add-ons`: pass.
- `pnpm test:reporting:revenue-summary`: pass.
- `pnpm test:mobile-invoice-gates`: pass.
- `pnpm test:mobile-marketing:segments`: pass.
- `pnpm test:mobile-client-store`: pass.
- `pnpm test:mobile-compliance-links`: pass, including bootstrap/mobile/Swift links and the web account deletion-request destination.
- `pnpm test:ios-native-workflow`: pass.
- `pnpm test:demo-feature-visibility`: pass.
- PR #185 preview core smoke on 2026-05-14: `TEST_BASE_URL=https://pilates-v4-git-codex-platform-completion-integration-soulflow.vercel.app TEST_HTTP_TIMEOUT_MS=25000 pnpm test:smoke` passed landing, login, book demo, demo store, and protected debug Stripe checks after the staging SQL fix.
- PR #185 preview owner/content/mobile unauthenticated smoke on 2026-05-14: anonymous owner/studio-content surfaces redirect to login, invalid mobile bearer token is rejected, and authenticated owner/mobile checks remain skipped until cookies or role credentials are provided.
- PR #185 preview public/demo route sweep on 2026-05-14: public marketing pages and demo schedule/classes/clients/marketing/reports/store/settings/vault/inbox/leaderboards/class-flows/community surfaces returned acceptable 200/redirect statuses.
- `pnpm test:payments:tap-to-pay-placeholder`: pass.
- `swift build` in `ios-swift/CurrentNativeFoundation`: pass.
- `pnpm test:smoke:mobile:auth-routing`: pass.
- `pnpm test:smoke:mobile:routing`: pass.
- `pnpm test:reporting:metric-drilldown`: pass.
- `pnpm test:reporting:non-refundable-cancellations`: pass.
- `pnpm test:reporting:mobile-owner-series`: pass.
- `pnpm test:reporting:date-range`: pass for custom ranges, entity ranges, mobile/studio preset guardrails, and one-day calendar windows.
- `pnpm test:reporting:studio-owner-metrics`: pass.
- `pnpm test:smoke:reporting`: pass with authenticated/deployed tail skipped because owner/teacher cookies were not provided.
- Leaderboard query/response/presentation/score tests: pass, including color normalization and readable-foreground contrast helper coverage.
- `pnpm test:reporting:drilldown-aggregation`: pass for UTC-safe day/week/month/year drilldown buckets and average-mode fill-rate style metrics.
- `pnpm test:reporting:location-filters`: pass for owner report location query wiring, selected-location response metadata, drilldown query parity, class/booking/client/cancellation source filters, and connected-account store revenue filtering.
- `pnpm test:reporting:instructors`: pass for instructor row metrics, richer column data, and shared sort/toggle behavior across every sortable instructor column.
- `pnpm test:reporting:performance`: pass for reporting timing step measurement, response headers, and structured log payloads.
- `pnpm test:smoke:reporting`: logic suite pass; authenticated/deployed regression tail skipped 24 checks because owner/teacher cookies were not provided.
- `pnpm test:booking`: local app reachable; full booking/payment/subscription assertions skipped because default tenant `zenith` was not present.
- `pnpm test:smoke:mobile`: local app reachable; invalid-token rejection passed and role flows skipped because credentials/subdomain env vars were not provided.
- `pnpm --dir mobile typecheck`: pass.
- `pnpm --dir mobile lint`: pass.
- `git diff --check`: pass.
- Draft PR #185 from `codex/platform-completion-integration` to `staging`: GitHub `quality` workflow passed.
- Draft PR #185 from `codex/platform-completion-integration` to `staging`: Vercel preview passed.
- Draft PR #184 from `staging` to `main`: Vercel preview passed.
- Draft PR #184 from `staging` to `main`: GitHub `quality` workflow passed.
- Draft PR #184 from `staging` to `main`: the dedicated `Reporting Smoke` workflow previously failed on a fetch timeout after the report pages, seeded-data checks, and studio consistency checks passed; the deployed staging strict reporting rerun with refreshed owner/teacher cookies passed 24/0/0. After tuning the workflow timeout to 45 seconds, the fresh Reporting Smoke run passed. PR #184 remains draft/main-promotion work and was not merged.
- Draft PR #185 from `codex/platform-completion-integration` to `staging`: GitHub `quality` and Vercel preview passed before provider/device QA.
- Draft PR #185 from `codex/platform-completion-integration` to `staging`: GitHub-hosted `iOS Native Smoke` passed Swift package and simulator app build on macOS after the workflow was expanded to `staging` PRs.
- Latest inspected PR #185 `quality`, Vercel, Vercel Preview Comments, and iOS Native Smoke checks passed after the local QA evidence ledger was added.

## Known Gaps / Risks

- GitHub Actions CI does not run on direct `staging` pushes; draft PR #184 is the validation lane used for checks.
- Platform-completion cluster branches were integrated through PR #186 and merged to `staging`. This is not a production sign-off or main-merge approval; remaining provider/device/manual gaps stay tracked separately.
- The read-only SQL/RLS verifier now passes against the staging database after `add_demo_feature_visibility_config.sql`, `add_client_marketing_consent.sql`, and `add_client_form_audit_events.sql` were applied on 2026-05-14. It still needs to be run explicitly against production before any production rollout.
- The provider/device preflight currently documents exact missing environment variables and evidence flags with `pnpm qa:provider-preflight:report`; strict mode must pass before treating provider QA, device QA, authenticated staging QA, or production smoke readiness as complete.
- Demo-specific feature visibility now has staging SQL and staging non-leakage evidence: a reversible HQ settings check temporarily disabled Store for demo accounts, hid Store for `current-demo-admin`, kept non-demo `reformed-ukauseed1` Store access enabled, and restored the original settings. Production SQL must remain untouched until final production rollout approval.
- Instagram staging webhook verification and invalid-signature rejection passed, and OAuth-start reaches Instagram for studio/teacher with the current staging callback. Real Instagram OAuth/dashboard checks remain blocked/partial until the Meta app dashboard confirms the callback is allowed and provider webhook/auto-DM behavior is tested if launch-critical. TikTok provider QA is explicitly skipped/future for this goal.
- Real multi-location, multi-connected-account Stripe booking/refund, recurring subscription, manual charge, non-refundable cancellation, hosted store Checkout success/expiry, account-scoped customer separation, and filtered reporting QA has passed with two connected test accounts and deployed staging verification; production/live-account review remains separate and production-only.
- Schedule timezone consistency passed targeted staging role/browser/API QA for studio schedule/detail, teacher schedule/detail, public booking, and mobile schedule date-only filtering on 2026-05-15. Email booking confirmations have Resend delivery evidence; SMS confirmation copy remains skipped/future with Twilio.
- Report drilldown UI now has authenticated staging browser evidence: the owner reports page opened the Revenue drilldown modal, loaded remote detail rows, and rendered the graph/table controls without Prisma/runtime errors. A fresh EUR staging fixture also created active 30-day EUR report data through a real Stripe test-mode booking on the Ireland connected account; the owner browser EUR report view showed `€75.00`. Combined-report presentation QA passed because the owner UI exposes explicit `GBP` and `EUR` currency options only, with no all-currency option that could silently present mixed totals as a single currency. A 2026-05-16 fresh API/browser pass confirmed GBP revenue `13255`, EUR revenue `75`, internal combined revenue `13330`, the GBP store revenue row for `ORD-20260515-5N2TDL` on `acct_1TXLFIJz0l5vhl75`, no GBP store rows leaking into the EUR drilldown, and 0 report/store browser console or page errors.
- PR #185 was merged to `staging`; public/demo route smoke and authenticated HQ/owner/teacher/client/mobile API smoke have passed where credentials are available. Provider-backed manual checks still need provider dashboard/access where noted.
- Store revenue now has local reporting coverage, including net/gross refund modes and selected-location connected-account filtering, plus deployed staging paid store order `ORD-20260515-5N2TDL`. Fresh deployed staging API/browser presentation QA confirms the paid store order appears in owner Store Orders and contributes exactly `5` to GBP/Online store reporting while EUR reporting remains isolated. Broader receipt/provider polish and production/live-account review remain useful before production.
- Cancellation/refund completion now has deployed full-refund and no-refund cancellation evidence; credit restore/forfeit profile verification and waitlist notification delivery remain useful browser/mobile follow-up if launch-critical.
- Forms are functional for beta signing, private signed-PDF artifact storage, live approved-inbox Resend delivery, and signed-copy delivery on staging. They are not yet court-grade until production rollout and any required legal/manual review are complete.
- Native iOS/Android real-device QA, app signing/archive, push notification testing, and store submission checks are skipped/future for this goal.
- Fresh local Swift simulator build is currently blocked by the local Mac's out-of-date CoreSimulator/iOS platform install; GitHub-hosted macOS iOS smoke is the current fresh simulator build evidence until local Xcode components are updated.
- Native client Store listing/detail is implemented with web checkout handoff, but full native checkout and real-device purchase QA remain.
- Public web store checkout has a Stripe-backed implementation; failed/expired checkout, hosted Checkout success, deployed webhook handling, connected-account routing, and relevant refund evidence have staging coverage. Owner/public profile and order browser review now has deployed evidence; stock-race QA remains future/manual.
- Booking add-ons are available in checkout; staging browser QA shows the `Staging QA Water` add-on with an Add control. Full add-on provider/payment polish remains optional before production.
- HQ app package artifact generation has passed for the demo studio in `/tmp` with staging env values and both GBP/EUR Stripe test accounts. Real launch-studio artifact generation still needs final launch-studio data and should be attached to the release packet when mobile/native release work returns to scope.
- Production rollout must confirm SQL against the production database before merging/deploying code that depends on the recent standalone SQL files.

## Sign-Off Decision

- **No-Go for main merge today**:
  - PR #185 is merged to `staging` and the follow-up PR #186 is also merged to `staging`, but this staging-only completion is not approval to touch PR #184, `main`, or production.
  - SQL rollout is now complete in staging, but production SQL/RLS is not verified for this PR and must not be touched until production rollout approval.
  - Provider QA, real-device QA, authenticated staging browser QA, and production smoke/log monitoring are still incomplete.
  - Human QA should now focus on the items marked `PARTIAL`, `BLOCKED`, or `TODO` in `/Users/charlie/Development/pilates-v4/docs/current-software-qa-matrix.md`.

- **Not yet unconditional Go for production operations**:
  - Verify production SQL/RLS against the actual production database before production deploy if new SQL-dependent code is promoted.
  - Verify Stripe, Resend, Twilio, and social provider flows in the deployed production environment.
