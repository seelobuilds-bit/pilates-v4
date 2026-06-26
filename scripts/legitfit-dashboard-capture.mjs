#!/usr/bin/env node
import { createInterface } from "node:readline/promises"
import { stdin as input, stdout as output } from "node:process"
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs"
import path from "node:path"
import { chromium } from "playwright"

const ROOT = process.cwd()
const IMPORT_ROOT = path.join(ROOT, "imports", "reformed")
const AUTH_ROOT = path.join(IMPORT_ROOT, ".legitfit-auth")
const DASHBOARD_ROOT = path.join(IMPORT_ROOT, "raw-dashboard")
const GRAPHQL_URL = "https://legitfit.com/api/v2/graphql"
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"])
const FALLBACK_TEMPLATE_DIRS = [
  "imports/reformed/raw-dashboard/2026-06-02T16-00-35-982Z/ni",
  "imports/reformed/raw-dashboard/2026-06-02T16-06-46-884Z/ni",
  "imports/reformed/raw-dashboard/2026-06-03T09-01-33-416Z/ie",
]

const PROFILE_OPERATIONS = {
  detail: "GetClientConnectionDetail",
  accessibilityNotes: "GetClientAccessibilityNotes",
  generalNotes: "GetClientGeneralNotes",
  goals: "GetClientGoalsForClientGoals",
  progress: "GetClientConnectionForProgressTrackerList",
  servicesMemberships: "GetPurchasedServicesList",
  servicesPackages: "GetPurchasedPackagesForConnectionsServices",
  timeline: "ClientConnectionTimeline",
}

function usage() {
  console.log(`Usage:
  node scripts/legitfit-dashboard-capture.mjs login --account ni --login-url https://legitfit.com/login
  node scripts/legitfit-dashboard-capture.mjs capture --account ni --urls imports/reformed/dashboard-capture-urls.ni-discovery.txt --allow-readonly-graphql
  node scripts/legitfit-dashboard-capture.mjs capture-full --account ni --template-dir imports/reformed/raw-dashboard/<id>/ni --max-client-pages 2 --timetable-start 2026-06-01 --timetable-end 2026-06-30 --max-timetable-windows 1
  node scripts/legitfit-dashboard-capture.mjs resume-profiles --account ni --template-dir imports/reformed/raw-dashboard/<id>/ni --source-full-dir imports/reformed/raw-dashboard/<id>/ni/full-capture --max-clients 500
  node scripts/legitfit-dashboard-capture.mjs capture-timetable --account ni --template-dir imports/reformed/raw-dashboard/<id>/ni --timetable-start 2024-07-01 --timetable-end 2026-12-31
`)
}

function arg(name, fallback = undefined) {
  const index = process.argv.indexOf(name)
  if (index === -1) return fallback
  return process.argv[index + 1] ?? fallback
}

function flag(name) {
  return process.argv.includes(name)
}

function requireArg(name) {
  const value = arg(name)
  if (!value) throw new Error(`Missing required ${name}`)
  return value
}

function timestamp() {
  return new Date().toISOString().replace(/[:.]/g, "-")
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function ensureDir(dir) {
  mkdirSync(dir, { recursive: true })
}

function storageStatePath(account) {
  return path.join(AUTH_ROOT, `${account}.storage-state.json`)
}

function relativePath(filePath) {
  return path.relative(ROOT, filePath)
}

function jsonLine(filePath, value) {
  appendFileSync(filePath, `${JSON.stringify(value)}\n`)
}

function readJsonl(filePath) {
  if (!existsSync(filePath)) return []
  return readFileSync(filePath, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line))
}

function readUrls(filePath) {
  return readFileSync(filePath, "utf8")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"))
}

function dateInput(date, endOfDay = false) {
  const suffix = endOfDay ? "23:59:59" : "00:00:00"
  return new Date(`${date}T${suffix}`).toString()
}

function addDays(date, days) {
  const next = new Date(date)
  next.setDate(next.getDate() + days)
  return next
}

function isoStart(date) {
  const value = new Date(`${date}T00:00:00.000Z`)
  return value.toISOString()
}

function isoEnd(date) {
  const value = new Date(`${date}T23:59:59.999Z`)
  return value.toISOString()
}

