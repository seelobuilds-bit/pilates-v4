import type Anthropic from "@anthropic-ai/sdk"
import { z } from "zod"
import { CAMPAIGN_PROPOSAL_JSON_SCHEMA, CampaignProposalSchema, type AssistantActionCard, type CampaignProposal } from "./actions"
import { BREEZE_DATA_GUIDE, BREEZE_MAX_ROWS, type BreezeQueryResult } from "./data-query"
import {
  ASSISTANT_MAX_DAYS,
  ASSISTANT_SECTIONS,
  loadStudioReportForAssistant,
  periodLabel,
  reportsLinkFor,
  type AssistantPeriodDays,
  type AssistantSection,
  type StudioReportPayload,
} from "./figures"
import { describeReportSpecProblems, REPORT_SPEC_JSON_SCHEMA, ReportSpecSchema, type ReportSpec } from "./report-spec"
import { headlineFields, toAssistantJson } from "./shape"
import { STUDIO_ACTIONS } from "./catalogue/actions"
import { findGlossary, findStudioActions } from "./catalogue"
import { STUDIO_PAGES } from "./catalogue/glossary"
import {
  describeActionForBreeze,
  STUDIO_ACTION_PROPOSAL_JSON_SCHEMA,
  StudioActionProposalSchema,
  type StudioActionCard,
  type StudioActionProposal,
} from "./studio-actions"

// The complete list of things the assistant can do. Each one is a fixed, read-only look-up.
// None of them takes a studio: the studio is the signed-in owner's, set by the server in `ctx`.
// The assistant can't write its own database questions and can't change anything.

export type AssistantFileCard = { title: string; subtitle: string; url: string }

export type AssistantToolContext = {
  studioId: string
  /** One report per period per question, however many parts of it are asked for. */
  reports: Map<number, Promise<Awaited<ReturnType<typeof loadStudioReportForAssistant>>>>
  /** Shows a download card to the owner. */
  showFile: (card: AssistantFileCard) => void
  /** Runs one read-only query. The database limits it to this owner's studio (data-query.ts). */
  runQuery: (sql: string) => Promise<BreezeQueryResult>
  /** Stores a campaign proposal and shows the owner a review card. Creates nothing in Marketing. */
  proposeCampaign: (proposal: CampaignProposal) => Promise<{ ok: true; card: AssistantActionCard } | { ok: false; problem: string }>
  /** Remembers what a word means at this studio (Breeze's own notes; nothing in the studio's data changes). */
  rememberMeaning: (term: string, meaning: string) => Promise<{ ok: true; term: string; forgotten: boolean } | { ok: false; problem: string }>
  /** Keeps a report's outline for this owner's studio and gives back its id. */
  saveReport: (spec: ReportSpec) => Promise<string>
  /** Reads the current values of the form an action saves (its GET, as the owner), private values masked. */
  readCurrent: (action: string, params: Record<string, string>, query: Record<string, string>) => Promise<{ ok: true; json: string } | { ok: false; problem: string }>
  /** Stores a proposed change and shows the owner an Approve card. Changes nothing in the studio. */
  proposeStudioAction: (proposal: StudioActionProposal) => Promise<{ ok: true; card: StudioActionCard } | { ok: false; problem: string }>
}

const DAYS_SCHEMA = z.number().int().min(1).max(ASSISTANT_MAX_DAYS)
const FiguresInput = z.object({ section: z.enum(ASSISTANT_SECTIONS), days: DAYS_SCHEMA })
const ReportInput = z.object({ report: z.enum(["churn_retention"]), days: DAYS_SCHEMA })
const QueryInput = z.object({ sql: z.string().min(1).max(6000) })
const MeaningInput = z.object({ term: z.string().min(1).max(60), meaning: z.string().max(300) })
const FindInput = z.object({ words: z.string().trim().min(2).max(300) })
const ReadCurrentInput = z.object({
  action: z.string().trim().min(2).max(80),
  params: z.record(z.string(), z.union([z.string(), z.number()])).optional().nullable(),
  query: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional().nullable(),
})

/** Every action, one short line each, so Breeze knows what exists before it searches. */
const ACTION_INDEX = STUDIO_ACTIONS.filter((entry) => !entry.notForBreeze)
  .map((entry) => `${entry.id}: ${entry.name}`)
  .join("\n")

