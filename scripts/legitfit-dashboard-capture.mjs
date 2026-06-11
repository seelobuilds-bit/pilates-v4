#!/usr/bin/env node

import { chromium } from "playwright";
import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const DANGEROUS_BUTTON_PATTERN = /\b(charge|refund|cancel|delete|remove|check\s*in|mark\s*attended|send|invite|approve|book|edit|save|submit|message|email|sms|pause|resume|transfer|void|retry|pay)\b/i;
const DEFAULT_OUTPUT_ROOT = "imports/reformed/raw-dashboard";
const DEFAULT_AUTH_ROOT = "imports/reformed/.legitfit-auth";

function parseArgs(argv) {
  const args = {};

  for (let index = 2; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg.startsWith("--")) {
      const [rawKey, rawValue] = arg.slice(2).split("=", 2);
      const key = rawKey.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
      if (rawValue !== undefined) {
        args[key] = rawValue;
      } else if (argv[index + 1] && !argv[index + 1].startsWith("--")) {
        args[key] = argv[index + 1];
        index += 1;
      } else {
        args[key] = true;
      }
    }
  }

  return args;
}

function printUsage() {
  console.log(`
LegitFit dashboard capture

Read-only migration helper. It never clicks buttons in capture mode and blocks non-read HTTP methods.

Login mode:
  node scripts/legitfit-dashboard-capture.mjs login --account ie --login-url "https://..."

Capture mode:
  node scripts/legitfit-dashboard-capture.mjs capture --account ie --urls imports/reformed/dashboard-capture-urls.ie.txt
  node scripts/legitfit-dashboard-capture.mjs capture --account ie --urls imports/reformed/dashboard-capture-urls.ie.txt --allow-readonly-graphql

Client capture mode:
  node scripts/legitfit-dashboard-capture.mjs capture-clients --account ni --template-dir imports/reformed/raw-dashboard/<timestamp>/ni --max-pages 2
  node scripts/legitfit-dashboard-capture.mjs capture-clients --account ni --template-dir imports/reformed/raw-dashboard/<timestamp>/ni --all

Full discovery capture mode:
  node scripts/legitfit-dashboard-capture.mjs capture-full --account ni --template-dir imports/reformed/raw-dashboard/<timestamp>/ni --max-client-pages 2 --max-timetable-windows 1
  node scripts/legitfit-dashboard-capture.mjs capture-full --account ni --template-dir imports/reformed/raw-dashboard/<timestamp>/ni --all-clients --timetable-start 2024-07-01 --timetable-end 2026-12-31

Timetable-only capture mode:
  node scripts/legitfit-dashboard-capture.mjs capture-timetable --account ie --template-dir imports/reformed/raw-dashboard/<timestamp>/ie --timetable-start 2026-02-01 --timetable-end 2026-12-31

Resume profile capture mode:
  node scripts/legitfit-dashboard-capture.mjs resume-profiles --account ni --template-dir imports/reformed/raw-dashboard/<timestamp>/ni --source-full-dir imports/reformed/raw-dashboard/<timestamp>/ni/full-capture --max-clients 20

Options:
  --account      Required account key, e.g. ie, ni, main
  --login-url    Required for login mode
  --urls         Required for capture mode. Text file of one dashboard URL per line
  --template-dir Required for capture-clients. A prior capture folder with allowed-graphql-requests.jsonl
  --source-full-dir
                 Existing full-capture directory for resume-profiles
  --out          Output root. Defaults to ${DEFAULT_OUTPUT_ROOT}
  --auth-dir     Auth state directory. Defaults to ${DEFAULT_AUTH_ROOT}
  --allow-readonly-graphql
                 Allows POST /api/v2/graphql only when the payload is a GraphQL query.
                 GraphQL mutations remain blocked.
  --all          Capture all client pages in capture-clients mode
  --all-clients  Capture all client pages in capture-full mode
  --max-pages    Limit client list pages in capture-clients mode
  --max-client-pages
                 Limit client list pages in capture-full mode
  --max-timetable-windows
                 Limit timetable windows in capture-full/capture-timetable mode
  --timetable-start
                 Timetable start date YYYY-MM-DD. Defaults to today
  --timetable-end
                 Timetable end date YYYY-MM-DD. Defaults to start + 10 days
  --window-days  Timetable window size. Defaults to 10
  --limit        Page size in capture-clients mode. Defaults to 20
  --delay-ms     Delay between GraphQL requests. Defaults to 500
  --retry-delay-ms
                 Delay before retrying failed GraphQL reads. Defaults to 5000
  --max-clients  Limit clients in resume-profiles mode
  --headed       Keep browser visible. Defaults to true
  --timeout-ms   Navigation timeout. Defaults to 60000
`);
}

function requireArg(args, name) {
  const value = args[name];
  if (!value || value === true) {
    throw new Error(`Missing required --${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`);
  }
  return String(value);
}

function safeAccountKey(value) {
  const key = String(value).trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{0,40}$/.test(key)) {
    throw new Error("Account key must be lowercase letters/numbers with optional hyphen/underscore.");
  }
  return key;
}

async function ensureDir(dir) {
  await fs.mkdir(dir, { recursive: true });
}

async function readUrls(filePath) {
  const text = await fs.readFile(filePath, "utf8");
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
}

async function writeJson(filePath, data) {
  await ensureDir(path.dirname(filePath));
  await fs.writeFile(filePath, `${JSON.stringify(data, null, 2)}\n`);
}

async function writeJsonl(filePath, rows) {
  await ensureDir(path.dirname(filePath));
  const body = rows.map((row) => JSON.stringify(row)).join("\n");
  await fs.writeFile(filePath, body ? `${body}\n` : "");
}

