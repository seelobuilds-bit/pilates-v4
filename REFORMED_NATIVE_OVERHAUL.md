# GOAL: Reformed Native App — Full Parity + Design Overhaul

You are executing a large, multi-phase overhaul of the native SwiftUI iOS app ("Reformed Pilates Studio") in this repo, plus the mobile API backend that powers it. Work through the phases IN ORDER. Each phase ends with verification and a commit. Do not skip the verification gates. This document is the single source of truth for the work — read it fully before touching anything.

---

## 1. CONTEXT YOU MUST INTERNALIZE FIRST

### Repo / product structure
- This repo is the CURRENT Pilates platform: a Next.js web app + a native SwiftUI iOS shell for studio-branded apps.
- The Reformed app is a branded native shell talking to the same Next.js backend at `https://www.thecurrent.app`. It is NOT a separate backend.
- Web member portal lives at `src/app/(booking)/[subdomain]/` and uses `/api/booking/[subdomain]/*` (cookie auth). **The native app does NOT use that API.** It uses `/api/mobile/*` (Bearer token auth). These are parallel surfaces sharing lib code — a feature existing on web does not mean the mobile API has it.
- Staff web dashboard lives at `src/app/(dashboard)/studio/*` (OWNER) and `/teacher/*` (TEACHER).

### Swift architecture (all under `ios-swift/`)
- `CurrentNativeApp.xcodeproj` — app shell; config in `CurrentNativeApp/Resources/StudioNativeConfig.plist` and `CurrentNativeApp/Config/StudioNativeBuild.xcconfig` (bundle id `com.reformedpilates.app`, marketing version 1.0.2, build number lives in `CURRENT_PROJECT_VERSION`).
- `CurrentNativeFoundation/Sources/CurrentNativeFoundation/`:
  - `NativeFeatureClient.swift` — API client + Decodable response models (large monolith)
  - `NativeFeatureModels.swift` — app-facing snapshot/view models
  - `NativeLiveScreenStores.swift` — async ObservableObject stores (large monolith)
  - `NativeLiveRootScreens.swift` — live role screens/flows (large monolith)
  - `NativeRootScreens.swift` — static/preview screens (used only when no auth context; previews)
  - `NativeAppStores.swift` — app/bootstrap/session/login state (session token currently in **UserDefaults**, key `CurrentNative.session.token`)
  - `NativeBootstrapClient.swift`, `StudioAppBootstrap.swift` — pre-login app-config + authenticated bootstrap
  - `SwiftUIAppShell.swift` — role navigation shell; routes to Live screens when auth context exists, else static
  - `RoleWorkspace.swift` + `NativeWorkspaceFactory.swift` — per-role tabs and workspace modules, feature-gated by bootstrap `FeatureAvailability`
- Current tabs: OWNER = Schedule/Reports/Inbox/Workspace/Profile. TEACHER = Schedule/Reports*/Growth*/Flows*/Workspace/Profile. CLIENT = Bookings/Vault*/Inbox*/Plans/Profile. Workspace grid modules per role in `NativeWorkspaceFactory`.
- Stripe: `StripePaymentSheet` SDK is integrated (`NativeStripePaymentSheetView`); return URL scheme `reformedpilates://stripe-redirect`; the only deep-link handling is the Stripe callback.

### Mobile API (all under `src/app/api/mobile/`)
- Auth gate: `resolveMobileStudioAuthContext` in `src/lib/mobile-auth-context.ts`; JWT via `src/lib/mobile-auth.ts`. Roles: OWNER, TEACHER, CLIENT.
- Existing routes: `auth/{login,me,logout,forgot-password}`, `bootstrap`, `schedule` (+ `[sessionId]`, `book`, `cancel`, `confirm-payment`, `[sessionId]/bookings` + `[bookingId]`), `clients` (+ `[clientId]`), `client-plans` (+ pause/cancel), `payments` (+ `[paymentId]`), `invoices` (+ `[invoiceId]`), `store` (+ products, affiliates CRUD), `vault` (+ courses publish/unpublish), `client-vault` (+ progress), `class-flows` (+ progress POST, teacher-only), `class-types`, `teachers`, `locations`, `time-off` (GET/POST + PATCH approve/deny), `inbox` (+ thread, send), `marketing` (+ campaigns/automations actions), `social` (+ flows), `community` (**currently rejects CLIENT role**), `leaderboards`, `reports` (owner/teacher only), `studio/branding` (GET + OWNER PATCH), `push/{register,unregister,status,test}` (**expects Expo push tokens — legacy of an Expo design; there is no Expo runtime in the Swift app**).
- Heavy shared libs: `staff-class-booking`, `staff-booking-cancellation`, `waitlist`, `client-booking-plans`, `location-scoped-credits`, `mobile-booking-options`, `reporting/mobile-reports`, `inbox-conversations`, `studio-app-bootstrap`, `feature-gates`, `modules/employees/module-access`, `mobile-push`.
- Reporting files: `src/app/api/mobile/reports/route.ts`, `src/lib/reporting/mobile-*`, `src/lib/reporting/studio-owner-window-metrics.ts`.

