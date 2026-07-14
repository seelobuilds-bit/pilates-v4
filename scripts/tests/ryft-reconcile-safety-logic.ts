import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const source = readFileSync(join(process.cwd(), "scripts/ryft-reconcile.ts"), "utf8")

assert.match(source, /createRyftClient/, "reconciliation should use the shared Ryft client")
assert.match(source, /getRyftServerConfig/, "reconciliation should use validated shared configuration")
assert.match(
  source,
  /client\.paymentSessions\.get\([\s\S]*payment\.providerAccountScopeId === PAYMENT_PLATFORM_ACCOUNT_SCOPE[\s\S]*\? \{\}[\s\S]*: \{ accountId: payment\.providerAccountScopeId \}/,
  "platform GETs must omit the Account header while sub-account GETs stay scoped"
)
assert.doesNotMatch(source, /\bfetch\(/, "reconciliation must inherit shared GET retry/backoff")
assert.doesNotMatch(source, /Account:\s*input\./, "reconciliation must not construct Account headers")

assert.match(
  source,
  /environment === "sandbox" \? "100" : "0"/,
  "sandbox reconciliation should be paced by default"
)
assert.match(source, /RYFT_RECONCILE_PACE_MS/)
assert.match(source, /remoteReadCount > 0 && paceMs > 0/)

const paymentSelect = source.match(
  /const payments = await db\.payment\.findMany\([\s\S]*?select:\s*\{([\s\S]*?)\},\s*orderBy:/
)
assert.ok(paymentSelect, "expected reconciliation payment select")
assert.equal(
  Array.from(paymentSelect[1].matchAll(/\bstatus:\s*true\b/g)).length,
  1,
  "reconciliation should select payment status exactly once"
)

assert.match(source, /--limit must be an integer between 1 and 5000/)
assert.match(source, /readOnly:\s*true/)

console.log("Ryft reconciliation safety logic passed")
