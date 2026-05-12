# Release Sign-Off Report

Date: 2026-05-12
Project: Pilates v4
Branch: staging
Commit: latest `origin/staging` at time of review

## Summary

Release is **conditionally ready for staging review** based on current local verification and pushed `origin/staging` state.

This is not an unconditional production sign-off. Production still requires deployed environment checks, provider/webhook verification, and explicit confirmation that the target database has every required SQL file applied.

## Completed Remediation Scope

- Launch-readiness QA matrix and plain-English deferred backlog refreshed.
- Social/Growth Academy routes now respect the HQ/studio social feature gate.
- Studio dashboard quick actions and report datapoints now respect feature visibility for inbox, marketing, and reports.
- Feature-gate matrix expanded to cover social feature keys, studio/teacher dashboard guards, mobile links, and gated social API routes.
- Forms, class-flow teacher contribution, marketing segments, mobile smoke, multi-Stripe routing, build, typecheck, lint, and RLS/schema readiness were rechecked locally.

## Validation Results

- `pnpm typecheck`: pass.
- `pnpm lint`: pass with 0 errors and 50 existing warnings.
- `pnpm build`: pass.
- `pnpm test:feature-gates`: pass.
- `pnpm test:multi-stripe-routing`: pass.
- Authenticated mobile smoke on `http://localhost:3100`: 33 passed, 0 failed, 0 skipped.
- Runtime feature-gate checks: global forms off, studio marketing off, and studio social off passed.
- Forms browser/API lifecycle QA passed locally.
- Class-flow teacher contribution off/on/off API QA passed locally.
- Marketing multi-segment campaign/automation API QA passed locally.
- Current configured database RLS check: 118 public tables, 0 public tables with RLS disabled.
- Current configured database schema check: `StudioStripeAccount` exists and critical form snapshot/evidence columns are present.

## Known Gaps / Risks

- Vercel CLI is linked but not authenticated locally, so deployed staging preview verification could not be performed from this machine.
- GitHub Actions CI does not run on `staging`; it only runs on `main`, `master`, and pull requests.
- Live Instagram/TikTok provider QA is blocked by missing live provider credentials/env vars.
- Real multi-location, multi-connected-account Stripe QA still needs two actual connected test accounts and deployed webhook verification.
- Forms are functional for beta signing, but not yet court-grade until sealed PDF/object-store artifact storage, append-only audit logs, rate limiting/CSRF/origin hardening, and verification/export endpoints are added.
- Native iOS/Android still need real-device QA, app signing/archive, push notification testing, and store submission checks.
- Production rollout must confirm SQL against the production database before merging/deploying code that depends on the recent standalone SQL files.

## Sign-Off Decision

- **Conditional Go for staging branch review**:
  - `origin/staging` contains the latest launch-readiness cleanup.
  - Local validation is green for the launch-readiness fixes listed above.
  - Human/deployed QA should now focus on the items marked `PARTIAL`, `BLOCKED`, or `TODO` in `/Users/charlie/Development/pilates-v4/docs/current-software-qa-matrix.md`.

- **Not yet unconditional Go for production**:
  - Verify staging deployment once Vercel access/token is available.
  - Verify production SQL/RLS against the actual production database before merge/deploy.
  - Verify Stripe, Resend, Twilio, and social provider flows in the deployed environment.
