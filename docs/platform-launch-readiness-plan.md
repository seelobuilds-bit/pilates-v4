# Platform Launch Readiness Plan

Date: 2026-04-30
Branch: `codex/platform-launch-readiness`

## Purpose

Preserve the current launch-readiness scope and decision record before any wider platform architecture or release automation work is attempted. This branch should stay focused on safe production hardening and validation, not broad rewrites.

## Current In-Progress Branch Scope

The active branch is for platform launch readiness only. Keep the scope limited to:

- Feature-gating unsafe or incomplete product areas behind explicit access checks.
- First-class `inboxEnabled` visibility, including studio/client/teacher inbox API protection and dashboard/mobile navigation hiding.
- Hardening forms request/open/submission/copy flows and evidence/versioning SQL.
- Fixing store/catalog/checkout currency handling so amounts are deterministic across web, booking, and mobile APIs.
- Aligning mobile workspace links/types with the guarded server routes.
- Capturing launch validation requirements and explicit deferrals.

Representative touched paths in this scope:

- `src/lib/feature-gates.ts`
- `src/lib/studio-feature-visibility.ts`
- `src/lib/studio-shell-context.ts`
- `src/app/api/forms/[token]/open/route.ts`
- `src/app/api/forms/[token]/route.ts`
- `src/app/forms/[token]/page.tsx`
- `src/lib/client-forms.ts`
- `prisma/sql/add_form_request_submission_versioning.sql`
- `prisma/sql/add_form_signed_evidence.sql`
- `src/app/api/store/route.ts`
- `src/app/api/store/catalog/route.ts`
- `src/app/api/store/products/route.ts`
- `src/app/api/booking/[subdomain]/store/route.ts`
- `src/app/api/booking/[subdomain]/store/checkout/route.ts`
- `src/app/api/mobile/store/route.ts`
- `src/app/api/mobile/store/products/[studioProductId]/route.ts`
- `src/app/api/vault/courses/route.ts`
- `src/app/api/vault/courses/[courseId]/route.ts`
- `src/lib/currency-minor-units.ts`
- `src/app/api/booking/[subdomain]/inbox/route.ts`
- `src/app/api/studio/messages/route.ts`
- `src/app/api/mobile/inbox/route.ts`
- `mobile/app/(app)/workspace.tsx`
- `mobile/src/lib/workspace-links.ts`
- `mobile/src/types/mobile.ts`

## Completed / Safe Patches To Preserve

### Feature Gates

- Centralize feature visibility so incomplete launch-risk surfaces can be disabled without deleting UI or route code.
- Apply the same gating posture across dashboard shell/context, sidebar navigation, studio/HQ settings, and affected API routes.
- Guard direct dashboard feature URLs with small server layouts so disabled modules do not render just because someone typed the route manually.
- Treat gates as launch controls, not final product architecture.

Useful references:

- `src/lib/feature-gates.ts`
- `src/lib/studio-feature-visibility.ts`
- `src/components/layout/sidebar.tsx`
- `src/app/(dashboard)/hq/settings/page.tsx`
- `src/app/(dashboard)/hq/studios/[studioId]/page.tsx`
- `src/lib/dashboard-feature-guard.ts`

### Forms Hardening

- Preserve request/submission versioning and signed evidence work.
- Keep token-open, token-submit, studio client form request, resend-copy, submission, teacher form visibility, and public form page behavior aligned.
- Do not loosen authorization boundaries around studio, teacher, client, or token access.

Useful references:

- `src/lib/client-forms.ts`
- `src/app/api/forms/[token]/open/route.ts`
- `src/app/api/forms/[token]/route.ts`
- `src/app/api/studio/clients/[clientId]/forms/route.ts`
- `src/app/api/studio/clients/[clientId]/forms/[templateId]/request/route.ts`
- `src/app/api/studio/clients/[clientId]/forms/[templateId]/submission/route.ts`
- `src/app/api/studio/clients/[clientId]/forms/[templateId]/resend-copy/route.ts`
- `src/app/api/teacher/clients/[clientId]/forms/route.ts`
- `src/app/forms/[token]/page.tsx`
- `prisma/sql/add_form_request_submission_versioning.sql`
- `prisma/sql/add_form_signed_evidence.sql`

### Store Currency Fixes

