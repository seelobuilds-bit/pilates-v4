# Platform Completion Local QA Evidence

Date: 2026-05-14
Branch: `codex/platform-completion-integration`
PR: #185, `codex/platform-completion-integration` -> `staging`

This evidence log captures the latest local and PR-preview checks run after the staging SQL unblock. It is not a launch sign-off because authenticated staging QA, provider QA, real-device QA, and production smoke remain blocked or incomplete.

## 2026-05-15 Staging Continuation Evidence

- PR #185 merged into `staging` at `a4f099ff31e88a0d42d9f8260ef59fded0b2a318`; later staging QA/doc commits continue from that merge.
- Follow-up PR #187 merged into `staging` at `ee24dfe4aae85c2690d9c7004b6e03b45f42c3eb` after fixing card-on-file manual charges; PR #187 `quality`, Vercel, and Vercel Preview Comments passed.
- Vercel staging Preview alias `https://pilates-v4-git-staging-soulflow.vercel.app` is Ready on deployment `dpl_4zb77JavsUujkuc1dM7GYemNv4fp` after PR #187.
- Post-merge `SQL_RLS_DATABASE_URL="$SUPABASE_STAGING_DIRECT_URL" pnpm db:verify:sql-rls` passed: 25 SQL files, 119 public tables, 0 disabled RLS tables, 0 flagged grants.
- `TEST_BASE_URL=https://pilates-v4-git-staging-soulflow.vercel.app TEST_HTTP_TIMEOUT_MS=25000 pnpm test:smoke` passed.
- `TEST_BASE_URL=https://pilates-v4-git-staging-soulflow.vercel.app TEST_BOOKING_SUBDOMAIN=current-demo-admin TEST_HTTP_TIMEOUT_MS=25000 pnpm test:booking` passed.
- Authenticated owner smoke passed 6/6, studio-content smoke passed 12/12, and reporting regression smoke passed 22/22 with 2 data-presence skips.
- After pushing docs commit `bb76bc29` to `staging`, SQL/RLS, public smoke, and booking/payment/subscription route-guard smoke were rerun against `https://pilates-v4-git-staging-soulflow.vercel.app` and passed; SQL/RLS again checked 25 SQL files, 119 public tables, 0 disabled RLS tables, and 0 flagged grants.
- Fresh authenticated staging smoke after the docs push passed with signed sessions: owner flow 6/0/0, studio-content 12/0/0, and strict deployed reporting regression 24/0/0.
- Authenticated mobile API smoke using synthetic `current-demo-admin` owner, teacher, and client credentials passed 33/33 with 0 failures and 0 skips.
- Mobile API smoke was rerun after a staging-only demo credential refresh for owner `demo@thecurrent.app` and teacher `amelia.ross@demo.com`; the rerun passed 33/0/0 for owner, teacher, and client `seelobuilds@gmail.com`. No Expo/EAS/mobile build or physical-device QA was run.
- HQ API smoke returned 200 for settings, studios, users, sales leads, leaderboards, onboarding manifest, and stripe-account APIs.
- Fresh HQ API smoke with current route names returned 200 for settings, studios, users, sales leads, leaderboards, onboarding manifest, and stripe-account APIs.
- HQ onboarding manifest API reports payment readiness true with GBP/GB account `acct_1TXLFIJz0l5vhl75` and EUR/IE account `acct_1TXLFRJw6CeZq6W1`.
- Authenticated HQ staging browser/API sweep passed with synthetic staging-only HQ user `qa-hq-staging@thecurrent.app`. HQ APIs returned 200 for settings, studios, users, sales leads, sales agents, demos, leaderboards, studio detail, onboarding manifest, stripe accounts, email config, and communications. Browser pages `/hq`, `/hq/studios`, demo studio detail/onboarding, `/hq/settings`, `/hq/sales`, `/hq/leaderboards`, `/hq/analytics`, `/hq/support`, and `/hq/inbox` loaded with expected text and no console/page errors; the demo studio onboarding tab showed payment readiness and two Stripe accounts.
- Dual GBP/EUR Stripe staging certification passed in test mode: deployed public booking created GBP and EUR PaymentIntents on the correct connected accounts, test-card confirmation succeeded, booking confirmation created bookings, full refunds were issued, and webhook reconciliation set both payments to `REFUNDED` and both bookings to `CANCELLED`.
- Additional paid report probes were left unrefunded as staging test data: GBP PaymentIntent `pi_3TXLcnJz0l5vhl750YE86kNn`, payment `cmp6y03pl000orvtkb2pmmuoq`; EUR PaymentIntent `pi_3TXLd4Jw6CeZq6W10tEC8QYf`, payment `cmp6y0h66000wrvtk7opbdp58`.
- Earlier June 2026 owner reports returned 200 and proved location/currency separation for the QA rows: GBP location+currency filter showed `QA Northern Ireland GBP` revenue `34`, EUR location+currency filter showed `QA Ireland EUR` revenue `34`, and EUR currency-only filter isolated the Ireland/EUR row. Those same QA bookings were later moved inside the 12-hour window and canceled for no-refund cancellation QA, so any future reporting rerun should account for the updated May cancellation dataset. The unfiltered combined view includes both currencies numerically, so manual UI copy/review is still needed before calling combined multi-currency reporting production-ready.
- Stripe staging webhook endpoint `we_1TXKwyFYkU4eJD3SldyfctvJ` points to `https://pilates-v4-git-staging-soulflow.vercel.app/api/webhooks/stripe` with required checkout/payment/refund/subscription/failure events.
- Resend domain `notify.thecurrent.app` is verified; marketing test-send to approved inbox `charlie@thecurrent.app` delivered with message `4ec70ba5-9638-45af-b8b4-b0381a625ebb`.
- Follow-up deployed staging marketing test-send to approved inbox `seelobuilds@gmail.com` passed through `/api/studio/campaigns/test-send` as owner `demo@thecurrent.app`: response returned message `1c2eb34b-9170-4641-8113-98f118298601`, Resend reported `last_event=delivered`, the sender was `Atelier Current <current-demo-admin@notify.thecurrent.app>`, and `/api/studio/campaigns` stayed at 2 campaigns before and after the test send. No real campaign blast or SMS send was run.
- Resend inbound/reply-stop staging check passed for the signed webhook path: inbound message `cmp72f5jb0005rh6la6myl32g` was created from approved client inbox `seelobuilds@gmail.com`, linked to sent job `cmp72ekgp0003apuzbott6rff`, and cancelled pending automation job `cmp72ekiy0005apuznmxoxy6t` with `skippedReason="Stopped because client replied"`. This used a staging-safe synthetic signed Resend event, so true mailbox-to-Resend receiving/body-fetch behavior remains manual/provider partial.
- Account-scoped Stripe customer QA passed for approved client `seelobuilds@gmail.com` (`cmp6x93aa0001rvtkdrdvupq6`) against the staging database and Stripe test connected accounts: the app has 7 `ClientStripeCustomer` mappings across the GBP/EUR accounts and 5 clients with mappings; this client has separate GBP customer `cus_UWO4ogIaHr9wqJ` on `acct_1TXLFIJz0l5vhl75` and EUR customer `cus_UWPfLz2CUFFcya` on `acct_1TXLFRJw6CeZq6W1`. Stripe retrieval succeeded in each owning connected account, and each customer returned `resource_missing` when looked up in the opposite connected account, confirming no cross-account customer reuse for this dual-currency sample.
- Live forms/evidence QA passed against staging: form request `cmp6y98h00013rvtk5amvy9fa` was emailed to approved inbox `charlie@thecurrent.app`, opened, signed, stored as private evidence PDF in `uploads-private`, exported as verified JSON and PDF, and generated audit events `REQUEST_SENT`, `REQUEST_OPENED`, `REQUEST_SIGNED`, `EVIDENCE_PDF_STORED`, `SIGNED_COPY_SENT`, and `EVIDENCE_EXPORTED`.
- Resend delivery for the live forms path passed: form request email `5e386575-2697-4f2c-8393-ffad84a81f58` and signed-copy email `80babe0e-1c0b-4176-abcd-197407b2741c` both show `last_event=delivered`.
- Supabase Storage API shows public `uploads` and private `uploads-private` buckets; the live signed-form artifact was stored at `studio/cmmfcmhps0002iunvpv87ctds/forms/cmp6y98h00013rvtk5amvy9fa/signed-evidence-0bf86310073f.pdf`.
- Authenticated Instagram provider status reports Instagram ready with webhook verify token configured, QStash follow-up config ready, and trending library content present. After adding a staging-branch Preview override for `SOCIAL_INSTAGRAM_REDIRECT_URI`, redeploying Preview deployment `dpl_ADg6sEfRW1hh3vDnoADakX1z7oSP`, and moving the canonical staging Preview alias to it, studio and teacher OAuth-start probes return Instagram authorize URLs with client ID, signed state, and `redirectUri=https://pilates-v4-git-staging-soulflow.vercel.app/api/social-media/oauth/callback/instagram`. Public smoke and booking/payment/subscription guard smoke passed again after the alias move. TikTok remains missing and skipped; real Instagram OAuth completion, Meta dashboard allowed-redirect confirmation, provider webhook delivery, and auto-DM QA remain manual/provider partial if launch-critical.
- `pnpm test:email-routing`, `pnpm test:marketing:test-send`, `pnpm test:forms:evidence`, `pnpm test:forms:evidence-storage`, `pnpm test:forms:audit`, `pnpm test:store:inventory`, `pnpm test:store:inventory-reservations`, `pnpm test:store:checkout`, `pnpm test:store:fulfillment`, `pnpm test:booking:add-ons`, and `pnpm test:cron-inventory` passed.
- Staging cron auth returned 200 for `/api/cron/leaderboards`, `/api/cron/review-requests?limit=1`, and `/api/cron/automations`; the automation runner processed 0 jobs and sent nothing.
- Store checkout expiry/webhook QA passed: staging QA product `cmp6ybj970005k0ui0i33cvau` created a GBP Stripe Checkout Session through the public store path; expiring the session reconciled order `cmp6ybo6f001jrvtk0gff7z4b` to `CANCELLED` and payment `cmp6yboiz001nrvtkmtuspz5j` to `FAILED` with inventory-restored notes.
- Hosted public store Checkout success QA passed on staging: order `ORD-20260515-5N2TDL` / `cmp72o3ub0004furo0oj5p5qe` returned from hosted Stripe Checkout and reconciled to `PROCESSING` / `paid`; payment `cmp72o47m0008furo7y05iy3q` is `SUCCEEDED` with PaymentIntent `pi_3TXNj0Jz0l5vhl7518lZsC0Y` on connected account `acct_1TXLFIJz0l5vhl75`.
- Public account and owner store browser follow-up passed on staging: the approved client inbox `seelobuilds@gmail.com` was given staging-only login access, the public account Orders tab showed order `ORD-20260515-5N2TDL` with `PROCESSING` and `£5.00`, and the owner `/studio/store` dashboard showed `1 Pending Orders`, `£5.00 Revenue`, and the QA product. A fresh 2026-05-16 deployed public account browser check at `https://staging.thecurrent.app/current-demo-admin/account` showed the Orders tab rendering `Order items`, `Staging QA Water`, and `x1` for the paid order with 0 console/page errors; screenshot `/tmp/pilates-public-account-orders-line-items-staging.png`. One aborted Next.js RSC prefetch for `/current-demo-admin/book?_rsc=...` was observed during tab switching and did not affect the rendered account/order result.
- Deeper staging browser follow-up passed for embed/store/profile surfaces: booking embed rendered locations, account embed rendered sign-in, vault embed rendered subscription plans/courses, public product detail rendered `Staging QA Water`, the public booking checkout path showed `Staging QA Water` as an add-on with an Add control, the owner client commerce tab showed `ORD-20260515-5N2TDL` with item `1 x Staging QA Water`, `£5.00`, `PROCESSING`, `Order details`, and `Payment record`, and owner Store Orders showed the same order with linked paid payment. Screenshots were saved under `/tmp/pilates-deep-*`, `/tmp/pilates-client-commerce-clicked.png`, `/tmp/pilates-store-orders-tab.png`, and `/tmp/pilates-public-book-checkout-addons-step.png`.
- Booking failed-payment webhook QA passed: GBP PaymentIntent `pi_3TXLqHJz0l5vhl750vFNKXvP` on connected account `acct_1TXLFIJz0l5vhl75` was confirmed with Stripe declined-card test method, app payment `cmp6yi0n00021rvtk2g063rn6` reconciled to `FAILED` with failure message `Your card was declined.`, and no booking was created.
- Booking recurring subscription QA originally failed on staging: `bookingType=recurring` for `current-demo-admin` returned `Could not initialize weekly subscription payment. Please try again.` Stripe created subscription `sub_1TXLwOJz0l5vhl75OxQmYTC3` and invoice `in_1TXLwOJz0l5vhl75hcVylcKQ`; the invoice exposes a `confirmation_secret` of type `payment_intent` but no expanded `payment_intent`.
- Follow-up recurring subscription fix passed on the staging alias `https://pilates-v4-git-staging-soulflow.vercel.app`: the route resolved Stripe invoice `confirmation_secret`, created PaymentIntent `pi_3TXMl5Jz0l5vhl751NxLuk46`, confirmed it with `pm_card_visa`, and `/api/booking/current-demo-admin/confirm-payment` created booking `cmp70lq180008vs9wtqb6un3j` with payment `cmp70lk2r0004vs9wvdu94mhy`. Test subscription `sub_1TXMl4Jz0l5vhl75qXK7XkO1` was active before cleanup and then canceled in Stripe test mode.
- EUR recurring subscription staging sample passed: session `qa-dual-eur-cmmfcmhps0002iunvpv87ctds` routed to connected account `acct_1TXLFRJw6CeZq6W1`, created PaymentIntent `pi_3TXMpvJw6CeZq6W11HooNFaB`, app payment `cmp70rzjs000fvs9wxe2fycyg`, booking `cmp70s60p000jvs9w07ayee52`, and active test subscription `sub_1TXMpvJw6CeZq6W1rnAlnr4Z`; the test subscription was canceled after verification.
- Class pack/credit staging QA passed: `charlie@thecurrent.app` bought a 5-class pack on staging with PaymentIntent `pi_3TXMrjJz0l5vhl751t1SPEB7`, app payment `cmp70uchf000vvs9w3d6rhhhk`, and booking `cmp70ugkf000yvs9ws55amavv`; credits increased from 0 to 4. A staging-only client login for the same approved inbox then booked `demo_session_c71c135114234a2ca8bb6ca36634859a` with `useCredit=true`, creating booking `cmp70vtoa0011vs9wwcyhjfro`, requiring no payment, and decrementing credits from 4 to 3.
- Card-on-file manual charge QA initially failed on the staging alias because the dashboard/mobile/store card-on-file routes confirmed off-session PaymentIntents without passing a saved payment method. PR #187 fixed that by resolving the connected-account customer default/first saved card before confirmation. PR #187 preview then passed GBP manual charge `cmp71lzc70001uvwoudqrhxkj` / PaymentIntent `pi_3TXNCYJz0l5vhl750mEXC2fF` on account `acct_1TXLFIJz0l5vhl75` and EUR manual charge `cmp71lzxy0001lm26ljyxwoko` / PaymentIntent `pi_3TXNCZJw6CeZq6W10oPJ4nNJ` on account `acct_1TXLFRJw6CeZq6W1`.
- Post-merge staging alias manual charge QA passed: GBP manual charge `cmp7258zu0001rh6ld0u4ax6z` created PaymentIntent `pi_3TXNR3Jz0l5vhl751IxAPjEV` and charge `ch_3TXNR3Jz0l5vhl751eyDBQSm` on connected account `acct_1TXLFIJz0l5vhl75`; EUR manual charge `cmp7257pp0001gj6ww2jagro4` created PaymentIntent `pi_3TXNR1Jw6CeZq6W10T2uiuL8` and charge `ch_3TXNR1Jw6CeZq6W10ozxbejd` on connected account `acct_1TXLFRJw6CeZq6W1`.
- Non-refundable cancellation QA passed through the public client cancellation route after moving staging-only QA sessions inside the 12-hour cancellation window: GBP booking `cmp6y07zq000rrvtkzl7l3w6b` and EUR booking `cmp6y0l4b000zrvtkor96yuy1` both returned `cancellationType=NO_REFUND`, `refundStatus=NONE`, stayed on their original connected accounts/currencies, and were marked `CANCELLED` while payments stayed `SUCCEEDED`.
- Instagram webhook staging-safe checks passed: valid verification challenge returned 200 with the expected challenge body, and invalid signed POST returned 401 without processing.
- Full automation cron plumbing passed safely: DB inspection found 0 pending automation jobs, and `/api/cron/automations` returned 200 with `processed=0`, `sent=0`, `skipped=0`, and `failed=0`.