function templateFiles(templateDir) {
  const files = []
  const add = (dir) => {
    const filePath = path.join(ROOT, dir, "allowed-graphql-requests.jsonl")
    if (existsSync(filePath)) files.push(filePath)
  }
  add(relativePath(path.resolve(ROOT, templateDir)))
  for (const dir of FALLBACK_TEMPLATE_DIRS) add(dir)
  return [...new Set(files)]
}

function loadTemplates(templateDir) {
  const templates = new Map()
  for (const filePath of templateFiles(templateDir)) {
    for (const line of readJsonl(filePath)) {
      const graphql = line.graphql
      if (!graphql?.operationName || !graphql?.query) continue
      if (templates.has(graphql.operationName)) continue
      templates.set(graphql.operationName, {
        operationName: graphql.operationName,
        query: graphql.query,
        variables: graphql.variables || {},
        sourceFile: filePath,
      })
    }
  }
  return templates
}

function requireTemplate(templates, operationName) {
  const template = templates.get(operationName)
  if (!template) throw new Error(`Missing read-only GraphQL query template for ${operationName}`)
  return template
}

async function openContext(account, headed = false) {
  ensureDir(AUTH_ROOT)
  const statePath = storageStatePath(account)
  const browser = await chromium.launch({ headless: !headed })
  const context = await browser.newContext({
    storageState: existsSync(statePath) ? statePath : undefined,
  })
  return { browser, context, statePath }
}

function isReadOnlyGraphql(postData) {
  try {
    const parsed = JSON.parse(postData || "{}")
    const operations = Array.isArray(parsed) ? parsed : [parsed]
    return operations.every((operation) => {
      const query = String(operation?.query || "").trim()
      return query.startsWith("query ") || query.startsWith("fragment ")
    })
  } catch {
    return false
  }
}

function requestGraphqlSummary(request) {
  const postData = request.postData()
  try {
    const parsed = JSON.parse(postData || "{}")
    const operation = Array.isArray(parsed) ? parsed[0] : parsed
    const query = String(operation?.query || "")
    const type = query.trim().split(/\s+/)[0] || ""
    return {
      endpoint: true,
      operationType: type,
      operationName: operation?.operationName || null,
      queryPreview: query.slice(0, 300),
      variableKeys: Object.keys(operation?.variables || {}),
      query,
      variables: operation?.variables || {},
      raw: null,
    }
  } catch {
    return { endpoint: true, operationType: "unknown", operationName: null, raw: postData }
  }
}

async function installReadOnlyRoutes(page, outputDir, allowReadonlyGraphql) {
  const blockedPath = path.join(outputDir, "blocked-requests.jsonl")
  const allowedGraphqlPath = path.join(outputDir, "allowed-graphql-requests.jsonl")

  await page.route("**/*", async (route) => {
    const request = route.request()
    const method = request.method()
    const isGraphql = request.url().includes("/api/v2/graphql")
    if (SAFE_METHODS.has(method)) return route.continue()
    if (method === "POST" && isGraphql && allowReadonlyGraphql && isReadOnlyGraphql(request.postData())) {
      jsonLine(allowedGraphqlPath, {
        method,
        url: request.url(),
        resourceType: request.resourceType(),
        capturedAt: new Date().toISOString(),
        graphql: requestGraphqlSummary(request),
      })
      return route.continue()
    }
    jsonLine(blockedPath, {
      method,
      url: request.url(),
      resourceType: request.resourceType(),
      capturedAt: new Date().toISOString(),
      reason: "non-read request blocked",
    })
    return route.abort("blockedbyclient")
  })
}

async function capturePageTables(page) {
  return page.evaluate(() => {
    return [...document.querySelectorAll("table")].map((table) => ({
      headers: [...table.querySelectorAll("th")].map((cell) => cell.textContent?.trim() || ""),
      rows: [...table.querySelectorAll("tr")].map((row) =>
        [...row.querySelectorAll("td")].map((cell) => cell.textContent?.trim() || ""),
      ),
    }))
  })
}

