import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const repoRoot = process.cwd()

function readSource(path: string) {
  return readFileSync(join(repoRoot, path), "utf8")
}

const staffBookingHelper = readSource("src/lib/staff-class-booking.ts")
const studioClassBookingRoute = readSource("src/app/api/studio/schedule/[classId]/bookings/route.ts")
const clientProfileBookingRoute = readSource("src/app/api/studio/clients/[clientId]/bookings/route.ts")
const studioClientSearchRoute = readSource("src/app/api/studio/clients/search/route.ts")
const teacherClientProfileBookingRoute = readSource("src/app/api/teacher/clients/[clientId]/bookings/route.ts")
const studioClassPage = readSource("src/app/(dashboard)/studio/schedule/[classId]/page.tsx")
const clientProfilePage = readSource("src/app/(dashboard)/studio/clients/[clientId]/page.tsx")
const teacherClassPage = readSource("src/app/(dashboard)/teacher/schedule/[classId]/page.tsx")
const teacherClientProfilePage = readSource("src/app/(dashboard)/teacher/clients/[clientId]/page.tsx")

assert.match(
  staffBookingHelper,
  /resolveStripePaymentRoute\(studio,[\s\S]*locationId: classSession\.locationId/,
  "staff-created bookings should resolve their Stripe processor route from the class location",
)
assert.match(
  staffBookingHelper,
  /decrementClientCredit\(tx,[\s\S]*locationId: classSession\.locationId/,
  "staff credit bookings should debit credits for the class location",
)
assert.match(
  staffBookingHelper,
  /requireCustomerCardOnFilePaymentMethod/,
  "staff card-on-file bookings should use the saved-card helper",
)
assert.match(
  staffBookingHelper,
  /mode === "existing_comp"[\s\S]*paymentId: payment\?\.id \|\| null/,
  "no-charge bookings should not create a payment",
)
assert.match(
  staffBookingHelper,
  /if \(existingBooking\) return \{ kind: "DUPLICATE" as const \}/,
  "owner/staff add-booking should reject duplicate active client bookings",
)
assert.match(
  staffBookingHelper,
  /const seatQuantity = normalizeSeatQuantity\(input\.body\.quantity\)/,
  "staff booking helper should accept a requested slot quantity",
)
assert.match(
  staffBookingHelper,
  /activeBookings \+ seatQuantity > classSession\.capacity/,
  "staff booking helper should reserve capacity for the full requested slot quantity",
)
assert.match(
  staffBookingHelper,
  /bookingGroupId = seatQuantity > 1/,
  "staff booking helper should group multi-slot bookings",
)
assert.match(
  staffBookingHelper,
  /requestedCurrency \|\| studio\.stripeCurrency/,
  "manual/offline staff payments should allow an explicit currency override",
)
assert.match(
  staffBookingHelper,
  /resolvePaymentProviderForStudio\(studio\)[\s\S]*resolveRyftPaymentRoute/,
  "saved-card staff bookings should route through the studio's selected provider",
)
assert.match(
  staffBookingHelper,
  /chargeRyftStoredPaymentMethod[\s\S]*result\.state !== "SUCCEEDED"/,
  "Ryft staff bookings should use authorized lineage and confirm only a captured charge",
)
assert.match(
  staffBookingHelper,
  /currentPayment\?\.status === "PROCESSING"[\s\S]*booking is held as pending/,
  "an uncertain Ryft staff charge must retain the pending booking and prevent a second charge",
)

assert.match(
  studioClassBookingRoute,
  /session\.user\.role !== "OWNER"/,
  "studio class add-booking route must be owner-only",
)
assert.match(
  studioClassBookingRoute,
  /"existing_credit"[\s\S]*"existing_comp"/,
  "studio class add-booking route should expose credit and no-charge owner modes",
)
assert.match(
  clientProfileBookingRoute,
  /fixedClientId: client\.id/,
  "client profile booking route should pin the booking to the viewed client",
)
assert.match(
  clientProfileBookingRoute,
  /"existing_external", "existing_card", "existing_credit", "existing_comp"/,
  "client profile booking route should support the requested owner booking modes",
)
assert.match(
  studioClientSearchRoute,
  /session\.user\.role !== "OWNER"/,
  "studio client search route must be owner-only",
)
assert.match(
  studioClientSearchRoute,
  /isGuest: false/,
  "studio owner client search should not return one-off guest records",
)
assert.match(
  teacherClientProfileBookingRoute,
  /fixedClientId: clientId/,
  "teacher client profile booking route should pin bookings to the viewed client",
)
assert.match(
  teacherClientProfileBookingRoute,
  /allowedTeacherId: session\.user\.teacherId/,
  "teacher client profile booking route should only book into that teacher's classes",
)
assert.match(
  teacherClientProfileBookingRoute,
  /allowedModes: \["existing_external", "existing_card", "existing_credit", "existing_comp"\]/,
  "teacher client profile booking route should expose the same authenticated staff collection modes as the class view",
)

assert.match(
  studioClassPage,
  /\/api\/studio\/schedule\/\$\{classSession\.id\}\/bookings/,
  "studio class page should post owner-created bookings to the owner route",
)
assert.match(
  studioClassPage,
  /Add client/,
  "studio class page should expose an Add client action",
)
assert.match(
  studioClassPage,
  /existing_credit[\s\S]*Debit one class credit/,
  "studio class modal should include the use-credit mode",
)
assert.match(
  studioClassPage,
  /existing_comp[\s\S]*Book without payment or credit/,
  "studio class modal should include the no-charge mode",
)
assert.match(
  clientProfilePage,
  /\/api\/studio\/clients\/\$\{resolvedParams\.clientId\}\/bookings/,
  "client profile should book the viewed client through the fixed-client route",
)
assert.match(
  clientProfilePage,
  /Book Into Class/,
  "client profile should expose a Book Into Class action",
)
assert.match(
  clientProfilePage,
  /existing_credit[\s\S]*existing_card[\s\S]*existing_comp/,
  "client profile modal should include credit, saved-card, and no-charge modes",
)
for (const source of [studioClassPage, clientProfilePage, teacherClassPage, teacherClientProfilePage]) {
  assert.match(source, /Slots to book/, "staff booking UI should expose slot quantity")
  assert.match(source, /Currency/, "staff booking UI should expose currency context or selection")
  assert.match(source, /quantity:/, "staff booking UI should send requested quantity to the API")
}
assert.match(
  teacherClientProfilePage,
  /\/api\/teacher\/clients\/\$\{clientId\}\/bookings/,
  "teacher client profile should post bookings to the fixed-client teacher route",
)

console.log("Studio owner booking logic passed")