## 2026-05-16 Current Staging Continuation Evidence

- Resumed staging-only continuation on pushed `staging` commit `0d5bc8b0` (`Record staging browser role QA`). GitHub `CI` run `25949531644`, `Reporting Smoke` run `25949531643`, and `iOS Native Smoke` run `25949531631` all completed successfully for that head. Follow-up docs-only evidence commit `83ecaaf3` (`Record resumed staging QA evidence`) was pushed to `staging`; GitHub `CI` run `25949914218`, `Reporting Smoke` run `25949914209`, and `iOS Native Smoke` run `25949914197` also completed successfully. Vercel deployment `dpl_B1Pbmf9NSkj4SvK4ao8TzvZmmmRV` is Ready and aliased to `https://staging.thecurrent.app`; a fresh public smoke passed on that deployment. The tracked worktree stayed clean except unrelated untracked `figma-instagram-grid.js`, which was left untouched.
- Staging SQL/RLS was rerun with the Vercel Preview database URL and passed: 25 standalone SQL files checked, 119 public tables checked, 0 public tables with RLS disabled, and 0 flagged anon/authenticated grants. Production SQL/RLS was not run.
- Core deployed smoke passed against `https://staging.thecurrent.app`: landing, login, book-demo, demo store, and protected debug Stripe checks returned expected statuses.
- Authenticated owner/studio smoke passed with generated staging sessions: owner flow 6 passed, 0 failed, 0 skipped; studio-content surface 12 passed, 0 failed, 0 skipped.
- Authenticated mobile API smoke passed with synthetic `current-demo-admin` owner, teacher, and client credentials: 33 passed, 0 failed, 0 skipped. This is API smoke only; Expo/EAS builds, push, and physical-device QA remain skipped/future.
- Headless browser runtime smoke passed with 0 failures across public `/`, booking, embed, tenant vault embed, demo store, owner dashboard/store/reports/settings-forms/social, teacher dashboard/reports/class-flows/social, and authenticated client account/store/book/embed. The check looked for 5xx responses plus obvious application-error, Prisma, and runtime-error markers.
- HQ smoke passed with a generated staging HQ session: `/api/hq/studios`, `/api/hq/settings`, `/api/hq/users`, `/api/hq/leaderboards`, and the demo onboarding manifest API returned 200; `/hq`, `/hq/studios`, and `/hq/support` rendered without runtime-error markers.
- Provider setup smoke passed: the `current-demo-admin` dataset has owner/teacher/client/location/class data; GBP/EUR Stripe connected test accounts are active, charges-enabled, details-submitted, and location-mapped; the staging Stripe webhook endpoint is enabled with required handled events; account-scoped Stripe customers for `seelobuilds@gmail.com` resolve separately in the GBP and EUR connected accounts; Resend `notify.thecurrent.app` is verified; Supabase `uploads-private` is private; Instagram owner/teacher provider status is ready, OAuth-start returns the current staging callback, and the Instagram webhook verification challenge returns 200.
- Deployed cron auth smoke passed for `/api/cron/leaderboards`, `/api/cron/review-requests?limit=1`, `/api/cron/automations`, `/api/cron/social-trending-ingest`, and `/api/cron/social-hooks`: anonymous requests returned 401 and authorized requests returned 200. No production cron or production monitoring was touched.
- `pnpm qa:provider-preflight:report` remained report-only by design. It confirms covered staging provider evidence and still reports known blocked/future categories: production SQL/RLS/smoke, Twilio, true mailbox-to-Resend body-fetch/manual provider behavior, real Instagram OAuth/dashboard/webhook delivery if launch-critical, TikTok, Expo/mobile builds/push/devices, Swift physical/TestFlight, and production monitoring.
- Vercel env pull note for future continuations: `vercel env ls preview --scope soulflow` confirms staging Preview branch override keys exist for `STRIPE_WEBHOOK_SECRET`, `AUTOMATION_WORKER_SECRET`, and `SOCIAL_INSTAGRAM_REDIRECT_URI`, and deployed runtime checks prove Stripe webhooks, cron auth, and Instagram OAuth-start work. However, `vercel env pull --environment=preview --git-branch staging` can write empty local values for those branch override secrets, causing `pnpm qa:provider-preflight:report` to show false local "missing env" rows for Stripe, automation, or Instagram. Treat deployed runtime checks plus `vercel env ls` presence as authoritative for those staging branch override secrets; do not loop on local env-pull empties unless deployed runtime checks fail.