### The verified gap list (from a full 4-way audit of web dashboard, web member portal, mobile API, and Swift app)

**Dead code (built but unreachable):** `OwnerEmployeesStore` (time-off approvals) and `TeacherTimeOffStore` (submit/cancel) are fully implemented with API wiring and models, but no view instantiates them — the Employees / Time Off workspace modules fall through to a static "Details" placeholder.

**Mobile API exists, Swift never calls it:** `/api/mobile/payments` (list/detail + charge-a-client POST), vault publish/unpublish, marketing campaign cancel + automation activate/pause, class-flow progress POST, store affiliates CRUD, `studio/branding` GET/PATCH, all `push/*` routes.

**No mobile API endpoint exists (backend + Swift work):** client registration/signup, waitlist join/leave/claim, standalone membership purchase + renew/reactivate, client profile edit / password change / marketing prefs, saved-card management, client stats, client order history, store checkout, schedule authoring (create/edit/cancel sessions, blocked times), teacher class swaps, bulk "message all attendees", teacher invoice creation, teacher profile editing. Community chat exists but rejects CLIENT.

**Platform gaps:** token in UserDefaults (should be Keychain), zero push notification code in Swift (and the push backend speaks Expo tokens, not APNs), no deep-link routing beyond Stripe, no offline/caching layer, static "blueprint" placeholder screens (hardcoded fake metrics like "Ready"/"Today") still reachable for unwired module/role combinations.

**Feature-flag trap:** default seed flags in `RoleWorkspaceFactory.make` / `StudioAppConfigStore.features` have `storeEnabled: false`, `employeesEnabled: false`. When wiring the Employees/Time Off modules, verify what the real bootstrap returns for Reformed and adjust gating deliberately.

### Hard rules — SAFETY (read twice; these override everything else)
0a. **This is a source-code-only project. You change files in this repo and nothing else.** You never deploy the web app, never touch Vercel/hosting, never upload a binary (Phase 7 stops for user sign-off first). Backend code changes are inert until the USER deploys them.
0b. **THE LOCAL ENV POINTS AT THE PRODUCTION DATABASE.** `.env`/`.env.local` DATABASE_URL is the live Supabase instance — there is no separate dev DB. Therefore, absolutely forbidden, no exceptions, in every subagent too:
   - `prisma migrate` (any variant), `prisma db push`, `prisma db seed`, `prisma migrate reset`, or ANY command that executes SQL against DATABASE_URL.
   - Editing `prisma/schema.prisma`. If a task seems to need a schema change (e.g. APNs token type on `MobilePushDevice`), STOP and ask the user — and first look hard for a no-migration design (the model already has platform/category fields; prefer reusing `expoPushToken` as a generic token column with a platform discriminator that existing columns can express).
   - Running scripts, REPLs, or one-off code that reads/writes the database directly.
   - Exercising mutation endpoints against a locally running dev server (that dev server writes to prod data). Verification is static: typecheck, the pure-logic tests in `scripts/tests/` (they must not open DB connections — follow the existing `*-logic.ts` pattern which tests logic in isolation), builds, and code review.
   Pass rules 0a/0b verbatim into the prompt of EVERY subagent that touches backend code.
