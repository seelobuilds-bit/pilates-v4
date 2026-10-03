import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

// Guards for the Marketing section's load speed (29 Sep 2026): the groups list reads the studio's
// clients once for every group, email opens are only read for "Email engagement" rules, and the pages
// never go back to downloading every client or every sent email just to show a few numbers.
// segments.ts uses the "@/" alias and the Prisma wrapper; resolve the alias and stub "@/lib/db".
const root = process.cwd()
const readSource = (file: string) => readFileSync(join(root, file), "utf8")
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require("node:module") as {
  _resolveFilename: (request: string, parent: unknown, isMain: boolean, options?: unknown) => string
}
const originalResolveFilename = Module._resolveFilename
Module._resolveFilename = function resolveFilename(request: string, parent: unknown, isMain: boolean, options?: unknown) {
  const resolvedRequest = request.startsWith("@/") ? join(root, "src", request.slice(2)) : request
  return originalResolveFilename.call(this, resolvedRequest, parent, isMain, options)
}

const DAY = 24 * 60 * 60 * 1000
const now = Date.now()
const ago = (days: number) => new Date(now - days * DAY)

const reads = { clients: 0, bookings: 0, opens: 0 }
const fixtureClients = [
  { id: "c_regular", firstName: "Rae", lastName: "Regular", email: "rae@example.test", phone: null, credits: 0, isActive: true, marketingEmailOptIn: true, marketingSmsOptIn: false, createdAt: ago(300), birthday: null },
  { id: "c_new", firstName: "Nia", lastName: "New", email: "nia@example.test", phone: "+353800000000", credits: 0, isActive: true, marketingEmailOptIn: true, marketingSmsOptIn: true, createdAt: ago(5), birthday: null },
  { id: "c_gone", firstName: "Gil", lastName: "Gone", email: "gil@example.test", phone: null, credits: 0, isActive: false, marketingEmailOptIn: false, marketingSmsOptIn: false, createdAt: ago(400), birthday: null },
]
const session = (days: number) => ({ startTime: ago(days), locationId: "loc_1", locationName: "Dublin", classTypeId: "ct_1", classTypeName: "Reformer" })
const fixtureBookingRows = [
  ...[3, 10, 20, 40, 60, 90].map((days) => ({ clientId: "c_regular", createdAt: ago(days + 1), ...session(days) })),
  { clientId: "c_gone", createdAt: ago(201), ...session(200) },
]
const fixtureOpens = [{ clientId: "c_regular", _max: { openedAt: ago(2) } }]

const dbStub = {
  client: {
    findMany: async (args: { select?: Record<string, unknown> }) => {
      reads.clients += 1
      assert.equal(args.select?.bookings, undefined, "bookings are read as one flat query, never nested under each client")
      assert.equal(args.select?.messages, undefined, "sent emails are never loaded per client")
      return fixtureClients
    },
  },
  studio: { findUnique: async () => null },
  segment: {
    findMany: async () => [
      { id: "seg_regulars", studioId: "studio_1", name: "Regulars", description: null, rules: JSON.stringify({ operator: "AND", conditions: [{ field: "total_bookings", operator: "gte", value: "5" }] }) },
      { id: "seg_new", studioId: "studio_1", name: "New", description: null, rules: JSON.stringify({ operator: "AND", conditions: [{ field: "signup_date", operator: "within_days", value: "30" }] }) },
      { id: "seg_lapsed", studioId: "studio_1", name: "Lapsed", description: null, rules: JSON.stringify({ operator: "AND", conditions: [{ field: "last_booking", operator: "not_within_days", value: "30" }] }) },
      { id: "seg_active", studioId: "studio_1", name: "Active", description: null, rules: JSON.stringify({ operator: "AND", conditions: [{ field: "status", operator: "eq", value: "active" }] }) },
    ],
  },
  message: {
    groupBy: async () => {
      reads.opens += 1
      return fixtureOpens
    },
  },
  $queryRaw: async (strings: TemplateStringsArray) => {
    if (strings.join("").includes('FROM "Booking" b')) {
      reads.bookings += 1
      return fixtureBookingRows
    }
    return []
  },
}
const dbModulePath = require.resolve(join(root, "src", "lib", "db"))
require.cache[dbModulePath] = { id: dbModulePath, filename: dbModulePath, loaded: true, exports: { db: dbStub } } as unknown as NodeJS.Module

/* eslint-disable @typescript-eslint/no-require-imports */
const { getSegmentSummaries, evaluateSegmentRulesForStudio, evaluateStoredSegments } =
  require("../../src/lib/segments") as typeof import("../../src/lib/segments")
/* eslint-enable @typescript-eslint/no-require-imports */

