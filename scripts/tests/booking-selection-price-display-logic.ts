import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"

const root = process.cwd()
const selector = readFileSync(path.join(root, "src", "components", "booking", "booking-selection-steps.tsx"), "utf8")
const embedPage = readFileSync(path.join(root, "src", "app", "(booking)", "[subdomain]", "embed", "page.tsx"), "utf8")
const bookPage = readFileSync(path.join(root, "src", "app", "(booking)", "[subdomain]", "book", "page.tsx"), "utf8")
const bookingDataRoute = readFileSync(path.join(root, "src", "app", "api", "booking", "[subdomain]", "data", "route.ts"), "utf8")
const settingsRoute = readFileSync(path.join(root, "src", "app", "api", "studio", "settings", "route.ts"), "utf8")

assert.match(selector, /getClassPrice\?: \(classType: ClassOption\) => number/)
assert.match(selector, /formatPrice\(getClassPrice \? getClassPrice\(ct\) : ct\.price\)/)

for (const [name, source] of [
  ["embed", embedPage],
  ["book", bookPage],
] as const) {
  assert.match(source, /function getClassSelectionPrice\(classType: ClassType\)/, `${name} page should resolve class selection price`)
  assert.match(source, /bookingType: "single"/, `${name} class selection price should use the single booking price`)
  assert.match(source, /getClassPrice=\{getClassSelectionPrice\}/, `${name} page should pass resolved class price into selector`)
}

assert.match(
  bookingDataRoute,
  /PUBLIC_BOOKING_DATA_CACHE_CONTROL = "no-store, max-age=0"/,
  "public booking data should not serve stale booking-flow settings after toggles change",
)
assert.match(
  embedPage,
  /fetch\(`\/api\/booking\/\$\{subdomain\}\/data`, \{\s*cache: "no-store",\s*\}\)/,
  "embed should request fresh booking-flow settings instead of cached studio data",
)
assert.match(
  settingsRoute,
  /revalidatePath\("\/studio\/booking-flow"\)/,
  "settings save should revalidate the booking flow settings page",
)
assert.match(
  settingsRoute,
  /"Cache-Control": "no-store, max-age=0"/,
  "studio settings responses should not be browser cached",
)

console.log("Booking selection price display logic passed")