0c. **Web-app blast radius must stay ~zero.** New `/api/mobile/*` routes are additive and cannot affect web pages. But some tasks touch shared code (`src/lib/mobile-push`, the community route, client libs). Any edit to a shared lib must be backward-compatible and additive (new optional params/fields only); never change existing function signatures, return shapes, or web-facing behavior. If parity requires changing shared behavior, wrap it behind a new function/param instead. After each backend phase, run `pnpm typecheck` and `pnpm build` — the build compiles the whole web app and is the regression gate for it.

### Hard rules — general
1. **The working tree may be dirty with unrelated work. NEVER revert or overwrite files casually. Read before editing. Focused edits only.**
2. Create a feature branch off `staging` at the start (e.g. `reformed-native-overhaul`). Commit at the end of every phase with a clear message. Do not push unless asked.
3. Backend changes only take effect in TestFlight once deployed to production at thecurrent.app. Never claim an app-visible fix is "live" from a binary upload alone.
4. **Apple 3.1.1:** in-person class/membership payments via Stripe are fine (physical services). Do NOT move purchase of digital content (vault video subscriptions/courses) into native Stripe payment — keep those on web redirect, or flag for an IAP decision. This constraint shapes Phase 4.
5. Do not bump the build number or archive/upload to TestFlight until the final phase, and pause for explicit user confirmation before any upload.
6. Match existing code style in both TypeScript and Swift. New mobile API routes must follow the existing pattern: thin handler → `resolveMobileStudioAuthContext` → role gate → shared lib. Reuse `src/lib/*` logic that already backs the web portal (e.g. `waitlist`, `client-booking-plans`) rather than duplicating it.
7. Every new backend behavior with logic in it gets a script test under `scripts/tests/` following the existing `*-logic.ts` pattern, wired into package.json like the existing `test:*` scripts.

### Verification commands (the gate for every phase)
```
pnpm typecheck
pnpm build                      # at least once near the end; slow
pnpm test:reporting:mobile-report-request
pnpm test:reporting:mobile-owner-runner
pnpm test:reporting:mobile-teacher-runner
pnpm test:clients:filters
# plus any new test:* scripts you add
xcodebuild -project ios-swift/CurrentNativeApp.xcodeproj -scheme CurrentNativeApp \
  -configuration Debug -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build
```
A CoreSimulator version warning from xcodebuild is known noise; ignore it.

---

## 2. SUBAGENT ORCHESTRATION STRATEGY

Use subagents aggressively, but respect the shape of the codebase:

