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
