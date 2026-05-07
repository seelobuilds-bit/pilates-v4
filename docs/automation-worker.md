# Automation Worker Runbook

This project includes internal automation worker endpoints:

- `POST /api/internal/automations/run`
- `POST /api/internal/automations/jobs/:jobId/run`

The batch route is for manual/backfill processing.
The per-job route is the exact dispatcher target used for scheduled automation delivery.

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