async function captureControls(page) {
  return page.evaluate(() => {
    const elements = [...document.querySelectorAll("button, a, input, select, textarea")]
    return elements.map((element) => {
      const text = element.textContent?.trim() || element.getAttribute("aria-label") || element.getAttribute("placeholder") || ""
      const href = element.getAttribute("href") || ""
      const type = element.getAttribute("type") || element.tagName.toLowerCase()
      const dangerous = /charge|refund|cancel|delete|remove|send|message|email|check.?in|book|create|add|save|submit/i.test(
        `${text} ${href} ${type}`,
      )
      return { tag: element.tagName.toLowerCase(), text, href, type, dangerous }
    })
  })
}

async function runLogin() {
  const account = requireArg("--account")
  const loginUrl = requireArg("--login-url")
  const { browser, context, statePath } = await openContext(account, true)
  const page = await context.newPage()
  await page.goto(loginUrl, { waitUntil: "domcontentloaded" })
  console.log(`Opened ${loginUrl}`)
  console.log("Complete the LegitFit login in the browser, then come back here and press Enter.")
  const rl = createInterface({ input, output })
  await rl.question("")
  rl.close()
  await context.storageState({ path: statePath })
  await browser.close()
  console.log(`Saved login state to ${relativePath(statePath)}`)
}

async function runCapture() {
  const account = requireArg("--account")
  const urlsFile = requireArg("--urls")
  const allowReadonlyGraphql = flag("--allow-readonly-graphql")
  const urls = readUrls(path.resolve(ROOT, urlsFile))
  const outputDir = path.join(DASHBOARD_ROOT, timestamp(), account)
  ensureDir(outputDir)

  const { browser, context } = await openContext(account, false)
  const page = await context.newPage()
  await installReadOnlyRoutes(page, outputDir, allowReadonlyGraphql)

  const jsonResponsesPath = path.join(outputDir, "network-json-responses.jsonl")
  page.on("response", async (response) => {
    const contentType = response.headers()["content-type"] || ""
    if (!contentType.includes("json")) return
    try {
      jsonLine(jsonResponsesPath, {
        url: response.url(),
        status: response.status(),
        ok: response.ok(),
        capturedAt: new Date().toISOString(),
        body: await response.json(),
      })
    } catch {
      // Ignore streamed/opaque responses.
    }
  })

  const pages = []
  for (const [index, url] of urls.entries()) {
    console.log(`Opening read-only URL ${index + 1}/${urls.length}: ${url}`)
    const pageSummary = { index, url, status: "ok", error: null, capturedAt: new Date().toISOString() }
    try {
      await page.goto(url, { waitUntil: "networkidle", timeout: 45000 })
      await page.waitForTimeout(1000)
      pageSummary.title = await page.title()
      const tables = await capturePageTables(page)
      const controls = await captureControls(page)
      writeFileSync(path.join(outputDir, `page-${String(index + 1).padStart(3, "0")}-tables.json`), JSON.stringify(tables, null, 2))
      writeFileSync(path.join(outputDir, `page-${String(index + 1).padStart(3, "0")}-controls.json`), JSON.stringify(controls, null, 2))
      pageSummary.tableCount = tables.length
      pageSummary.tableRowCount = tables.reduce((sum, table) => sum + table.rows.length, 0)
      pageSummary.controlCount = controls.length
      pageSummary.dangerousControlCount = controls.filter((control) => control.dangerous).length
    } catch (error) {
      pageSummary.status = "error"
      pageSummary.error = error instanceof Error ? error.message : String(error)
    }
    pages.push(pageSummary)
  }

  const blockedRequests = readJsonl(path.join(outputDir, "blocked-requests.jsonl")).length
  const allowedGraphqlRequests = readJsonl(path.join(outputDir, "allowed-graphql-requests.jsonl")).length
  const jsonResponses = readJsonl(jsonResponsesPath).length
  writeFileSync(
    path.join(outputDir, "capture-manifest.json"),
    JSON.stringify(
      {
        account,
        capturedAt: new Date().toISOString(),
        mode: "read-only",
        urlCount: urls.length,
        safeMethods: [...SAFE_METHODS],
        nonReadMethodsBlocked: true,
        readonlyGraphqlAllowed: allowReadonlyGraphql,
        clickActionsPerformed: false,
        formSubmissionsPerformed: false,
        outputDir: relativePath(outputDir),
        pages,
        totals: { blockedRequests, allowedGraphqlRequests, jsonResponses },
      },
      null,
      2,
    ),
  )
  await browser.close()
  console.log(`Capture written to ${relativePath(outputDir)}`)
  console.log("Review capture-manifest.json and blocked-requests.jsonl before expanding URLs.")
}

