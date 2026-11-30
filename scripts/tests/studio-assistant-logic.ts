import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { parseAssistantInline, parseAssistantMarkdown } from "../../src/lib/assistant/markdown"
import { addAssistantUsage, assistantCostMicroUsd, emptyAssistantUsage, microUsdToUsd } from "../../src/lib/assistant/pricing"
import { ReportSpecSchema } from "../../src/lib/assistant/report-spec"
import { assistantModelFor, pickAssistantTier } from "../../src/lib/assistant/routing"
import { headlineFields, isSafeAssistantLink, toAssistantJson, trimForAssistant } from "../../src/lib/assistant/shape"

// Cost: a typical question on the default model is a few cents, and sums stay whole numbers.
const usage = addAssistantUsage(emptyAssistantUsage(), { inputTokens: 9000, outputTokens: 900 })
addAssistantUsage(usage, { cacheReadTokens: 2000 })
assert.equal(assistantCostMicroUsd("claude-opus-5-5", usage), 9000 * 4 + 900 * 20 + 2000 * 0.2)
assert.equal(microUsdToUsd(assistantCostMicroUsd("claude-opus-5-5", usage)), 0.05)
assert.ok(assistantCostMicroUsd("some-new-model", usage) > assistantCostMicroUsd("claude-opus-5-5", usage), "an unknown model is priced high, never free")
assert.equal(assistantCostMicroUsd(null, emptyAssistantUsage()), 0)

// Contact details never reach the model; long lists are cut and say so.
const trimmed = trimForAssistant({
  atRiskList: Array.from({ length: 40 }, (_, index) => ({ name: `Client ${index}`, email: "a@b.ie", phoneNumber: "0871234567", visits: index })),
  note: "write to kelly@balancestudios.ie today",
  stripeCustomerId: "cus_123",
}) as { atRiskList: unknown[]; note: string; stripeCustomerId?: string }
assert.equal(trimmed.atRiskList.length, 31)
assert.deepEqual(trimmed.atRiskList[0], { name: "Client 0", visits: 0 })
assert.equal(trimmed.atRiskList[30], "[10 more rows not shown]")
assert.equal(trimmed.note, "write to [email hidden] today")
assert.equal(trimmed.stripeCustomerId, undefined)
assert.deepEqual(headlineFields({ churnRate: 6.2, churnDefinition: "inactive clients / total clients", atRiskList: [1], email: "x@y.ie" }), {
  churnRate: 6.2,
  churnDefinition: "inactive clients / total clients",
})
const big = toAssistantJson({ rows: Array.from({ length: 500 }, (_, index) => ({ index, text: "x".repeat(300) })) }, 6000)
assert.ok(big.length <= 6000, "a look-up result always fits its size limit")
assert.ok(!toAssistantJson({ a: Number.NaN }).includes("NaN"))

// Links: pages inside the studio dashboard only.
for (const good of ["/studio", "/studio/reports?tab=retention", "/studio/marketing/campaigns", "/studio/clients#top"]) {
  assert.ok(isSafeAssistantLink(good), good)
}
for (const bad of ["https://evil.example/studio", "//evil.example", "/studio//evil.example", "javascript:alert(1)", "/hq/studios", "/api/studio/clients", "/studio/../hq", "/studio?next=https://x.y"]) {
  assert.ok(!isSafeAssistantLink(bad), bad)
}

// Markdown: only safe links become links; nothing else is trusted.
assert.deepEqual(parseAssistantInline("Churn is **6.2%**. [See it](/studio/reports?tab=retention) or [here](https://evil.example)"), [
  { type: "text", text: "Churn is " },
  { type: "bold", text: "6.2%" },
  { type: "text", text: ". " },
  { type: "link", href: "/studio/reports?tab=retention", text: "See it" },
  { type: "text", text: " or " },
  { type: "text", text: "here" },
])
const blocks = parseAssistantMarkdown("Two things:\n\n- one\n- two\n\n| Class | Fill |\n| --- | --- |\n| Reformer | 81% |\n\n<script>alert(1)</script>")
assert.deepEqual(blocks.map((block) => block.type), ["paragraph", "list", "table", "paragraph"])
assert.equal(blocks[2].type === "table" && blocks[2].rows.length, 1)