- Preserve deterministic currency handling across store catalog, product, booking checkout, mobile store, affiliate, and purchase routes.
- Preserve shared major/minor currency conversion so zero-decimal currencies are not accidentally multiplied by 100 in manual charge flows.
- Avoid introducing a partial multi-currency/payment abstraction during this branch.
- Validate that API responses expose the intended currency and that Stripe/payment calls use the same normalized amount/currency pair.

Useful references:

- `src/lib/currency-minor-units.ts`
- `src/app/api/store/route.ts`
- `src/app/api/store/catalog/route.ts`
- `src/app/api/store/products/route.ts`
- `src/app/api/store/affiliates/route.ts`
- `src/app/api/store/connections/route.ts`
- `src/app/api/booking/[subdomain]/store/route.ts`
- `src/app/api/booking/[subdomain]/store/checkout/route.ts`
- `src/app/api/mobile/store/route.ts`
- `src/app/api/mobile/store/products/[studioProductId]/route.ts`
- `src/app/api/mobile/store/affiliates/route.ts`
- `src/app/api/mobile/store/affiliates/[affiliateLinkId]/route.ts`
- `src/app/api/studio/stripe/charge/route.ts`
- `src/app/api/mobile/payments/route.ts`
- `src/lib/reporting/teacher-entity.ts`

### Public Vault Scoping

- Public booking vault routes must be scoped to the current booking subdomain.
- Unauthenticated public vault access must only return published courses for the matching studio.
- Direct vault course URLs must not leak another studio's unpublished or unrelated course.

Useful references:

- `src/app/api/vault/courses/route.ts`
- `src/app/api/vault/courses/[courseId]/route.ts`
- `src/app/(booking)/[subdomain]/vault/page.tsx`
- `src/app/(booking)/[subdomain]/vault/[slug]/page.tsx`
- `src/app/(booking)/[subdomain]/embed/vault/page.tsx`

## Deferred / Risky Phases

### Multi-Stripe Normalized Architecture

Implemented in the 2026-05-05 launch-completion slice on this branch, pending manual QA and SQL rollout.

Preserve these constraints:

- Each payment, booking-plan subscription, and vault subscription must store the connected account it was created on.
- Follow-up Stripe calls must use the stored connected account before falling back to the legacy studio account.
- Client Stripe customer IDs are account-scoped via `ClientStripeCustomer`; do not return to a single global customer ID assumption.
- New location/currency payment surfaces must use `resolveStripeAccountFromStudio`.

References:

- `prisma/sql/add_multi_stripe_accounts.sql`
- `src/lib/studio-stripe-accounts.ts`
- `src/lib/stripe-customers.ts`
- `scripts/tests/multi-stripe-routing-logic.ts`

### Native App Release Automation

Defer until web/platform launch readiness is stable.

Do not attempt in this branch:

- App Store / TestFlight / Play Console automation.
- Native signing, provisioning, CI lane, or release train setup.
- Broad Expo/native release changes unrelated to current mobile link/type hardening.

Keep current mobile work limited to safe alignment with guarded platform APIs.

## Subagent Audit Summaries

### Platform / API Audit

- High-risk areas remain payments, forms, feature visibility, messaging, automation, reporting, leaderboards, class flows, and mobile API parity.
- The current branch addresses launch blockers with targeted hardening rather than a complete API redesign.
- Preserve authorization checks and tenant scoping across all modified routes.

Representative areas:

- `src/app/api/studio/*`
- `src/app/api/mobile/*`
- `src/app/api/booking/[subdomain]/*`
- `src/app/api/store/*`

### Forms Audit

- Forms are launch-sensitive because they cross public token access, studio admin access, teacher/client visibility, email copy flows, and evidence retention.
- Current safe path is to keep version/evidence additions targeted and validate token lifecycle behavior end-to-end.
- Avoid speculative UX rewrites before the form security/data path is verified.

### Store / Payments Audit

- Store launch risk is primarily inconsistent amount/currency handling and split web/booking/mobile behavior.
- Current safe path is deterministic currency normalization in existing routes.
- Full Stripe normalization remains deferred.

### Mobile Audit

- Existing mobile audit work identified broad responsive/native-readiness risk; this branch should not reopen the whole mobile remediation program.
- Current mobile changes should stay limited to workspace links and route/type compatibility needed for launch-readiness feature gates.

