import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const root = process.cwd()
const dashboardLayout = readFileSync(join(root, "src/app/(dashboard)/layout.tsx"), "utf8")
const supportWidget = readFileSync(join(root, "src/components/support/support-widget.tsx"), "utf8")

assert.match(
  dashboardLayout,
  /<main className="[^"]*pb-\[calc\(env\(safe-area-inset-bottom\)\+5\.5rem\)\][^"]*lg:pb-8/,
  "dashboard shell should reserve bottom safe-area space so the floating support widget cannot cover final page actions",
)

assert.match(
  supportWidget,
  /fixed bottom-4 right-4 sm:bottom-6 sm:right-6/,
  "support widget should stay anchored to the lower-right offset expected by dashboard bottom spacing",
)

assert.match(
  supportWidget,
  /fixed inset-x-3 bottom-20 top-\[4\.5rem\]/,
  "open mobile support panel should leave room for its floating close button instead of covering the entire viewport",
)

console.log("support widget layout checks passed")