async function graphql(context, templates, operationName, variables) {
  const template = requireTemplate(templates, operationName)
  const response = await context.request.post(GRAPHQL_URL, {
    data: {
      operationName,
      query: template.query,
      variables,
    },
  })
  let body = null
  try {
    body = await response.json()
  } catch {
    body = { parseError: await response.text() }
  }
  return { status: response.status(), ok: response.ok(), operationName, body }
}

function clientItemsFromListResponse(body) {
  return body?.data?.getUser?.clientConnections?.items || []
}

function clientCountFromListResponse(body) {
  return body?.data?.getUser?.clientConnections?.count || 0
}

async function captureClientPages(context, templates, outputDir, maxPages) {
  const listPath = path.join(outputDir, "clients-list-pages.jsonl")
  const allClients = []
  let totalCount = 0
  let page = 0
  while (true) {
    if (maxPages && page >= maxPages) break
    const variables = { searchQuery: "", limit: 20, page, filter: "ALL_CLIENTS", sortType: "firstName" }
    const response = await graphql(context, templates, "GetClientConnectionsForList", variables)
    const items = clientItemsFromListResponse(response.body)
    totalCount = clientCountFromListResponse(response.body)
    allClients.push(...items)
    jsonLine(listPath, {
      page,
      variables,
      itemCount: items.length,
      status: response.status,
      ok: response.ok,
      body: response.body,
      capturedAt: new Date().toISOString(),
    })
    page += 1
    if (!items.length || allClients.length >= totalCount) break
  }
  writeFileSync(
    path.join(outputDir, "clients-index.json"),
    JSON.stringify({ account: arg("--account"), clientCount: totalCount, clients: allClients }, null, 2),
  )
  return { clients: allClients, pages: page, totalCount }
}

async function captureProfile(context, templates, clientId) {
  const now = new Date().toISOString()
  return {
    clientId,
    detail: await graphql(context, templates, PROFILE_OPERATIONS.detail, { connectionId: clientId }),
    accessibilityNotes: await graphql(context, templates, PROFILE_OPERATIONS.accessibilityNotes, { connectionId: clientId }),
    generalNotes: await graphql(context, templates, PROFILE_OPERATIONS.generalNotes, { clientId, type: "NOTE" }),
    goals: await graphql(context, templates, PROFILE_OPERATIONS.goals, { clientId }),
    progress: await graphql(context, templates, PROFILE_OPERATIONS.progress, { connectionId: clientId }),
    servicesMemberships: await graphql(context, templates, PROFILE_OPERATIONS.servicesMemberships, {
      serviceType: "MEMBERSHIP",
      sortField: "startDate",
      sortDirection: "desc",
      skip: 0,
      limit: 100,
      clientId,
    }),
    servicesPackages: await graphql(context, templates, PROFILE_OPERATIONS.servicesPackages, {
      sortField: "startDate",
      sortDirection: "desc",
      skip: 0,
      limit: 100,
      clientId,
    }),
    timeline: await graphql(context, templates, PROFILE_OPERATIONS.timeline, {
      connectionId: clientId,
      cursorDate: now,
      limit: 100,
      direction: "PAST",
      filter: "ALL",
    }),
    capturedAt: new Date().toISOString(),
  }
}

function profileOk(profile) {
  return Object.entries(PROFILE_OPERATIONS).every(([key]) => profile[key]?.ok)
}

function readOkProfileIds(filePath) {
  return readJsonl(filePath)
    .filter((profile) => profileOk(profile))
    .map((profile) => profile.clientId)
}

function timestampFromSourceFullDir(sourceFullDir) {
  const parts = path.normalize(sourceFullDir).split(path.sep)
  const index = parts.indexOf("raw-dashboard")
  return index >= 0 ? parts[index + 1] || "" : ""
}