References:

- `MOBILE_AUDIT.md`
- `docs/mobile-compliance-checklist.md`
- `docs/mobile-private-release-runbook.md`

## Validation / QA Checklist

Before merging this branch, run and record results:

- [x] `pnpm exec prisma validate` passed on 2026-04-30.
- [x] `pnpm typecheck` passed on 2026-04-30 after the public vault scoping and manual charge currency patches.
- [x] `pnpm --dir mobile typecheck` passed on 2026-04-30.
- [x] `pnpm build` passed on 2026-04-30. Note: build runs `pnpm demo:sync`, which generated a mirror update to `src/app/demo/clients/[clientId]/page.tsx`.
- [x] `TEST_BASE_URL=http://localhost:3100 pnpm test:integration` passed on 2026-04-30 against this repo's dev server. Notes: booking deeper assertions skipped because default local `zenith` tenant was not present; reporting cookie/data-presence checks skipped because no test owner/teacher cookie was provided.
- [x] Targeted smoke tests passed on 2026-04-30:
  - `pnpm test:class-flows:analytics && pnpm test:class-flows:response`
  - `pnpm test:leaderboards:query && pnpm test:leaderboards:response`
  - `pnpm test:vault:response && pnpm test:reporting:teacher-performance`
  - `pnpm test:smoke:mobile:routing`
- [x] `git diff --check` passed on 2026-04-30 after the latest launch-readiness patches.
- [ ] `pnpm lint` currently fails on pre-existing/unrelated lint issues in teacher inbox, social-media training routes, price-comparison/homepage JSX, and older unused imports. Do not fix social/inspiration files in this branch without explicit approval.
- [ ] `pnpm test:integration`
- [ ] Apply/review targeted SQL in a safe database environment:
  - `prisma/sql/add_wave2_client_notes_and_cancellation_window.sql`
  - `prisma/sql/add_waves5_6_7_foundation.sql`
  - `prisma/sql/add_wave6_7_forms_and_client_purchases.sql`
  - `prisma/sql/add_forms_template_content.sql`
  - `prisma/sql/add_forms_contact_and_automation_links.sql`
  - `prisma/sql/add_wave7_form_snapshots_and_soft_delete.sql`
  - `prisma/sql/add_studio_feature_visibility_config.sql`
  - `prisma/sql/add_platform_feature_visibility_config.sql`
  - `prisma/sql/add_form_request_submission_versioning.sql`
  - `prisma/sql/add_form_signed_evidence.sql`
- [ ] Smoke forms end-to-end:
  - Studio creates/sends form request
  - Public token opens expected form
  - Submission persists against the intended request/version
  - Resend-copy flow works
  - Teacher/client visibility remains scoped
- [ ] Smoke store end-to-end:
  - Studio product/catalog response includes expected currency
  - Booking store checkout uses same currency/amount as displayed
  - Mobile store product and affiliate routes return consistent currency
- [ ] Smoke feature gates:
  - Disabled feature is hidden from sidebar/shell
  - Direct API access is blocked or handled safely
  - Enabled feature remains accessible to authorized users
- [ ] Smoke critical launch paths from `docs/launch-checklist.md`:
  - Login/registration
  - Studio dashboard
  - Teacher dashboard
  - Booking frontend for active subdomain
  - Store add-to-cart/checkout
  - Stripe webhooks where relevant
  - Automation worker secret/scheduler behavior
- [ ] Monitor app logs after deploy for 500s, webhook failures, automation failures, and form/store errors.

## Explicit Non-Goals

Do not do the following in this branch:

- Do not merge the NYP branch.
- Do not touch the separate inspiration/social worktree.
- Do not merge or continue `codex/inspiration-auto-dm` or `codex/staging-social-integration-20260427` work as part of launch readiness.
- Do not convert this branch into a multi-Stripe architecture rewrite.
- Do not start native app release automation.
- Do not revert unrelated dirty worktree changes.
- Do not edit unrelated code while maintaining this planning document.

## Merge Readiness Decision Rule

This branch is merge-ready only when the targeted launch-readiness patches are reviewed, the validation checklist is completed or explicitly risk-accepted, and deferred phases remain out of scope. If new risky work is discovered, split it into a follow-up branch instead of expanding this branch.
