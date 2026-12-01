# Breeze, the studio assistant (owner's chat in the dashboard)

The assistant is called Breeze in everything the owner sees (name, face and voice: `assistant-widget.tsx`, `prompt.ts`). The code and the switch still say "assistant".

Design note, round 1 (30 Nov 2026). Plain-words plan for Charlie: https://claude.ai/artifact/APqJ2bMg8FcHdAbNTSdCy1

## What it is

The help bubble in the dashboard goes to the CURRENT team today. With the switch on, a studio's
owner gets their own assistant there instead: it answers questions about the studio's figures,
links to the right page and makes a branded PDF. There is no permanent "talk to the team" button
(Charlie, 30 Nov): when an owner needs a person, Breeze writes a link (`/studio/talk-to-current`)
that the panel draws as a button, and it opens the same support chat as before.

Switches (Features & rules > Staff tools), both per studio:

- `staff.ownerAssistant` (off by default). Off: nothing changes, the old help bubble shows.
- `staff.ownerAssistantMonthlyLimit` (default 0 = no limit; a number caps US dollars a calendar month. Charlie, 1 Dec 2026: no cap unless one is set on purpose).

It also needs `ANTHROPIC_API_KEY` (already set in Vercel for Production and Preview) and
`prisma/sql/add_studio_assistant.sql`. Optional: `ASSISTANT_MODEL` (default `claude-opus-5-5`).

## Safety rules, and where each one lives

| Rule | Where |
| --- | --- |
| A studio only sees its own data | `src/lib/assistant/access.ts`: the studio id comes from the signed-in session. No tool takes a studio id, and the model never supplies one. |
| Read-only, no SQL from the model | `src/lib/assistant/tools.ts` is the whole list of things it can do. Each is a fixed look-up with a strict input (a section name and a number of days, 1 to 365), validated again on the server. |
| Figures match Reports | `src/lib/assistant/figures.ts` makes the same request the Reports page makes (`days=N` for any N up to 365, all locations), reads the same saved copy when it is fresh, and otherwise runs the same builder. It never saves anything. |
| Limits | At most 6 model steps and 10 look-ups a question, 95 seconds, lists come whole up to 250 rows and 60,000 characters a look-up (cut in steps beyond that, and the result says so), 40 questions an hour per studio, and the monthly spending limit. |
| Contact details stay out | `src/lib/assistant/shape.ts` drops any field that looks like an email, phone, address or payment detail and masks email addresses inside text before the model reads a result. Client names can appear (for example the at-risk list). |
| Owners only | `requireAssistantOwner()` on every route. It also follows the Reports module switch. |
| Everything is logged | One `StudioAssistantRun` row a question: who, what was asked, the answer, every look-up with its input and time, tokens and cost. |
| Nothing is left running | The chat route awaits the report build and the log write before it ends the reply (see the 12 Nov connection jam). |
| Studio data is not an instruction | The system prompt says so; and since no tool can change anything, a hostile class name or cancel reason has nothing to act through. |
| Links can't leave the dashboard | The chat panel only turns `/studio/...` addresses into links (`isSafeAssistantLink`). |

Round 2 adds actions. The rule for those: the assistant only ever creates a draft, shown on a
review card; a separate, ordinary, owner-authenticated request performs it when the owner presses
Approve. The model never holds a tool that sends, publishes, charges or deletes.

## How a question flows

1. The panel posts `{ question, conversationId }` to `POST /api/studio/assistant/chat`.
2. The route checks owner + switch, the monthly limit (none unless one is set; 0 = no limit) and the hourly limit, and loads the last
   8 questions and answers of that conversation from the log (server-side memory, so the browser
   can't put words in the assistant's mouth).
3. `runAssistantTurn` (`src/lib/assistant/run.ts`) runs a manual tool loop on the Messages API
   with streaming. The reply goes to the browser one JSON line at a time: `status` (what it is
   looking up), `delta` (words), `file` (a download card), `done`.
4. The run is logged, then the reply ends.

Why the Messages API and not Managed Agents: every tool has to run inside this app, next to the
database and the session, and the loop is short. Hosting it elsewhere would mean keeping studio
conversations in a second place for no gain. The app's other Claude features (receipt reading,
ad plans) use the Messages API too.

