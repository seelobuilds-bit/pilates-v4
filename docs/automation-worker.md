# Automation Worker Runbook

This project includes internal automation worker endpoints:

- `POST /api/internal/automations/run`
- `POST /api/internal/automations/jobs/:jobId/run`
- `POST /api/internal/automations/sync`

The batch route runs every 5 minutes from `/api/cron/automations` and sends anything that is due.
The per-job route is the exact dispatcher target used for scheduled automation delivery.
The sync route continues a whole-client-list scan in the background (see below).

## Required Environment Variables

- `AUTOMATION_WORKER_SECRET`: shared secret for worker invocation auth
- `AUTOMATION_BASE_URL`: public app base URL for scheduler callbacks
- `QSTASH_TOKEN`: Upstash QStash publish token
- `QSTASH_URL`: optional override, defaults to `https://qstash.upstash.io`

## Request Authentication

Send the secret in the `x-automation-secret` header.

## Local Invocation Example

```bash
curl -X POST http://localhost:3000/api/internal/automations/run \
  -H "x-automation-secret: $AUTOMATION_WORKER_SECRET"
```

## Production Scheduling

Timed automations are scheduled per job through QStash.

When an automation event happens, the app:

1. creates an `AutomationJob`
2. schedules a QStash delivery for that job's exact `runAt`
3. QStash calls `POST /api/internal/automations/jobs/:jobId/run`

Retries are handled through QStash plus the app's own job attempt tracking.

You can still use `POST /api/internal/automations/run` manually for backfills or operational recovery, but it is no longer the primary timing mechanism.

QStash rejects a delay above 7 days, so a job due further out than that is not dispatched at all. The 5-minute batch route sends it when it falls due (up to 5 minutes late). This covers 30-day inactivity jobs, birthdays, and reminders for classes booked more than a week ahead.

## Whole-Client-List Scans

Switching an automation on, or saving a live one, queues jobs for everyone it applies to (`syncAutomationJobsForAutomation`).

- The request works for at most 40 seconds. Anything left is handed to `POST /api/internal/automations/sync` through QStash with a cursor (`{ automationId, cursor }`); that run works for up to 240 seconds and hands on again if needed. With no QStash configured the scan simply carries on in the same call.
- `CLIENT_INACTIVE` scans in pages of 500 clients using set-based queries (one activity query, one read of existing jobs, chunked writes), so a studio with thousands of clients takes seconds. Each page is reconciled on its own and nothing is cancelled up front, so a scan that stops part-way leaves unreached clients untouched. A re-scan never re-queues a job that was sent, skipped, failed or is mid-send.
- Whole-list scans never publish a QStash message per client. A switch-on can leave thousands of jobs due at once; the batch route drains them at 100 per run, and gives time-sensitive triggers first call on each run while always keeping a quarter of it for the backlog.
- Inactivity is measured from the later of "last made a booking" and "latest class they are booked into and have not cancelled". The idempotency key stays anchored on when the booking was made, so one inactivity period is emailed once.
- Every write in a scan is safe to repeat, so QStash retrying a hand-off is harmless.

## Safety Notes

- Job creation uses `AutomationJob.idempotencyKey` with `createMany(..., skipDuplicates: true)` so repeated event hooks do not create duplicate jobs for the same automation step.
- Per-job sends claim work with a `PENDING` to `PROCESSING` transition before provider delivery.
- The batch worker recovers stale `PROCESSING` rows older than 15 minutes back to `PENDING` before scanning due jobs. This protects against worker crashes after claim and before completion.
- Retry idempotency only short-circuits when an existing automation message is already in a terminal success state (`SENT`, `DELIVERED`, `OPENED`, or `CLICKED`). Prior `QUEUED` or `FAILED` message rows do not suppress retry delivery.
- Worker endpoints require `AUTOMATION_WORKER_SECRET`; cron entrypoints require `CRON_SECRET` or an HQ admin session for manual invocation.

## Operational Gaps To Close Later

- Add production monitoring for stale `PROCESSING` count, jobs with `dispatchScheduledAt = null`, repeated `FAILED` rows, and QStash publish failures.
- Add an operational backfill command or admin-only runbook step for re-publishing pending jobs when QStash was not configured at job creation time.
- Add database-backed delivery-provider idempotency keys if the email/SMS providers support them, so duplicate external sends are guarded outside the app process too.
- Add route-level tests for `/api/cron/automations`, `/api/internal/automations/run`, and `/api/internal/automations/jobs/:jobId/run` auth failures and success paths.
