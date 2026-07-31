# Operational Cron Inventory

Date: 2026-07-15
Branch: codex/fix-campaign-delivery

This inventory lists the scheduled and manually callable background jobs that need launch monitoring. All cron routes require `Authorization: Bearer $CRON_SECRET`; the same routes can also be run by an authenticated `HQ_ADMIN` for operational checks.

## Scheduled Jobs

| Route | Schedule | Purpose | Required configuration | Monitor |
| --- | --- | --- | --- | --- |
| `/api/cron/leaderboards` | `0 0 * * *` | Runs the leaderboard auto-cycle. | `CRON_SECRET` | Daily 2xx response, non-zero cycle metrics when active leaderboards exist, no `Leaderboard auto-cycle failed` logs. |
| `/api/cron/social-trending-ingest` | `5 0 * * *` | Ingests social trending content from configured sources. | `CRON_SECRET`; provider/source env for live ingest; optional `SOCIAL_TRENDING_APIFY_LIMIT` | Daily 2xx response, received/normalized/upserted counts, provider errors reviewed. |
| `/api/cron/social-hooks` | `15 0 * * *` | Generates transcript-derived social hook inspiration from recent trending content. | `CRON_SECRET`; optional `SOCIAL_HOOKS_INGEST_FIRST=1`; optional `SOCIAL_TRANSCRIBE_API_URL` and `SOCIAL_TRANSCRIBE_API_TOKEN` | Daily 2xx response, hook count, `transcriptProviderConfigured` state, no ingest-before or transcript provider errors. |
| `/api/cron/review-requests` | `30 0 * * *` | Resyncs review-request automation jobs for completed-class milestones. | `CRON_SECRET` | Daily 2xx response, created/skipped counts, no duplicate-spam anomalies for clients attending multiple classes. |
| `/api/cron/automations` | `*/5 * * * *` | Processes due automation jobs and due internal membership rebilling when explicitly enabled. Soft declines get no more than three retries on days 3, 5, and 7 after the original failure; blocked and permanent declines are never blindly retried. Existing future-credit bookings are released when billing reaches a terminal action state. | `CRON_SECRET`, `AUTOMATION_WORKER_SECRET`, `INTERNAL_REBILLING_ENABLED=true` only after the dunning ledger migration and cutover approval, `INTERNAL_REBILLING_DISABLED_STUDIOS` for excluded studios | 5-minute 2xx response, due memberships picked up within one run window after enablement, no stuck `billing` plans older than 30 minutes, no billing period with more than four ledger rows, no consecutive-day retries, and all dashboard action-required items reviewed. |
| `/api/cron/campaigns` | `*/5 * * * *` | Processes due durable email/SMS campaign deliveries and recovers stale worker claims. | `CRON_SECRET`, `AUTOMATION_WORKER_SECRET`; optional `QSTASH_TOKEN` and `AUTOMATION_BASE_URL` for low-latency dispatch | 5-minute 2xx response, due deliveries picked up within one run window, no `PROCESSING` rows older than 15 minutes, and reviewed failed/bounced/complained counts. |

## Callable Worker Entrypoint

| Route | Trigger | Purpose | Required configuration | Monitor |
| --- | --- | --- | --- | --- |
| `/api/cron/automations` | Vercel cron every 5 minutes or HQ admin run. | Calls `/api/internal/automations/run` to process due automation jobs and due internal membership rebilling only when `INTERNAL_REBILLING_ENABLED=true`. Plan metadata carries the next due time, while `MembershipBillingAttempt` is the authoritative cap and underwriting audit trail. | `CRON_SECRET`, `AUTOMATION_WORKER_SECRET`, `INTERNAL_REBILLING_ENABLED`, `INTERNAL_REBILLING_DISABLED_STUDIOS` | Scheduler exists in the target environment, 2xx response, processed/skipped/failed/disabled/retrying/finalFailed counts, no stuck due jobs or stale `billing` plans, and a reviewable CSV export from the Payments dashboard. |
| `/api/cron/campaigns` | Vercel cron every 5 minutes or HQ admin run. | Calls `/api/internal/campaigns/run` to claim due recipient-ledger rows, retry safe email failures, fail ambiguous SMS outcomes closed, and reconcile completed campaigns. | `CRON_SECRET`, `AUTOMATION_WORKER_SECRET`; optional `QSTASH_TOKEN`, `QSTASH_URL`, and `AUTOMATION_BASE_URL` | Scheduler exists in the target environment, 2xx response, processed/sent/skipped/failed/retry counts, no stale processing claims or active campaigns with only terminal deliveries. |

## Launch Monitor Checklist

- Confirm `CRON_SECRET` exists in staging and production and matches the scheduler configuration.
- Confirm `AUTOMATION_WORKER_SECRET` exists anywhere `/api/cron/automations` or `/api/cron/campaigns` is enabled.
- Confirm `QSTASH_TOKEN` and the public `AUTOMATION_BASE_URL` when low-latency campaign dispatch is enabled; verify the five-minute campaign cron fallback even when QStash is configured.
- Keep `INTERNAL_REBILLING_ENABLED` unset or `false` until the dunning ledger SQL is applied, pending plans are reconciled, and class-pack/membership billing cutover is approved.
- Keep `INTERNAL_REBILLING_DISABLED_STUDIOS` containing `reformed` until Reformed is fully off the old billing software.
- To enable Reformed after cutover, set `INTERNAL_REBILLING_ENABLED=true` and set `INTERNAL_REBILLING_DISABLED_STUDIOS` to an empty string or to a comma-separated list that does not include `reformed`.
- Confirm Vercel scheduled jobs match `vercel.json` after each deployment.
- Confirm social ingest provider variables are present before treating social inspiration as complete.
- Confirm campaign and automation workers run often enough for campaign, review, waitlist, follow-up, and membership rebilling expectations.
- Alert on any non-2xx cron response, provider error spike, or zero-output run where real data is expected.
- After provider QA starts, record the last successful staging and production run time for each route in the release packet.
