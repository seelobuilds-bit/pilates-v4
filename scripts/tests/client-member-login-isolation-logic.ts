import assert from "node:assert/strict"
import fs from "node:fs"

const middlewareSource = fs.readFileSync("middleware.ts", "utf8")
const accountPageSource = fs.readFileSync("src/app/(booking)/[subdomain]/account/page.tsx", "utf8")

assert.match(
  middlewareSource,
  /SAFE_PREFIXES\s*=\s*\[[\s\S]*"\/api\/booking"/,
  "Client-facing booking APIs should not be blocked by demo owner read-only middleware"
)

assert.match(
  accountPageSource,
  /localStorage\.setItem\(`embed_client_token:\$\{subdomain\}`,\s*data\.token\)/,
  "Member account login should persist the same client token used by the booking embed"
)

assert.match(
  accountPageSource,
  /localStorage\.getItem\(`embed_client_token:\$\{subdomain\}`\)/,
  "Member account page should reuse an existing booking embed client token"
)

assert.match(
  accountPageSource,
  /Authorization:\s*`Bearer \$\{token\}`/,
  "Member account API calls should support bearer auth when cookies are unavailable or stale"
)

console.log("Client member login isolation logic passed.")
