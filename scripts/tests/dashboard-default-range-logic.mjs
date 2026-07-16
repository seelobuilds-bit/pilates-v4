#!/usr/bin/env node
import fs from "node:fs"
import path from "node:path"

const source = fs.readFileSync(path.join(process.cwd(), "src/app/(dashboard)/studio/page.tsx"), "utf8")

if (!source.includes('const DEFAULT_DASHBOARD_PERIOD = "30"')) {
  throw new Error("Studio dashboard should default to last 30 days so recent imported revenue is visible without manual filtering")
}

if (!source.includes('this_month: "This month"') && !source.includes('periodKey === "this_month"')) {
  throw new Error("Studio dashboard should still support the explicit This month period")
}

if (!source.includes("resolveStudioReportTimeZone")) {
  throw new Error("Studio dashboard should resolve the studio/location timezone before building date ranges")
}

if (!source.includes("selectedRange.startDate.toISOString()") || !source.includes("selectedRange.endDate.toISOString()")) {
  throw new Error("Studio dashboard cache should use timezone-aware UTC boundaries, not date-only strings")
}

if (source.includes('new Date(`${startDateISO}T00:00:00.000Z`)')) {
  throw new Error("Studio dashboard must not rebuild selected ranges from date-only UTC midnight values")
}

if (!source.includes("fetchStandalonePaymentsWindow") || !source.includes("standalonePaymentRevenueSlices")) {
  throw new Error("Studio dashboard revenue must use the same canonical Payment slices as Reports")
}

if (source.includes("paymentLocationFilter")) {
  throw new Error("Studio dashboard must not include a whole Payment merely because one linked booking matches a location")
}

console.log("Dashboard default range logic passed")
