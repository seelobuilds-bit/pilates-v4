import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { parseAssistantInline, parseAssistantMarkdown } from "../../src/lib/assistant/markdown"
import { addAssistantUsage, assistantCostMicroUsd, assistantMonthlyCapMicroUsd, emptyAssistantUsage, isAssistantCapReached, microUsdToUsd } from "../../src/lib/assistant/pricing"
import { ReportSpecSchema } from "../../src/lib/assistant/report-spec"
import { ASSISTANT_TIERS, assistantModelFor, pickAssistantTier } from "../../src/lib/assistant/routing"
import { headlineFields, isSafeAssistantLink, toAssistantJson, trimForAssistant } from "../../src/lib/assistant/shape"
import { WORKING_NOTE_MAX_CHARS, createStepTextGate } from "../../src/lib/assistant/working-notes"
import { STUDIO_ACTIONS } from "../../src/lib/assistant/catalogue/actions"
import { STUDIO_ACTION_ROUTE_LOADERS } from "../../src/lib/assistant/catalogue/route-loaders.generated"
import { changeLines, checkStep, restoreKeptValues, studioActionHistoryLine } from "../../src/lib/assistant/studio-actions"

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
const fullViews = readFileSync(join(process.cwd(), "prisma/sql/add_breeze_views_full.sql"), "utf8")
const views = [...(wall.match(/CREATE OR REPLACE VIEW breeze\.[a-z_]+[\s\S]*?;/g) || []), ...(fullViews.match(/CREATE OR REPLACE VIEW breeze\.[a-z_]+[\s\S]*?;/g) || [])]
assert.ok(views.length >= 120, "every studio table has a view")
for (const view of views) {
  const name = view.match(/breeze\.([a-z_]+)/)?.[1]
  assert.match(view, /WITH \(security_barrier = true\)/, `${name} is a security barrier`)
  // Every view filters on the session's one studio (the Studio row itself by its own id). The wall
  // proof (scripts/prove-breeze-wall.mjs) checks the rows of every view against a second studio.
  assert.match(view, /("studioId"|s\."id") = \(SELECT breeze_private\.current_studio\(\)\)/, `${name} shows one studio only`)
  assert.doesNotMatch(view, /"(email|[a-zA-Z]*Email|phone|[a-zA-Z]*Phone|password[A-Za-z]*|[a-zA-Z]*Token|token|secret[A-Za-z]*|[a-zA-Z]*Secret|apiKey|stripe(?!Currency")[A-Za-z]*|provider(Customer|PaymentMethod|Account|Payment|Charge|Refund|Subscription|Reference)[A-Za-z]*|cardLast4|last4|fingerprint|iban|healthIssues|medical[A-Za-z]*|address|addressLine[0-9]|zipCode|postcode|birthday|dateOfBirth|ipAddress|userAgent|toAddress|receiptUrl|storagePath|signedUrl|answers)"/, `${name}: no contact, secret, payment-provider, health or private-file fields`)
}
assert.doesNotMatch(fullViews, /^GRANT[^;]*ON[^;]*public\./im, "the reader is granted nothing on real tables")
assert.doesNotMatch(fullViews, /SECURITY DEFINER|CREATE (OR REPLACE )?FUNCTION|ALTER ROLE|CREATE TABLE/i, "the second file only adds views")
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
for (const act of ["Cancel tomorrow's 7am reformer", "Add 5 credits for Mary Byrne", "Pause Sarah's membership for two weeks", "Book Jane into Saturday's 10am"]) {
  assert.equal(pickAssistantTier(act), "act", act)
}
assert.equal(pickAssistantTier("go ahead", ["Cancel tomorrow's 7am reformer"]), "act")
assert.equal(assistantModelFor("quick", {}), "claude-sonnet-5-5")
assert.equal(assistantModelFor("deep", {}), "claude-opus-5-5")
// Charlie's settings (1 Dec 2026): questions Sonnet high, jobs Opus medium, reports Opus high.
assert.deepEqual(
  Object.fromEntries(Object.entries(ASSISTANT_TIERS).map(([tier, spec]) => [tier, `${spec.model} ${spec.effort}`])),
  { quick: "claude-sonnet-5-5 high", act: "claude-opus-5-5 medium", deep: "claude-opus-5-5 high" }
)
assert.equal(assistantModelFor("deep", { ASSISTANT_MODEL: "claude-haiku-5-5" }), "claude-haiku-5-5")
assert.ok(assistantCostMicroUsd("claude-sonnet-5-5", usage) < assistantCostMicroUsd("claude-opus-5-5", usage))

