import assert from "node:assert/strict"
import fs from "node:fs"

const claimPage = fs.readFileSync(
  "src/app/(booking)/[subdomain]/gift/claim/page.tsx",
  "utf8"
)
const claimRoute = fs.readFileSync(
  "src/app/api/booking/[subdomain]/gifts/claim/route.ts",
  "utf8"
)

assert.match(claimRoute, /recipientHasAccount: Boolean\(recipientAccount\?\.password\)/)
assert.match(claimRoute, /recipientLastName: true/)
assert.match(claimPage, /setMode\(data\.recipientHasAccount \? "login" : "register"\)/)
assert.match(claimPage, /Sign in with a different account/)
assert.match(claimPage, /showRecipientAuthentication/)
assert.match(claimPage, /router\.replace\(`\/\$\{subdomain\}\/account`\)/)
assert.match(claimPage, /Create account and claim/)

console.log("Gift claim authentication flow logic passed")
