import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { mapClientSummaryCountResults } from "../../src/lib/reporting/client-summary-counts"

const mapped = mapClientSummaryCountResults({
  totalClients: 42,
  activeClients: 31,
  churnedClients: 11,
  newClients: 8,
})

assert.deepEqual(mapped, {
  totalClients: 42,
  activeClients: 31,
  churnedClients: 11,
  newClients: 8,
})

const reportQuerySource = readFileSync(
  "src/lib/reporting/studio-report-base-query.ts",
  "utf8"
)
assert.match(
  reportQuerySource,
  /getClientCreditSummaries\(db,[\s\S]*studioClients\.map[\s\S]*summary\.locationScoped[\s\S]*balance\.locationId === locationId[\s\S]*studioClients: visibleStudioClients/,
  "Retention reporting should use canonical studio or selected-location credit balances"
)

console.log("Reporting client summary query logic passed")
