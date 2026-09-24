# Studio Task Tracker

`/studio/task-tracker` is a separate sidebar destination for studio owners. `/hq/task-tracker` provides CURRENT's delivery controls. Teachers and anonymous sessions cannot access either the tracker API or studio board. The public demonstration shell links to sign-in rather than exposing private tracker data.

The page follows the original Riverflow/Reformed HTML layout: summary cards, progress, readable evidence and completion criteria, filters, selected-item details, and a task table. Tasks, customer cases and milestone checklists have separate counts.

## Storage and permissions

The feature reuses `SupportConversation` and `SupportMessage`; no schema migration is needed. The `task-tracker-v1` tag separates tracker records from support chat. A structured system message stores source evidence; subsequent messages store notes and status/priority history. Only the owner of the record's studio and HQ can read it. The API derives the studio from the authenticated session and ignores owner-supplied studio overrides.

Owner actions: add requests and notes, change priority directly in the table or item details, confirm a ready fix, and reopen an issue. HQ can change delivery status and publish a shared product update to entries with the same shared reference. Shared updates do not copy studio notes, change studio priorities, or close another studio's task. Every save uses the record version to reject stale edits. Mutation routes reject foreign origins. Same-studio request creation uses a transaction lock and a normalised-title duplicate check.

## Visibility switch

CURRENT decides which studios can see the tracker. The `taskTrackerEnabled` key in the existing feature visibility config is switched per studio under HQ > Studios > studio > Feature Visibility, for every studio at once under HQ > Settings > Global Feature Visibility, and for the demo account under Demo Account Feature Visibility. It defaults to on, so existing studios keep their board until CURRENT switches it off.

When it is off for a studio, the sidebar link disappears, `/studio/task-tracker` returns 404 through the shared dashboard feature guard, and the tracker API returns 404 for that studio's owner. The HQ board and API are never affected. Unlike the other visibility keys, a studio owner cannot change this one: the studio settings route keeps CURRENT's stored value even when the owner's settings page sends the whole config back.

## Audited catalog

The private `artifacts/studio-audit-2026-09-14/task-catalog.json` preserves all 50 audited task references as 47 actionable tasks and 3 linked milestones (RRF-015, RRF-028 and RRF-034). The 53 case references become 52 records: RE-CQ-002 is retained as earlier evidence within RE-CQ-001. The membership appendix adds 33 further cases, for 85 case records in total. All 38 plan exceptions across 34 clients and all 8 recovery-link exceptions are attached to existing or new customer cases without repeating plan IDs. Unmatched batches remain reports and must not be added to named-customer counts. Scope boundaries distinguish credit settlement, credit history, package selection, cancellation wording and cancellation policy.

The private catalog and exported HTML are excluded from Vercel uploads. They contain the dated audit; they are not a claim that every studio journey has passed or that production issues have been repaired.

Importing shared real-world tasks uses product-level evidence; the detailed cross-studio audit is not copied into another studio's board. Named customer evidence stays in studio-scoped cases. An existing legacy alias stops the import for reconciliation rather than introducing a second record for a merged case.

Rebuild the catalog with `python3 scripts/build-audited-task-catalog.py`. Refresh the original HTML layout with `python3 scripts/export-audited-tracker.py /absolute/path/to/original-tracker.html`. Render its resulting fragment with the visualization skill's standalone renderer. Both operations are local and read-only with respect to studio systems.

## Staging sample

`scripts/fixtures/task-tracker-staging.json` contains seven fictional examples: five tasks, one case and one milestone. `scripts/seed-task-tracker-staging.ts` requires an explicit staging pooler URL and only targets the existing `current-demo-admin` studio. It defaults to a dry run. `--apply` writes tracker records only, without customer messages, emails, bookings or payments. The import is deterministic and preserves notes, priority and verification on repeated runs.

The import library also supports the prepared private catalog, but the staging sample runner deliberately cannot import real customer cases. Production population and production deployment remain separate from the staging preview.

## Completed list

Finished items (`RESOLVED`, shown as Completed, and `CLOSED`, shown as No longer needed) leave the working sections and appear under Completed, newest first, with the date they were finished. The date is `resolvedAt`; it is set whenever an item moves to a finished status and cleared when it is reopened. The summary cards and section counts cover open work only; the progress bar counts completed tasks against all tasks that are not closed.

CURRENT has a Complete button on every open row and a Mark completed button in the item details. The details button also saves a typed note, which is then shown in the item's completion box. A ten-second Undo puts the item back to its previous status. The studio cannot complete an item directly: it still confirms a ready fix, and it can reopen any finished item with Still an issue, which returns it to the open list. Status and priority history is stored with the raw values and shown with the tracker labels.

## Adding finished work

`pnpm tracker:finished-work --target local|staging|production --studio <subdomain> --file <list.json>` adds work that was finished without a tracker item and marks listed open items completed with a CURRENT note. The list has `add` (finished tasks with a `completedAt` date, no customer issues) and `complete` (reference, note and optional `completedAt`). It defaults to a dry run; `--apply` writes tracker records only. Re-running it changes nothing: items that already exist keep their status, and finished items are skipped. Studio lists are private working files kept outside Git.

## Verification

- `pnpm test:task-tracker`: role/tenant policy, confirmation rules, origin checks, duplicate normalisation, import identity and link validation.
- `scripts/tests/task-tracker-staging-api.mjs`: real staging API authentication, cross-tenant reads/writes, duplicate requests, optimistic concurrency, saved notes/priority, HQ readiness, owner confirmation and reopening. Removes only its own temporary QA request.
- TypeScript and scoped ESLint checks.
- Browser checks in the actual admin shell at desktop and mobile widths.

## Release safeguards

New requests default to Low priority. Table edits save the selected row's ID and version without changing the open detail item or its unsaved note. Studio notes and priorities remain independent even for shared references. CURRENT has an all-studios board with a studio filter.

Tracker records are excluded from support queries and rejected by the legacy support detail/message endpoints, including HQ requests. This prevents alternate access paths or edits that skip tracker version checks.

The Reformed local preview and private audit inputs are excluded from Git and deployment. Preview edits never call the tracker API. Merging this feature does not automatically import the private catalog or alter bookings, payments, subscriptions or credits. Real studio population is a separate, reviewed tracker-only import.