// Saved meanings: Breeze's own notes for the owner's studio, and nothing else.
const logSource = readFileSync(join(process.cwd(), "src/lib/assistant/log.ts"), "utf8")
const meaningBody = logSource.slice(logSource.indexOf("export async function saveStudioMeaning"))
assert.match(meaningBody, /studioId: owner\.studioId/)
assert.doesNotMatch(meaningBody, /db\.(?!studioAssistantMemory)[a-zA-Z]+\.(create|update|upsert|delete|deleteMany|updateMany)/, "a saved meaning touches only Breeze's notes")

// Any action: Breeze proposes from the catalogue; the owner's Approve runs the dashboard's own route.
const stepsSource = readFileSync(join(process.cwd(), "src/lib/assistant/studio-actions.ts"), "utf8")
const runSource = readFileSync(join(process.cwd(), "src/lib/assistant/studio-actions-run.ts"), "utf8")
assert.doesNotMatch(stepsSource, /route-loaders|\$executeRaw|\$queryRaw/, "proposing can't load or run a route, and writes no SQL")
assert.doesNotMatch(stepsSource, /db\.(?!studioAssistantAction)[a-zA-Z]+\.(create|update|upsert|delete|deleteMany|updateMany)/, "proposing only writes Breeze's own card")
assert.doesNotMatch(runSource, /\$executeRaw|\$queryRaw|db\.(?!studioAssistantAction)[a-zA-Z]+\.(create|update|upsert|delete|deleteMany|updateMany)/, "approving changes the studio only through dashboard routes")
assert.match(runSource, /where: \{ id: actionId, studioId: owner\.studioId, userId: owner\.userId, kind: "studio_action" \}/, "an owner can only approve their own card")
assert.match(runSource, /status: "PENDING" \}, data: \{ status: "RUNNING"/, "only one press can run a card")
assert.match(runSource, /options\.moneyConfirmed/, "money needs the second tick")
assert.doesNotMatch(tools + run, /studio-actions-run|approveStudioAction/, "no tool and nothing in the conversation loop can approve")
assert.match(approveRoute, /approveStudioAction\(owner, actionId, request/)
const loaderPaths = new Set(Object.keys(STUDIO_ACTION_ROUTE_LOADERS))
for (const entry of STUDIO_ACTIONS) {
  assert.ok(loaderPaths.has(entry.path), `${entry.id} has a route loader (run node scripts/gen-breeze-route-loaders.mjs)`)
  assert.ok(entry.path.startsWith("/api/") && !entry.path.startsWith("/api/studio/assistant"), `${entry.id}: Breeze can't run its own routes`)
  assert.doesNotMatch(entry.path, /\/api\/(hq|cron|webhooks?|auth|sales)\//, `${entry.id}: no HQ, cron, webhook or sign-in routes`)
}
const someNormal = STUDIO_ACTIONS.find((entry) => entry.risk === "normal" && !entry.notForBreeze && !entry.match && (entry.path.match(/\[/g) || []).length === 1 && entry.path.includes("[id]"))
assert.ok(someNormal, "the catalogue has ordinary actions on one record")
if (someNormal) {
  assert.ok(checkStep({ action: someNormal.id, params: { id: "cm3abc123" }, body: {}, label: "Do it" }, { moneyAllowed: false }).ok)
  assert.ok(!checkStep({ action: someNormal.id, params: {}, body: {}, label: "Do it" }, { moneyAllowed: false }).ok, "path ids are required")
  assert.ok(!checkStep({ action: someNormal.id, params: { id: "../../hq/x" }, body: {}, label: "Do it" }, { moneyAllowed: false }).ok, "an id can't walk out of its path")
  const built = checkStep({ action: someNormal.id, params: { id: "cm3abc123" }, query: { a: "1" }, body: { x: 1 }, label: "Do it" }, { moneyAllowed: false })
  assert.ok(built.ok && built.step.url.startsWith(someNormal.path.split("[")[0]) && built.step.url.includes("cm3abc123") && built.step.url.endsWith("?a=1"))
}
assert.ok(!checkStep({ action: "no.such.thing", params: {}, body: null, label: "x" }, { moneyAllowed: true }).ok)
const money = STUDIO_ACTIONS.find((entry) => entry.risk === "money" && !entry.notForBreeze)
if (money) {
  const params = Object.fromEntries((money.path.match(/\[([^\]]+)\]/g) || []).map((name) => [name.slice(1, -1), "cm3abc123"]))
  assert.ok(!checkStep({ action: money.id, params, body: {}, label: "x" }, { moneyAllowed: false }).ok, "money is refused unless the studio allows it")
}
const blocked = STUDIO_ACTIONS.find((entry) => entry.notForBreeze)
if (blocked) {
  const params = Object.fromEntries((blocked.path.match(/\[([^\]]+)\]/g) || []).map((name) => [name.slice(1, -1), "cm3abc123"]))
  assert.ok(!checkStep({ action: blocked.id, params, body: {}, label: "x" }, { moneyAllowed: true }).ok, "owner-only actions are refused")
}
assert.match(studioActionHistoryLine("Cancel 7am", "PARTLY", { outcomes: [{ label: "a", ok: true, status: 200, message: null }, { label: "b", ok: false, status: 400, message: "Class has started" }] }), /1 of 2 done\. Didn't work: "b": Class has started/)

// Whole-form saves: private values Breeze only saw as placeholders go back in on the server.
const kept = new Map<string, unknown>([["«kept:1»", "hello@studio.ie"], ["«kept:2»", 353871234567]])
assert.deepEqual(restoreKeptValues({ supportEmail: "«kept:1»", phone: "«kept:2»", list: ["«kept:1»"], note: "mail «kept:1» now", name: "Mat" }, kept), {
  supportEmail: "hello@studio.ie",
  phone: 353871234567,
  list: ["hello@studio.ie"],
  note: "mail hello@studio.ie now",
  name: "Mat",
})
if (someNormal) {
  assert.ok(!checkStep({ action: someNormal.id, params: { id: "cm3abc123" }, body: { supportEmail: "«kept:9»" }, label: "x" }, { moneyAllowed: false }).ok, "a placeholder that can't be filled is refused, never saved")
}
// Shared addresses: the body decides, so a charge can't be passed off as a pause.
const mp = { clientId: "cm3client1", planId: "cm3plan1" }
assert.ok(checkStep({ action: "membership.pause", params: mp, body: { action: "pause" }, label: "Pause" }, { moneyAllowed: false }).ok, "a pause is an ordinary change")
assert.ok(!checkStep({ action: "membership.pause", params: mp, body: { action: "end_pause_now" }, label: "Pause" }, { moneyAllowed: false }).ok, "a body that charges is refused under another name")
assert.ok(!checkStep({ action: "membership.endPauseNow", params: mp, body: { action: "end_pause_now" }, label: "End" }, { moneyAllowed: false }).ok, "ending a pause charges: money")
assert.ok(!checkStep({ action: "settings.cancellation.window", params: {}, body: { nonRefundableCancellationHours: 12, currency: "usd" }, label: "x" }, { moneyAllowed: false }).ok, "a sneaked-in currency change counts as money")
assert.ok(checkStep({ action: "settings.cancellation.window", params: {}, body: { nonRefundableCancellationHours: 12 }, label: "x" }, { moneyAllowed: false }).ok)
assert.ok(!checkStep({ action: "booking.add.credit", params: { classId: "cm3class1" }, body: { mode: "existing_card", clientId: "cm3client1" }, label: "x" }, { moneyAllowed: true }).ok, "the named action must match its body")
for (const entry of STUDIO_ACTIONS) {
  const siblings = STUDIO_ACTIONS.filter((other) => other.method === entry.method && other.path === entry.path && other.id !== entry.id)
  const risky = siblings.some((other) => other.risk !== entry.risk || other.notForBreeze)
  if (risky && (entry.risk === "money" || entry.notForBreeze || entry.risk === "sends")) {
    assert.ok(entry.match || entry.id === "campaign.launch", `${entry.id} shares its address with gentler actions, so it needs a match`)
  }
}
assert.deepEqual(
  changeLines(
    { appConfig: { bookingFlowConfigVersion: "abc", bookingFlowConfig: { normal: { singleOffers: [{ label: "Drop-in", price: 26 }], maxAdvanceBookingDays: 30 } } } },
    { id: "s1", appConfig: { bookingFlowConfig: { normal: { singleOffers: [{ label: "Drop-in", price: 24 }], maxAdvanceBookingDays: 30 } } } }
  ),
  ["single offers price: 24 → 26"],
  "a whole-form card shows only what changes"
)
assert.match(runSource, /DENY_READ/, "payment, key and connection pages are never read back")

// Spending cap: none unless a studio or HQ sets one on purpose (Charlie, 1 Dec 2026).
for (const none of [undefined, null, "", 0, -5, Number.NaN, "abc"]) assert.equal(assistantMonthlyCapMicroUsd(none), null)
assert.equal(assistantMonthlyCapMicroUsd(25), 25_000_000)
assert.equal(isAssistantCapReached(9_999_000_000, null), false)
assert.equal(isAssistantCapReached(24_999_999, 25_000_000), false)
assert.equal(isAssistantCapReached(25_000_000, 25_000_000), true)
{
  const staff = readFileSync(join(process.cwd(), "src/lib/studio-features/areas/staff.ts"), "utf8")
  const limit = staff.slice(staff.indexOf('key: "staff.ownerAssistantMonthlyLimit"'), staff.indexOf('key: "staff.ownerAssistantActions"'))
  assert.match(limit, /default: 0,/, "the monthly limit must default to 0 (no limit)")
  assert.match(limit, /min: 0,/, "0 (no limit) must be allowed")
}

// Working notes before a look-up never reach the owner (bug seen on staging, 1 Dec 2026).
{
  const shown: string[] = []
  const gate = createStepTextGate((text) => shown.push(text))
  for (const piece of ["Need the current ", "booking config so it ", "isn't wiped."]) gate.push(piece)
  assert.equal(gate.end(false), "", "a short note before a look-up is dropped")
  assert.deepEqual(shown, [])
  for (const piece of ["You have ", "42 classes this week."]) gate.push(piece)
  assert.equal(gate.end(true), "You have 42 classes this week.", "the final step is the answer")
  assert.deepEqual(shown, ["You have 42 classes this week."])

  shown.length = 0
  const long = "Here is what I found. " + "x".repeat(WORKING_NOTE_MAX_CHARS)
  gate.push(long.slice(0, 50))
  assert.deepEqual(shown, [], "nothing shown while it could still be a note")
  gate.push(long.slice(50))
  gate.push(" More.")
  assert.equal(shown.join(""), long + " More.", "long writing streams live once it is past a note")
  assert.equal(gate.end(false), long + " More.", "real writing before a card is kept")

  shown.length = 0
  gate.push("Two things first:\n- one")
  assert.equal(gate.end(false), "Two things first:\n- one", "more than one line is real writing")
  gate.push("Checking that.")
  assert.equal(gate.end(false), "", "the gate starts fresh each step")
  const run = readFileSync(join(process.cwd(), "src/lib/assistant/run.ts"), "utf8")
  assert.ok(run.includes("createStepTextGate") && !/stream\.on\("text",[^)]*\)\s*=>\s*\{[^}]*emit/.test(run), "run.ts must send text through the gate")
}

console.log("Studio assistant logic passed")
