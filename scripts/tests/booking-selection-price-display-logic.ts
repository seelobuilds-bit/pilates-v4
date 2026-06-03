import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"

const root = process.cwd()
const selector = readFileSync(path.join(root, "src", "components", "booking", "booking-selection-steps.tsx"), "utf8")
const embedPage = readFileSync(path.join(root, "src", "app", "(booking)", "[subdomain]", "embed", "page.tsx"), "utf8")
const bookPage = readFileSync(path.join(root, "src", "app", "(booking)", "[subdomain]", "book", "page.tsx"), "utf8")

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

console.log("Booking selection price display logic passed")