function readExistingOkProfileIds(account, sourceFullDir) {
  const capturedIds = new Set(readOkProfileIds(path.resolve(ROOT, sourceFullDir, "client-profiles.jsonl")))
  if (!existsSync(DASHBOARD_ROOT)) return capturedIds

  const sourceTimestamp = timestampFromSourceFullDir(sourceFullDir)
  for (const timestampDir of readdirSyncSafe(DASHBOARD_ROOT)) {
    if (sourceTimestamp && timestampDir < sourceTimestamp) continue
    const profileFile = path.join(DASHBOARD_ROOT, timestampDir, account, "profile-resume", "client-profiles.jsonl")
    for (const clientId of readOkProfileIds(profileFile)) capturedIds.add(clientId)
  }

  return capturedIds
}

function readdirSyncSafe(dir) {
  try {
    return existsSync(dir) ? readdirSync(dir) : []
  } catch {
    return []
  }
}

async function captureProfiles(context, templates, clients, outputDir, delayMs, progressLabel = "Captured full client profile data") {
  const profilesPath = path.join(outputDir, "client-profiles.jsonl")
  let ok = 0
  for (const [index, client] of clients.entries()) {
    const profile = await captureProfile(context, templates, client._id)
    if (profileOk(profile)) ok += 1
    jsonLine(profilesPath, profile)
    if ((index + 1) % 10 === 0 || index + 1 === clients.length) {
      console.log(`${progressLabel} for ${index + 1}/${clients.length} clients...`)
    }
    if (delayMs) await sleep(delayMs)
  }
  return ok
}

async function captureTopLevel(context, templates, outputDir, startDate, endDate) {
  const productsPath = path.join(outputDir, "products.jsonl")
  const staffPath = path.join(outputDir, "staff.jsonl")
  const reportsPath = path.join(outputDir, "reports.jsonl")
  const start = isoStart(startDate)
  const end = isoEnd(endDate)
  const topLevel = [
    ["staff-page", "GetStaffForStaffPage", { searchQuery: "", limit: 100, page: 0 }, staffPath],
    ["staff-statistics", "GetStaffStatistics", { startDate: start, endDate: end }, staffPath],
    ["staff-payroll", "GetStaffPayroll", { start, end }, staffPath],
    ["memberships-dashboard", "GetMembershipsForProfessionalMembershipsDashboard", { membershipsInput: { statuses: ["ACTIVE"], skip: 0, limit: 100, searchQuery: "" } }, productsPath],
    ["packages-dashboard", "GetPackagesForProfessionalPackagesDashboard", { packagesInput: { statuses: ["ACTIVE"], skip: 0, limit: 100, searchQuery: "" } }, productsPath],
    ["failed-payments", "GetDataForFailedPaymentsList", { start, end }, reportsPath],
    ["gross-volume", "GetDataForGrossVolumeGraph", { start, end, interval: "DAY", compareToStart: start, compareToEnd: end }, reportsPath],
    ["net-volume", "GetDataForNetVolumeGraph", { start, end, interval: "DAY", compareToStart: start, compareToEnd: end }, reportsPath],
    ["mrr", "GetDataForMRRGraph", { start, end, interval: "DAY", compareToStart: start, compareToEnd: end }, reportsPath],
    ["stats-bar", "GetDataForStatisticsBar", { start, end }, reportsPath],
  ]
  const summaries = []
  for (const [label, operationName, variables, filePath] of topLevel) {
    if (!templates.has(operationName)) continue
    const response = await graphql(context, templates, operationName, variables)
    jsonLine(filePath, { label, variables, response, capturedAt: new Date().toISOString() })
    summaries.push({ label, status: response.status, ok: response.ok })
  }
  return summaries
}

