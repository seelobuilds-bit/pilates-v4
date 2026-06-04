import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"

const routeSource = readFileSync(path.join(process.cwd(), "src", "app", "api", "studio", "clients", "route.ts"), "utf8")
const pageSource = readFileSync(path.join(process.cwd(), "src", "app", "(dashboard)", "studio", "clients", "page.tsx"), "utf8")

assert.match(
  routeSource,
  /locationScopedCreditsEnabled: true/,
  "Client list API should read whether the studio uses location-scoped credits"
)
assert.match(
  routeSource,
  /locationCreditBalances:\s*\{/,
  "Client list API should fetch location credit balances"
)
assert.match(
  routeSource,
  /creditBalances = client\.locationCreditBalances\.map/,
  "Client list API should expose a compact credit balance payload"
)
assert.match(
  routeSource,
  /credits: locationScopedCreditsEnabled \? totalLocationCredits : client\.credits/,
  "Client list API should use total location credits for location-scoped studios"
)
assert.match(
  pageSource,
  /creditBalances\?: Array<\{/,
  "Client list UI type should include location credit balances"
)
assert.match(
  pageSource,
  /function getClientCreditTotal\(client: Client\)/,
  "Client list UI should derive the visible total from location balances"
)
assert.match(
  pageSource,
  /function ClientCredits\(/,
  "Client list UI should render credits through the shared credit display"
)
assert.doesNotMatch(
  pageSource,
  /\{client\.credits\} credits/,
  "Client list UI should not show the legacy credit field directly on mobile"
)

console.log("Client list location credit logic passed")
