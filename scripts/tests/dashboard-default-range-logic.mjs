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

console.log("Dashboard default range logic passed")
