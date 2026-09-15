import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"
import ts from "typescript"

type Json = Record<string, unknown>
type StubResponse = { payload: Json; status: number; ok: boolean; json: () => Promise<Json> }
type BridgeResult =
  | { error: string; status: number }
  | { studio: { id: string; subdomain: string }; request: unknown; params: Promise<{ subdomain: string }> }
type RouteModule = { POST: (request: unknown) => Promise<StubResponse> }
type BridgeModule = { mobileClientBookingRequest: (request: unknown, body: Json) => Promise<BridgeResult> }

function load<T>(path: string, dependencies: Record<string, unknown>): T {
  const exports: Record<string, unknown> = {}
  runInNewContext(ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, require: (name: string) => {
    assert.ok(name in dependencies, `Unexpected dependency: ${name}`)
    return dependencies[name]
  }, URL, console })
  return exports as T
}

const response = (payload: Json, options?: { status?: number }): StubResponse => ({
  payload,
  status: options?.status || 200,
  ok: !options?.status || options.status < 400,
  json: async () => payload,
})

let authorized = true
let price = 20
let provider = true
let lastSelection: Json = {}
let creditCalls = 0
let paymentCalls = 0
const deps = {
  "next/server": { NextResponse: { json: response } },
  "@/lib/db": { db: {
    classSession: { findFirst: async ({ where }: { where: { id: string; studioId: string } }) => {
      assert.equal(where.studioId, "reformed")
      return where.id === "class" ? { locationId: "location", classType: { price } } : null
    } },
    paymentRoute: { findFirst: async () => provider ? { id: "route" } : null },
  } },
  "@/lib/mobile-client-booking-request": { mobileClientBookingRequest: async (_: unknown, selection: Json): Promise<BridgeResult> => {
    lastSelection = selection
    return authorized
      ? { studio: { id: "reformed", subdomain: "reformed" }, request: selection, params: Promise.resolve({ subdomain: "reformed" }) }
      : { error: "Invalid mobile session", status: 401 }
  } },
  "@/lib/stripe-payment-processor": { isBackupStripeRequestedForStudio: () => false },
  "@/lib/payments/provider-platform-runtime": { paymentProviderRuntimeEnvironment: () => "TEST" },
  "@/app/api/booking/[subdomain]/book/route": { POST: async () => { creditCalls++; return response({ success: true, quantity: 3 }) } },
  "@/app/api/booking/[subdomain]/create-payment-intent/route": { POST: async () => { paymentCalls++; return response({ checkout: { checkoutId: "checkout" }, quantity: 3 }) } },
}
const route = load<RouteModule>("src/app/api/mobile/schedule/book-seats/route.ts", deps)
const post = (body: Json) => route.POST({ json: async () => body, nextUrl: new URL("https://www.thecurrent.app/api/mobile/schedule/book-seats") })

