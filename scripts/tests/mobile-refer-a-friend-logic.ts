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
  const shaped = toMobileReferralResponse(liveSummary, "Reformed")
  assert.ok(shaped.live)
  assert.equal(shaped.url, "https://www.thecurrent.app/r/MARY7K2Q")
  assert.equal(shaped.code, "MARY7K2Q")
  assert.equal(shaped.offerSentence, liveSummary.offer)
  assert.equal(shaped.shareMessage, "I love my classes at Reformed. Join with my link:")
  assert.equal(shaped.shareText, "I love my classes at Reformed. Join with my link: https://www.thecurrent.app/r/MARY7K2Q")
  assert.equal(shaped.friendsJoined, 3)
  assert.equal(shaped.friendsCounted, 1)
  assert.equal(shaped.friendsLabel, "Friends joined: 3", "counted is confusing for members, so it is sent but not in the label")
  assert.equal(shaped.rewardsHint, "Use a code when you book.")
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
  // Live with no link yet: still live (Profile shows the entry), link fields empty, everything else ready.
  const noLink = toMobileReferralResponse({ ...liveSummary, link: null }, "Reformed")
  assert.ok(noLink.live)
  assert.equal(noLink.url, null)
  assert.equal(noLink.code, null)
  assert.equal(noLink.shareText, null)
  assert.equal(noLink.shareMessage, "I love my classes at Reformed. Join with my link:")
  assert.equal(noLink.offerSentence, liveSummary.offer)

  // The route, with every database and library call stubbed. Links live in a map, as in the table.
  let auth: Record<string, unknown> = {}
  let programLive = true
  let failWith: unknown = null
  let clientFound = true
  let linksMade = 0
  const links = new Map<string, { id: string; clientId: string; code: string }>()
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
      // The real get-or-create: one link per member, made the first time.
      getOrCreateReferralLink: async (studioId: string, client: { id: string; firstName: string }) => {
        calls.push(`link:${studioId}:${client.id}:${client.firstName}`)
        const existing = links.get(client.id)
        if (existing) return existing
        linksMade += 1
        const link = { id: "link-1", clientId: client.id, code: "MARY7K2Q" }
        links.set(client.id, link)
        return link
      },
      // The real summary reads only: off when the programme is off, the link only if one exists.
      loadMemberReferralSummary: async (studio: { id: string; timezone: string | null }, clientId: string) => {
        calls.push(`summary:${studio.id}:${studio.timezone}:${clientId}`)
        if (failWith) throw failWith
        if (!programLive) return { enabled: false }
        const link = links.get(clientId)
        return { ...liveSummary, link: link ? { code: link.code, url: `https://www.thecurrent.app/r/${link.code}` } : null }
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

  for (const method of ["GET", "POST"] as const) {
    // Signed out or a bad login: the usual 401s, nothing touched.
    for (const reason of ["missing_token", "invalid_token", "studio_not_found"]) {
      auth = { ok: false, reason }
      const response = await route[method](request)
      assert.equal(response.status, 401, `${method} ${reason}`)
      assert.equal(typeof response.payload.error, "string")
    }
    // Teachers, owners and "View as" sessions: not available, nothing looked up or made.
    for (const decoded of [
      { actorType: "USER", role: "OWNER", sub: "owner-1" },
      { actorType: "USER", role: "TEACHER", sub: "teacher-user", teacherId: "teacher-1" },
      { ...member.decoded, viewAsOwnerId: "owner-1" },
    ]) {
      auth = { ok: true, studio, decoded }
      const response = await route[method](request)
      assert.equal(response.status, 200)
      assert.deepEqual(response.payload, { live: false }, `${method} ${decoded.role} ${"viewAsOwnerId" in decoded ? "view as" : ""}`)
    }
    assert.deepEqual(calls, [], `${method}: no lookups or links for non-members`)

    // Programme off: { live: false } and no link made.
    auth = member
    programLive = false
    assert.deepEqual((await route[method](request)).payload, { live: false })
    assert.equal(linksMade, 0, `${method} with the programme off makes nothing`)
    programLive = true
    calls.length = 0
  }

  // GET (Profile's check) reads only, even when live: entry shown, no link made, link fields empty.
  for (let index = 0; index < 3; index += 1) {
    const readBack = await route.GET(request)
    assert.equal(readBack.status, 200)
    assert.deepEqual(readBack.payload, toMobileReferralResponse({ ...liveSummary, link: null }, "Reformed"))
    assert.equal(readBack.payload.live, true)
    assert.equal(readBack.payload.url, null)
  }
  assert.equal(linksMade, 0, "opening Profile never makes a link")
  assert.ok(!calls.some((call) => call.startsWith("link:") || call.startsWith("version:")), "GET never gets-or-creates or writes a version")
  calls.length = 0

  // POST (opening the screen): the link is made once (as the website's "Get my link"), the split test
  // version written, the full payload returned. Again: the same link, nothing new made.
  const made = await route.POST(request)
  assert.equal(made.status, 200)
  assert.deepEqual(made.payload, toMobileReferralResponse(liveSummary, "Reformed"))
  assert.deepEqual(calls, [
    "client",
    "program:studio-a",
    "link:studio-a:member-a:Mary",
    "version:studio-a:link-1",
    "summary:studio-a:Europe/Dublin:member-a",
  ])
  const again = await route.POST(request)
  assert.deepEqual(again.payload, made.payload)
  assert.equal(linksMade, 1, "POST is idempotent: one link per member")
  // Once the link exists, GET shows it (still making nothing).
  assert.deepEqual((await route.GET(request)).payload, made.payload)
  assert.equal(linksMade, 1)

  // A member who no longer exists or is inactive: signed out, nothing made.
  calls.length = 0
  clientFound = false
  assert.equal((await route.GET(request)).status, 401)
  assert.equal((await route.POST(request)).status, 401)
  assert.deepEqual(calls, ["client", "client"])
  clientFound = true

  // Before the database update: not live. Anything else: a plain error.
  failWith = missingTable
  assert.deepEqual((await route.GET(request)).payload, { live: false })
  assert.deepEqual((await route.POST(request)).payload, { live: false })
  failWith = new Error("boom")
  const failedRead = await route.GET(request)
  assert.equal(failedRead.status, 500)
  assert.equal(failedRead.payload.error, "Refer a friend could not be loaded.")
  const failedMake = await route.POST(request)
  assert.equal(failedMake.status, 500)
  assert.equal(failedMake.payload.error, "Your link could not be made. Please try again.")
  failWith = null

  // Wiring: the studio comes from the token, the response is private, and the reward maths stays in the library.
  const source = read("src/app/api/mobile/referrals/route.ts")
  assert.doesNotMatch(source, /searchParams|request\.json|subdomain|nextUrl/, "never takes the studio or member from the request")
  assert.match(source, /resolveMobileStudioAuthContext\(request\.headers\.get\("authorization"\)\)/)
  assert.doesNotMatch(source, /NextResponse\.json/, "personal data goes out with no-store headers")
  assert.doesNotMatch(read("src/lib/mobile-referrals.ts"), /from "\.\/db"|percentOff|amountOffMinor/, "no database or reward maths in the app shaping")
  assert.doesNotMatch(source, /export async function (PUT|PATCH|DELETE)/, "read, and make the link, only")
  const getHandler = source.slice(source.indexOf("export async function GET"), source.indexOf("export async function POST"))
  assert.doesNotMatch(getHandler, /getOrCreateReferralLink|recordReferralVersionUse/, "GET never makes a link")

  // The apps: Profile reads only (GET); the link is made only from the Refer a friend screen (POST).
  const androidApi = read("mobile/src/lib/api.ts")
  assert.match(androidApi, /"\/api\/mobile\/referrals", \{ method: "GET", token \}/)
  assert.match(androidApi, /"\/api\/mobile\/referrals", \{ method: "POST", token \}/)
  const androidScreens = read("mobile/src/components/refer-friend.tsx")
  const androidEntry = androidScreens.slice(androidScreens.indexOf("export function ReferFriendEntry"), androidScreens.indexOf("export function ReferFriendScreen"))
  assert.match(androidEntry, /mobileApi\s*\.referrals\(token\)/)
  assert.doesNotMatch(androidEntry, /createReferralLink/, "Android Profile never makes a link")
  assert.match(androidScreens.slice(androidScreens.indexOf("export function ReferFriendScreen")), /mobileApi\.createReferralLink\(token\)/)
  assert.doesNotMatch(read("mobile/app/(app)/profile.tsx"), /createReferralLink/)
  assert.match(read("mobile/app/(app)/profile.tsx"), /isClient \? <ReferFriendEntry/)

  const swiftClient = read("ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/NativeFeatureClient.swift")
  assert.match(swiftClient, /fetchReferrals[\s\S]{0,200}\/api\/mobile\/referrals"\), method: "GET"/)
  assert.match(swiftClient, /createReferralLink[\s\S]{0,200}\/api\/mobile\/referrals"\), method: "POST"/)
  const profileSwift = read("ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/NativeLiveRootScreens.swift")
  assert.match(profileSwift, /role == \.client, let context[\s\S]{0,120}ReferFriendProfileEntry/)
  assert.doesNotMatch(profileSwift, /createReferralLink/, "iPhone Profile never makes a link")
  const referSwift = read("ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/ReferFriend.swift")
  assert.match(referSwift.slice(referSwift.indexOf("struct ReferFriendSheet")), /createReferralLink/)
  assert.doesNotMatch(referSwift.slice(0, referSwift.indexOf("struct ReferFriendSheet")), /createReferralLink/)
  // iPhone: Copy link keeps its height when it says "Copied" (both labels laid out, one hidden).
  assert.match(
    referSwift,
    /ZStack \{\s*Label\("Copy link", systemImage: "doc\.on\.doc"\)\s*\.opacity\(copied \? 0 : 1\)[\s\S]{0,80}Label\("Copied", systemImage: "checkmark"\)\s*\.opacity\(copied \? 1 : 0\)/
  )
  assert.doesNotMatch(referSwift, /Label\(copied \? "Copied" : "Copy link"/, "no label that swaps its icon (and its height)")

  // Android: the phone's back button on the Refer a friend screen goes to Profile (like the header's
  // back arrow), only while the screen is showing. The real screen runs with React and the app stubbed.
  {
    const navigations: string[] = []
    const focusEffects: Array<() => void | (() => void)> = []
    const backListeners: Array<{ event: string; handler: () => boolean; removed: boolean }> = []
    const router = { navigate: (path: string) => navigations.push(path), push: (path: string) => navigations.push(`push:${path}`) }
    const color = new Proxy({}, { get: () => "#123456" })
    const screenModule: Record<string, () => unknown> = {}
    runInNewContext(
      ts.transpileModule(read("mobile/src/components/refer-friend.tsx"), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
      }).outputText,
      {
        exports: screenModule,
        console,
        setTimeout,
        clearTimeout,
        require: (name: string) => {
          const modules: Record<string, unknown> = {
            react: {
              useState: (initial: unknown) => [typeof initial === "function" ? (initial as () => unknown)() : initial, () => undefined],
              useCallback: (fn: unknown) => fn,
              useEffect: () => undefined,
              useMemo: (fn: () => unknown) => fn(),
              useRef: (current: unknown) => ({ current }),
            },
            "react/jsx-runtime": { jsx: (type: unknown, props: unknown) => ({ type, props }), jsxs: (type: unknown, props: unknown) => ({ type, props }), Fragment: "Fragment" },
            "expo-router": { useRouter: () => router, useFocusEffect: (effect: () => void | (() => void)) => focusEffects.push(effect) },
            "react-native": {
              BackHandler: {
                addEventListener: (event: string, handler: () => boolean) => {
                  const listener = { event, handler, removed: false }
                  backListeners.push(listener)
                  return { remove: () => (listener.removed = true) }
                },
              },
              StyleSheet: { create: (styles: unknown) => styles },
              ActivityIndicator: "ActivityIndicator", Clipboard: { setString: () => undefined }, Pressable: "Pressable", RefreshControl: "RefreshControl",
              ScrollView: "ScrollView", Share: { share: async () => undefined }, Text: "Text", View: "View",
            },
            "@expo/vector-icons": { Ionicons: "Ionicons" },
            "@/src/context/auth-context": { useAuth: () => ({ token: "member-token", user: { role: "CLIENT" } }) },
            "@/src/lib/api": { mobileApi: { createReferralLink: async () => ({ live: false }), referrals: async () => ({ live: false }) } },
            "@/src/lib/theme": { getStudioPrimaryColor: () => "#123456", getStudioThemeColors: () => color, withOpacity: (value: string) => value },
          }
          assert.ok(name in modules, `Unexpected dependency ${name}`)
          return modules[name]
        },
      }
    )
    screenModule.ReferFriendScreen()
    assert.equal(backListeners.length, 0, "nothing is taken over until the screen is showing")
    const cleanups = focusEffects.map((effect) => effect())
    const back = backListeners.filter((listener) => listener.event === "hardwareBackPress")
    assert.equal(back.length, 1, "one back button handler while the screen shows")
    assert.equal(back[0].handler(), true, "the back press is handled here, not by the tabs (which go Home)")
    assert.deepEqual(navigations, ["/(app)/profile"], "back goes to Profile")
    for (const cleanup of cleanups) if (typeof cleanup === "function") cleanup()
    assert.equal(back[0].removed, true, "leaving the screen hands the back button back")
    assert.match(read("mobile/app/(app)/_layout.tsx"), /name="refer-a-friend"[\s\S]{0,600}router\.navigate\("\/\(app\)\/profile" as never\)/, "the header's back arrow goes to the same place")
  }

  console.log("Mobile refer a friend route and shaping tests passed")
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