async function main() {
  // --- the groups list: every group counted from one read ------------------------------------------
  const summaries = await getSegmentSummaries("studio_1")
  assert.deepEqual(
    summaries.map((summary) => [summary.id, summary.clientCount]),
    [["seg_regulars", 1], ["seg_new", 1], ["seg_lapsed", 2], ["seg_active", 2]]
  )
  assert.equal(reads.clients, 1, "four groups, one read of the clients")
  assert.equal(reads.bookings, 1, "four groups, one read of the bookings")
  assert.equal(reads.opens, 0, "no group asks about email opens, so none are read")

  // --- each group still matches exactly the clients it matches on its own ------------------------
  for (const [id, expected] of [["seg_regulars", ["c_regular"]], ["seg_lapsed", ["c_new", "c_gone"]], ["seg_active", ["c_regular", "c_new"]]] as const) {
    const rules = (await dbStub.segment.findMany()).find((segment) => segment.id === id)!.rules
    assert.deepEqual((await evaluateSegmentRulesForStudio("studio_1", rules)).clients.map((client) => client.id).sort(), [...expected].sort(), id)
  }

  // --- a campaign aimed at several groups checks them all against one read --------------------------
  reads.clients = 0
  reads.bookings = 0
  const segments = await dbStub.segment.findMany()
  const together = await evaluateStoredSegments("studio_1", segments)
  assert.equal(together.length, 4)
  assert.equal(reads.clients, 1)
  assert.equal(reads.bookings, 1)
  await assert.rejects(
    () => evaluateStoredSegments("studio_1", [{ studioId: "studio_other", rules: "{}" }]),
    /another studio/,
    "groups of another studio are never checked with this studio's clients"
  )

  // --- a studio with no groups reads nothing ---------------------------------------------------------
  reads.clients = 0
  reads.bookings = 0
  assert.deepEqual(await evaluateStoredSegments("studio_1", []), [])
  assert.equal(reads.clients + reads.bookings, 0)

  // --- email opens: only for "Email engagement" rules, as one latest-open row per client -------------
  const opened = await evaluateSegmentRulesForStudio("studio_1", { operator: "AND", conditions: [{ field: "email_opened", operator: "opened_recent", value: "7" }] })
  assert.deepEqual(opened.clients.map((client) => client.id), ["c_regular"])
  assert.equal(reads.opens, 1)

  // --- wiring: the pages never download every client or every sent email for a few numbers ----------
  const marketingPage = readSource("src/app/(dashboard)/studio/marketing/page.tsx")
  assert.doesNotMatch(marketingPage, /fetch\(['"]\/api\/studio\/clients['"]/, "the Marketing page counts subscribers, never downloads every client")
  assert.match(marketingPage, /fetch\('\/api\/studio\/clients\/counts', \{ cache: "no-store" \}\)/, "subscriber numbers are counted fresh")
  assert.match(marketingPage, /fetch\('\/api\/studio\/segments', \{ cache: "no-store" \}\)/, "group counts are always fresh")
  assert.doesNotMatch(
    marketingPage.slice(marketingPage.indexOf("const fetchData = async"), marketingPage.indexOf("const fetchSegments = async")),
    /\/api\/studio\/segments/,
    "counting the groups never holds the page back"
  )
  const newCampaignPage = readSource("src/app/(dashboard)/studio/marketing/campaigns/new/page.tsx")
  assert.doesNotMatch(newCampaignPage, /fetch\("\/api\/studio\/clients"\)/, "a new campaign counts clients instead of downloading them")

  for (const file of ["src/app/api/studio/campaigns/[campaignId]/route.ts", "src/app/api/studio/automations/[automationId]/route.ts"]) {
    assert.doesNotMatch(readSource(file), /messages:\s*\{\s*take:/, `${file} no longer sends the last 100 emails the page never shows`)
  }
  for (const file of [
    "src/app/(dashboard)/studio/marketing/campaigns/[campaignId]/page.tsx",
    "src/app/(dashboard)/studio/marketing/automations/[automationId]/page.tsx",
    "src/app/(dashboard)/studio/marketing/campaigns/new/page.tsx",
    "src/app/(dashboard)/studio/marketing/automations/new/page.tsx",
  ]) {
    assert.match(readSource(file), /"\/api\/studio\/segments", \{ cache: "no-store" \}/, `${file} shows fresh group counts, never a saved copy`)
  }
  for (const file of [
    "src/app/(dashboard)/studio/marketing/campaigns/[campaignId]/page.tsx",
    "src/app/(dashboard)/studio/marketing/automations/[automationId]/page.tsx",
  ]) {
    const page = readSource(file)
    assert.match(page, /\/api\/studio\/(campaigns|automations)\/\$\{(campaignId|automationId)\}`, \{ cache: "no-store" \}\)/, `${file} shows fresh sent and opened numbers`)
    assert.doesNotMatch(page, /await Promise\.all\(\[\s*fetch\(`\/api\/studio\/(campaigns|automations)\/\$\{/, `${file} is not held back by its pickers`)
  }

  const sidebar = readSource("src/components/layout/sidebar.tsx")
  const marketingPrefetch = sidebar.slice(sidebar.indexOf('case "/studio/marketing":'), sidebar.indexOf('case "/studio/locations":'))
  assert.doesNotMatch(marketingPrefetch, /\/api\/studio\/segments/, "hovering Marketing never starts a second count of every group")

  const counts = readSource("src/app/api/studio/clients/counts/route.ts")
  assert.match(counts, /COUNT\(\*\) FILTER \(WHERE c\."email" <> ''\)/, "email subscribers = clients with an email address, as before")
  assert.match(counts, /c\."phone" IS NOT NULL AND c\."phone" <> ''/, "SMS subscribers = clients with a phone number, as before")
  assert.match(counts, /no-store/)

  const groupDetail = readSource("src/app/api/studio/segments/[segmentId]/route.ts")
  assert.match(groupDetail, /view"\) === "summary"/, "the group edit form can skip the member list")
  assert.match(readSource("src/components/studio/segment-form.tsx"), /\?view=summary`, \{ cache: "no-store" \}/)

  console.log("Marketing load speed logic passed")
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
