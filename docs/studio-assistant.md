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
- `staff.ownerAssistantMonthlyLimit` (default 25, US dollars a calendar month).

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
2. The route checks owner + switch, the monthly limit and the hourly limit, and loads the last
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

## Not yet (round 2 onwards)

Charlie's direction (30 Nov): no fixed menus. Breeze should answer anything about the studio's own data, so round 2 adds a read-only query tool with isolation enforced by the database (a read-only role, row-level security keyed by a value the server sets per request, no secrets tables, statement time-out, row limit, its own small connection pool), and a general report builder for any topic. It should also do things for the owner (open the page, fill the form in, Approve before saving or sending), and let the owner define what words such as churn mean.

Order for round 2 after Charlie's second try (30 Nov): (1) general PDF report builder; (2) the read-only query tool, never cutting a list short; (3) actions: build the client group and the campaign, open it pre-filled, Approve before sending; (4) a new avatar, two or three polished options shown to Charlie first; (5) model routing: quick chat on a fast, cheap model or effort, deep analysis and reports on a stronger one, with cost per question on the plan page; (6) several chats at once and background tasks that report back, as groundwork for the always-on server.

Older list:

Segment + campaign drafts with an Approve card; single-client look-ups; offers and memberships
look-ups; custom date ranges and one location; more reports; instructors and front desk;
WhatsApp; an HQ page for usage per studio.