- Latest inspected `staging` commit before this docs update was `ff01dc33` (`Record form automation staging QA`), pushed to `origin/staging`. The tracked worktree was clean except unrelated untracked `figma-instagram-grid.js`, which was left untouched.
- Vercel alias `https://staging.thecurrent.app` was Ready on deployment `dpl_BBdE5AS9LWVawRpSiNTnh2Ywuuf6` / `https://pilates-v4-heexdrzrf-soulflow.vercel.app`. Root `/` and `/current-demo-admin` returned 200 with no Prisma/runtime/application-error markers.
- GitHub `Reporting Smoke` and `iOS Native Smoke` were green for `ff01dc33`; `CI` was still in progress at the time this evidence was recorded.
- Current staging SQL/RLS verifier passed again using the Vercel Preview database URL: 25 standalone SQL files checked, 119 public tables checked, 0 public tables with RLS disabled, and 0 flagged anon/authenticated grants. Production SQL/RLS was not run.
- Current unauthenticated smoke passed against `https://staging.thecurrent.app`: landing, login, book-demo, demo store, and protected debug Stripe checks returned expected statuses.
- Current authenticated owner smoke passed with a generated staging NextAuth owner session: owner flow 6 passed, 0 failed, 0 skipped; studio-content surface 12 passed, 0 failed, 0 skipped.
- Current authenticated mobile API smoke passed with existing demo credentials: owner `demo@thecurrent.app`, teacher `amelia.ross@demo.com`, and client `ben.foster64@demo.com` returned 33 passed, 0 failed, 0 skipped after raising the HTTP timeout to 60 seconds for slower staging leaderboards/social endpoints. The first 15-second run timed out mid-suite; the longer rerun passed fully.
- Current HQ smoke passed with a generated staging HQ session: `/hq`, `/hq/settings`, `/hq/studios`, `/hq/sales`, `/hq/leaderboards`, `/hq/analytics`, `/hq/support`, and `/hq/inbox` returned 200, and `/api/hq/settings`, `/api/hq/studios`, `/api/hq/users`, `/api/hq/sales/leads`, and `/api/hq/leaderboards` returned 200 with no runtime-error markers.
- Current public/client/embed route smoke passed: `/current-demo-admin/book`, `/current-demo-admin/embed`, `/current-demo-admin/store`, `/current-demo-admin/account`, `/current-demo-admin/embed/vault`, `/demo/store`, and `/book-demo` returned 200 with no runtime-error markers.
- Current staging browser role sweep passed after correcting stale route assumptions: owner dashboard/schedule/inbox/marketing/social/store/reports and `/studio/settings/forms`, teacher dashboard/schedule/inbox/reports/class-flows/social, client account/book/store/embed, and tenant vault embed `/current-demo-admin/embed/vault` rendered on `https://staging.thecurrent.app` without page errors or unhandled bad responses. The stale global-style URL `/embed/vault?studio=current-demo-admin` resolves `subdomain=embed`, calls `/api/booking/embed/data` and `/api/vault/courses?...subdomain=embed`, and should not be used as evidence for the tenant vault embed.
- Current Stripe provider setup check passed for handled staging events: GBP account `acct_1TXLFIJz0l5vhl75` and EUR account `acct_1TXLFRJw6CeZq6W1` are active, charges-enabled, details-submitted, and mapped to the QA GBP/EUR locations; staging webhook `https://pilates-v4-git-staging-soulflow.vercel.app/api/webhooks/stripe` is enabled and includes every event handled by the deployed route.
- Current Resend provider setup check passed: `notify.thecurrent.app` is verified. No marketing blast was sent.
- Current Supabase storage check passed through the Storage REST API: private bucket `uploads-private` exists and is non-public.
- Current cron auth smoke passed on deployed staging: anonymous requests to `/api/cron/leaderboards`, `/api/cron/review-requests?limit=1`, and `/api/cron/automations` returned 401, while authorized requests returned 200. No production cron or production monitoring was touched.
- Schedule/timezone staging QA passed on 2026-05-15: `pnpm test:schedule:timezone` passed; owner `/api/studio/schedule?start=2026-05-15&end=2026-05-15` returned 6 same-day classes, client mobile `/api/mobile/schedule?from=2026-05-15&to=2026-05-15&mode=all` returned 6 same-day classes after refreshing mobile login, teacher `/api/teacher/schedule?date=2026-05-15` returned 6 classes for the selected week, and studio schedule/detail, teacher schedule/detail, and public booking pages rendered against `https://pilates-v4-git-staging-soulflow.vercel.app` without Prisma/runtime errors. Sample class `demo_session_e1ac67d64b9448a5a7be46e98307955e` (`Reformer Foundations`, `Europe/London`) displayed as Fri 15 May, 06:30 local.
- Authenticated staging owner reporting drilldown QA passed on 2026-05-15: `/studio/reports` rendered on staging, the Revenue drilldown modal loaded the remote metric endpoint, showed 402 GBP revenue detail rows, displayed graph/table controls, and saved screenshot `/tmp/pilates-report-drilldown-staging.png` without Prisma/runtime errors. A fresh staging-only EUR report fixture then created QA session `cmp7bekx60001viwzm2a9osrt`, PaymentIntent `pi_3TXRTxJw6CeZq6W11WAr6Qct`, app payment `cmp7bepgk0005xhe4gsmlc28l`, and booking `cmp7betes0008xhe47yajamc0` through the real public booking flow on connected account `acct_1TXLFRJw6CeZq6W1`; after moving only that QA session into the current report window, 30-day EUR report revenue and Ireland/EUR location revenue both returned `75` with 1 EUR revenue drilldown row, and owner browser report QA after selecting EUR showed `€75.00` in `/tmp/pilates-report-eur-staging.png`.
- Combined-report presentation QA passed on staging: report API probes returned `currency=all` total `13330`, `currency=gbp` total `13255`, and `currency=eur` total `75`, while the owner browser currency dropdown exposed only `GBP` and `EUR` with no all-currency option. The GBP view showed pound formatting, the EUR view showed `€75.00`, and screenshot `/tmp/pilates-report-currency-switcher-staging.png` captured the switcher behavior.
- Fresh store revenue/reporting presentation QA passed on 2026-05-16 against `https://pilates-v4-git-staging-soulflow.vercel.app` using Preview env-matched owner auth. `/api/store` returned `currency=gbp`, `1` pending order, total revenue `5`, and paid processing order `ORD-20260515-5N2TDL` with `1 x Staging QA Water`. Reporting API probes returned GBP revenue `13255` with 402 revenue drilldown rows, a GBP store drilldown row for `ORD-20260515-5N2TDL` on connected account `acct_1TXLFIJz0l5vhl75`, EUR revenue `75` with 1 drilldown row and no store rows, combined internal total `13330`, and separate late-cancellation drilldowns of one `34` row for GBP and one `34` row for EUR. Browser QA on `/studio/store` Orders and `/studio/reports` rendered the paid processing store order, GBP net report controls, and EUR `€75.00` report view with 0 console/page errors. Screenshots: `/tmp/pilates-store-orders-revenue-detail-staging.png`, `/tmp/pilates-report-gbp-overview-staging.png`, and `/tmp/pilates-report-eur-overview-staging.png`.
- Store product lifecycle QA passed on deployed staging after `4e13e6a4` fixed owner catalog detail external images by avoiding the Next image optimizer for arbitrary product/logo URLs. The run created custom product `cmp7lwpgs000113bgnofl0un4` / studio product `cmp7lwqd6000413bgetpsek4v` (`Staging QA Lifecycle Towel 1778891225764`), verified it appeared on the public store, patched title/price to `13.75`, stock `7 -> 5`, and booking add-on visibility, rendered `/studio/store/catalog/cmp7lwpgs000113bgnofl0un4` with the external image and 0 console/page errors, then archived it. Final DB/API checks showed `isActive=false`, `showOnBookingEmbed=false`, stock `5`, brand `Current QA`, and no public store API visibility. Screenshots: `/tmp/pilates-store-product-lifecycle-public-created-staging.png` and `/tmp/pilates-store-product-lifecycle-owner-detail-staging.png`.
- Demo feature visibility staging non-leakage QA passed on 2026-05-16 using a reversible HQ settings change. The test temporarily set only `demoFeatureVisibilityConfig.storeEnabled=false`, then verified `current-demo-admin` owner `/api/studio/module-access` returned `storeEnabled=false` and `/api/store` returned hidden status `404` with `Store is not available`, while non-demo studio `reformed-ukauseed1` owner module access stayed `storeEnabled=true` and `/api/store` returned 200. The exact original HQ feature settings were restored in the same run; restored `current-demo-admin` module access returned `storeEnabled=true` and `/api/store` returned 200. Production was not touched.
- HQ onboarding app-package generation QA passed on 2026-05-16 against staging env values without writing repo release artifacts: `pnpm onboarding:manifest -- --subdomain current-demo-admin --appBaseUrl https://pilates-v4-git-staging-soulflow.vercel.app --out /tmp/pilates-current-demo-app-prep-20260516-fixed/studio-onboarding-manifest.json`, `node scripts/materialize-studio-app-assets.mjs`, `node mobile/scripts/create-studio-variant.mjs`, `node ios-swift/scripts/create-studio-native-config.mjs`, and `node scripts/generate-studio-release-brief.mjs` all completed into `/tmp/pilates-current-demo-app-prep-20260516-fixed`. The generated manifest had `appPackageReady=true`, `validationErrors=[]`, `payments.ready=true`, `multiStripeAccountsEnabled=true`, and both staging test connected accounts present: default GBP `acct_1TXLFIJz0l5vhl75` for `QA Northern Ireland GBP` and EUR `acct_1TXLFRJw6CeZq6W1` for `QA Ireland EUR`. The CLI exporter now selects `multiStripeAccountsEnabled` and `stripeAccounts`, matching the HQ onboarding API and preventing future continuation runs from falsely treating app-package payment readiness as missing.
- Support widget mobile viewport browser spot-check passed on staging: owner-authenticated Playwright loaded `/studio/clients/cmp6x9t3y0008rvtkgfaw708k` and `/studio/clients` at 390x844 and 375x667, scrolled the dashboard container to the bottom, and found 0 support-launcher overlaps with visible actions. Opening the support panel on each page/viewport kept the panel inside the viewport; screenshots were saved under `/tmp/pilates-support-widget-open-*.png`. The launcher remains a floating overlay while scrolling, so broad visual polish remains non-blocking, but final profile/list actions can scroll clear.
- Teacher web browser QA passed on staging after two small fixes: `d18ef638` fixed `/teacher/inbox` compose autocomplete by accepting the API's `{ clients }` response shape, and `d6242852` fixed `/teacher/schedule` hydration by replacing locale-sensitive visible date labels with deterministic labels. After moving the git-staging alias to deployment `dpl_6wn2TxnLn3SpmcBLL1DMxKDGpYkR` and refreshing the staging teacher session, `/teacher/reports`, `/teacher/schedule`, and `/teacher/inbox` all rendered expected page text with no console/page errors. API probes returned module flags enabled, teacher stats `currency=gbp`, `totalClasses=11`, `totalStudents=30`, `revenue=1335`, `/api/teacher/clients` 66 clients, `/api/teacher/inbox` 66 conversations, and `/api/teacher/schedule?date=2026-05-15` 7 classes. Screenshots were saved as `/tmp/pilates-teacher-reports-verified-staging.png`, `/tmp/pilates-teacher-schedule-verified-staging.png`, and `/tmp/pilates-teacher-inbox-verified-staging.png`.
- Staging-only owner credential refresh restored the `demo@thecurrent.app` synthetic login for `current-demo-admin` without touching production. Owner-authenticated deployed-staging browser/API QA then passed 17/17 with no console/page errors: `/studio/marketing`, campaign/template/automation/segment creation pages, `/studio/settings/forms`, `/studio/class-flows`, `/studio/store`, and `/studio/store/catalog` returned 200 with expected text; `/api/studio/message-templates`, `/api/studio/campaigns`, `/api/studio/automations`, `/api/studio/segments`, `/api/studio/forms`, `/api/class-flows`, `/api/store`, and `/api/store/catalog` returned 200 with expected JSON shapes. Screenshot saved at `/tmp/pilates-owner-marketing-forms-store-staging.png`.
- Owner/client chat inbox QA passed on deployed staging without email/SMS sends: owner `CHAT` message `cmp7diptv0001otzmo1vt1nfj` was sent to synthetic client `charlotte.parker1@demo.com`, the public client inbox API returned 200 and included the owner message, client reply `cmp7div9v0003otzmrahj82lw` was posted through `/api/booking/current-demo-admin/inbox`, and the owner thread reload returned 200 with both new messages. Owner `/studio/inbox` rendered expected inbox text with no console/page errors; screenshot saved at `/tmp/pilates-inbox-owner-staging.png`.
- Structured client notes role QA passed on deployed staging after refreshing only the synthetic teacher password for `amelia.ross@demo.com`: owner created note `cmp7doc6r0005otzm9ofhjuwx` for client `cmp6x9t3y0008rvtkgfaw708k`, teacher notes API returned it with `canEdit=false`, teacher PATCH of the owner note returned 403, teacher created and edited own note `cmp7doex70007otzm7b5b0s5r`, and owner notes API returned both notes. Owner `/studio/clients/cmp6x9t3y0008rvtkgfaw708k` and teacher `/teacher/clients/cmp6x9t3y0008rvtkgfaw708k` rendered expected client/notes UI with no console/page errors; screenshots saved at `/tmp/pilates-client-notes-owner-staging.png` and `/tmp/pilates-client-notes-teacher-staging.png`.
- Leaderboards staging browser/API QA passed after `9f2105b7` fixed the desktop dashboard sidebar footer overlap. Authenticated owner QA loaded `https://staging.thecurrent.app/studio/leaderboards` at 1440x1000 and 390x844 with page status 200, visible Leaderboards heading, no Prisma/runtime error markers, `/api/leaderboards?type=STUDIO` 200 with 4 rows, `/api/leaderboards?type=TEACHER` 200 with 4 rows, and 0 visible/clickable sidebar footer overlaps; screenshots saved at `/tmp/pilates-leaderboards-desktop-staging.png` and `/tmp/pilates-leaderboards-mobile-staging.png`.
- Owner schedule/class-type staging QA passed for basic create/edit/detail/cancel paths: temporary class type `cmp7ed5ce0001igx4boww9cnv` was created, edited, rendered at `/studio/classes/cmp7ed5ce0001igx4boww9cnv`, and deactivated; temporary class session `cmp7ef0640001js2ou96tlyvc` was created from that class type, appeared in `/api/studio/schedule?start=2026-09-01&end=2026-09-01`, rendered at `/studio/schedule/cmp7ef0640001js2ou96tlyvc` with no Prisma/runtime errors, then cancelled/deleted with 0 notified clients and 0 notified waitlist entries. Screenshots saved at `/tmp/pilates-class-type-qa-staging.png` and `/tmp/pilates-schedule-detail-qa-staging.png`.
- Owner client list/profile staging QA passed for basic create/edit/profile fields: staging-only client `cmp7ehoby0005js2ombux522f` (`qa-client-202605152059@thecurrent.app`) was created, patched with phone, birthday, 3 credits, inactive status, marketing consent, health issue, class note, and staff note values, appeared in `/api/studio/clients`, and rendered in `/studio/clients` search plus `/studio/clients/cmp7ehoby0005js2ombux522f` Profile tab with edited contact details, credits/status, health note, class note, and staff note and no Prisma/runtime errors. Screenshots saved at `/tmp/pilates-client-list-qa-staging.png` and `/tmp/pilates-client-profile-tab-qa-staging.png`.
- Booked-client schedule alert QA passed on deployed staging after refreshing only the staging synthetic teacher password for `amelia.ross@demo.com`: no-payment QA class type `cmp7eoe620001ksg7vf69b3kj`, class `cmp7eoimo0005ksg73z75qeb5`, flagged client `cmp7eof3e0003ksg7n33zmwli` (`qa-alert-202605152104@thecurrent.app`), and booking `cmp7eomeo0008ksg7bgm9z9sg` were created as staging-only data. Owner `/api/studio/schedule/cmp7eoimo0005ksg73z75qeb5` and teacher `/api/teacher/schedule/cmp7eoimo0005ksg73z75qeb5` both returned 200 with `clientAlertCount=1`, `healthAlertCount=1`, and `noteAlertCount=1`; owner and teacher schedule detail pages rendered the flagged client, `Staging QA schedule health alert`, and `Staging QA schedule class note` with no runtime errors. Teacher `/api/teacher/stats`, `/api/studio/module-access`, and `/api/teacher/schedule?date=2026-09-08` also returned 200 after the credential refresh. Screenshots saved at `/tmp/pilates-schedule-alert-owner-staging.png` and `/tmp/pilates-schedule-alert-teacher-staging.png`.
- Waitlist join/claim/expiry/promotion/staff visibility QA passed on deployed staging for `current-demo-admin`: staging-only no-payment capacity-one class `cmp7f0x6w0007tcb8zwtut2b4` was filled by approved inbox `charlie@thecurrent.app` with booking `cmp7f11ia0005hi304jhw6lb7`; approved inbox `seelobuilds@gmail.com` joined waitlist entry `cmp7f16bg0008hi30mmjxi0mj` at position 1; client cancellation returned `waitlistNotified=true`; the waitlist entry became `NOTIFIED`, was claimable, and was claimed into booking `cmp7f5c9e000hhi300323h2ez`; staff-visible class data included the claimed booking; and expired hold `cmp7f5dp40007slj7p6g1hodd` became `EXPIRED` with `canClaim=false`. The first claim-detail request returned a transient staging Prisma `P2028` pool-timeout 500, confirmed in Vercel logs, and the same endpoint passed on retry. Mobile-device/Twilio delivery remain skipped/future.
- Credit restore/profile movement QA passed on deployed staging for approved inbox `charlie@thecurrent.app`: staging-only paid class `cmp7f8pwf0005pfflo5pty0dt` used one existing client credit to create booking `cmp7f8u9a000lhi30jrg3cd71` without payment, public `/api/booking/current-demo-admin/me` showed credits 4 -> 3 after booking, client cancellation returned `refundStatus=CREDIT_RESTORED`, and the profile API showed credits restored to 4. The booking ended `CANCELLED` with `paidAmount=18`. Mobile-device UX remains skipped/future.
- Growth Academy / Private Ask Current staging QA passed after refreshing only the synthetic staging HQ password for `qa-hq-staging@thecurrent.app`: staging-only future module `cmp7fg3sx000130zcjmduhv5r` was created, owner and teacher `/api/social-media/training` exposed it, teacher registration returned `registered=true` with count 1, teacher comment `cmp7fgk7i000rhi30w48xco91` and owner comment `cmp7fglxj000thi30sbdozwar` persisted and were visible to owner fetch, teacher created Ask Current conversation `cmp7fgpck000uhi30f9ljikcs`, HQ listed/opened it, HQ reply `cmp7fgvry000xhi30rq9nmt70` was posted, HQ changed priority to `HIGH` and status to `RESOLVED`, and teacher detail showed the HQ reply. Browser QA loaded `/studio/marketing/social`, `/teacher/social`, and `/hq/support` with expected Growth Academy/module/conversation text and no runtime markers; screenshots saved at `/tmp/pilates-growth-academy-owner-staging.png`, `/tmp/pilates-growth-academy-teacher-staging.png`, and `/tmp/pilates-growth-academy-hq-support-staging.png`. One teacher-page console `Failed to fetch stats` line appeared during browser QA, but direct `/api/teacher/stats`, `/api/studio/module-access`, and `/api/social-media/training` calls returned 200 immediately after, so it is tracked as monitor-for-recurrence rather than a current blocker.
- Public form signing page desktop/mobile visual QA passed on deployed staging: fresh staging-only manual request `cmp7fo5tx0001kfjkr3mgjezs` for approved inbox `charlie@thecurrent.app` returned public form API 200 at `/forms/a0e149bb-add2-4755-bdfe-8d70116e9359`, rendered the form title, studio/contact branding, required fields, signature field, and `Sign and submit` CTA on 1365x900 and 390x844 viewports, moved the request to `OPENED`, and produced no runtime markers or console errors. Screenshots saved at `/tmp/pilates-public-form-signing-desktop-staging.png` and `/tmp/pilates-public-form-signing-mobile-staging.png`.
- Owner resend-signed-copy QA passed on deployed staging for completed request `cmp6y98h00013rvtk5amvy9fa` and approved inbox `charlie@thecurrent.app`: POST `/api/studio/clients/cmp6x9t3y0008rvtkgfaw708k/forms/cmp6y94wk0011rvtk4fspeqb0/resend-copy` returned `ok=true`, reused signed copy URL `/forms/2471dd08-580e-40ab-9065-94049fd35f6f`, and created manual audit event `cmp7fs4gj000012wihx57dipc` with `copyUrl`, evidence `pdfUrl`, and `automatic=false`. The request already had signed evidence hash `0bf86310073ffca4f0f28700dc4cd1e5abddf20e8f6a679e2d1ab803c1a4be98`.
- Required public form field QA passed on deployed staging: owner `demo@thecurrent.app` created staging-only template `cmp7mmx9p00011msooxp8rd19` (`Staging QA Required Fields 2026-05-16T00-47-27`) with required `text`, `textarea`, `checkbox`, `select`, `date`, `email`, `phone`, `signature`, and `signed_date` fields, manually requested it for approved inbox `charlie@thecurrent.app` as request `cmp7mn10v00031msoyzn6m8kv`, and signed it through `/forms/3dedff31-d673-4ef7-815c-11ebe98c7e8e`. An intentional empty public submit returned 400 `QA short answer is required`; completed submission `cmp7mndk600071msonwc2o6v7` persisted every answer, including checkbox `true`, select `Reformer`, signature `Charlie Staging QA`, and server signed date `2026-05-16`. Evidence JSON verified true, PDF export returned 1,677 bytes, private storage emitted `EVIDENCE_PDF_STORED`, audit events included `REQUEST_SENT`, `REQUEST_OPENED`, `REQUEST_SIGNED`, `SIGNED_COPY_SENT`, and `EVIDENCE_EXPORTED`, and the QA template was archived after completion without breaking signed evidence. Screenshot saved at `/tmp/pilates-required-fields-form-staging.png`.
- Review-request automation cron/provider QA passed on deployed staging after `09d27de3` fixed automation email reply aliases to use short `reply+j_{jobId}` addresses. A first scoped run found the real Resend rejection (`Invalid reply_to field`) for the old long alias, then the fixed deployment `dpl_Hm6EFoMT4LdWh2z7icdSrUtj1shP` became Ready on `https://staging.thecurrent.app` and the rerun passed: temporary QA location `cmp7n7kni0007wkytyp6yvh3n`, class type `cmp7n7l4s0009hvi27q8r6rob`, completed booking `cmp7n7lme000bhvi2l1sj6bsu`, automation `cmp7n7mdq0009wkytsasspp2m`, job `cmp7n7rn30002hvi2zb215fg0`, teacher review `cmp7n7r300001hvi2j4kbx5wz`, and message `cmp7n7wrl0004hvi2trvwedyq`. The message sent to approved inbox `charlie@thecurrent.app`, included review link `https://staging.thecurrent.app/review/08ce1ccf57f3638bd2e838902dc896b6c5819998ffb53e56`, and Resend message `621273b2-2ef0-4a21-ab60-06fe50bacb30` reported `last_event=delivered` from `Atelier Current <current-demo-admin@notify.thecurrent.app>`. The QA automation was archived, temporary location/class type were deactivated, there were no due automation jobs afterward, and Charlie's staging marketing email consent was restored to its previous off state.
- Form/waiver automation attachment QA passed on deployed staging: scoped review automation `cmp7ngxrl000b89zfmjg1rwq8` attached published form template `cmp7ngxon000989zfymlcbk7l`, sent job `cmp7nh3960002tsibyx0427x2` to approved inbox `charlie@thecurrent.app`, and Resend message `c2354e1c-23e7-442e-9c77-fef93e878a81` reported `last_event=delivered`. The automation email generated form request `cmp7nh9i90004tsibke14hd3z` at `/forms/13b97f24-d08e-4daa-97ba-8e79dbc25592`; browser signing completed submission `cmp7nhlum000atsibnw31dxhw` with signature `Charlie Automation QA`, evidence hash `0d082db11cde2716c9937a8fcf542d12f9278af69df0a1d7852dae60320f0dbe`, and audit events `REQUEST_SENT`, `REQUEST_OPENED`, `REQUEST_SIGNED`, `EVIDENCE_PDF_STORED`, and `SIGNED_COPY_SENT`. Screenshot saved at `/tmp/pilates-form-automation-signing-1778893852406.png`. The QA automation and form template were archived, temporary location/class type were deactivated, there were no due automation jobs afterward, and Charlie's staging marketing email consent was restored to its previous off state.
- Client subscription/rebilling profile QA passed on deployed staging for approved client `charlie@thecurrent.app`: `/api/booking/current-demo-admin/my-subscriptions` returned active booking plan `cmp6zn0a5000go3p0py2ctctg` for `Weekly Subscription`, GBP `pricePerCycle=28.9`, connected account `acct_1TXLFIJz0l5vhl75`, class `Reformer Foundations`, teacher `Amelia Ross`, and location `Marylebone Studio`; `/current-demo-admin/account` Plans tab rendered the same plan details plus `Cancel Subscription` with no console/page errors. Screenshot saved at `/tmp/pilates-client-subscription-plan-staging.png`. The active plan was not cancelled so existing Stripe subscription evidence remains intact.
- Owner dashboard/report controls QA initially found a React hydration page error on `/studio` from locale-sensitive class date/time labels. `57458f7d` fixed the owner dashboard to format class times with the studio timezone; Vercel deployment `https://pilates-v4-ej9syfei9-soulflow.vercel.app` became Ready and was assigned to the staging-only alias for full retest. Authenticated owner browser QA on the canonical alias then passed: `/studio` and `/studio/reports` returned 200, Dashboard/Today's Overview/Add Client/Add Class/View Schedule/Messages/Marketing/Reports quick actions rendered, report GBP/net revenue/refresh/last-30-days controls rendered, and console/page error counts were 0. Screenshots saved at `/tmp/pilates-owner-dashboard-visual-fixed-alias-staging.png` and `/tmp/pilates-owner-reports-controls-fixed-alias-staging.png`. After docs commit `ca86b5ea`, docs-head deployment `https://pilates-v4-i72ashj6e-soulflow.vercel.app` became Ready and was assigned to `https://pilates-v4-git-staging-soulflow.vercel.app`; a quick authenticated alias sanity check still returned `/studio` 200 with Dashboard/Add Client visible and 0 console/page errors.
- Website analytics/Clarity staging QA passed on the canonical staging alias: `pnpm test:website-marketing:analytics` and `pnpm test:website-analytics:response` passed; the deployed root page exposed `script#microsoft-clarity`, loaded `clarity.ms/tag/w4af4j7le3`, and initialized `window.clarity`; authenticated owner QA fetched `/api/studio/website-analytics?period=7d&type=config`, served `/api/analytics/script/[trackingId]`, posted custom staging event `staging_website_analytics_qa_1778882540509` to `/api/analytics/track` with `{ success: true, tracked: true }`, and verified `/api/studio/website-analytics?period=7d` returned the event in `recentEvents` with `uniqueVisitors=1`. Screenshots saved at `/tmp/pilates-clarity-root-staging.png` and `/tmp/pilates-website-analytics-staging.png`. The public page also makes an expected unauthenticated `/api/booking/current-demo-admin/me` probe that returns 401 when no client cookie exists; this is tracked as non-blocking booking-state noise, not an analytics blocker.
- Staging SQL/RLS verification was rerun after the latest staging evidence and reporting-timeout workflow tune: `pnpm db:verify:sql-rls` with `SQL_RLS_DATABASE_URL` forced to the staging direct URL passed, checking 25 standalone SQL files, 119 public tables, 0 public tables with RLS disabled, and 0 flagged anon/authenticated grants. Production SQL/RLS was not run.
- `pnpm qa:provider-preflight:report` was rerun in report-only mode after the latest staging evidence. It still reports blocked categories because the strict preflight depends on explicit local env/evidence flags for SQL/RLS, Stripe, Resend, Supabase storage, automation, authenticated staging QA, provider dashboards, devices, and production smoke. This matches the docs: staging evidence is recorded where available, while Twilio, TikTok, Expo/mobile, Swift physical/TestFlight, true mailbox-to-Resend body-fetch, production/main, and provider-dashboard items remain blocked/future unless Charlie brings them into scope.
- GitHub PR-based Reporting Smoke for the `staging` -> `main` launch-readiness workflow failed on commit `7e5b2b2171fdbef2bf9970e4bc5edd142975266a`, but the failure moved past the data-presence check: the logic suite, report pages, seeded-data checks, and studio consistency checks passed before the write-path integrity request hit the shared 15-second HTTP timeout. Commit `be8c16791538c6516c3d24424a78fc47df371072` set `TEST_HTTP_TIMEOUT_MS=45000` in both the dedicated Reporting Smoke lane and the CI `Reporting smoke` step to match the already-passing strict deployed-staging command. Fresh GitHub reruns on `be8c1679` passed: Reporting Smoke `25944574387`, CI `25944574388`, and iOS Native Smoke `25944574389`. The follow-up evidence commit `41b0ea5f99412969fb256a4ba719c39265feeb7c` also has green CI `25945018442`, Reporting Smoke `25945018456`, and iOS Native Smoke `25945018457`. Production and `main` remain untouched.
- Migration rehearsal remains blocked/future: no real studio export files/source mapping were found, only synthetic login CSVs.
- TikTok, Twilio, React Native/Expo mobile builds, push/device QA, Apple/TestFlight signing, Swift physical QA, migration automation, production SQL/RLS, production deploy, production smoke, PR #184, and `main` remain untouched/out of scope for the current staging-only continuation.