async function captureTimetableWindows(context, templates, outputDir, startDate, endDate, windowDays, maxWindows, delayMs) {
  const windowsPath = path.join(outputDir, "timetable-windows.jsonl")
  let start = new Date(`${startDate}T00:00:00`)
  const final = new Date(`${endDate}T23:59:59`)
  let index = 0
  let eventCount = 0
  let okCount = 0
  let failedCount = 0
  while (start <= final) {
    if (maxWindows && index >= maxWindows) break
    const end = addDays(start, windowDays - 1)
    if (end > final) end.setTime(final.getTime())
    const variables = {
      start: start.toString(),
      end: end.toString(),
      filters: { professionalIds: [], eventCategory: [], colors: [], status: [], price: [], instructors: [] },
    }
    const appendicesVariables = {
      start: start.toString(),
      end: end.toString(),
      filters: { membershipIds: [], packageIds: [] },
    }
    const events = await graphql(context, templates, "GetEventsForTimetable", variables)
    const appendices = templates.has("ProDayAppendices")
      ? await graphql(context, templates, "ProDayAppendices", appendicesVariables)
      : null
    const eventsList = events.body?.data?.events || []
    eventCount += eventsList.length
    if (events.ok) okCount += 1
    else failedCount += 1
    jsonLine(windowsPath, {
      index,
      start: start.toISOString().slice(0, 10),
      end: end.toISOString().slice(0, 10),
      variables,
      appendicesVariables,
      eventCount: eventsList.length,
      ok: events.ok,
      events,
      appendices,
      capturedAt: new Date().toISOString(),
    })
    console.log(`Captured timetable window ${index + 1}${maxWindows ? `/${maxWindows}` : ""}: ${eventsList.length} events`)
    index += 1
    start = addDays(end, 1)
    if (delayMs) await sleep(delayMs)
  }
  return { windows: index, okCount, failedCount, eventCount }
}

async function runCaptureFull() {
  const account = requireArg("--account")
  const templateDir = requireArg("--template-dir")
  const maxClientPages = Number(arg("--max-client-pages", "0"))
  const timetableStart = requireArg("--timetable-start")
  const timetableEnd = requireArg("--timetable-end")
  const maxTimetableWindows = Number(arg("--max-timetable-windows", "0"))
  const delayMs = Number(arg("--delay-ms", "0"))
  const outputDir = path.join(DASHBOARD_ROOT, timestamp(), account, "full-capture")
  ensureDir(outputDir)
  const templates = loadTemplates(templateDir)
  const { browser, context } = await openContext(account, false)

  const topLevelSummaries = await captureTopLevel(context, templates, outputDir, timetableStart, timetableEnd)
  const { clients, pages, totalCount } = await captureClientPages(context, templates, outputDir, maxClientPages)
  const profilesOk = await captureProfiles(context, templates, clients, outputDir, delayMs)
  const timetable = await captureTimetableWindows(
    context,
    templates,
    outputDir,
    timetableStart,
    timetableEnd,
    10,
    maxTimetableWindows,
    delayMs,
  )
  writeFileSync(
    path.join(outputDir, "capture-manifest.json"),
    JSON.stringify(
      {
        account,
        capturedAt: new Date().toISOString(),
        mode: "full-capture",
        templateDir,
        outputDir: relativePath(outputDir),
        clickActionsPerformed: false,
        formSubmissionsPerformed: false,
        nonReadMethodsBlocked: true,
        readonlyGraphqlAllowed: true,
        clientPagesCaptured: pages,
        clientsCaptured: clients.length,
        totalClientCount: totalCount,
        clientProfilesCaptured: clients.length,
        clientProfilesFullyOk: profilesOk,
        timetableStart,
        timetableEnd,
        timetableWindowsCaptured: timetable.windows,
        timetableEventCount: timetable.eventCount,
        topLevelSummaries,
      },
      null,
      2,
    ),
  )
  await browser.close()
  console.log(`Full capture written to ${relativePath(outputDir)}`)
  console.log(`Clients captured: ${clients.length}`)
  console.log(`Client profiles captured: ${clients.length}`)
  console.log(`Timetable windows captured: ${timetable.windows}`)
  console.log(`Timetable events captured: ${timetable.eventCount}`)
}

