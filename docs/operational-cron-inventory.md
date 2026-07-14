# Operational Cron Inventory

Date: 2026-05-13
Branch: codex/platform-completion-integration

This inventory lists the scheduled and manually callable background jobs that need launch monitoring. All cron routes require `Authorization: Bearer $CRON_SECRET`. Most legacy routes can also be run by an authenticated `HQ_ADMIN`; the payment recovery route is deliberately secret-only.

## Scheduled Jobs

| Route | Schedule | Purpose | Required configuration | Monitor |
| --- | --- | --- | --- | --- |
| `/api/cron/leaderboards` | `0 0 * * *` | Runs the leaderboard auto-cycle. | `CRON_SECRET` | Daily 2xx response, non-zero cycle metrics when active leaderboards exist, no `Leaderboard auto-cycle failed` logs. |
| `/api/cron/social-trending-ingest` | `5 0 * * *` | Ingests social trending content from configured sources. | `CRON_SECRET`; provider/source env for live ingest; optional `SOCIAL_TRENDING_APIFY_LIMIT` | Daily 2xx response, received/normalized/upserted counts, provider errors reviewed. |
| `/api/cron/social-hooks` | `15 0 * * *` | Generates transcript-derived social hook inspiration from recent trending content. | `CRON_SECRET`; optional `SOCIAL_HOOKS_INGEST_FIRST=1`; optional `SOCIAL_TRANSCRIBE_API_URL` and `SOCIAL_TRANSCRIBE_API_TOKEN` | Daily 2xx response, hook count, `transcriptProviderConfigured` state, no ingest-before or transcript provider errors. |
| `/api/cron/review-requests` | `30 0 * * *` | Resyncs review-request automation jobs for completed-class milestones. | `CRON_SECRET` | Daily 2xx response, created/skipped counts, no duplicate-spam anomalies for clients attending multiple classes. |
| `/api/cron/automations` | `*/5 * * * *` | Processes due automation jobs and due internal membership rebilling when explicitly enabled. Failed membership renewals get five daily retries; existing future-credit bookings are held during the retry window and released only after the final failed retry. | `CRON_SECRET`, `AUTOMATION_WORKER_SECRET`, `INTERNAL_REBILLING_ENABLED=true` only after cutover, `INTERNAL_REBILLING_DISABLED_STUDIOS` for excluded studios | 5-minute 2xx response, due memberships picked up within one run window after enablement, no stuck `billing` plans older than 30 minutes, no unexpected `pending_payment` spike, and reviewed `futureBookingsCancelled` when final failures occur. |
| `/api/cron/ryft-recovery` | `*/10 * * * *` | Fetches the newest bounded Events API window for the platform and a rotating page of up to ten connected Ryft accounts, durably deduplicates it, and leaves chronological projection/retry to the webhook inbox worker. It is a no-op while `RYFT_ENABLED=false`. | `CRON_SECRET`, `AUTOMATION_WORKER_SECRET`, `RYFT_ENABLED=true`, valid Ryft API credentials | 10-minute 2xx response, fetched/inserted/duplicate counts, account offsets cover every configured page, no persistent inbox retry/dead-letter growth, and no `Ryft event recovery failed` logs. |

## Callable Worker Entrypoint

| Route | Trigger | Purpose | Required configuration | Monitor |
| --- | --- | --- | --- | --- |
| `/api/cron/automations` | Vercel cron every 5 minutes or HQ admin run. | Calls `/api/internal/automations/run` to process due automation jobs and due internal membership rebilling only when `INTERNAL_REBILLING_ENABLED=true`. Membership retry state is stored on the plan metadata for the billing interval. | `CRON_SECRET`, `AUTOMATION_WORKER_SECRET`, `INTERNAL_REBILLING_ENABLED`, `INTERNAL_REBILLING_DISABLED_STUDIOS` | Scheduler exists in the target environment, 2xx response, processed/skipped/failed/disabled/retrying/finalFailed counts, no stuck due jobs or stale `billing` plans. |
| `/api/webhooks/ryft/recover` | `/api/cron/ryft-recovery` every 10 minutes or an authenticated internal worker call. | Reads each requested scope's most recent 50 Ryft events with `ascending=false`, inserts them into the durable inbox, and opportunistically starts a batch. `/api/internal/automations/run` drains and retries that inbox every five minutes, so deferred execution is not the only recovery mechanism. | `AUTOMATION_WORKER_SECRET`, `RYFT_ENABLED`, valid Ryft API credentials | Recent known provider events appear in `PaymentWebhookEvent`, projection remains chronological, retries advance, and dead letters are investigated before cutover. |

## Launch Monitor Checklist

- Confirm `CRON_SECRET` exists in staging and production and matches the scheduler configuration.
- Confirm `AUTOMATION_WORKER_SECRET` exists anywhere `/api/cron/automations` is enabled.
- Confirm the Ryft recovery cron returns an explicit `RYFT_DISABLED` no-op before cutover and begins returning scope/fetch counters after enablement.
- Keep `INTERNAL_REBILLING_ENABLED` unset or `false` until class-pack/membership billing cutover is approved.
- Keep `INTERNAL_REBILLING_DISABLED_STUDIOS` containing `reformed` until Reformed is fully off the old billing software.
- To enable Reformed after cutover, set `INTERNAL_REBILLING_ENABLED=true` and set `INTERNAL_REBILLING_DISABLED_STUDIOS` to an empty string or to a comma-separated list that does not include `reformed`.
- Confirm Vercel scheduled jobs match `vercel.json` after each deployment.
- Confirm social ingest provider variables are present before treating social inspiration as complete.
- Confirm automation workers run often enough for campaign, review, waitlist, follow-up, and membership rebilling expectations.
- Alert on any non-2xx cron response, provider error spike, or zero-output run where real data is expected.
- After provider QA starts, record the last successful staging and production run time for each route in the release packet.