## Current State

- Latest staging head with QA evidence after the reporting-timeout workflow tune: `41b0ea5f99412969fb256a4ba719c39265feeb7c`.
- Tracked worktree was clean except unrelated untracked `figma-instagram-grid.js`.
- Unrelated untracked file still present and untouched: `figma-instagram-grid.js`.
- Vercel deployment `https://pilates-v4-mlm78tjig-soulflow.vercel.app` is Ready, and `https://pilates-v4-git-staging-soulflow.vercel.app` / `https://staging.thecurrent.app` now point to it. Public root sanity checks on both `https://pilates-v4-git-staging-soulflow.vercel.app/` and `https://staging.thecurrent.app/` returned 200 with `CURRENT` present and no Prisma/runtime/application-error markers.
- PR #185 was open/draft at the time of the 2026-05-14 evidence; it is now merged to `staging` as of the 2026-05-15 continuation.
- Vercel and Vercel Preview Comments passed on PR #185.
- PR #185 `quality`, Vercel, Vercel Preview Comments, and `iOS Native Smoke` passed on this head.
- Fresh PR #185 preview core smoke passed against `https://pilates-v4-git-codex-platform-completion-integration-soulflow.vercel.app`.

## Database And Schema

Passed:

- `pnpm exec prisma validate`
- `SQL_RLS_DATABASE_URL="$SQL_RLS_DATABASE_URL" pnpm db:verify:sql-rls`
- `pnpm test:sql-rollout-coverage`