async function appendJsonl(filePath, row) {
  await ensureDir(path.dirname(filePath));
  await fs.appendFile(filePath, `${JSON.stringify(row)}\n`);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function readJsonl(filePath) {
  const text = await fs.readFile(filePath, "utf8");
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

async function loadGraphqlTemplates(templateDir, account) {
  const templateFiles = [path.join(templateDir, "allowed-graphql-requests.jsonl")];
  const accountDir = path.dirname(templateDir);
  const rawRoot = path.dirname(accountDir);

  try {
    const timestampDirs = await fs.readdir(rawRoot, { withFileTypes: true });
    for (const entry of timestampDirs) {
      if (!entry.isDirectory()) continue;
      const candidate = path.join(rawRoot, entry.name, account, "allowed-graphql-requests.jsonl");
      if (!templateFiles.includes(candidate)) templateFiles.push(candidate);
    }
  } catch {
    // The explicit template directory is enough for simple runs.
  }

  const rows = [];
  const seen = new Set();
  for (const file of templateFiles) {
    try {
      const fileRows = await readJsonl(file);
      for (const row of fileRows) {
        const name = row.graphql?.operationName;
        const query = row.graphql?.query;
        if (!name || !query) continue;
        const key = `${name}\n${query}`;
        if (seen.has(key)) continue;
        seen.add(key);
        rows.push(row);
      }
    } catch {
      // Missing older template files are expected.
    }
  }

  return rows;
}

async function runLogin(args) {
  const account = safeAccountKey(requireArg(args, "account"));
  const loginUrl = requireArg(args, "loginUrl");
  const authDir = String(args.authDir || DEFAULT_AUTH_ROOT);
  const authPath = path.join(authDir, `${account}.storage-state.json`);

  await ensureDir(authDir);

  const browser = await chromium.launch({ headless: false });
  const context = await browser.newContext();
  const page = await context.newPage();

  console.log(`Opening LegitFit login for account "${account}".`);
  console.log("Log in manually. Complete 2FA if needed. Do not run capture until the dashboard is fully loaded.");
  await page.goto(loginUrl, { waitUntil: "domcontentloaded", timeout: Number(args.timeoutMs || 60000) });

  const rl = readline.createInterface({ input, output });
  await rl.question("\nPress Enter here after you are logged in and can see the LegitFit dashboard...");
  rl.close();

  await context.storageState({ path: authPath });
  await browser.close();

  console.log(`Saved auth state to ${authPath}`);
  console.log("This file is under /imports and should remain uncommitted.");
}

async function extractTables(page) {
  return page.evaluate(() => {
    return Array.from(document.querySelectorAll("table")).map((table, tableIndex) => {
      const headers = Array.from(table.querySelectorAll("thead th")).map((cell) => cell.textContent?.trim() || "");
      const rows = Array.from(table.querySelectorAll("tbody tr")).map((row) =>
        Array.from(row.querySelectorAll("td, th")).map((cell) => cell.textContent?.trim() || "")
      );

      return {
        tableIndex,
        headers,
        rowCount: rows.length,
        rows,
      };
    });
  });
}

async function extractControls(page) {
  return page.evaluate((dangerousPatternSource) => {
    const dangerousPattern = new RegExp(dangerousPatternSource, "i");
    const controls = Array.from(document.querySelectorAll("button, a, input[type='button'], input[type='submit']"));

    return controls.map((control, index) => {
      const tag = control.tagName.toLowerCase();
      const text = (control.textContent || control.getAttribute("aria-label") || control.getAttribute("value") || "").trim();
      const href = tag === "a" ? control.getAttribute("href") : null;
      const type = control.getAttribute("type");
      const dangerous = dangerousPattern.test(text || "") || dangerousPattern.test(href || "");

      return {
        index,
        tag,
        type,
        text,
        href,
        dangerous,
      };
    });
  }, DANGEROUS_BUTTON_PATTERN.source);
}

function getGraphqlInfo(request) {
  const url = request.url();
  if (!url.includes("/api/v2/graphql")) return null;

  const postData = request.postData();
  if (!postData) {
    return {
      endpoint: true,
      operationType: "unknown",
      operationName: null,
      queryPreview: "",
    };
  }

  try {
    const parsed = JSON.parse(postData);
    const query = typeof parsed.query === "string" ? parsed.query.trim() : "";
    const operationType = query.match(/^(query|mutation|subscription)\b/i)?.[1]?.toLowerCase() || "unknown";
    const operationName =
      typeof parsed.operationName === "string" && parsed.operationName.trim()
        ? parsed.operationName.trim()
        : query.match(/^(?:query|mutation|subscription)\s+([A-Za-z0-9_]+)/i)?.[1] || null;

    return {
      endpoint: true,
      operationType,
      operationName,
      queryPreview: query.slice(0, 300),
      variableKeys: parsed.variables && typeof parsed.variables === "object" ? Object.keys(parsed.variables) : [],
    };
  } catch (error) {
    return {
      endpoint: true,
      operationType: "unknown",
      operationName: null,
      parseError: error instanceof Error ? error.message : String(error),
      queryPreview: postData.slice(0, 300),
    };
  }
}

function getGraphqlPayload(request) {
  const graphql = getGraphqlInfo(request);
  if (!graphql?.endpoint) return null;

  const postData = request.postData();
  if (!postData) return { ...graphql, query: null, variables: null, raw: null };

  try {
    const parsed = JSON.parse(postData);
    return {
      ...graphql,
      query: typeof parsed.query === "string" ? parsed.query : null,
      variables: parsed.variables && typeof parsed.variables === "object" ? parsed.variables : null,
      raw: null,
    };
  } catch {
    return {
      ...graphql,
      query: null,
      variables: null,
      raw: postData,
    };
  }
}

async function runCapture(args) {
  const account = safeAccountKey(requireArg(args, "account"));
  const urlsFile = requireArg(args, "urls");
  const authDir = String(args.authDir || DEFAULT_AUTH_ROOT);
  const outRoot = String(args.out || DEFAULT_OUTPUT_ROOT);
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const outputDir = path.join(outRoot, timestamp, account);
  const authPath = path.join(authDir, `${account}.storage-state.json`);
  const urls = await readUrls(urlsFile);
  const allowReadonlyGraphql = Boolean(args.allowReadonlyGraphql);

  if (urls.length === 0) {
    throw new Error("URL file is empty.");
  }

  await ensureDir(outputDir);

  const browser = await chromium.launch({ headless: false });
  const context = await browser.newContext({ storageState: authPath });
  const blockedRequests = [];
  const allowedGraphqlRequests = [];
  const jsonResponses = [];
  const pageReports = [];

  await context.route("**/*", async (route) => {
    const request = route.request();
    const method = request.method().toUpperCase();
    const graphql = getGraphqlInfo(request);

    if (
      allowReadonlyGraphql &&
      method === "POST" &&
      graphql?.endpoint &&
      graphql.operationType === "query"
    ) {
      allowedGraphqlRequests.push({
        method,
        url: request.url(),
        resourceType: request.resourceType(),
        capturedAt: new Date().toISOString(),
        graphql: getGraphqlPayload(request),
      });
      await route.continue();
      return;
    }

    if (!SAFE_METHODS.has(method)) {
      blockedRequests.push({
        method,
        url: request.url(),
        resourceType: request.resourceType(),
        graphql,
        reason: "Blocked non-read HTTP method in read-only capture mode.",
        timestamp: new Date().toISOString(),
      });
      await route.abort("blockedbyclient");
      return;
    }

    await route.continue();
  });

  const page = await context.newPage();

  page.on("response", async (response) => {
    try {
      const request = response.request();
      const method = request.method().toUpperCase();
      const graphql = getGraphqlInfo(request);
      if (method !== "GET" && !(allowReadonlyGraphql && method === "POST" && graphql?.operationType === "query")) return;

      const contentType = response.headers()["content-type"] || "";
      if (!contentType.includes("application/json")) return;

      const bodyText = await response.text();
      if (!bodyText || bodyText.length > 2_000_000) return;

      jsonResponses.push({
        url: response.url(),
        method,
        status: response.status(),
        graphql,
        capturedAt: new Date().toISOString(),
        body: JSON.parse(bodyText),
      });
    } catch (error) {
      jsonResponses.push({
        url: response.url(),
        method,
        status: response.status(),
        graphql,
        capturedAt: new Date().toISOString(),
        parseError: error instanceof Error ? error.message : String(error),
      });
    }
  });

  for (const [index, url] of urls.entries()) {
    console.log(`Opening read-only URL ${index + 1}/${urls.length}: ${url}`);
    const beforeBlocked = blockedRequests.length;
    const beforeJson = jsonResponses.length;
    let status = "ok";
    let error = null;
    let title = "";
    let tables = [];
    let controls = [];

    try {
      await page.goto(url, { waitUntil: "networkidle", timeout: Number(args.timeoutMs || 60000) });
      title = await page.title();
      tables = await extractTables(page);
      controls = await extractControls(page);
    } catch (captureError) {
      status = "error";
      error = captureError instanceof Error ? captureError.message : String(captureError);
    }

    const pageReport = {
      index,
      url,
      title,
      status,
      error,
      capturedAt: new Date().toISOString(),
      tableCount: tables.length,
      tableRowCount: tables.reduce((sum, table) => sum + table.rowCount, 0),
      controlCount: controls.length,
      dangerousControlCount: controls.filter((control) => control.dangerous).length,
      blockedRequestCount: blockedRequests.length - beforeBlocked,
      jsonResponseCount: jsonResponses.length - beforeJson,
    };

    pageReports.push(pageReport);
    await writeJson(path.join(outputDir, `page-${String(index + 1).padStart(3, "0")}-tables.json`), { page: pageReport, tables });
    await writeJson(path.join(outputDir, `page-${String(index + 1).padStart(3, "0")}-controls.json`), { page: pageReport, controls });
  }

  await writeJsonl(path.join(outputDir, "network-json-responses.jsonl"), jsonResponses);
  await writeJsonl(path.join(outputDir, "allowed-graphql-requests.jsonl"), allowedGraphqlRequests);
  await writeJsonl(path.join(outputDir, "blocked-requests.jsonl"), blockedRequests);
  await writeJson(path.join(outputDir, "capture-manifest.json"), {
    account,
    capturedAt: new Date().toISOString(),
    mode: "read-only",
    urlCount: urls.length,
    safeMethods: Array.from(SAFE_METHODS),
    nonReadMethodsBlocked: true,
    readonlyGraphqlAllowed: allowReadonlyGraphql,
    clickActionsPerformed: false,
    formSubmissionsPerformed: false,
    outputDir,
    pages: pageReports,
    totals: {
      blockedRequests: blockedRequests.length,
      allowedGraphqlRequests: allowedGraphqlRequests.length,
      jsonResponses: jsonResponses.length,
      tables: pageReports.reduce((sum, report) => sum + report.tableCount, 0),
      tableRows: pageReports.reduce((sum, report) => sum + report.tableRowCount, 0),
      dangerousControlsObserved: pageReports.reduce((sum, report) => sum + report.dangerousControlCount, 0),
    },
  });

  await browser.close();

  console.log(`Capture written to ${outputDir}`);
  console.log("Review capture-manifest.json and blocked-requests.jsonl before expanding URLs.");
}

function findGraphqlTemplate(templates, operationName) {
  const match = templates.find((template) => template.graphql?.operationName === operationName && template.graphql?.operationType === "query");
  if (!match?.graphql?.query) {
    throw new Error(`Missing read-only GraphQL query template for ${operationName}`);
  }
  return match.graphql;
}

function maybeFindGraphqlTemplate(templates, operationName) {
  const match = templates.find((template) => template.graphql?.operationName === operationName && template.graphql?.operationType === "query");
  return match?.graphql?.query ? match.graphql : null;
}

async function runOptionalGraphqlQuery(page, template, variables) {
  if (!template) {
    return {
      status: null,
      ok: true,
      skipped: true,
      operationName: null,
      body: null,
    };
  }

  return runGraphqlQuery(page, template, variables);
}

async function runOptionalGraphqlQueryWithRetry(page, template, variables, options = {}) {
  if (!template) {
    return {
      status: null,
      ok: true,
      skipped: true,
      operationName: null,
      body: null,
    };
  }

  return runGraphqlQueryWithRetry(page, template, variables, options);
}

async function runGraphqlQuery(page, template, variables) {
  if (template.operationType !== "query") {
    throw new Error(`Refusing to run non-query GraphQL operation: ${template.operationName || "unknown"}`);
  }

  return page.evaluate(
    async ({ query, variables, operationName }) => {
      let response;
      try {
        response = await fetch("/api/v2/graphql", {
          method: "POST",
          credentials: "include",
          headers: {
            "content-type": "application/json",
          },
          body: JSON.stringify({ query, variables, operationName }),
        });
      } catch (error) {
        return {
          status: 0,
          ok: false,
          operationName,
          body: { fetchError: error instanceof Error ? error.message : String(error) },
        };
      }

      const text = await response.text();
      let body = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        body = { parseError: true, text };
      }
      return { status: response.status, ok: response.ok, operationName, body };
    },
    { query: template.query, variables, operationName: template.operationName }
  );
}

async function runGraphqlQueryWithRetry(page, template, variables, options = {}) {
  const attempts = Number(options.attempts || 3);
  const retryDelayMs = Number(options.retryDelayMs || 5000);
  let lastResponse = null;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const response = await runGraphqlQuery(page, template, variables);
    lastResponse = response;
    if (response.ok) return response;
    if (attempt < attempts) await sleep(retryDelayMs);
  }

  return lastResponse;
}

