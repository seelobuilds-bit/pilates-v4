import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const root = process.cwd()
const vaultEmbedPage = readFileSync(
  join(root, "src/app/(booking)/[subdomain]/embed/vault/page.tsx"),
  "utf8"
)
const bookingFlowEditor = readFileSync(
  join(root, "src/components/studio/studio-booking-flow-editor.tsx"),
  "utf8"
)
const studioBookingFlowPage = readFileSync(
  join(root, "src/app/(dashboard)/studio/booking-flow/page.tsx"),
  "utf8"
)

for (const marker of [
  "vaultFlow?.enabled === false",
  "showSubscriptionPlans",
  "showBundles",
  "showCourses",
  "hasVisibleVaultContent",
  "No vault offers are visible yet",
]) {
  assert.match(vaultEmbedPage, new RegExp(marker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), `vault embed should include ${marker}`)
}

for (const marker of [
  "Show the video library box",
  "showSubscriptionPlans",
  "showBundles",
  "showCourses",
]) {
  assert.match(bookingFlowEditor, new RegExp(marker), `booking flow editor should expose ${marker}`)
}

assert.match(studioBookingFlowPage, /\/embed\/vault/, "booking flow workspace should expose the vault embed URL/code")

console.log("Booking vault embed logic passed")