Model: `claude-opus-5-5` at low effort, with the API's own refusal fallback switched on. The fixed
part of the prompt is marked for caching; the studio's name, currency and today's date come after it.

## The PDF

`GET /api/studio/assistant/reports/churn-retention?days=1..365` (owner + switch). Built on
request from the same report payload with `pdf-lib`: nothing is stored, so there is no upload.
Branding comes from the studio's own settings: logo, colours (`StudioBrandingConfig`), fonts
(`StudioTypographyConfig`, loaded the way Instagram stories load them). If a font or the logo
can't be fetched it falls back to a built-in font and the studio's name.

## Cost

Rates are in `src/lib/assistant/pricing.ts` (US dollars per million tokens). Cost is stored per
question in millionths of a dollar. See the PR for measured figures from the `balance` demo studio.

## Round 2 (30 Nov, on Charlie's word)

**Any report as a PDF.** `create_report` takes the report Breeze writes (`report-spec.ts`: summary,
headline figures, sections with text, insights, one chart, one table), checks it, saves the outline
in `StudioAssistantReport` and shows a download card. `GET /api/studio/assistant/reports/[id]`
draws it on request in the studio's look (`buildCustomReportPdf`). Only the owner's own studio's
reports can be opened.

**Anything from the studio's own data.** `query_studio_data` runs one SELECT. The wall is in the
database (`prisma/sql/add_breeze_reader.sql`), not in the prompt:

- a separate login, `breeze_reader`: SELECT on the `breeze` views only, no rights on any real
  table, cannot switch role, 4 connections at most;
