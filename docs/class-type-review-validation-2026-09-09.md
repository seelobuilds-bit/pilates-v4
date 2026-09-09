# Class type changes and review requests — 9 September 2026

Branch: `codex/class-type-and-review-validation`, based on `0c04ab31`.
All changes and tests are isolated from main, production and other worktrees.

## Class type changes

Open a scheduled class and use **Change class type**. Choose a new type, then
**This class only** or **All upcoming classes in this series** and press the
matching update button. The series option requires an existing recurring-series
link and includes all not-yet-started occurrences, including dates before the
occurrence being viewed. Past and cancelled occurrences are excluded.

The operation updates existing sessions atomically and retains bookings, payment
records, credits, times, teacher, location and capacity. It does not send emails.
New bookings use the new class type's pricing and booking options. Only an owner
of that studio can select an active type belonging to the same studio. The demo
endpoint remains read-only. No database schema change is required.

## Review fixes found during testing

- The marketing on/off switch sent only a status, which was incorrectly rejected
  as an empty email sequence. Status changes now retain the saved sequence and
  other configuration.
- Email-builder variables used single braces while the sender accepted only
  double braces. Both formats now render, with values escaped in HTML.
- Booking-based emails now receive studio name, date and time variables. The
  sender supplies a booking link and studio name for older queued messages.
- A submitted review now stays read-only after submission and after reopening
  its link, with a clear confirmation instead of allowing another submission.

## Verification

Run `node scripts/tests/run-class-review-local.mjs` from this worktree. PostgreSQL
tools must be on PATH and project dependencies installed. Add `--keep` to retain
the temporary app for manual browser checks, then stop the runner with Ctrl-C.

The runner makes a fresh PostgreSQL cluster and source snapshot under
`/private/tmp/current-class-review-*`, excludes environment files, and starts
loopback-only app and inbox servers on free ports. It uses invented customers,
a local authentication secret, and a fake email-provider key. The normal Resend
SDK sends to the local capture server through `RESEND_BASE_URL`.

**13 end-to-end checks passed**, covering:

- Single and series class-type changes, with booking and credit preservation.
- Past/cancelled/unrelated classes, tenant boundaries, roles, inactive class
  types and malformed requests.
- Saving, activating, pausing and reactivating the review automation.
- Attendance reaching the fifth completed class and generating unique links.
- Captured email contents, personal review button, recipient consent and
  duplicate-send prevention.
- Loading the correct review without signing in, invalid links and ratings,
  automatic publication, moderation and rejection, and instructor-profile data.
- Simultaneous submissions: exactly one succeeds.

Machine-readable results: `artifacts/class-type-review-qa/results.json`.

Six existing regression suites passed: automation reviews, teacher-review
submission, marketing editor, marketing templates, schedule timezone and
class-type reporting. TypeScript and lint checks passed for the changed code.

Browser walkthrough also passed: signed in as the fictional owner, changed a
booked class once and then its upcoming series, and confirmed the booking
remained visible. Followed the captured email's actual review button, submitted
feedback, reopened the link to confirm it stayed read-only, and saw the exact
comment under the correct instructor's Recent Reviews.

Email-provider acceptance is simulated locally. This verifies application
behaviour and the outgoing email request; it does not certify real mailbox
delivery, sender-domain setup, or production scheduler configuration.
