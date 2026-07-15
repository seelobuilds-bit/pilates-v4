# Campaign Delivery Worker Runbook

Campaign launch uses a durable recipient ledger. The owner-facing launch request
materializes `CampaignDelivery` rows and schedules a worker; it never calls an
email or SMS provider directly.

## Endpoints

- `POST /api/studio/campaigns/:campaignId` launches by default; `{ "action": "cancel" }` durably cancels remaining pending deliveries.
- `POST /api/internal/campaigns/:campaignId/run` processes a small campaign batch and is the QStash target.
- `POST /api/internal/campaigns/run` processes due deliveries across campaigns for recovery and backfills.
- `GET /api/cron/campaigns` invokes the recovery worker every five minutes.

Internal endpoints require `x-automation-secret`. The cron endpoint requires
Vercel's `CRON_SECRET` bearer token or an HQ admin session for manual use.

## Required environment

- `AUTOMATION_WORKER_SECRET`
- `CRON_SECRET`
- `QSTASH_TOKEN` (optional; enables low-latency dispatch in addition to cron)
- `AUTOMATION_BASE_URL` (optional QStash destination; `VERCEL_URL`/`NEXTAUTH_URL` are fallbacks)
- `QSTASH_URL` (optional; defaults to `https://qstash.upstash.io`)

## Delivery guarantees

- Launch atomically changes `DRAFT` to `SCHEDULED` for future delivery or `SENDING` for immediate delivery and inserts one row per deduplicated recipient.
- The unique campaign/client key and stable `idempotencyKey` make repeated launch requests safe.
- Completed campaigns are never redispatched, and cancelled campaigns cannot be relaunched.
- Workers atomically claim `PENDING` rows as `PROCESSING`; QStash and cron may overlap without sending the same claimed row concurrently.
- Five attempts are allowed. `PROCESSING` rows older than 15 minutes are recovered; exhausted stale rows become `FAILED`.
- Email provider retries reuse the stored payload and stable provider idempotency key. The first provider-attempt timestamp is preserved, and retries fail closed after 23 hours so they never outlive Resend's 24-hour idempotency guarantee.
- SMS failures with an ambiguous provider outcome are terminal rather than automatically retried.
- Consent, active status, current contact address, and prior bounce/complaint suppression are checked immediately before every attempt.
- A deleted client is skipped without deleting the durable recipient ledger or attempting provider delivery.
- Every delivery links to one inbox `Message`, and provider event correlation uses the unique `providerMessageId`.

QStash is the low-latency scheduler. The five-minute cron is the durable fallback
when QStash configuration or publishing is unavailable.

## Operational checks

Monitor:

- `PROCESSING` deliveries older than 15 minutes.
- `FAILED`, `BOUNCED`, and `COMPLAINED` delivery counts.
- email deliveries failed because their provider idempotency safety window expired.
- campaigns with pending rows but no recent `dispatchScheduledAt`.
- repeated QStash publish failures.
- the campaign recipient safety cap (currently 5,000).

Historical `SCHEDULED` campaigns created before this ledger have no delivery
rows. Cron scans `CampaignDelivery`, not campaign status, so those rows are never
automatically sent. They must be recreated or explicitly returned to draft and
launched through the current flow.

## Rollout

1. Take a fresh database backup.
2. Apply `prisma/sql/add_campaign_deliveries.sql` before deploying code that reads the new table.
3. Run `pnpm db:verify:sql-rls` against the target database.
4. Deploy the application.
5. Launch a consented single-recipient test campaign and verify its delivery and Message rows before broader use.