- every view shows one studio, the one named by a one-time ticket. Only the website's trusted
  login can issue a ticket (`data-query.ts`, from the session's studio). The reader cannot make,
  read or guess one, and a transaction can hold only one;
- no view has contact details, passwords, payment-provider fields, health notes or pay;
- the query is wrapped as a sub-select with a row limit and sent as one prepared statement, on
  its own short-lived connection, with a 10 second limit.

`node scripts/prove-breeze-wall.mjs <studio-a> <studio-b>` runs 31 attack checks (other studio's
rows, real tables, role switching, forged and second tickets, writes, error-leak tricks, the
connection cap). All 31 passed on staging, through the pooler and directly. The reader's password
is generated inside the database and kept in `breeze_private.reader_login`, readable only by the
trusted login, so no new secret is set up anywhere; on its own it opens nothing, because without
a ticket every view is empty.

**Actions with Approve.** `propose_campaign` only proposes: it works out who the rules match and
stores a `StudioAssistantAction` (PENDING) shown as a review card. `POST
/api/studio/assistant/actions/[id]` with `approve` is the owner's own signed-in click; it creates
the client group and a DRAFT campaign (as the Marketing pages would) and returns its address, and
the panel opens it. Sending stays the campaign page's own Send. No tool, and nothing in the
conversation loop, can reach the approve route (`studio-assistant-logic.ts` checks this).

**Saved meanings.** `remember_meaning` stores what a word means at this studio, in the owner's
own terms ("churned" = no class in six weeks), in `StudioAssistantMemory`. The saved list is given
to Breeze at the start of every chat for that studio. It only ever writes Breeze's own notes.

**Model routing** (`routing.ts`). Quick chat: `claude-sonnet-5-5`, low effort. Reports, campaigns
and analysis: `claude-opus-5-5`, medium effort. Chosen per question from its wording; a short
"yes, do it" carries on at the level of what it answers. `ASSISTANT_QUICK_MODEL`,
`ASSISTANT_DEEP_MODEL` and `ASSISTANT_MODEL` (pins both) override.

**Several chats and background jobs.** Every question is a job with its own record
(`StudioAssistantRun`, status RUNNING until it is done), kept alive with `after()` and stopped only
by its own time limit, never by the browser leaving. The panel lists the owner's chats, can run
more than one at once, and shows "Breeze has finished" when a job ends while they are elsewhere.
What an answer showed (report buttons, review cards) is saved in `cards`, so a chat reopens as it
was. This is the shape the always-on system needs: tools, memory and rules live in
`src/lib/assistant/*` with no dependency on the web panel, and a job does not need a browser.

## Round 3: all the data, a map of the software, any action (1 Dec 2026)

**Every studio table.** `prisma/sql/add_breeze_views_full.sql` (run after `add_breeze_reader.sql`)
re-creates the first ten views with extra columns at the end and adds 105 more: 115 in all, one
or more for every studio-owned table (list and the reasons for what is left out:
`prisma/sql/BREEZE_VIEWS.md`). Same wall: security barrier, one studio from the ticket, no
contact, secret, payment-provider, health or private-file fields (checked by the logic test).
`scripts/prove-breeze-wall.mjs` now finds every view at run time: 38/38 on staging. The guide
Breeze reads (`BREEZE_DATA_GUIDE` in `data-query.ts`) says which money columns are cents
(`_cents`, and `payments.amount`) and how to turn stored UTC times into local time.

**The map.** `src/lib/assistant/catalogue/`: `actions.ts` (257 owner actions: route, method,
exact body, what it changes, page, owner words, risk), `glossary.ts` (62 studio terms mapped to
the data, 64 dashboard pages), `index.ts` (search). Breeze gets the list of action ids in a tool
description and searches the rest with `find_studio_action`.

**Any action, same code as the dashboard.**

1. `find_studio_action` → the action's exact inputs and what words mean.
2. `read_current_values` (for saves that take the whole form): the same GET the page loads, run
   in-process as the owner. Private values and big blobs come back as `«kept:N»` placeholders;
   the server fills the real values back in when Breeze proposes (`studio-actions-run.ts`).
3. `propose_studio_action` → `StudioActionAction` row (PENDING) + a card listing each step (up
   to 30). For whole-form saves the card shows only the fields that change.
4. The owner's Approve (`POST /api/studio/assistant/actions/[id]`, same-site only) runs each step
   through the route handler the dashboard button calls, in-process inside the owner's own
   request (`studio-actions-run.ts`, loaders in `route-loaders.generated.ts`, regenerate with
   `node scripts/gen-breeze-route-loaders.mjs`). The route checks the session, studio, module
   switches and validation exactly as for the dashboard. One press only; results per step.
5. What happened to each card is added to Breeze's memory of the chat, so "undo that" works.

Rules: `staff.ownerAssistantActions` (on by default) makes Breeze read-only when off. Anything
that moves money is refused unless `staff.ownerAssistantMoney` is on (off by default), and then
needs a second tick on a red card. Actions that share an address are judged by their body
(`match`), so "end the pause and charge the card" can't pass as "pause". Uploads, sign-ins to
other services, payment-provider set-up, API keys and deleting a client are never Breeze's
(`notForBreeze`). No SQL writes anywhere in the action layer (checked by the logic test).

**Model routing** gains an `act` tier (Sonnet 5.5, medium effort) for requests that change things.

**Measured on staging (1 Dec, balance demo, 30 requests):** 58/60, every checked figure matched the
database; average 7 US cents a question (quick look-ups about 1c, actions 2-6c, PDF reports
17-63c). Six cards approved for real and each undone through Breeze.

## Not yet

Charlie's direction (30 Nov): no fixed menus. Breeze should answer anything about the studio's own data, so round 2 adds a read-only query tool with isolation enforced by the database (a read-only role, row-level security keyed by a value the server sets per request, no secrets tables, statement time-out, row limit, its own small connection pool), and a general report builder for any topic. It should also do things for the owner (open the page, fill the form in, Approve before saving or sending), and let the owner define what words such as churn mean.

Order for round 2 after Charlie's second try (30 Nov): (1) general PDF report builder; (2) the read-only query tool, never cutting a list short; (3) actions: build the client group and the campaign, open it pre-filled, Approve before sending; (4) a new avatar, two or three polished options shown to Charlie first; (5) model routing: quick chat on a fast, cheap model or effort, deep analysis and reports on a stronger one, with cost per question on the plan page; (6) several chats at once and background tasks that report back, as groundwork for the always-on server.

Older list:

Segment + campaign drafts with an Approve card; single-client look-ups; offers and memberships
look-ups; custom date ranges and one location; more reports; instructors and front desk;
WhatsApp; an HQ page for usage per studio.