- **The four big Swift files are monoliths.** Until Phase 2 splits them, DO NOT run parallel agents editing Swift — they will collide. Swift edits in Phases 0–1 are sequential in the main tree.
- **Backend route files are one-file-per-route.** Backend work CAN be parallelized: spawn worktree-isolated agents per route cluster, then merge and run typecheck once.
- **Standard per-phase loop:**
  1. `Explore` agent(s): re-verify current state of the files the phase touches (this doc's audit can go stale; trust the code).
  2. Implement (inline for Swift; parallel worktree agents for independent backend routes).
  3. Verify: typecheck + tests + xcodebuild.
  4. `/code-review` on the phase diff; fix real findings.
  5. Commit.
- **Prompting subagents:** give each agent the exact file paths, the pattern file to copy (e.g. "model your route on `src/app/api/mobile/client-plans/[planId]/pause/route.ts`"), the role-gating requirement, and the definition of done. Require them to run `pnpm typecheck` before returning.
- **Verification agents:** after any parallel fan-out merge, run one agent whose only job is to build both stacks and hunt integration mistakes (mismatched JSON keys between route response and Swift Decodable is the #1 failure mode in this codebase — always cross-check field names byte-for-byte).
- **Design phase:** use a dedicated agent to produce the design-token audit (every hardcoded color/font/spacing in the Swift package) before any restyling begins.

---

## 3. THE PHASES

### PHASE 0 — Baseline (small)
- Create branch `reformed-native-overhaul` off `staging`.
- Run typecheck + the xcodebuild Debug build to confirm a green baseline BEFORE changes.
- Spawn one Explore agent to confirm the audit facts you're about to rely on in Phase 1: (a) time-off stores exist but are unwired, (b) `/api/mobile/payments` is uncalled from Swift, (c) token is in UserDefaults, (d) PaymentSheet has no Apple Pay config. Adjust the plan if anything has changed.

### PHASE 1 — Quick wins (Swift-only; backend already done). Sequential edits.
1.1 **Wire time-off UI.** Build the Teacher "Time Off" module screen (balance context if available, request list, create request form with date range / type / half-days / reason, cancel own pending request) on `TeacherTimeOffStore`, and the Owner "Employees" module screen (pending + historical requests, approve/deny with admin notes) on `OwnerEmployeesStore`. Add both to the `liveMode` switch in the workspace module routing so they stop falling through to the placeholder. Respect `timeOffEnabled` module gating from bootstrap.
1.2 **Owner Payments screen.** New workspace module screen against `GET /api/mobile/payments` (list w/ status+search filters), `GET /api/mobile/payments/[paymentId]` (detail), and a "Charge a client" flow using the POST (client picker → amount/currency/description/location → confirm). Follow the existing store/screen pattern exactly.
1.3 **Apple Pay in PaymentSheet.** Add `applePay` configuration (merchant id — check the Xcode project/entitlements; if no merchant id is registered, implement code-side support behind a config flag and record the App Store Connect / merchant-id setup steps as a required manual step in the final report).
1.4 **Keychain token storage.** Replace UserDefaults token storage with Keychain (small helper, no new dependency). Migrate silently on launch: read old UserDefaults value → write to Keychain → delete from UserDefaults. Recent-subdomain list can stay in UserDefaults.
1.5 **Teacher class-flow progress.** Wire `POST /api/mobile/class-flows/[contentId]/progress` into the flow detail screen (progress percent / mark completed / notes).
1.6 **Owner content actions.** Vault course publish/unpublish (`POST /api/mobile/vault/courses/[courseId]`), marketing campaign cancel + automation activate/pause (existing POSTs). Add confirm dialogs.
1.7 **Teacher affiliate links.** Wire the existing affiliates CRUD (`/api/mobile/store/affiliates`) into the teacher store/vault surface: list, create, edit, delete.
1.8 **Kill the fake screens.** Replace every reachable static "blueprint" placeholder (hardcoded "Ready"/"Today" metric cards) with either a real screen or an honest empty/"not available" state. No fake data may be reachable in production.
- **Gate:** typecheck, tests, xcodebuild, `/code-review`, commit.

### PHASE 2 — Swift restructure to unlock parallelism (medium)
Split the monoliths into per-feature files with NO behavior change: e.g. `Features/TimeOff/`, `Features/Payments/`, `Features/Schedule/`, `Features/Booking/`, `Features/Inbox/`, `Features/Vault/`, `Features/Reports/`, `Features/Workspace/`, each holding its client extension, models, store, and screens. Keep `NativeFeatureClient` as a core with per-feature extensions. SwiftPM picks up new files automatically — verify the Xcode project needs no manual file registration.
- Do this as ONE focused, mechanical change. Then xcodebuild MUST pass with zero behavior diff.
- **Gate:** xcodebuild, commit. From here on, Swift work can fan out to parallel worktree agents (one feature directory each).

### PHASE 3 — Client growth features (backend + Swift; the revenue phase)
Backend routes are independent files → build them with parallel worktree agents; Swift screens can then also be parallelized per feature directory. For each item: backend route + logic test first, then Swift.
3.1 **Client registration.** `POST /api/mobile/auth/register` reusing the web portal's register logic (find it behind `/api/booking/[subdomain]/register`) — name/email/phone/password + marketing opt-ins, returns a mobile JWT like login. Native sign-up UI on the login screen ("Create account"). Handle duplicate-email cleanly.
3.2 **Waitlist.** Mobile endpoints wrapping the existing `src/lib/waitlist` logic (the web portal's join/leave/claim flows are the reference): join from a full session, leave, and honor waitlist-claim redemption in the booking flow. Swift: "Join waitlist" replaces the dead-end full-class state; a "My waitlist" affordance in Bookings; claim → booking handoff.
3.3 **Push notifications (APNs).** (a) Swift: `UNUserNotificationCenter` permission prompt at a sensible moment (post-first-booking or post-login, not cold-launch), `registerForRemoteNotifications`, app delegate adaptor for device token, register/unregister with the backend, foreground presentation, and tap-routing into the app. (b) Backend: extend `push/register` + `src/lib/mobile-push` to accept and send to **raw APNs tokens** alongside Expo tokens — **without a schema migration** (rule 0b): the `MobilePushDevice` model's existing columns (`expoPushToken` as a generic token column plus the existing platform/metadata fields) must express the token type; if that is truly impossible, stop and ask the user rather than editing the schema. APNs delivery via provider API — check what infra/keys exist before choosing an approach, and if APNs auth keys aren't configured, implement the plumbing and document key setup as a manual step. (c) Deep-link routing: pushes carry a route payload (session, thread, booking) and the app navigates there on tap.
3.4 **Client profile self-service.** Mobile endpoints for profile update (name/phone), password change, and marketing email/SMS opt-ins (mirror the web portal's `profile` PUT). Swift: make the client Profile hub natively editable; remove the corresponding web redirects.
3.5 **Saved cards.** Mobile endpoints to list/detach payment methods and create a SetupIntent on the studio's connected account (reuse the web `stripe-card-on-file` / `stripe-customers` libs). Swift: payment-methods screen (list, add via PaymentSheet setup mode, remove, default).
3.6 **Client stats.** Lightweight `GET /api/mobile/client-stats` (upcoming count, completed classes, credit balances incl. location-scoped, active plan summary, enrolled courses) reusing web quick-stats queries. Swift: stats header on the client Bookings or Profile tab.
3.7 **Community chat for clients.** Lift the CLIENT rejection in `/api/mobile/community` for clients whose active plan has community enabled (mirror the web `community-chat` gating exactly). Swift: Community surface for eligible clients (read + post).
3.8 **Plans: renew/reactivate + native membership purchase.** Backend: renew/reactivate endpoint (mirror web `renew-subscription`); standalone membership/pack purchase endpoints (subscription-intent + confirm, reusing web logic). Swift: buy/renew flows in the Plans tab via PaymentSheet. **Physical services only — class credits, class packs, class memberships. Vault/digital subscriptions stay on web redirect (Rule 4).**
3.9 **Order history.** `GET /api/mobile/orders` (mirror web `my-orders`). Swift: Orders list in client Profile.
- **Gate per cluster and at phase end:** typecheck, new logic tests, xcodebuild, cross-check every new route's JSON field names against the Swift Decodables, `/code-review`, commit.

### PHASE 4 — Staff parity (backend + Swift)
4.1 **Client 360 actions for staff.** Backend PATCH/actions on `clients/[clientId]`: edit profile fields, adjust global + location-scoped credits, notes (health/class/staff), cancel a client's booking plan, set one-time password — each reusing the web `/api/studio/clients/[id]` logic, OWNER-gated (TEACHER read stays as-is unless module access says otherwise). Swift: action sheet + edit forms on the client detail screen, and "Book into class" from the client profile (reuse the existing staff-booking flow with the client preselected).
4.2 **Schedule authoring.** Backend: create/edit/cancel class sessions (single + basic recurring), reusing the web schedule logic; OWNER (and TEACHER where the web allows). Swift: "Add class" from the schedule (class type/teacher/location/time/capacity pickers), edit and cancel-with-roster-warning on session detail.
4.3 **Teacher class swaps.** Backend mobile wrapper over the web class-swap request flow; Swift "Request cover" on the teacher's session detail + owner approval surface (respect the swap-approval setting).
4.4 **Message all attendees.** Backend bulk-message endpoint scoped to a session roster (reuse web bulk messaging); Swift action on the roster screen for owner + teacher.
4.5 **Teacher invoices.** Backend create/submit endpoints mirroring web `/api/teacher/invoices`; Swift: create-invoice flow in the teacher Invoices module.
4.6 **Teacher profile editing.** Backend settings endpoint (bio/specialties/names, mirror `/api/teacher/settings`); Swift native edit on teacher Profile.
4.7 **Studio branding editor.** Swift screen on the existing `GET/PATCH /api/mobile/studio/branding` (OWNER): primary color at minimum, with live preview against the app theme.
- Parallelize like Phase 3. **Gate:** same as Phase 3, commit.

### PHASE 5 — UI/design overhaul
Goal: make Reformed feel like a premium boutique-studio app rather than a functional shell. Design against the studio branding the bootstrap already delivers (colors/fonts), so the shell stays white-label for future studios.
5.1 **Token + component audit (agent).** Inventory every hardcoded color, font, spacing, radius, and shadow across the Swift package. Produce a mapping table → token.
5.2 **Design system layer.** `DesignSystem/` in the package: semantic color tokens (bootstrap-driven brand color → derived tints/surfaces, full dark-mode variants), a type scale honoring the studio's display/body font config with Dynamic Type support, spacing/radius/elevation scales, haptics helper.
5.3 **Core component kit.** Buttons (primary/secondary/destructive, loading state), cards, list rows, status badges/pills, avatar, empty-state view (icon+title+body+action), skeleton loaders, error-state view with retry, toast/banner, sheet headers, form fields. Replace ad-hoc styling everywhere with these.
5.4 **Screen-by-screen redesign passes** (parallel agents per feature directory after 5.2–5.3 land): Client booking flow (the money path — schedule browsing, class cards, guided flow, payment, confirmation moment with a delight animation), Client Plans/Profile, Vault player, Inbox, Staff schedule + roster, Reports (chart polish, filter UX), Workspace grid + entity lists/details, Login/onboarding (first-run polish, forgot-password, new signup).
5.5 **Motion + feel.** Consistent transitions, pull-to-refresh everywhere, haptics on key actions (booking confirmed, message sent, approval), reduced-motion respect.
5.6 **Accessibility pass.** Dynamic Type at largest sizes, VoiceOver labels on interactive elements, contrast check on brand-derived colors (fallback rules for low-contrast brand colors).
5.7 **App-shell polish.** Loading/splash state, error/offline full-screen states, session-expiry UX (re-auth prompt instead of silent failure).
- **Gate:** xcodebuild + a manual-review checklist screen list in the final report, `/code-review`, commit.

### PHASE 6 — Platform hardening
6.1 **Caching layer.** Lightweight read-through cache for GET endpoints (memory + disk snapshot, short TTL, stale-while-revalidate) so tab switches don't cold-fetch; instant-load last-known schedule/bookings with refresh.
6.2 **Deep links.** Extend `onOpenURL` beyond Stripe: route scheme/universal-link paths to session detail, inbox thread, plans (aligns with push payloads from 3.3).
6.3 **Resilience.** Standardized retry/backoff on transient failures; consistent decode-error surfacing (log payload + endpoint, show recoverable error UI, never crash on a missing field — audit Decodables for risky non-optionals).
6.4 **Session hygiene.** 401 → clean re-login flow preserving the tab the user was on.
- **Gate:** typecheck, xcodebuild, `/code-review`, commit.

### PHASE 7 — Final verification + release prep
1. Full suite: `pnpm typecheck`, `pnpm build`, ALL `test:*` scripts (existing + new), xcodebuild Debug build AND Release archive.
2. One final adversarial review pass over the entire branch diff (fan out reviewer agents by area: backend routes, Swift booking/payments, Swift staff, design system) with every finding verified before fixing.
3. Write `REFORMED_OVERHAUL_REPORT.md`: everything shipped per phase, every manual step required (Apple Pay merchant id, APNs key setup, App Store Connect), every backend change that must be DEPLOYED before the new binary behaves correctly, and known deferred items.
4. **STOP and ask the user** before: bumping `CURRENT_PROJECT_VERSION` in `StudioNativeBuild.xcconfig`, archiving with `.env.app-store.reformed.local`, or uploading via `xcodebuild -exportArchive` + `build/ExportOptions-Upload.plist`. Uploading without confirmed backend deployment produces an app that appears broken.

---

## 4. DEFINITION OF DONE
- Every Phase 1 item shipped; no dead stores, no uncalled existing endpoints from the audit list, no reachable fake-data screens.
- Client can natively: sign up, browse, book (credits/pack/membership/drop-in), join waitlists, pay with saved cards or Apple Pay (code-ready), buy/renew class memberships, manage profile/cards/plans, message the studio, watch vault content, see stats and orders, receive pushes (code-ready pending APNs keys).
- Staff can natively: manage schedule (create/edit/cancel), run rosters (book, cancel, attend, bulk-message), manage clients (edit, credits, notes, plans, book-into-class), payments (view + charge), time off (request + approve), invoices (view + teacher create), swaps, reports, inbox, content actions, branding.
- The app has one coherent design system, dark mode, accessibility, haptics, caching, deep links, Keychain auth, and honest empty/error/loading states everywhere.
- All gates green; report written; nothing uploaded without user sign-off.