Latest SQL/RLS verifier result:

- Standalone SQL files checked: 25
- Public tables checked for RLS: 119
- Public tables with RLS disabled: 0
- Flagged anon/authenticated grants: 0

Important limitation:

- Production SQL/RLS was not run or touched.

## Build, Type, Lint, And Preview

Passed:

- `pnpm typecheck`
- `pnpm lint`
- `pnpm --dir mobile typecheck`
- `pnpm --dir mobile lint`
- `pnpm build`
- `TEST_BASE_URL=https://pilates-v4-git-codex-platform-completion-integration-soulflow.vercel.app TEST_HTTP_TIMEOUT_MS=25000 pnpm test:smoke`
- `TEST_BASE_URL=https://pilates-v4-git-codex-platform-completion-integration-soulflow.vercel.app TEST_HTTP_TIMEOUT_MS=25000 pnpm test:authz`
- `TEST_BASE_URL=https://pilates-v4-git-codex-platform-completion-integration-soulflow.vercel.app TEST_BOOKING_SUBDOMAIN=current-demo-admin TEST_HTTP_TIMEOUT_MS=25000 pnpm test:booking`
- `TEST_BASE_URL=https://pilates-v4-git-codex-platform-completion-integration-soulflow.vercel.app TEST_BOOKING_SUBDOMAIN=current-demo-admin TEST_HTTP_TIMEOUT_MS=25000 pnpm test:integration`

