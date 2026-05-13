# Operational Cron Inventory

Date: 2026-05-13
Branch: codex/platform-completion-integration

This inventory lists the scheduled and manually callable background jobs that need launch monitoring. All cron routes require `Authorization: Bearer $CRON_SECRET`; the same routes can also be run by an authenticated `HQ_ADMIN` for operational checks.

## Scheduled Jobs

| Route | Schedule | Purpose | Required configuration | Monitor |
| --- | --- | --- | --- | --- |
| `/api/cron/leaderboards` | `0 0 * * *` | Runs the leaderboard auto-cycle. | `CRON_SECRET` | Daily 2xx response, non-zero cycle metrics when active leaderboards exist, no `Leaderboard auto-cycle failed` logs. |
| `/api/cron/social-trending-ingest` | `5 0 * * *` | Ingests social trending content from configured sources. | `CRON_SECRET`; provider/source env for live ingest; optional `SOCIAL_TRENDING_APIFY_LIMIT` | Daily 2xx response, received/normalized/upserted counts, provider errors reviewed. |
| `/api/cron/social-hooks` | `15 0 * * *` | Generates transcript-derived social hook inspiration from recent trending content. | `CRON_SECRET`; optional `SOCIAL_HOOKS_INGEST_FIRST=1`; optional `SOCIAL_TRANSCRIBE_API_URL` and `SOCIAL_TRANSCRIBE_API_TOKEN` | Daily 2xx response, hook count, `transcriptProviderConfigured` state, no ingest-before or transcript provider errors. |
| `/api/cron/review-requests` | `30 0 * * *` | Resyncs review-request automation jobs for completed-class milestones. | `CRON_SECRET` | Daily 2xx response, created/skipped counts, no duplicate-spam anomalies for clients attending multiple classes. |

## Callable Worker Entrypoint

| Route | Trigger | Purpose | Required configuration | Monitor |
| --- | --- | --- | --- | --- |
| `/api/cron/automations` | External scheduler or HQ admin run; not currently listed in `vercel.json`. | Calls `/api/internal/automations/run` to process due automation jobs. | `CRON_SECRET`, `AUTOMATION_WORKER_SECRET` | Scheduler exists in the target environment, 2xx response, processed/skipped/failed counts, no stuck due jobs. |

## Launch Monitor Checklist

- Confirm `CRON_SECRET` exists in staging and production and matches the scheduler configuration.
- Confirm `AUTOMATION_WORKER_SECRET` exists anywhere `/api/cron/automations` is enabled.
- Confirm Vercel scheduled jobs match `vercel.json` after each deployment.
- Confirm social ingest provider variables are present before treating social inspiration as complete.
- Confirm automation workers run often enough for campaign, review, waitlist, and follow-up expectations.
- Alert on any non-2xx cron response, provider error spike, or zero-output run where real data is expected.
- After provider QA starts, record the last successful staging and production run time for each route in the release packet.