/** Changing things: find the action, then propose it for the owner's Approve. */
export const ASSISTANT_ACTION_TOOLS: Anthropic.Beta.BetaTool[] = [
  {
    name: "find_studio_action",
    description:
      "Finds how to do something in the studio's software, so you can do it for the owner: give it what they want in plain words ('cancel a class', 'add credits', 'pause membership', 'change cancellation window'). " +
      "It returns the matching actions with exactly what each one needs (the ids in its path, the body's fields and units, what it changes, whether it emails clients) plus what the studio's words mean in this software. " +
      "Then look up the real ids with query_studio_data and call propose_studio_action. Every action that exists, by id:\n" +
      ACTION_INDEX,
    strict: true,
    input_schema: {
      type: "object",
      properties: { words: { type: "string", description: "What the owner wants done, in a few words, or an action id from the list." } },
      required: ["words"],
      additionalProperties: false,
    },
  },
  {
    name: "read_current_values",
    description:
      "Reads what the form behind an action holds right now (the same thing the dashboard page loads), so you can change one thing and send the rest back exactly as it was. " +
      "ALWAYS use it before an action whose body says it takes the whole form or object (settings, packs, memberships, offers, codes, campaigns, automations, costs, pay, switches...), then send the whole thing back with only the owner's change made. " +
      "Private values (emails, phone numbers, keys) appear as placeholders like «kept:3»: leave them exactly as they are and the server fills the real value back in. Placeholders only work within the same question.",
    input_schema: {
      type: "object",
      properties: {
        action: { type: "string", description: "The action id you're about to propose, e.g. 'product.packs.save'." },
        params: { type: "object", description: "The ids in its path, as for propose_studio_action.", additionalProperties: { type: "string" } },
        query: { type: "object", description: "Query values, rarely needed.", additionalProperties: { type: "string" } },
      },
      required: ["action"],
    },
  },
  {
    name: "propose_studio_action",
    description:
      "Prepares a change for the owner to approve: one or more steps, each an action from find_studio_action with its ids and body filled in. It shows a card in the chat with your title, summary and a plain line per step. " +
      "NOTHING changes until the owner taps Approve; then each step runs through the dashboard's own code with their own permissions, and the card shows what worked. " +
      "Use it whenever they ask you to do, add, change, cancel, move, book, pause, send or set something: don't explain how, prepare it. " +
      "Check the facts first (the class, the client, the current value) so every id is real and every label is right; if two clients share a name, ask which one. " +
      "Put everything they asked for in ONE proposal (up to 30 steps). If they ask for changes, call it again with the whole new version and replacesCardId.",
    input_schema: STUDIO_ACTION_PROPOSAL_JSON_SCHEMA as unknown as Anthropic.Beta.BetaTool["input_schema"],
  },
]

/** Added to the list only where the database side (add_breeze_reader.sql) is in place. */
export const ASSISTANT_DATA_TOOL: Anthropic.Beta.BetaTool = {
  name: "query_studio_data",
  description:
    "Looks through this studio's own data with one read-only SQL SELECT, so you can answer anything: any dates, any grouping, any comparison, one named client, one class, one weekday. " +
    `Up to ${BREEZE_MAX_ROWS} rows come back and a query may run for 10 seconds, so count, sum and group in the query instead of pulling raw rows. If the database refuses a query, read its message, fix the SQL and try again.\n\n` +
    BREEZE_DATA_GUIDE,
  strict: true,
  input_schema: {
    type: "object",
    properties: { sql: { type: "string", description: "One SELECT (or WITH ... SELECT) statement. No semicolons." } },
    required: ["sql"],
    additionalProperties: false,
  },
}