Integration-suite limitation:

- The final reporting browser/API tail skipped 24 authenticated checks because `TEST_OWNER_COOKIE` and `TEST_TEACHER_COOKIE` were not available.

## Feature Gates, Booking, Payments, And Currency

Passed:

- `pnpm test:feature-gates`
- `pnpm test:demo-feature-visibility`
- `pnpm test:booking:flow-config`
- `pnpm test:booking:add-ons`
- `pnpm test:booking:vault-embed`
- `pnpm test:multi-stripe-routing`
- `pnpm test:currency`
- `pnpm test:cancellation:policy`
- `pnpm test:mobile-schedule-credit-booking`
- `pnpm test:payments:tap-to-pay-placeholder`

Important limitation:

- Multi-Stripe and currency evidence is still local logic coverage. It does not replace two real Stripe connected test accounts, deployed webhooks, real refunds, subscriptions, and location/currency reporting QA.

## Store, Reporting, And Analytics

Passed:

- `pnpm test:store:checkout`
- `pnpm test:store:inventory`
- `pnpm test:store:inventory-reservations`
- `pnpm test:store:fulfillment`
- `pnpm test:mobile-client-store`
- `pnpm test:smoke:reporting`
- `pnpm test:reporting:location-filters`
- `pnpm test:reporting:revenue-summary`
- `pnpm test:reporting:metric-drilldown`

