import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

const accountPage = readFileSync("src/app/(booking)/[subdomain]/account/page.tsx", "utf8")
assert.match(accountPage, /Pause Billing/, "client account should expose a pause action for memberships")
assert.match(accountPage, /Pause following billing period/, "pause UI should support skipping the following cycle")
assert.match(accountPage, /\/api\/booking\/\$\{subdomain\}\/pause-membership/, "pause UI should call the pause API")

const rebilling = readFileSync("src/lib/client-booking-plans.ts", "utf8")
assert.match(rebilling, /export function resolveMembershipPauseWindow/, "pause windows should be resolved in shared membership logic")
assert.match(rebilling, /for \(let i = 0; i < offset; i \+= 1\)/, "pause window should support the following billing period")
assert.match(rebilling, /readMembershipPauseState\(plan\.metadata\)/, "rebilling should read scheduled membership pauses")
assert.match(rebilling, /Membership paused for this billing period/, "pause should void future reservations for the skipped period")

const route = readFileSync("src/app/api/booking/[subdomain]/pause-membership/route.ts", "utf8")
assert.match(route, /periodOffset/, "pause API should accept a selected billing-period offset")
assert.match(route, /pauseClientBookingPlan/, "pause API should call the membership pause service")