async function runResumeProfiles() {
  const account = requireArg("--account")
  const templateDir = requireArg("--template-dir")
  const sourceFullDir = requireArg("--source-full-dir")
  const maxClients = Number(arg("--max-clients", "0"))
  const delayMs = Number(arg("--delay-ms", "0"))
  const retryDelayMs = Number(arg("--retry-delay-ms", "0"))
  const sourceIndex = JSON.parse(readFileSync(path.resolve(ROOT, sourceFullDir, "clients-index.json"), "utf8"))
  const capturedIds = readExistingOkProfileIds(account, sourceFullDir)
  const remaining = (sourceIndex.clients || []).filter((client) => !capturedIds.has(client._id)).slice(0, maxClients || undefined)
  const outputDir = path.join(DASHBOARD_ROOT, timestamp(), account, "profile-resume")
  ensureDir(outputDir)
  const templates = loadTemplates(templateDir)
  const { browser, context } = await openContext(account, false)
  const profilesPath = path.join(outputDir, "client-profiles.jsonl")
  let fullyOk = 0
  for (const [index, client] of remaining.entries()) {
    let profile = await captureProfile(context, templates, client._id)
    if (!profileOk(profile) && retryDelayMs) {
      await sleep(retryDelayMs)
      profile = await captureProfile(context, templates, client._id)
    }
    if (profileOk(profile)) fullyOk += 1
    jsonLine(profilesPath, profile)
    if ((index + 1) % 10 === 0 || index + 1 === remaining.length) {
      console.log(`Resumed profile data for ${index + 1}/${remaining.length} clients...`)
    }
    if (delayMs) await sleep(delayMs)
  }
  writeFileSync(
    path.join(outputDir, "capture-manifest.json"),
    JSON.stringify(
      {
        account,
        capturedAt: new Date().toISOString(),
        mode: "profile-resume",
        sourceFullDir,
        templateDir,
        outputDir: relativePath(outputDir),
        clickActionsPerformed: false,
        formSubmissionsPerformed: false,
        nonReadMethodsBlocked: true,
        readonlyGraphqlAllowed: true,
        profilesAttempted: remaining.length,
        profilesFullyOk: fullyOk,
        delayMs,
        retryDelayMs,
      },
      null,
      2,
    ),
  )
  await browser.close()
  console.log(`Profile resume written to ${relativePath(outputDir)}`)
  console.log(`Profiles attempted: ${remaining.length}`)
  console.log(`Profiles fully OK: ${fullyOk}`)
}

async function runCaptureTimetable() {
  const account = requireArg("--account")
  const templateDir = requireArg("--template-dir")
  const timetableStart = requireArg("--timetable-start")
  const timetableEnd = requireArg("--timetable-end")
  const windowDays = Number(arg("--window-days", "10"))
  const delayMs = Number(arg("--delay-ms", "0"))
  const outputDir = path.join(DASHBOARD_ROOT, timestamp(), account, "timetable-capture")
  ensureDir(outputDir)
  const templates = loadTemplates(templateDir)
  const { browser, context } = await openContext(account, false)
  const timetable = await captureTimetableWindows(context, templates, outputDir, timetableStart, timetableEnd, windowDays, 0, delayMs)
  writeFileSync(
    path.join(outputDir, "capture-manifest.json"),
    JSON.stringify(
      {
        account,
        capturedAt: new Date().toISOString(),
        mode: "timetable-only",
        templateDir,
        outputDir: relativePath(outputDir),
        clickActionsPerformed: false,
        formSubmissionsPerformed: false,
        nonReadMethodsBlocked: true,
        readonlyGraphqlAllowed: true,
        timetableStart,
        timetableEnd,
        timetableWindowsCaptured: timetable.windows,
        timetableWindowsOk: timetable.okCount,
        timetableWindowsFailed: timetable.failedCount,
        timetableEventCount: timetable.eventCount,
        delayMs,
      },
      null,
      2,
    ),
  )
  await browser.close()
  console.log(`Timetable capture written to ${relativePath(outputDir)}`)
  console.log(`Timetable windows captured: ${timetable.windows}`)
  console.log(`Timetable windows OK: ${timetable.okCount}`)
  console.log(`Timetable windows failed: ${timetable.failedCount}`)
  console.log(`Timetable events captured: ${timetable.eventCount}`)
}

async function main() {
  const command = process.argv[2]
  if (!command || command === "--help" || command === "-h") return usage()
  if (command === "login") return runLogin()
  if (command === "capture") return runCapture()
  if (command === "capture-full") return runCaptureFull()
  if (command === "resume-profiles") return runResumeProfiles()
  if (command === "capture-timetable") return runCaptureTimetable()
  throw new Error(`Unknown command: ${command}`)
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