async function main() {
  let role = "CLIENT"
  let actorType = "CLIENT"
  let valid = true
  let clientExists = true
  let signedIdentity: Json = {}
  const bridge = load<BridgeModule>("src/lib/mobile-client-booking-request.ts", {
    "next/server": { NextRequest: class { constructor(public url: string, public options: { body: string; headers: Record<string, string> }) {} } },
    "@/lib/db": { db: { client: { findFirst: async ({ where }: { where: { id: string; studioId: string } }) => {
      assert.equal(where.id, "client")
      assert.equal(where.studioId, "reformed")
      return clientExists
        ? { id: "client", email: "current@example.test", firstName: "Current", lastName: "Client", isActive: true }
        : null
    } } } },
    "@/lib/client-auth": { createClientToken: (identity: Json) => { signedIdentity = identity; return "internal-token" } },
    "@/lib/mobile-auth-context": { resolveMobileStudioAuthContext: async () => valid ? {
      ok: true, studio: { id: "reformed", subdomain: "reformed" },
      decoded: { role, actorType, clientId: "client", sub: "client", email: "stale@example.test", firstName: "Stale", lastName: "Token" },
    } : { ok: false } },
  })
  const request = { url: "https://www.thecurrent.app/api/mobile/schedule/book-seats", headers: { get: () => "Bearer native-token" } }
  const statusOf = (result: BridgeResult) => ("error" in result ? result.status : 200)
  valid = false
  assert.equal(statusOf(await bridge.mobileClientBookingRequest(request, {})), 401)
  valid = true
  role = "OWNER"
  assert.equal(statusOf(await bridge.mobileClientBookingRequest(request, {})), 403)
  role = "CLIENT"
  actorType = "USER"
  assert.equal(statusOf(await bridge.mobileClientBookingRequest(request, {})), 403)
  actorType = "CLIENT"
  clientExists = false
  assert.equal(statusOf(await bridge.mobileClientBookingRequest(request, {})), 401, "A deleted client cannot book")
  clientExists = true
  const authenticated = await bridge.mobileClientBookingRequest(request, { clientEmail: "spoof@example.test", quantity: 3 })
  assert.ok(!("error" in authenticated))
  const internalRequest = authenticated.request as { options: { body: string; headers: Record<string, string> } }
  const forwarded = JSON.parse(internalRequest.options.body)
  assert.equal(signedIdentity.clientId, "client")
  assert.equal(signedIdentity.studioId, "reformed")
  assert.equal(signedIdentity.email, "current@example.test", "The internal token uses the current client record")
  assert.equal(forwarded.clientEmail, "current@example.test", "Request-supplied identity is replaced by the client record")
  assert.equal(forwarded.clientFirstName, "Current")
  assert.equal(forwarded.quantity, 3)
  assert.equal(internalRequest.options.headers.authorization, "Bearer internal-token")

  for (const quantity of [0, 1, 11, 1.5, "3", null]) {
    assert.equal((await post({ classSessionId: "class", quantity })).status, 400)
  }
  assert.equal(creditCalls + paymentCalls, 0)
  authorized = false
  assert.equal((await post({ classSessionId: "class", quantity: 3 })).status, 401)
  authorized = true
  assert.equal((await post({ classSessionId: "other-studio-class", quantity: 3 })).status, 404)
  assert.equal(creditCalls + paymentCalls, 0)
  const credit = await post({ classSessionId: "class", quantity: 3, useCredit: true, clientId: "attacker", classSessionIds: ["other"], preventDuplicateBooking: false, bookingType: "gift" })
  assert.equal(credit.payload.success, true)
  assert.equal(creditCalls, 1)
  assert.equal(lastSelection.quantity, 3)
  assert.equal(lastSelection.preventDuplicateBooking, true)
  assert.equal(lastSelection.bookingType, "single", "Unknown booking types fall back to single")
  assert.equal(lastSelection.clientId, undefined)
  assert.equal(lastSelection.classSessionIds, undefined)
  price = 0
  await post({ classSessionId: "class", quantity: 3 })
  assert.equal(creditCalls, 2, "Free group bookings use the atomic booking transaction")
  price = 20
  const paid = await post({ classSessionId: "class", quantity: 3, bookingType: "pack", offerId: "pack-5", paymentAttemptId: "attempt-123" })
  assert.equal(paid.payload.success, false, "Starting payment must never report the group booked")
  assert.equal(paid.payload.requiresProviderCheckout, true)
  assert.equal(lastSelection.paymentAttemptId, "attempt-123")
  assert.equal(lastSelection.offerId, "pack-5")
  assert.equal(lastSelection.checkoutPresentation, "EMBEDDED_WEB")
  assert.equal(paymentCalls, 1)
  provider = false
  const fallback = await post({ classSessionId: "class", quantity: 3, bookingType: "pack", offerId: "pack-5" })
  assert.equal(fallback.payload.requiresWebCheckout, true)
  const url = new URL(fallback.payload.checkoutUrl as string)
  assert.equal(url.searchParams.get("quantity"), "3")
  assert.equal(url.searchParams.get("offerId"), "pack-5")
  assert.equal(url.searchParams.get("source"), "mobile")
  assert.equal(paymentCalls, 1, "Legacy handoff must happen before starting a payment")
  console.log("Mobile booking parity route tests passed")
}
main().catch((error) => { console.error(error); process.exitCode = 1 })