The full reporting smoke chain passed its local logic checks for reporting, mobile reporting, leaderboards, vault, class flows, website analytics, marketing analytics, social analytics, and fallback payloads.

Skipped:

- `pnpm test:baseline:reporting:compare` skipped because `REPORTING_BASELINE_INPUT` was not set.

## Clients, Inbox, Waitlist, Reviews, Support, And Marketing

Passed:

- `pnpm test:client-notes`
- `pnpm test:client-profile:commerce`
- `pnpm test:client-profile:communications`
- `pnpm test:inbox:conversations`
- `pnpm test:waitlist:notifications`
- `pnpm test:automation:review`
- `pnpm test:teacher-reviews`
- `pnpm test:growth-academy:registration`
- `pnpm test:support-conversations`
- `pnpm test:support-widget:layout`
- `pnpm test:cron-inventory`
- `pnpm test:marketing:editor`
- `pnpm test:marketing:templates`
- `pnpm test:marketing:reachability`
- `pnpm test:marketing:test-send`
- `pnpm test:email-routing`

Important limitation:

- These are local logic checks. Staging approved-inbox Resend delivery and signed inbound webhook reply-stop behavior now have live evidence. Real SMS delivery, true mailbox-to-Resend receiving/body-fetch behavior, and provider IDs still require provider/manual QA if launch-critical.