async function createReadOnlyGraphqlPage(authPath, blockedRequests, timeoutMs) {
  const browser = await chromium.launch({ headless: false });
  const context = await browser.newContext({ storageState: authPath });

  await context.route("**/*", async (route) => {
    const request = route.request();
    const method = request.method().toUpperCase();
    const graphql = getGraphqlInfo(request);

    if (
      method === "POST" &&
      graphql?.endpoint &&
      graphql.operationType === "query"
    ) {
      await route.continue();
      return;
    }

    if (!SAFE_METHODS.has(method)) {
      blockedRequests.push({
        method,
        url: request.url(),
        resourceType: request.resourceType(),
        graphql,
        reason: "Blocked non-read HTTP method in automated capture mode.",
        timestamp: new Date().toISOString(),
      });
      await route.abort("blockedbyclient");
      return;
    }

    await route.continue();
  });

  const page = await context.newPage();
  await page.goto("https://legitfit.com/dashboard/clients", { waitUntil: "domcontentloaded", timeout: timeoutMs });
  return { browser, page };
}

function parseDateOnly(value, label) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`${label} must use YYYY-MM-DD format.`);
  }
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`${label} is not a valid date.`);
  }
  return date;
}

function addDays(date, days) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function formatDateOnly(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function buildDateWindows(start, end, windowDays, maxWindows) {
  const windows = [];
  let cursor = new Date(start);

  while (cursor <= end && windows.length < maxWindows) {
    const windowStart = new Date(cursor);
    const windowEnd = addDays(windowStart, windowDays - 1);
    if (windowEnd > end) windowEnd.setTime(end.getTime());
    windowEnd.setHours(23, 59, 59, 999);
    windows.push({ start: windowStart, end: windowEnd });
    cursor = addDays(windowEnd, 1);
    cursor.setHours(0, 0, 0, 0);
  }

  return windows;
}

function parseTimetableArgs(args, defaultMaxTimetableWindows = 1) {
  const windowDays = Number(args.windowDays || 10);
  const maxTimetableWindows = args.maxTimetableWindows ? Number(args.maxTimetableWindows) : defaultMaxTimetableWindows;

  if (!Number.isFinite(maxTimetableWindows) && args.maxTimetableWindows) throw new Error("--max-timetable-windows must be a number.");
  if (Number.isFinite(maxTimetableWindows) && maxTimetableWindows < 1) throw new Error("--max-timetable-windows must be positive.");
  if (!Number.isFinite(windowDays) || windowDays < 1 || windowDays > 31) throw new Error("--window-days must be between 1 and 31.");

  const now = new Date();
  const timetableStart = args.timetableStart ? parseDateOnly(String(args.timetableStart), "--timetable-start") : parseDateOnly(formatDateOnly(now), "--timetable-start");
  const timetableEnd = args.timetableEnd ? parseDateOnly(String(args.timetableEnd), "--timetable-end") : addDays(timetableStart, windowDays - 1);
  timetableEnd.setHours(23, 59, 59, 999);
  if (timetableEnd < timetableStart) throw new Error("--timetable-end must be on or after --timetable-start.");

  return { timetableStart, timetableEnd, windowDays, maxTimetableWindows };
}

async function captureTimetableWindows({ page, outputDir, timetableTemplate, appendicesTemplate, timetableStart, timetableEnd, windowDays, maxTimetableWindows, delayMs }) {
  const timetableWindows = buildDateWindows(timetableStart, timetableEnd, windowDays, maxTimetableWindows);
  let timetableEventCount = 0;
  let timetableWindowsOk = 0;
  let timetableWindowsFailed = 0;

  for (const [index, window] of timetableWindows.entries()) {
    const variables = {
      start: window.start.toString(),
      end: window.end.toString(),
      filters: {
        professionalIds: [],
        eventCategory: [],
        colors: [],
        status: [],
        price: [],
        instructors: [],
      },
    };
    const appendicesVariables = {
      start: variables.start,
      end: variables.end,
      filters: {
        membershipIds: [],
        packageIds: [],
      },
    };
    const [events, appendices] = await Promise.all([
      runGraphqlQuery(page, timetableTemplate, variables),
      runGraphqlQuery(page, appendicesTemplate, appendicesVariables),
    ]);
    const eventCount = Array.isArray(events.body?.data?.events) ? events.body.data.events.length : 0;
    const ok = Boolean(events.ok && appendices.ok);
    if (ok) {
      timetableWindowsOk += 1;
      timetableEventCount += eventCount;
    } else {
      timetableWindowsFailed += 1;
    }

    await appendJsonl(path.join(outputDir, "timetable-windows.jsonl"), {
      index,
      start: formatDateOnly(window.start),
      end: formatDateOnly(window.end),
      variables,
      appendicesVariables,
      eventCount,
      ok,
      events,
      appendices,
      capturedAt: new Date().toISOString(),
    });
    console.log(`Captured timetable window ${index + 1}/${timetableWindows.length}: ${ok ? eventCount : "failed"} events`);
    await sleep(delayMs);
  }

  return { timetableWindows, timetableEventCount, timetableWindowsOk, timetableWindowsFailed };
}

function responseItems(response, pathParts) {
  let value = response.body?.data;
  for (const part of pathParts) value = value?.[part];
  return Array.isArray(value) ? value : [];
}

async function paginateSkipLimit({ page, template, baseVariables, outputFile, pathParts, limit, delayMs, maxPages, label }) {
  let skip = Number(baseVariables.skip || 0);
  let pageIndex = 0;
  let total = 0;
  const summaries = [];

  while (pageIndex < maxPages) {
    const variables = { ...baseVariables, skip, limit };
    const response = await runGraphqlQuery(page, template, variables);
    const items = responseItems(response, pathParts);
    await appendJsonl(outputFile, {
      label,
      page: pageIndex,
      skip,
      limit,
      itemCount: items.length,
      status: response.status,
      ok: response.ok,
      variables,
      body: response.body,
      capturedAt: new Date().toISOString(),
    });

    summaries.push({ label, page: pageIndex, skip, itemCount: items.length, status: response.status, ok: response.ok });
    total += items.length;
    if (!response.ok || items.length < limit) break;
    skip += limit;
    pageIndex += 1;
    await sleep(delayMs);
  }

  return { label, pages: summaries.length, total, summaries };
}

async function runCaptureClients(args) {
  const account = safeAccountKey(requireArg(args, "account"));
  const templateDir = requireArg(args, "templateDir");
  const authDir = String(args.authDir || DEFAULT_AUTH_ROOT);
  const outRoot = String(args.out || DEFAULT_OUTPUT_ROOT);
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const outputDir = path.join(outRoot, timestamp, account, "client-capture");
  const authPath = path.join(authDir, `${account}.storage-state.json`);
  const templatePath = path.join(templateDir, "allowed-graphql-requests.jsonl");
  const templates = await readJsonl(templatePath);
  const clientListTemplate = findGraphqlTemplate(templates, "GetClientConnectionsForList");
  const accessibilityNotesTemplate = findGraphqlTemplate(templates, "GetClientAccessibilityNotes");
  const generalNotesTemplate = findGraphqlTemplate(templates, "GetClientGeneralNotes");
  const pageLimit = Number(args.limit || 20);
  const delayMs = Number(args.delayMs || 500);
  const maxPages = args.all ? Number.POSITIVE_INFINITY : Number(args.maxPages || 2);

  if (!Number.isFinite(pageLimit) || pageLimit < 1 || pageLimit > 100) {
    throw new Error("--limit must be between 1 and 100");
  }
  if (!args.all && (!Number.isFinite(maxPages) || maxPages < 1)) {
    throw new Error("Pass --all or a positive --max-pages value.");
  }

  await ensureDir(outputDir);

  const browser = await chromium.launch({ headless: false });
  const context = await browser.newContext({ storageState: authPath });
  const blockedRequests = [];

  await context.route("**/*", async (route) => {
    const request = route.request();
    const method = request.method().toUpperCase();
    const graphql = getGraphqlInfo(request);

    if (
      method === "POST" &&
      graphql?.endpoint &&
      graphql.operationType === "query"
    ) {
      await route.continue();
      return;
    }

    if (!SAFE_METHODS.has(method)) {
      blockedRequests.push({
        method,
        url: request.url(),
        resourceType: request.resourceType(),
        graphql,
        reason: "Blocked non-read HTTP method in client capture mode.",
        timestamp: new Date().toISOString(),
      });
      await route.abort("blockedbyclient");
      return;
    }

    await route.continue();
  });

  const page = await context.newPage();
  await page.goto("https://legitfit.com/dashboard/clients", { waitUntil: "domcontentloaded", timeout: Number(args.timeoutMs || 60000) });

  const clientsById = new Map();
  const pageSummaries = [];
  let pageIndex = 0;

  while (pageIndex < maxPages) {
    const variables = {
      searchQuery: "",
      limit: pageLimit,
      page: pageIndex,
      filter: "ALL_CLIENTS",
      sortType: "firstName",
    };
    const response = await runGraphqlQuery(page, clientListTemplate, variables);
    const items = response.body?.data?.getUser?.clientConnections?.items || [];

    pageSummaries.push({
      page: pageIndex,
      status: response.status,
      ok: response.ok,
      itemCount: Array.isArray(items) ? items.length : 0,
      capturedAt: new Date().toISOString(),
    });

    if (!response.ok || !Array.isArray(items) || items.length === 0) break;

    for (const item of items) {
      if (item?._id) clientsById.set(item._id, item);
    }

    await appendJsonl(path.join(outputDir, "client-list-pages.jsonl"), {
      page: pageIndex,
      variables,
      status: response.status,
      itemCount: items.length,
      body: response.body,
      capturedAt: new Date().toISOString(),
    });

    if (items.length < pageLimit) break;
    pageIndex += 1;
    await sleep(delayMs);
  }

  const clients = Array.from(clientsById.values());
  await writeJson(path.join(outputDir, "clients-index.json"), {
    account,
    clientCount: clients.length,
    pageSummaries,
    clients,
  });

  let profileCount = 0;
  for (const client of clients) {
    const clientId = client._id;
    const [accessibilityNotes, generalNotes] = await Promise.all([
      runGraphqlQuery(page, accessibilityNotesTemplate, { connectionId: clientId }),
      runGraphqlQuery(page, generalNotesTemplate, { clientId, type: "NOTE" }),
    ]);

    await appendJsonl(path.join(outputDir, "client-notes.jsonl"), {
      clientId,
      accessibilityNotes,
      generalNotes,
      capturedAt: new Date().toISOString(),
    });

    profileCount += 1;
    if (profileCount % 20 === 0) {
      console.log(`Captured notes for ${profileCount}/${clients.length} clients...`);
    }
    await sleep(delayMs);
  }

  await writeJsonl(path.join(outputDir, "blocked-requests.jsonl"), blockedRequests);
  await writeJson(path.join(outputDir, "capture-manifest.json"), {
    account,
    capturedAt: new Date().toISOString(),
    mode: "client-capture",
    templateDir,
    outputDir,
    clickActionsPerformed: false,
    formSubmissionsPerformed: false,
    nonReadMethodsBlocked: true,
    readonlyGraphqlAllowed: true,
    pageLimit,
    delayMs,
    requestedMaxPages: args.all ? "all" : maxPages,
    pagesCaptured: pageSummaries.length,
    clientsCaptured: clients.length,
    notesProfilesCaptured: profileCount,
    blockedRequests: blockedRequests.length,
    pageSummaries,
  });

  await browser.close();

  console.log(`Client capture written to ${outputDir}`);
  console.log(`Clients captured: ${clients.length}`);
  console.log(`Profile note reads: ${profileCount}`);
}

async function runCaptureFull(args) {
  const account = safeAccountKey(requireArg(args, "account"));
  const templateDir = requireArg(args, "templateDir");
  const authDir = String(args.authDir || DEFAULT_AUTH_ROOT);
  const outRoot = String(args.out || DEFAULT_OUTPUT_ROOT);
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const outputDir = path.join(outRoot, timestamp, account, "full-capture");
  const authPath = path.join(authDir, `${account}.storage-state.json`);
  const templates = await loadGraphqlTemplates(templateDir, account);
  const delayMs = Number(args.delayMs || 750);
  const pageLimit = Number(args.limit || 20);
  const clientMaxPages = args.allClients ? Number.POSITIVE_INFINITY : Number(args.maxClientPages || 2);
  const { timetableStart, timetableEnd, windowDays, maxTimetableWindows } = parseTimetableArgs(args, 1);

  if (!Number.isFinite(pageLimit) || pageLimit < 1 || pageLimit > 100) throw new Error("--limit must be between 1 and 100");
  if (!args.allClients && (!Number.isFinite(clientMaxPages) || clientMaxPages < 1)) throw new Error("Pass --all-clients or a positive --max-client-pages value.");

  const required = {
    clientList: findGraphqlTemplate(templates, "GetClientConnectionsForList"),
    detail: findGraphqlTemplate(templates, "GetClientConnectionDetail"),
    accessibilityNotes: findGraphqlTemplate(templates, "GetClientAccessibilityNotes"),
    generalNotes: findGraphqlTemplate(templates, "GetClientGeneralNotes"),
    timeline: findGraphqlTemplate(templates, "ClientConnectionTimeline"),
    services: findGraphqlTemplate(templates, "GetPurchasedServicesList"),
    packagesForClient: findGraphqlTemplate(templates, "GetPurchasedPackagesForConnectionsServices"),
    timetable: findGraphqlTemplate(templates, "GetEventsForTimetable"),
    proDayAppendices: findGraphqlTemplate(templates, "ProDayAppendices"),
  };
  const optional = {
    goals: maybeFindGraphqlTemplate(templates, "GetClientGoalsForClientGoals"),
    progress: maybeFindGraphqlTemplate(templates, "GetClientConnectionForProgressTrackerList"),
    staffPage: maybeFindGraphqlTemplate(templates, "GetStaffForStaffPage"),
    staffStats: maybeFindGraphqlTemplate(templates, "GetStaffStatistics"),
    staffPayroll: maybeFindGraphqlTemplate(templates, "GetStaffPayroll"),
    membershipsDashboard: maybeFindGraphqlTemplate(templates, "GetMembershipsForProfessionalMembershipsDashboard"),
    packagesDashboard: maybeFindGraphqlTemplate(templates, "GetPackagesForProfessionalPackagesDashboard"),
    purchasedMemberships: maybeFindGraphqlTemplate(templates, "GetPurchasedMembershipsForProfessionalPurchasedMembershipsTable"),
    purchasedPackages: maybeFindGraphqlTemplate(templates, "GetPurchasedPackagesForProfessionalPurchasedPackagesTable"),
    failedPayments: maybeFindGraphqlTemplate(templates, "GetDataForFailedPaymentsList"),
    grossVolume: maybeFindGraphqlTemplate(templates, "GetDataForGrossVolumeGraph"),
    netVolume: maybeFindGraphqlTemplate(templates, "GetDataForNetVolumeGraph"),
    mrr: maybeFindGraphqlTemplate(templates, "GetDataForMRRGraph"),
    statsBar: maybeFindGraphqlTemplate(templates, "GetDataForStatisticsBar"),
  };

  await ensureDir(outputDir);
  const blockedRequests = [];
  const { browser, page } = await createReadOnlyGraphqlPage(authPath, blockedRequests, Number(args.timeoutMs || 60000));

  const clientsById = new Map();
  const clientPageSummaries = [];
  let clientPage = 0;

  while (clientPage < clientMaxPages) {
    const variables = {
      searchQuery: "",
      limit: pageLimit,
      page: clientPage,
      filter: "ALL_CLIENTS",
      sortType: "firstName",
    };
    const response = await runGraphqlQuery(page, required.clientList, variables);
    const items = response.body?.data?.getUser?.clientConnections?.items || [];
    await appendJsonl(path.join(outputDir, "clients-list-pages.jsonl"), {
      page: clientPage,
      variables,
      itemCount: Array.isArray(items) ? items.length : 0,
      status: response.status,
      ok: response.ok,
      body: response.body,
      capturedAt: new Date().toISOString(),
    });
    clientPageSummaries.push({ page: clientPage, itemCount: Array.isArray(items) ? items.length : 0, status: response.status, ok: response.ok });
    if (!response.ok || !Array.isArray(items) || items.length === 0) break;
    for (const item of items) if (item?._id) clientsById.set(item._id, item);
    if (items.length < pageLimit) break;
    clientPage += 1;
    await sleep(delayMs);
  }

  const clients = Array.from(clientsById.values());
  await writeJson(path.join(outputDir, "clients-index.json"), { account, clientCount: clients.length, clientPageSummaries, clients });

  let profilesCaptured = 0;
  let profilesFullyOk = 0;
  for (const client of clients) {
    const clientId = client._id;
    const [detail, accessibilityNotes, generalNotes, goals, progress, servicesMemberships, servicesPackages, timeline] = await Promise.all([
      runGraphqlQuery(page, required.detail, { connectionId: clientId }),
      runGraphqlQuery(page, required.accessibilityNotes, { connectionId: clientId }),
      runGraphqlQuery(page, required.generalNotes, { clientId, type: "NOTE" }),
      runOptionalGraphqlQuery(page, optional.goals, { clientId }),
      runOptionalGraphqlQuery(page, optional.progress, { connectionId: clientId }),
      runGraphqlQuery(page, required.services, {
        serviceType: "MEMBERSHIP",
        sortField: "startDate",
        sortDirection: "desc",
        skip: 0,
        limit: 50,
        clientId,
      }),
      runGraphqlQuery(page, required.packagesForClient, {
        sortField: "startDate",
        sortDirection: "desc",
        skip: 0,
        limit: 50,
        clientId,
      }),
      runGraphqlQuery(page, required.timeline, {
        connectionId: clientId,
        cursorDate: new Date().toISOString(),
        limit: 50,
        direction: "PAST",
        filter: "ALL",
      }),
    ]);

    await appendJsonl(path.join(outputDir, "client-profiles.jsonl"), {
      clientId,
      detail,
      accessibilityNotes,
      generalNotes,
      goals,
      progress,
      servicesMemberships,
      servicesPackages,
      timeline,
      capturedAt: new Date().toISOString(),
    });

    profilesCaptured += 1;
    if ([detail, accessibilityNotes, generalNotes, goals, progress, servicesMemberships, servicesPackages, timeline].every((response) => response?.ok)) profilesFullyOk += 1;
    if (profilesCaptured % 20 === 0) console.log(`Captured full client profile data for ${profilesCaptured}/${clients.length} clients...`);
    await sleep(delayMs);
  }

  const { timetableWindows, timetableEventCount, timetableWindowsOk, timetableWindowsFailed } = await captureTimetableWindows({
    page,
    outputDir,
    timetableTemplate: required.timetable,
    appendicesTemplate: required.proDayAppendices,
    timetableStart,
    timetableEnd,
    windowDays,
    maxTimetableWindows,
    delayMs,
  });

  const ownerId =
    clients[0]?.owner?._id ||
    optional.membershipsDashboard?.variables?.membershipsInput?.ownerId ||
    optional.packagesDashboard?.variables?.packagesInput?.ownerId ||
    templates.find((template) => template.graphql?.variables?.userId)?.graphql?.variables?.userId ||
    null;

  const topLevelSummaries = [];
  async function captureTopLevel(label, template, variables, fileName) {
    if (!template) return null;
    const response = await runGraphqlQuery(page, template, variables);
    await appendJsonl(path.join(outputDir, fileName), { label, variables, response, capturedAt: new Date().toISOString() });
    await sleep(delayMs);
    topLevelSummaries.push({ label, status: response.status, ok: response.ok });
    return response;
  }

  await captureTopLevel("staff-page", optional.staffPage, { searchQuery: "", limit: 100, page: 0 }, "staff.jsonl");
  await captureTopLevel("staff-statistics", optional.staffStats, { startDate: timetableStart.toISOString(), endDate: timetableEnd.toISOString() }, "staff.jsonl");
  await captureTopLevel("staff-payroll", optional.staffPayroll, { start: timetableStart.toISOString(), end: timetableEnd.toISOString() }, "staff.jsonl");

  if (ownerId) {
    await captureTopLevel("memberships-dashboard", optional.membershipsDashboard, { membershipsInput: { ownerId, statuses: ["ACTIVE"], skip: 0, limit: 100, searchQuery: "" } }, "products.jsonl");
    await captureTopLevel("packages-dashboard", optional.packagesDashboard, { packagesInput: { ownerId, statuses: ["ACTIVE"], skip: 0, limit: 100, searchQuery: "" } }, "products.jsonl");
  }
  await paginateSkipLimit({
    page,
    template: optional.purchasedMemberships,
    baseVariables: { serviceType: "MEMBERSHIP", sortField: "startDate", sortDirection: "desc", skip: 0, searchQuery: "", status: "All" },
    outputFile: path.join(outputDir, "purchased-memberships-pages.jsonl"),
    pathParts: ["getPurchasedServicesList", "purchasedServicesTableData"],
    limit: 100,
    delayMs,
    maxPages: 1,
    label: "purchased-memberships",
  }).catch((error) => topLevelSummaries.push({ label: "purchased-memberships", ok: false, error: error.message }));
  await paginateSkipLimit({
    page,
    template: optional.purchasedPackages,
    baseVariables: { skip: 0, searchQuery: "", sortField: "startDate", sortDirection: "desc" },
    outputFile: path.join(outputDir, "purchased-packages-pages.jsonl"),
    pathParts: ["purchasedPackages", "purchasedPackages"],
    limit: 100,
    delayMs,
    maxPages: 1,
    label: "purchased-packages",
  }).catch((error) => topLevelSummaries.push({ label: "purchased-packages", ok: false, error: error.message }));

  await captureTopLevel("failed-payments", optional.failedPayments, { start: timetableStart.toISOString(), end: timetableEnd.toISOString() }, "reports.jsonl");
  await captureTopLevel("gross-volume", optional.grossVolume, { start: timetableStart.toISOString(), end: timetableEnd.toISOString(), interval: "DAY", compareToStart: timetableStart.toISOString(), compareToEnd: timetableEnd.toISOString() }, "reports.jsonl");
  await captureTopLevel("net-volume", optional.netVolume, { start: timetableStart.toISOString(), end: timetableEnd.toISOString(), interval: "DAY", compareToStart: timetableStart.toISOString(), compareToEnd: timetableEnd.toISOString() }, "reports.jsonl");
  await captureTopLevel("mrr", optional.mrr, { start: timetableStart.toISOString(), end: timetableEnd.toISOString(), interval: "DAY", compareToStart: timetableStart.toISOString(), compareToEnd: timetableEnd.toISOString() }, "reports.jsonl");
  await captureTopLevel("stats-bar", optional.statsBar, { start: timetableStart.toISOString(), end: timetableEnd.toISOString() }, "reports.jsonl");

  await writeJsonl(path.join(outputDir, "blocked-requests.jsonl"), blockedRequests);
  await writeJson(path.join(outputDir, "capture-manifest.json"), {
    account,
    capturedAt: new Date().toISOString(),
    mode: "full-capture",
    templateDir,
    outputDir,
    clickActionsPerformed: false,
    formSubmissionsPerformed: false,
    nonReadMethodsBlocked: true,
    readonlyGraphqlAllowed: true,
    clientPagesCaptured: clientPageSummaries.length,
    clientsCaptured: clients.length,
    clientProfilesCaptured: profilesCaptured,
    clientProfilesFullyOk: profilesFullyOk,
    timetableStart: formatDateOnly(timetableStart),
    timetableEnd: formatDateOnly(timetableEnd),
    timetableWindowsCaptured: timetableWindows.length,
    timetableWindowsOk,
    timetableWindowsFailed,
    timetableEventCount,
    topLevelSummaries,
    blockedRequests: blockedRequests.length,
  });

  await browser.close();

  console.log(`Full capture written to ${outputDir}`);
  console.log(`Clients captured: ${clients.length}`);
  console.log(`Client profiles captured: ${profilesCaptured}`);
  console.log(`Client profiles fully OK: ${profilesFullyOk}`);
  console.log(`Timetable windows captured: ${timetableWindows.length}`);
  console.log(`Timetable windows OK: ${timetableWindowsOk}`);
  console.log(`Timetable windows failed: ${timetableWindowsFailed}`);
  console.log(`Timetable events captured: ${timetableEventCount}`);
}

function failedProfileClientIds(sourceFullDir) {
  const file = path.join(sourceFullDir, "client-profiles.jsonl");
  return fs.readFile(file, "utf8").then((text) => {
    const ids = [];
    for (const line of text.split(/\r?\n/).filter(Boolean)) {
      const row = JSON.parse(line);
      if (!profileRowFullyOk(row)) ids.push(row.clientId);
    }
    return ids;
  });
}

function profileRowFullyOk(row) {
  const checks = ["detail", "accessibilityNotes", "generalNotes", "goals", "progress", "servicesMemberships", "servicesPackages", "timeline"];
  return checks.every((key) => row[key]?.ok !== false);
}

async function collectResumedProfileIds(sourceFullDir, account) {
  const sourceAccountDir = path.dirname(sourceFullDir);
  const sourceTimestampDir = path.dirname(sourceAccountDir);
  const rawRoot = path.dirname(sourceTimestampDir);
  const ids = new Set();

  try {
    const timestampDirs = await fs.readdir(rawRoot, { withFileTypes: true });
    for (const entry of timestampDirs) {
      if (!entry.isDirectory()) continue;
      const resumeFile = path.join(rawRoot, entry.name, account, "profile-resume", "client-profiles.jsonl");
      let text = "";
      try {
        text = await fs.readFile(resumeFile, "utf8");
      } catch {
        continue;
      }
      for (const line of text.split(/\r?\n/).filter(Boolean)) {
        const row = JSON.parse(line);
        if (row.clientId && profileRowFullyOk(row)) ids.add(row.clientId);
      }
    }
  } catch {
    return ids;
  }

  return ids;
}

async function runResumeProfiles(args) {
  const account = safeAccountKey(requireArg(args, "account"));
  const templateDir = requireArg(args, "templateDir");
  const sourceFullDir = requireArg(args, "sourceFullDir");
  const authDir = String(args.authDir || DEFAULT_AUTH_ROOT);
  const outRoot = String(args.out || DEFAULT_OUTPUT_ROOT);
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const outputDir = path.join(outRoot, timestamp, account, "profile-resume");
  const authPath = path.join(authDir, `${account}.storage-state.json`);
  const templates = await loadGraphqlTemplates(templateDir, account);
  const delayMs = Number(args.delayMs || 1500);
  const retryDelayMs = Number(args.retryDelayMs || 8000);
  const maxClients = args.maxClients ? Number(args.maxClients) : Number.POSITIVE_INFINITY;

  if (!Number.isFinite(maxClients) && args.maxClients) throw new Error("--max-clients must be a number");

  const required = {
    detail: findGraphqlTemplate(templates, "GetClientConnectionDetail"),
    accessibilityNotes: findGraphqlTemplate(templates, "GetClientAccessibilityNotes"),
    generalNotes: findGraphqlTemplate(templates, "GetClientGeneralNotes"),
    timeline: findGraphqlTemplate(templates, "ClientConnectionTimeline"),
    services: findGraphqlTemplate(templates, "GetPurchasedServicesList"),
    packagesForClient: findGraphqlTemplate(templates, "GetPurchasedPackagesForConnectionsServices"),
  };
  const optional = {
    goals: maybeFindGraphqlTemplate(templates, "GetClientGoalsForClientGoals"),
    progress: maybeFindGraphqlTemplate(templates, "GetClientConnectionForProgressTrackerList"),
  };

  const sourceIndex = JSON.parse(await fs.readFile(path.join(sourceFullDir, "clients-index.json"), "utf8"));
  const clientsById = new Map((sourceIndex.clients || []).map((client) => [client._id, client]));
  const failedIds = await failedProfileClientIds(sourceFullDir);
  const resumedIds = await collectResumedProfileIds(sourceFullDir, account);
  const remainingIds = failedIds.filter((id) => clientsById.has(id) && !resumedIds.has(id));
  const targetIds = remainingIds.slice(0, maxClients);

  await ensureDir(outputDir);
  const blockedRequests = [];
  const { browser, page } = await createReadOnlyGraphqlPage(authPath, blockedRequests, Number(args.timeoutMs || 60000));

  let captured = 0;
  let fullyOk = 0;

  for (const clientId of targetIds) {
    const detail = await runGraphqlQueryWithRetry(page, required.detail, { connectionId: clientId }, { retryDelayMs });
    await sleep(delayMs);
    const accessibilityNotes = await runGraphqlQueryWithRetry(page, required.accessibilityNotes, { connectionId: clientId }, { retryDelayMs });
    await sleep(delayMs);
    const generalNotes = await runGraphqlQueryWithRetry(page, required.generalNotes, { clientId, type: "NOTE" }, { retryDelayMs });
    await sleep(delayMs);
    const goals = await runOptionalGraphqlQueryWithRetry(page, optional.goals, { clientId }, { retryDelayMs });
    await sleep(delayMs);
    const progress = await runOptionalGraphqlQueryWithRetry(page, optional.progress, { connectionId: clientId }, { retryDelayMs });
    await sleep(delayMs);
    const servicesMemberships = await runGraphqlQueryWithRetry(page, required.services, {
      serviceType: "MEMBERSHIP",
      sortField: "startDate",
      sortDirection: "desc",
      skip: 0,
      limit: 50,
      clientId,
    }, { retryDelayMs });
    await sleep(delayMs);
    const servicesPackages = await runGraphqlQueryWithRetry(page, required.packagesForClient, {
      sortField: "startDate",
      sortDirection: "desc",
      skip: 0,
      limit: 50,
      clientId,
    }, { retryDelayMs });
    await sleep(delayMs);
    const timeline = await runGraphqlQueryWithRetry(page, required.timeline, {
      connectionId: clientId,
      cursorDate: new Date().toISOString(),
      limit: 50,
      direction: "PAST",
      filter: "ALL",
    }, { retryDelayMs });

    const row = {
      clientId,
      client: clientsById.get(clientId),
      detail,
      accessibilityNotes,
      generalNotes,
      goals,
      progress,
      servicesMemberships,
      servicesPackages,
      timeline,
      capturedAt: new Date().toISOString(),
    };

    await appendJsonl(path.join(outputDir, "client-profiles.jsonl"), row);
    captured += 1;
    if ([detail, accessibilityNotes, generalNotes, goals, progress, servicesMemberships, servicesPackages, timeline].every((response) => response?.ok)) fullyOk += 1;
    if (captured % 10 === 0) console.log(`Resumed profile data for ${captured}/${targetIds.length} clients...`);
    await sleep(delayMs);
  }

  await writeJsonl(path.join(outputDir, "blocked-requests.jsonl"), blockedRequests);
  await writeJson(path.join(outputDir, "capture-manifest.json"), {
    account,
    capturedAt: new Date().toISOString(),
    mode: "profile-resume",
    sourceFullDir,
    templateDir,
    outputDir,
    clickActionsPerformed: false,
    formSubmissionsPerformed: false,
    nonReadMethodsBlocked: true,
    readonlyGraphqlAllowed: true,
    failedProfilesInSource: failedIds.length,
    profilesAlreadyResumed: resumedIds.size,
    profilesRemainingBeforeRun: remainingIds.length,
    clientsAttempted: targetIds.length,
    profilesCaptured: captured,
    profilesFullyOk: fullyOk,
    delayMs,
    retryDelayMs,
    blockedRequests: blockedRequests.length,
  });

  await browser.close();

  console.log(`Profile resume written to ${outputDir}`);
  console.log(`Profiles attempted: ${captured}`);
  console.log(`Profiles fully OK: ${fullyOk}`);
}

async function runCaptureTimetable(args) {
  const account = safeAccountKey(requireArg(args, "account"));
  const templateDir = requireArg(args, "templateDir");
  const authDir = String(args.authDir || DEFAULT_AUTH_ROOT);
  const outRoot = String(args.out || DEFAULT_OUTPUT_ROOT);
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const outputDir = path.join(outRoot, timestamp, account, "timetable-capture");
  const authPath = path.join(authDir, `${account}.storage-state.json`);
  const templates = await loadGraphqlTemplates(templateDir, account);
  const delayMs = Number(args.delayMs || 1500);
  const { timetableStart, timetableEnd, windowDays, maxTimetableWindows } = parseTimetableArgs(args, Number.POSITIVE_INFINITY);

  const required = {
    timetable: findGraphqlTemplate(templates, "GetEventsForTimetable"),
    proDayAppendices: findGraphqlTemplate(templates, "ProDayAppendices"),
  };

  await ensureDir(outputDir);
  const blockedRequests = [];
  const { browser, page } = await createReadOnlyGraphqlPage(authPath, blockedRequests, Number(args.timeoutMs || 60000));

  const { timetableWindows, timetableEventCount, timetableWindowsOk, timetableWindowsFailed } = await captureTimetableWindows({
    page,
    outputDir,
    timetableTemplate: required.timetable,
    appendicesTemplate: required.proDayAppendices,
    timetableStart,
    timetableEnd,
    windowDays,
    maxTimetableWindows,
    delayMs,
  });

  await writeJsonl(path.join(outputDir, "blocked-requests.jsonl"), blockedRequests);
  await writeJson(path.join(outputDir, "capture-manifest.json"), {
    account,
    capturedAt: new Date().toISOString(),
    mode: "timetable-only",
    templateDir,
    outputDir,
    clickActionsPerformed: false,
    formSubmissionsPerformed: false,
    nonReadMethodsBlocked: true,
    readonlyGraphqlAllowed: true,
    timetableStart: formatDateOnly(timetableStart),
    timetableEnd: formatDateOnly(timetableEnd),
    timetableWindowsCaptured: timetableWindows.length,
    timetableWindowsOk,
    timetableWindowsFailed,
    timetableEventCount,
    delayMs,
    blockedRequests: blockedRequests.length,
  });

  await browser.close();

  console.log(`Timetable capture written to ${outputDir}`);
  console.log(`Timetable windows captured: ${timetableWindows.length}`);
  console.log(`Timetable windows OK: ${timetableWindowsOk}`);
  console.log(`Timetable windows failed: ${timetableWindowsFailed}`);
  console.log(`Timetable events captured: ${timetableEventCount}`);
}

async function main() {
  const [, , mode] = process.argv;
  const args = parseArgs(process.argv);

  if (!mode || mode === "--help" || mode === "help") {
    printUsage();
    return;
  }

  if (mode === "login") {
    await runLogin(args);
    return;
  }

  if (mode === "capture") {
    await runCapture(args);
    return;
  }

  if (mode === "capture-clients") {
    await runCaptureClients(args);
    return;
  }

  if (mode === "capture-full") {
    await runCaptureFull(args);
    return;
  }

  if (mode === "capture-timetable") {
    await runCaptureTimetable(args);
    return;
  }

  if (mode === "resume-profiles") {
    await runResumeProfiles(args);
    return;
  }

  throw new Error(`Unknown mode "${mode}". Use "login", "capture", "capture-clients", "capture-full", "capture-timetable", or "resume-profiles".`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