export const ASSISTANT_TOOLS: Anthropic.Beta.BetaTool[] = [
  {
    name: "get_studio_figures",
    description:
      "Reads this studio's figures for any number of days back from today (up to a year), all locations. These are exactly the numbers the owner sees on Reports. " +
      "Sections: overview (the headline numbers of every part, a good first call), revenue, clients (total, new, active, churned), " +
      "retention (churn rate and how it is defined, at-risk clients, why people cancel, how long clients stay), classes (fill rate, by class and by day), " +
      "bookings (bookings, cancellations, late cancellations, no-shows), instructors, marketing (emails and campaigns), trends (day-by-day series). " +
      "The result includes `reportsLink`, the page where the owner can see the same figures. Lists come whole (every instructor, every class) unless they are enormous, in which case the result says how many rows were left out.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        section: { type: "string", enum: [...ASSISTANT_SECTIONS] },
        days: { type: "integer", description: "How many days back from today, any whole number from 1 to 365 (60 for the last two months, 14 for a fortnight, 365 for a year)." },
      },
      required: ["section", "days"],
      additionalProperties: false,
    },
  },
  {
    name: "make_report_pdf",
    description:
      "The ready-made churn and retention PDF (churn rate, clients at risk, how long clients stay, why people cancel), in the studio's own logo, colours and fonts. Quick: no writing needed. " +
      "For any other topic, or a deeper churn report with your own insights, use create_report instead. " +
      "The download button appears in the chat by itself, so don't write out a link to the file. The result includes the report's main figures so you can say what's in it.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        report: { type: "string", enum: ["churn_retention"] },
        days: { type: "integer", description: "How many days back from today, 1 to 365." },
      },
      required: ["report", "days"],
      additionalProperties: false,
    },
  },
  {
    name: "remember_meaning",
    description:
      "Saves what a word means at this studio, in the owner's own terms, so you use it in every later chat: 'churned' = hasn't been in for six weeks; a 'regular' = three or more classes a month; 'at risk' = came weekly and has missed two weeks. " +
      "Call it when the owner tells you what they mean by a word, or agrees to a meaning you suggested. Send an empty meaning to forget a word. This only changes your own notes about the studio.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        term: { type: "string", description: "The word or short phrase, such as 'churned' or 'best customers'." },
        meaning: { type: "string", description: "What it means here, in one plain sentence that could be turned into a rule. Empty to forget the word." },
      },
      required: ["term", "meaning"],
      additionalProperties: false,
    },
  },
  {
    name: "propose_campaign",
    description:
      "Prepares an email campaign for the owner to approve: a client group (who gets it) plus the email itself. It shows them a review card with the group's rules, how many clients match, and the full email. " +
      "NOTHING is created or sent by this: the owner presses Approve on the card, which makes the group and a DRAFT campaign and opens it for them; sending is their own click after that. " +
      "Use it whenever they ask for a campaign, an email to a kind of client, a win-back, a thank-you to regulars and so on: don't describe how to do it, prepare it. " +
      "If you have the data look-up, check the numbers first so the rules catch the right people (for 'best customers', look at how bookings are spread and pick a sensible cut-off). " +
      "If they ask for changes, call this again with the whole updated version: the new card replaces the old one.",
    input_schema: CAMPAIGN_PROPOSAL_JSON_SCHEMA as unknown as Anthropic.Beta.BetaTool["input_schema"],
  },
  {
    name: "create_report",
    description:
      "Makes a beautiful PDF report on ANY topic, in the studio's own logo, colours and fonts, and shows the owner a download button. You write the report: a title, the period, a short summary, headline figures, and sections that each hold text, insights, one chart and/or one table. " +
      "First gather every figure you need with the look-ups, then call this once with the whole report. Use only figures you were given, exactly as returned. Put whole lists in tables (every instructor, every class): never cut a list short. " +
      "Write it for a studio owner: plain words, what happened, what stands out, and what you'd try next. A good report has a summary that tells the story, 3 to 6 headline figures, a chart where a picture helps, the full table, and a closing section of suggestions.",
    input_schema: REPORT_SPEC_JSON_SCHEMA as unknown as Anthropic.Beta.BetaTool["input_schema"],
  },
]

function reportFor(ctx: AssistantToolContext, days: AssistantPeriodDays) {
  let pending = ctx.reports.get(days)
  if (!pending) {
    pending = loadStudioReportForAssistant(ctx.studioId, days)
    ctx.reports.set(days, pending)
  }
  return pending
}

function sectionOf(payload: StudioReportPayload, section: AssistantSection): unknown {
  if (section === "trends") return payload.series ?? null
  if (section === "overview") {
    return {
      revenue: headlineFields(payload.revenue),
      clients: headlineFields(payload.clients),
      retention: headlineFields(payload.retention),
      classes: headlineFields(payload.classes),
      bookings: headlineFields(payload.bookings),
      marketing: headlineFields(payload.marketing),
    }
  }
  return (payload as Record<string, unknown>)[section] ?? null
}