## Forms, Public Security, Mobile, And Native

Passed:

- `pnpm test:forms:evidence`
- `pnpm test:forms:audit`
- `pnpm test:forms:evidence-storage`
- `pnpm test:public-request-security`
- `pnpm test:mobile-invoice-gates`
- `pnpm test:mobile-marketing:segments`
- `pnpm test:mobile-compliance-links`
- `pnpm test:ios-native-workflow`
- `swift build` from `ios-swift/CurrentNativeFoundation`
- `swift test` from `ios-swift/CurrentNativeFoundation`

PR-preview mobile/owner smoke:

- `TEST_BASE_URL=https://pilates-v4-git-codex-platform-completion-integration-soulflow.vercel.app TEST_HTTP_TIMEOUT_MS=25000 pnpm test:smoke:mobile`
- `TEST_BASE_URL=https://pilates-v4-git-codex-platform-completion-integration-soulflow.vercel.app TEST_HTTP_TIMEOUT_MS=25000 pnpm test:smoke:owner`
- `TEST_BASE_URL=https://pilates-v4-git-codex-platform-completion-integration-soulflow.vercel.app TEST_HTTP_TIMEOUT_MS=25000 pnpm test:smoke:studio-content`

Limitations:

- Mobile role checks skipped without role credentials/tokens.
- Owner authenticated checks previously skipped without `TEST_OWNER_COOKIE`; staging owner cookies are now available and owner/studio-content smoke passed.
- Fresh local `xcodebuild -project ios-swift/CurrentNativeApp.xcodeproj -scheme CurrentNativeApp -destination 'generic/platform=iOS Simulator' build` on 2026-05-14 is blocked by this Mac's CoreSimulator/Xcode platform mismatch (`CoreSimulator is out of date`; iOS 26.5 platform not installed). PR #185 GitHub `iOS Native Smoke` is the current simulator app build evidence.
- Physical iPhone/Android QA, EAS builds, push delivery, Swift physical-device QA, and private distribution remain blocked.

## HQ Onboarding And App Package

Passed:

- `pnpm onboarding:manifest -- --studioId cmmfcmhps0002iunvpv87ctds --out /tmp/current-demo-onboarding-manifest-fresh.json`
- `node scripts/prepare-studio-apps.mjs --manifest releases/current-demo-admin/studio-onboarding-manifest.json --dry-run`
- `node scripts/generate-studio-release-brief.mjs --manifest releases/current-demo-admin/studio-onboarding-manifest.json --dry-run`
- `node scripts/materialize-studio-app-assets.mjs --manifest releases/current-demo-admin/studio-onboarding-manifest.json --dry-run`

Fresh manifest result:

- Studio: `current-demo-admin`
- App package readiness: `true`
- Validation errors: `0`

Important limitation:

- Real launch studio artifact generation, native app builds, app signing, store/private distribution, and release packet attachment are still manual/operator tasks.

## Provider And Human Blockers

For the complete current access/blocker/approval map, use `docs/platform-completion-prompt-artifact-checklist-2026-05-14.md` under "Access / Blocker / Approval Matrix". That checklist is the source of truth for approval-only blockers, credential/account blockers, provider setup blockers, test data blockers, device/manual QA blockers, production-only blockers, and future-goal items. When work resumes, do not rerun QA just to refresh this log unless code, config, SQL, provider setup, branch head, credentials, or target environment changed.

`pnpm qa:provider-preflight:report` without staging env/evidence flags still reports 13 blocked categories. With the cached staging env and evidence flags for completed checks, report-only preflight now passes core app/session and still reports the remaining production, skipped, or partial provider/manual categories:

- Production SQL/RLS and production smoke readiness.
- Resend signed inbound webhook/reply-stop evidence now passes; true mailbox-to-Resend receiving/body-fetch behavior remains partial. Form request, signed-copy, marketing, and booking receipt delivery to approved inboxes pass.
- Twilio SMS send/reply/STOP, skipped for now.
- Supabase live signed-form artifact upload/resend/export evidence now passes.
- Automation reply-stop evidence now passes for the signed Resend inbound webhook path; the full automation runner itself also passed safely with zero due jobs and zero sends.
- Instagram OAuth/webhook/auto-DM dashboard behavior; OAuth-start reaches Instagram but the redirect URI still needs Vercel/Meta dashboard review if launch-critical.
- TikTok OAuth/webhooks/TikTok Shop, skipped for now.
- Expo/mobile push/build credentials and devices, skipped for now.
- Swift/private release evidence, skipped for now.

## Merge And Launch Decision

PR #185 has been merged into `staging`. It no longer needs a staging merge decision, but it still is not a production/main launch sign-off.

Next continuation should work only on `staging`, skip blocked rows while continuing all unblocked staging work, and finish with one consolidated blocker report. Production, `main`, and PR #184 remain untouched until Charlie explicitly approves them.

Do not merge PR #184 to `main` and do not touch production until:

- Remaining targeted staging/provider/manual checks are complete or accepted as blocked/future.
- Provider/device preflight blockers are cleared or explicitly accepted.
- Production SQL/RLS and production smoke are explicitly approved.