// The tool list: nothing in it can name a studio, and nothing in it writes.
const tools = readFileSync(join(process.cwd(), "src/lib/assistant/tools.ts"), "utf8")
const toolList = tools.slice(tools.indexOf("export const ASSISTANT_TOOLS"), tools.indexOf("function reportFor"))
assert.ok(toolList.length > 200)
assert.doesNotMatch(toolList, /studioId|subdomain|studio_id|sql|query:/i, "no tool takes a studio or a database question")
assert.equal((toolList.match(/strict: true/g) || []).length, 3, "the two look-ups and the meanings note have a strict input")
assert.match(tools, /name === "create_report"[\s\S]{0,120}ReportSpecSchema\.safeParse\(input\)/, "a report outline is checked before anything is saved")
assert.doesNotMatch(tools, /\.(create|update|upsert|delete|deleteMany|updateMany|createMany|\$executeRaw)\(/, "tools only read")
const figures = readFileSync(join(process.cwd(), "src/lib/assistant/figures.ts"), "utf8")
assert.doesNotMatch(figures, /writeStudioReportSnapshot|\.(create|update|upsert|delete)\(/, "the figures loader only reads")

// A report outline: a sensible one passes, an oversized or malformed one is refused.
const okReport = { title: "Instructors", period: "Last 73 days", summary: "All good.", sections: [{ heading: "Everyone", table: { columns: ["Instructor", "Classes"], rows: [["Jenny", "51"]] } }] }
assert.ok(ReportSpecSchema.safeParse(okReport).success)
assert.ok(!ReportSpecSchema.safeParse({ ...okReport, sections: [] }).success)
assert.ok(!ReportSpecSchema.safeParse({ ...okReport, sections: [{ heading: "x", chart: { kind: "pie", points: [] } }] }).success)
assert.ok(!ReportSpecSchema.safeParse({ ...okReport, sections: [{ heading: "x", table: { columns: ["a", "b"], rows: Array.from({ length: 300 }, () => ["1", "2"]) } }] }).success)

// The free data look-up: the wall is in the database file, and the runner never lets the model name a studio.
const wall = readFileSync(join(process.cwd(), "prisma/sql/add_breeze_reader.sql"), "utf8")
const views = wall.match(/CREATE OR REPLACE VIEW breeze\.[a-z_]+[\s\S]*?;/g) || []
assert.ok(views.length >= 10, "the views are defined")
for (const view of views) {
  assert.match(view, /WITH \(security_barrier = true\)/, "every view is a security barrier")
  assert.match(view, /"studioId" = \(SELECT breeze_private\.current_studio\(\)\)/, "every view shows one studio only")
  assert.doesNotMatch(view, /"(email|phone|password|resetToken|stripe[A-Za-z]*|provider[A-Za-z]*|healthIssues|staffNotes|classNotes|payroll[A-Za-z]*|address|zipCode|birthday|attendeeEmail|toAddress|receiptUrl)"/, "no view exposes contact, payment-provider, health, notes or pay fields")
}
assert.match(wall, /CREATE ROLE breeze_reader LOGIN NOINHERIT[^;]*CONNECTION LIMIT 4/)
assert.match(wall, /REVOKE ALL ON ALL TABLES IN SCHEMA breeze_private FROM PUBLIC, breeze_reader/)
assert.doesNotMatch(wall, /GRANT[^;]*ON[^;]*public\./i, "the reader is granted nothing on real tables")
assert.doesNotMatch(wall, /PASSWORD '[^']+'/, "no password is written in the file")
const runner = readFileSync(join(process.cwd(), "src/lib/assistant/data-query.ts"), "utf8")
assert.match(runner, /VALUES \(\$\{studioId\}, now\(\) \+ interval '60 seconds'\)/, "the ticket is issued by the server for the session's studio")
assert.match(runner, /open_scope\(\$1::uuid\)/)
assert.match(runner, /queryMode: "extended"/, "one prepared statement, so one command")
assert.match(runner, /SELECT \* FROM \(\\n\$\{prepared\.sql\}\\n\) AS breeze_rows LIMIT/, "wrapped as a sub-select with a row limit")
assert.match(runner, /await client\.end\(\)/, "the connection is closed before the answer goes on")
assert.doesNotMatch(runner, /db\.\$(queryRawUnsafe|executeRawUnsafe)/, "the model's SQL never runs on the website's own login")

// Actions: Breeze can only propose. Making anything real is the owner's own signed-in click.
const actions = readFileSync(join(process.cwd(), "src/lib/assistant/actions.ts"), "utf8")
const proposeBody = actions.slice(actions.indexOf("export async function proposeCampaign"), actions.indexOf("export async function approveAction"))
assert.doesNotMatch(proposeBody, /\.(segment|campaign)\.(create|update|upsert|delete)/, "proposing creates nothing in Marketing")
assert.match(actions, /status: "DRAFT"/, "an approved campaign is a draft")
assert.doesNotMatch(actions, /status: "(SCHEDULED|SENDING|SENT)"|campaignDelivery|launchCampaign|sendEmail|resend\.|scheduledAt:/, "nothing here can send or schedule")
assert.match(actions, /where: \{ id: actionId, studioId: owner\.studioId, userId: owner\.userId \}/, "an owner can only approve their own studio's proposal")
assert.doesNotMatch(tools, /approveAction|dismissAction/, "no tool can approve")
const run = readFileSync(join(process.cwd(), "src/lib/assistant/run.ts"), "utf8")
assert.doesNotMatch(run, /approveAction/, "the conversation loop can't approve either")
const approveRoute = readFileSync(join(process.cwd(), "src/app/api/studio/assistant/actions/[actionId]/route.ts"), "utf8")
assert.match(approveRoute, /requireAssistantOwner\(\)/)

// Routing: quick chat on the fast model, real work on the stronger one.
for (const quick of ["How many bookings today?", "What's our churn rate?", "Who taught the most classes last week?", "thanks!"]) {
  assert.equal(pickAssistantTier(quick), "quick", quick)
}
for (const deep of ["Make me a report of all my teachers", "Email my best customers a thank-you", "Compare Tuesday mornings with Saturday mornings", "Why are Mondays so quiet?", "Give me a deep dive on retention"]) {
  assert.equal(pickAssistantTier(deep), "deep", deep)
}
assert.equal(pickAssistantTier("yes do it", ["Want me to make that a report?", "Set up a campaign for my regulars"]), "deep", "a go-ahead carries on at the same level")
assert.equal(pickAssistantTier("yes please", ["How many bookings today?"]), "quick")
assert.equal(assistantModelFor("quick", {}), "claude-sonnet-5-5")
assert.equal(assistantModelFor("deep", {}), "claude-opus-5-5")
assert.equal(assistantModelFor("deep", { ASSISTANT_MODEL: "claude-haiku-5-5" }), "claude-haiku-5-5")
assert.ok(assistantCostMicroUsd("claude-sonnet-5-5", usage) < assistantCostMicroUsd("claude-opus-5-5", usage))

// Saved meanings: Breeze's own notes for the owner's studio, and nothing else.
const logSource = readFileSync(join(process.cwd(), "src/lib/assistant/log.ts"), "utf8")
const meaningBody = logSource.slice(logSource.indexOf("export async function saveStudioMeaning"))
assert.match(meaningBody, /studioId: owner\.studioId/)
assert.doesNotMatch(meaningBody, /db\.(?!studioAssistantMemory)[a-zA-Z]+\.(create|update|upsert|delete|deleteMany|updateMany)/, "a saved meaning touches only Breeze's notes")

console.log("Studio assistant logic passed")