/** What the owner sees while a look-up runs. */
export function describeToolCall(name: string, input: unknown) {
  const parsed = FiguresInput.safeParse(input)
  if (name === "get_studio_figures" && parsed.success) {
    const what: Record<AssistantSection, string> = {
      overview: "your headline figures",
      revenue: "your revenue",
      clients: "your client numbers",
      retention: "churn and retention",
      classes: "how full your classes are",
      bookings: "your bookings",
      instructors: "your instructors",
      marketing: "your emails and campaigns",
      trends: "the day-by-day trend",
    }
    return `Looking at ${what[parsed.data.section]} (${periodLabel(parsed.data.days).toLowerCase()})`
  }
  if (name === "make_report_pdf") return "Making your report"
  if (name === "create_report") return "Putting your report together"
  if (name === "query_studio_data") return "Digging through your studio's data"
  if (name === "propose_campaign") return "Getting your campaign ready"
  if (name === "remember_meaning") return "Making a note of that"
  if (name === "find_studio_action") return "Working out how to do that"
  if (name === "read_current_values") return "Checking how it's set up now"
  if (name === "propose_studio_action") return "Getting that ready for your OK"
  return "Looking that up"
}

export type AssistantToolResult = { content: string; isError: boolean }

export async function runAssistantTool(ctx: AssistantToolContext, name: string, input: unknown): Promise<AssistantToolResult> {
  if (name === "get_studio_figures") {
    const parsed = FiguresInput.safeParse(input)
    if (!parsed.success) return { content: "That look-up wasn't understood. Use one of the listed sections and a whole number of days from 1 to 365.", isError: true }
    const { section, days } = parsed.data
    const report = await reportFor(ctx, days)
    return {
      isError: false,
      content: toAssistantJson({
        period: periodLabel(days),
        range: report.payload.range ?? null,
        timeZone: report.timeZone,
        reportsLink: reportsLinkFor(section),
        ...(report.partial ? { warning: "Reports could only load part of the figures just now. Say so, and suggest trying again in a minute." } : {}),
        section,
        figures: sectionOf(report.payload, section),
      }),
    }
  }

  if (name === "make_report_pdf") {
    const parsed = ReportInput.safeParse(input)
    if (!parsed.success) return { content: "That report isn't available. The only report so far is churn_retention.", isError: true }
    const { days } = parsed.data
    const report = await reportFor(ctx, days)
    if (report.partial) return { content: "Reports could only load part of the figures just now, so no report was made. Suggest trying again in a minute.", isError: true }
    ctx.showFile({
      title: "Churn and retention",
      subtitle: `${periodLabel(days)} · PDF`,
      url: `/api/studio/assistant/reports/churn-retention?days=${days}`,
    })
    return {
      isError: false,
      content: toAssistantJson({
        shownToOwner: "A download button for the PDF is now in the chat.",
        period: periodLabel(days),
        reportsLink: reportsLinkFor("retention"),
        mainFigures: { clients: report.payload.clients ?? null, retention: headlineFields(report.payload.retention), cancelledBookings: report.payload.bookings?.cancelled ?? null },
      }),
    }
  }

  if (name === "remember_meaning") {
    const parsed = MeaningInput.safeParse(input)
    if (!parsed.success) return { content: "That couldn't be saved. Send the word and a one-sentence meaning.", isError: true }
    const result = await ctx.rememberMeaning(parsed.data.term, parsed.data.meaning)
    if (!result.ok) return { content: result.problem, isError: true }
    return { isError: false, content: result.forgotten ? `Forgotten: "${result.term}".` : `Saved. From now on "${result.term}" means: ${parsed.data.meaning.trim()}` }
  }

  if (name === "propose_campaign") {
    const parsed = CampaignProposalSchema.safeParse(input)
    if (!parsed.success) {
      return { content: `The campaign couldn't be prepared: ${parsed.error.issues.slice(0, 6).map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ")}. Fix those and call propose_campaign again.`, isError: true }
    }
    const result = await ctx.proposeCampaign(parsed.data)
    if (!result.ok) return { content: `${result.problem} Fix that and call propose_campaign again.`, isError: true }
    return {
      isError: false,
      content: JSON.stringify({
        shownToOwner: "A review card is now in the chat, just below your message, with an Approve button. Nothing has been created or sent.",
        clientsMatching: result.card.matching,
        clientsWhoCanBeEmailed: result.card.canEmail,
        rulesInPlainWords: result.card.rules,
      }),
    }
  }

  if (name === "query_studio_data") {
    const parsed = QueryInput.safeParse(input)
    if (!parsed.success) return { content: "That query wasn't understood. Send one SELECT statement.", isError: true }
    const result = await ctx.runQuery(parsed.data.sql)
    if (!result.ok) return { content: result.problem, isError: true }
    let rows = result.rows
    let json = JSON.stringify({ columns: result.columns, rowCount: rows.length, rows })
    // Too much to read at once: hand back what fits and say so, so the next query can summarise.
    while (json.length > 60_000 && rows.length > 10) {
      rows = rows.slice(0, Math.floor(rows.length / 2))
      json = JSON.stringify({ columns: result.columns, rowCount: rows.length, rows, note: `Only the first ${rows.length} rows are shown because the result was very large. Group or filter in the query to get the full picture.` })
    }
    if (result.truncated) json = JSON.stringify({ ...JSON.parse(json), note: `There are more than ${BREEZE_MAX_ROWS} rows. Count, sum or group in the query to cover all of them.` })
    return { content: json, isError: false }
  }

  if (name === "create_report") {
    const parsed = ReportSpecSchema.safeParse(input)
    if (!parsed.success) {
      return { content: `The report couldn't be made because its outline had problems: ${describeReportSpecProblems(parsed.error)}. Fix those and call create_report again.`, isError: true }
    }
    const id = await ctx.saveReport(parsed.data)
    ctx.showFile({ title: parsed.data.title, subtitle: `${parsed.data.period} · PDF`.slice(0, 90), url: `/api/studio/assistant/reports/${id}` })
    return { isError: false, content: JSON.stringify({ shownToOwner: "A download button for the PDF is now in the chat, just below your message.", title: parsed.data.title }) }
  }

  if (name === "find_studio_action") {
    const parsed = FindInput.safeParse(input)
    if (!parsed.success) return { content: "Say what the owner wants done in a few words.", isError: true }
    const actions = findStudioActions(parsed.data.words, 6)
    const meanings = findGlossary(parsed.data.words, 4)
    const pages = STUDIO_PAGES.filter((page) => actions.some((action) => action.page === page.path)).slice(0, 4)
    return {
      isError: false,
      content: JSON.stringify({
        actions: actions.map(describeActionForBreeze),
        whatTheWordsMeanHere: meanings,
        pages,
        ...(actions.length ? {} : { note: "Nothing matched. Try other words, or pick an id from the list in this tool's description." }),
      }),
    }
  }

  if (name === "read_current_values") {
    const parsed = ReadCurrentInput.safeParse(input)
    if (!parsed.success) return { content: "Send the action id (and its path ids).", isError: true }
    const params = Object.fromEntries(Object.entries(parsed.data.params ?? {}).map(([key, value]) => [key, String(value)]))
    const query = Object.fromEntries(Object.entries(parsed.data.query ?? {}).map(([key, value]) => [key, String(value)]))
    const result = await ctx.readCurrent(parsed.data.action, params, query)
    if (!result.ok) return { content: result.problem, isError: true }
    return { content: result.json, isError: false }
  }

  if (name === "propose_studio_action") {
    const parsed = StudioActionProposalSchema.safeParse(input)
    if (!parsed.success) {
      return { content: `That couldn't be prepared: ${parsed.error.issues.slice(0, 6).map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ")}. Fix those and call propose_studio_action again.`, isError: true }
    }
    const result = await ctx.proposeStudioAction(parsed.data)
    if (!result.ok) return { content: result.problem, isError: true }
    return {
      isError: false,
      content: JSON.stringify({
        shownToOwner: "A card is now in the chat, just below your message, with an Approve button. Nothing has changed yet.",
        cardId: result.card.id,
        steps: result.card.steps.length,
        ...(result.card.risk === "sends" ? { note: "This messages clients: say so in your line." } : {}),
        ...(result.card.risk === "destructive" ? { note: "This can't be undone: say so in your line." } : {}),
        ...(result.card.risk === "money" ? { note: "This moves money: say the amount, and that they'll tick a box to confirm." } : {}),
      }),
    }
  }

  return { content: "That isn't something the assistant can do.", isError: true }
}
