import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { runInNewContext } from "node:vm"
import ts from "typescript"
import { MOBILE_REFERRALS_NOT_LIVE, fillReferralShareMessage, toMobileReferralResponse } from "../../src/lib/mobile-referrals"

// Refer a friend in the members' apps (GET /api/mobile/referrals): the same link, sentence, counts and
// rewards as the website's box, as ready-to-show text. Members only; nothing is made when it isn't live;
// the studio comes from the app login, never the request.

const root = process.cwd()
const read = (path: string) => readFileSync(join(root, path), "utf8")

type Response = { status: number; payload: Record<string, unknown> }
type Handler = (request: unknown) => Promise<Response>

function loadRoute(file: string, dependencies: Record<string, unknown>) {
  const exports: Record<string, Handler> = {}
  runInNewContext(
    ts.transpileModule(read(file), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    {
      exports,
      console: { ...console, error: () => undefined },
      require: (name: string) => {
        assert.ok(name in dependencies, `Unexpected dependency ${name}`)
        return dependencies[name]
      },
    }
  )
  return exports
}

type LiveSummary = Extract<Parameters<typeof toMobileReferralResponse>[0], { enabled: true }>

const liveSummary: LiveSummary = {
  enabled: true,
  offer: "Share your link. When a friend joins and books their first class, you get 20% off.",
  reward: "20% off",
  shareMessage: "I love my classes at {{studioName}}. Join with my link:",
  link: { code: "MARY7K2Q", url: "https://www.thecurrent.app/r/MARY7K2Q" },
  friendsJoined: 3,
  friendsCounted: 1,
  rewards: [
    { id: "r1", code: "THANKS-AAAA", description: "20% off", expiresAt: "2026-12-03T00:00:00.000Z", expiryLabel: "3 December 2026", used: false, expired: false },
    { id: "r2", code: "THANKS-BBBB", description: "20% off", expiresAt: "2026-10-01T00:00:00.000Z", expiryLabel: "1 October 2026", used: true, expired: true },
    { id: "r3", code: "THANKS-CCCC", description: "€10 off", expiresAt: "2026-10-01T00:00:00.000Z", expiryLabel: "1 October 2026", used: false, expired: true },
    { id: "r4", code: "THANKS-DDDD", description: "A free class", expiresAt: null, expiryLabel: "it's used", used: false, expired: false },
  ],
}

async function main() {
  // Shaping: the same words as the website's box.
  assert.equal(fillReferralShareMessage("Join me at {{ studioName }} and {{studioName}}", "Reformed"), "Join me at Reformed and Reformed")
  assert.deepEqual(toMobileReferralResponse({ enabled: false }, "Reformed"), { live: false })
  assert.deepEqual(toMobileReferralResponse({ ...liveSummary, link: null }, "Reformed"), { live: false }, "no link yet: nothing to share")
  const shaped = toMobileReferralResponse(liveSummary, "Reformed")
  assert.ok(shaped.live)
  assert.equal(shaped.url, "https://www.thecurrent.app/r/MARY7K2Q")
  assert.equal(shaped.code, "MARY7K2Q")
  assert.equal(shaped.offerSentence, liveSummary.offer)
  assert.equal(shaped.shareMessage, "I love my classes at Reformed. Join with my link:")
  assert.equal(shaped.shareText, "I love my classes at Reformed. Join with my link: https://www.thecurrent.app/r/MARY7K2Q")
  assert.equal(shaped.friendsJoined, 3)
  assert.equal(shaped.friendsCounted, 1)
  assert.equal(shaped.friendsLabel, "Friends joined: 3 · Counted: 1")
  assert.deepEqual(
    shaped.rewards,
    [
      { id: "r1", code: "THANKS-AAAA", description: "20% off", expiresLabel: "Use by 3 December 2026", used: false },
      { id: "r2", code: "THANKS-BBBB", description: "20% off", expiresLabel: "Use by 1 October 2026", used: true },
      { id: "r4", code: "THANKS-DDDD", description: "A free class", expiresLabel: "No end date", used: false },
    ],
    "unused codes that ran out are left out; used ones stay, marked used"
  )
  const blankMessage = toMobileReferralResponse({ ...liveSummary, shareMessage: "  " }, "Reformed")
  assert.ok(blankMessage.live)
  assert.equal(blankMessage.shareText, "https://www.thecurrent.app/r/MARY7K2Q")

  // The route, with every database and library call stubbed.
  let auth: Record<string, unknown> = {}
  let programLive = true
  let failWith: unknown = null
  let clientFound = true
  const calls: string[] = []
  const missingTable = new Error("missing table")
  const json = (payload: Record<string, unknown>, options?: { status?: number }) => ({ status: options?.status || 200, payload })
  const dependencies = {
    "next/server": { NextResponse: { json } },
    "@/lib/private-api-response": { privateJson: json },
    "@/lib/mobile-view-as": { isMobileViewAsSession: (decoded: { viewAsOwnerId?: string | null }) => Boolean(decoded.viewAsOwnerId) },
    "@/lib/mobile-referrals": { MOBILE_REFERRALS_NOT_LIVE, toMobileReferralResponse },
    "@/lib/mobile-auth-context": { resolveMobileStudioAuthContext: async () => auth },
    "@/lib/db": {
      db: {
        client: {
          findFirst: async ({ where }: { where: Record<string, unknown> }) => {
            calls.push("client")
            // The route runs in its own context, so compare as plain JSON.
            assert.equal(JSON.stringify(where), JSON.stringify({ id: "member-a", studioId: "studio-a", isActive: true }), "member looked up in the login's studio only")
            return clientFound ? { id: "member-a", firstName: "Mary" } : null
          },
        },
      },
    },
    "@/lib/referrals": {
      isMissingReferralTable: (error: unknown) => error === missingTable,
      loadLiveReferralProgram: async (studioId: string) => {
        calls.push(`program:${studioId}`)
        if (failWith) throw failWith
        return programLive ? { isActive: true } : null
      },
      getOrCreateReferralLink: async (studioId: string, client: { id: string; firstName: string }) => {
        calls.push(`link:${studioId}:${client.id}:${client.firstName}`)
        return { id: "link-1", clientId: client.id, code: "MARY7K2Q" }
      },
      loadMemberReferralSummary: async (studio: { id: string; timezone: string | null }, clientId: string) => {
        calls.push(`summary:${studio.id}:${studio.timezone}:${clientId}`)
        return liveSummary
      },
    },
    "@/lib/referral-split-test": {
      recordReferralVersionUse: async ({ studioId, link }: { studioId: string; link: { id: string } }) => {
        calls.push(`version:${studioId}:${link.id}`)
        return null
      },
    },
  }
  const route = loadRoute("src/app/api/mobile/referrals/route.ts", dependencies)
  const request = { headers: { get: () => "Bearer token" } }
  const studio = { id: "studio-a", name: "Reformed", subdomain: "reformed", timezone: "Europe/Dublin" }
  const member = { ok: true, studio, decoded: { actorType: "CLIENT", role: "CLIENT", sub: "member-a", clientId: "member-a", studioId: "studio-a" } }

  // Signed out or a bad login: the usual 401s, nothing touched.
  for (const reason of ["missing_token", "invalid_token", "studio_not_found"]) {
    auth = { ok: false, reason }
    const response = await route.GET(request)
    assert.equal(response.status, 401, reason)
    assert.equal(typeof response.payload.error, "string")
  }
  assert.deepEqual(calls, [])

  // Teachers, owners and "View as" sessions: not available, nothing made.
  for (const decoded of [
    { actorType: "USER", role: "OWNER", sub: "owner-1" },
    { actorType: "USER", role: "TEACHER", sub: "teacher-user", teacherId: "teacher-1" },
    { ...member.decoded, viewAsOwnerId: "owner-1" },
  ]) {
    auth = { ok: true, studio, decoded }
    const response = await route.GET(request)
    assert.equal(response.status, 200)
    assert.deepEqual(response.payload, { live: false })
  }
  assert.deepEqual(calls, [], "no lookups or links for non-members")

  // Programme not live: { live: false } and no link made.
  auth = member
  programLive = false
  assert.deepEqual((await route.GET(request)).payload, { live: false })
  assert.deepEqual(calls, ["client", "program:studio-a"])

  // Live: the link is got or made (as the website's "Get my link"), the split test version written, the summary shaped.
  calls.length = 0
  programLive = true
  const live = await route.GET(request)
  assert.equal(live.status, 200)
  assert.deepEqual(live.payload, toMobileReferralResponse(liveSummary, "Reformed"))
  assert.deepEqual(calls, [
    "client",
    "program:studio-a",
    "link:studio-a:member-a:Mary",
    "version:studio-a:link-1",
    "summary:studio-a:Europe/Dublin:member-a",
  ])

  // A member who no longer exists or is inactive: signed out, nothing made.
  calls.length = 0
  clientFound = false
  assert.equal((await route.GET(request)).status, 401)
  assert.deepEqual(calls, ["client"])
  clientFound = true

  // Before the database update: not live. Anything else: a plain error.
  calls.length = 0
  failWith = missingTable
  assert.deepEqual((await route.GET(request)).payload, { live: false })
  failWith = new Error("boom")
  const failed = await route.GET(request)
  assert.equal(failed.status, 500)
  assert.equal(failed.payload.error, "Refer a friend could not be loaded.")
  failWith = null

  // Wiring: the studio comes from the token, the response is private, and the reward maths stays in the library.
  const source = read("src/app/api/mobile/referrals/route.ts")
  assert.doesNotMatch(source, /searchParams|request\.json|subdomain|nextUrl/, "never takes the studio or member from the request")
  assert.match(source, /resolveMobileStudioAuthContext\(request\.headers\.get\("authorization"\)\)/)
  assert.doesNotMatch(source, /NextResponse\.json/, "personal data goes out with no-store headers")
  assert.doesNotMatch(read("src/lib/mobile-referrals.ts"), /from "\.\/db"|percentOff|amountOffMinor/, "no database or reward maths in the app shaping")
  assert.doesNotMatch(source, /export async function (POST|PUT|PATCH|DELETE)/, "read-and-make-link only")

  // The apps call the new route and nothing else for it, and only members see the entry.
  assert.match(read("mobile/src/lib/api.ts"), /"\/api\/mobile\/referrals", \{ method: "GET", token \}/)
  assert.match(read("ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/NativeFeatureClient.swift"), /\/api\/mobile\/referrals/)
  assert.match(read("mobile/app/(app)/profile.tsx"), /isClient \? <ReferFriendEntry/)
  assert.match(read("ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/NativeLiveRootScreens.swift"), /role == \.client, let context[\s\S]{0,120}ReferFriendProfileEntry/)

  console.log("Mobile refer a friend route and shaping tests passed")
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
