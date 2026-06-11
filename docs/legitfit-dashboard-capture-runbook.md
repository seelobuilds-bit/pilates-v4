# LegitFit Dashboard Capture Runbook

Purpose: capture data visible to an authorised LegitFit owner/admin account when standard exports do not expose enough migration data.

This is read-only. Do not use it to click action buttons, submit forms, send messages, check clients in, charge cards, refund payments, cancel bookings, or edit records.

## Safety Model

The v1 capture script:

- opens only URLs you explicitly list
- performs no button clicks
- performs no form submissions
- blocks `POST`, `PUT`, `PATCH`, and `DELETE` requests in capture mode
- optionally allows only GraphQL `query` POSTs when `--allow-readonly-graphql` is used
- captures `GET` JSON responses where available
- captures read-only GraphQL JSON responses when explicitly allowed
- captures visible HTML tables
- records buttons/links for review but never clicks them
- writes a manifest and blocked-request log

If a dashboard page needs non-GET API requests just to read data, the script will block them and the page may not load fully. That is intentional for the first pass. Review the blocked requests before deciding whether any read-only exception is safe.

LegitFit client pages currently load read data through `POST /api/v2/graphql`. Use `--allow-readonly-graphql` only after confirming the first strict pass blocked GraphQL requests and performed no clicks/submissions. The script allows GraphQL `query` operations and continues blocking GraphQL `mutation` operations.

## Files

Script:

```bash
scripts/legitfit-dashboard-capture.mjs
```

Example URL list:

```bash
imports/reformed/dashboard-capture-urls.example.txt
```

Auth state and captured data are written under `/imports`, which is gitignored.

## Step 1: Create URL Lists

Create one URL list per source account, for example:

```bash
cp imports/reformed/dashboard-capture-urls.example.txt imports/reformed/dashboard-capture-urls.ie.txt
cp imports/reformed/dashboard-capture-urls.example.txt imports/reformed/dashboard-capture-urls.ni.txt
```

Add only safe dashboard list/report pages first:

- clients/customers list
- staff/teachers list
- timetable/schedule list
- reports pages
- waiver/forms list
- tags/labels list

Do not add URLs that perform an action.

## Step 2: Login And Save Session

Run this once per LegitFit source account:

```bash
node scripts/legitfit-dashboard-capture.mjs login \
  --account ie \
  --login-url "<legitfit-login-or-dashboard-url>"
```

The browser opens visibly. Log in manually and complete 2FA if needed. When the dashboard is loaded, return to the terminal and press Enter.

Repeat for NI:

```bash
node scripts/legitfit-dashboard-capture.mjs login \
  --account ni \
  --login-url "<legitfit-login-or-dashboard-url>"
```

The script saves browser session state under:

```text
imports/reformed/.legitfit-auth/
```

Do not commit or share those files.

## Step 3: First Read-Only Capture

Run one account at a time:

```bash
node scripts/legitfit-dashboard-capture.mjs capture \
  --account ie \
  --urls imports/reformed/dashboard-capture-urls.ie.txt
```

If the strict pass shows blocked `POST /api/v2/graphql` requests and no data rows, rerun with read-only GraphQL enabled:

```bash
node scripts/legitfit-dashboard-capture.mjs capture \
  --account ie \
  --urls imports/reformed/dashboard-capture-urls.ie.txt \
  --allow-readonly-graphql
```

```bash
node scripts/legitfit-dashboard-capture.mjs capture \
  --account ni \
  --urls imports/reformed/dashboard-capture-urls.ni.txt
```

If needed:

```bash
node scripts/legitfit-dashboard-capture.mjs capture \
  --account ni \
  --urls imports/reformed/dashboard-capture-urls.ni.txt \
  --allow-readonly-graphql
```

Output is written to:

```text
imports/reformed/raw-dashboard/<timestamp>/<account>/
```

## Step 4: Review Before Expanding

Open:

```text
capture-manifest.json
blocked-requests.jsonl
network-json-responses.jsonl
allowed-graphql-requests.jsonl
page-*-tables.json
page-*-controls.json
```

Check:

- no clicks were performed
- no form submissions were performed
- blocked requests are expected
- dangerous controls were only observed, not clicked
- table row counts roughly match the dashboard
- captured JSON contains useful read-only data

## Step 5: Expand Carefully

Only after the first pass is reviewed, add more safe URLs such as individual detail pages. Prefer URLs copied manually from the dashboard over automated clicking.

If individual pages are required, use a small batch first and spot-check:

- 5 clients from IE
- 5 clients from NI
- 5 classes/sessions from each source account

## Data We Are Looking For

- all clients/customers visible in dashboard
- client profile fields
- tags/labels/groups
- notes
- waiver/form status
- family/child links
- teachers/staff
- historical classes/sessions
- future timetable
- instructor allocation
- capacities
- attendance/check-in/waitlist records
- active package/credit balances
- any Stripe/customer/subscription identifiers visible in the UI

## Stop Conditions

Stop immediately if:

- the script reports unexpected non-read requests
- the page appears to trigger edits or notifications
- the site requires clicking a risky action to access data
- captured counts do not make sense
- auth/session appears to belong to the wrong LegitFit account
