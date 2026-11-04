import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Prisma } from "@prisma/client"
import {
  CALLBACK_ORIGIN_MESSAGES,
  INSTAGRAM_CONNECT_ERRORS,
  canConnectSocialAccount,
  checkCallbackOrigin,
  checkConnectSession,
  describeInstagramConnectError,
  instagramLoginState,
  isInstagramConnectSite,
  isSameSite,
  resolveSocialCallbackUrl,
} from "../../src/lib/social/instagram-connect"
import {
  buildMetaSignedRequest,
  createDeletionConfirmationCode,
  parseMetaSignedRequest,
  readDeletionConfirmationCode,
} from "../../src/lib/social/meta-signed-request"

const root = join(__dirname, "..", "..")
const read = (path: string) => readFileSync(join(root, path), "utf8")

// The routes and the account helpers import "@/..." and the database. Point "@/" at src and swap the
// database for the in-memory one below, so the real Deauthorize / Data deletion code runs here
// without touching any database or Instagram.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require("node:module") as {
  _resolveFilename: (request: string, parent: unknown, isMain: boolean, options?: unknown) => string
}
const originalResolveFilename = Module._resolveFilename
Module._resolveFilename = function resolveFilename(request: string, parent: unknown, isMain: boolean, options?: unknown) {
  return originalResolveFilename.call(this, request.startsWith("@/") ? join(root, "src", request.slice(2)) : request, parent, isMain, options)
}
const WWW_CALLBACK = "https://www.thecurrent.app/api/social-media/oauth/callback/instagram"

// ---------------------------------------------------------------------------------------------
// 1. Callback address follows the site the owner is on

// Live: the override matches, so it is used as-is.
assert.equal(resolveSocialCallbackUrl({ requestOrigin: "https://www.thecurrent.app", override: WWW_CALLBACK, platform: "INSTAGRAM" }), WWW_CALLBACK)
// thecurrent.app is an alias of www (it forwards there), so the registered www address is kept.
assert.equal(resolveSocialCallbackUrl({ requestOrigin: "https://thecurrent.app", override: WWW_CALLBACK, platform: "INSTAGRAM" }), WWW_CALLBACK)
// A branch preview shares the live override; it must use its own address instead of www.
assert.equal(
  resolveSocialCallbackUrl({ requestOrigin: "https://pilates-v4-git-feature-soulflow.vercel.app", override: WWW_CALLBACK, platform: "INSTAGRAM" }),
  "https://pilates-v4-git-feature-soulflow.vercel.app/api/social-media/oauth/callback/instagram"
)
// Staging with the live override (or none) uses staging.
assert.equal(
  resolveSocialCallbackUrl({ requestOrigin: "https://staging.thecurrent.app", override: WWW_CALLBACK, platform: "INSTAGRAM" }),
  "https://staging.thecurrent.app/api/social-media/oauth/callback/instagram"
)
assert.equal(
  resolveSocialCallbackUrl({ requestOrigin: "https://staging.thecurrent.app", override: null, platform: "INSTAGRAM" }),
  "https://staging.thecurrent.app/api/social-media/oauth/callback/instagram"
)
// The old dead codex preview override is ignored everywhere except on that preview itself.
assert.equal(
  resolveSocialCallbackUrl({
    requestOrigin: "https://www.thecurrent.app",
    override: "https://pilates-v4-git-codex-inspiration-auto-dm-soulflow.vercel.app/api/social-media/oauth/callback/instagram",
    platform: "INSTAGRAM",
  }),
  WWW_CALLBACK
)
// A configured value with a hidden line break still counts; junk is ignored.
assert.equal(resolveSocialCallbackUrl({ requestOrigin: "https://www.thecurrent.app", override: `${WWW_CALLBACK}\n`, platform: "INSTAGRAM" }), WWW_CALLBACK)
assert.equal(resolveSocialCallbackUrl({ requestOrigin: "https://www.thecurrent.app", override: "not a url", platform: "INSTAGRAM" }), WWW_CALLBACK)
// Local dev: localhost and 127.0.0.1 on the same port are the same site; another port is not.
assert.equal(
  resolveSocialCallbackUrl({ requestOrigin: "http://localhost:3000", override: "http://127.0.0.1:3000/api/social-media/oauth/callback/instagram", platform: "INSTAGRAM" }),
  "http://127.0.0.1:3000/api/social-media/oauth/callback/instagram"
)
assert.equal(
  resolveSocialCallbackUrl({ requestOrigin: "http://localhost:3000", override: "http://localhost:4000/api/social-media/oauth/callback/instagram", platform: "INSTAGRAM" }),
  "http://localhost:3000/api/social-media/oauth/callback/instagram"
)
assert.equal(resolveSocialCallbackUrl({ requestOrigin: "https://www.thecurrent.app", platform: "TIKTOK" }), "https://www.thecurrent.app/api/social-media/oauth/callback/tiktok")
assert.equal(isSameSite("https://www.thecurrent.app", "http://www.thecurrent.app"), false)
assert.equal(isSameSite("https://staging.thecurrent.app", "https://www.thecurrent.app"), false)

// Which sites may connect at all.
for (const allowed of ["https://www.thecurrent.app", "https://thecurrent.app", "https://staging.thecurrent.app", "http://localhost:3111", "http://127.0.0.1:3000", "http://app.localhost:3000"]) {
  assert.equal(isInstagramConnectSite(allowed), true, allowed)
}
for (const blocked of [
  "https://pilates-v4-git-staging-soulflow.vercel.app",
  "https://pilates-v4-abc123-soulflow.vercel.app",
  "http://www.thecurrent.app",
  "https://www.thecurrent.app.evil.example",
  "https://evilthecurrent.app",
  "",
  null,
]) {
  assert.equal(isInstagramConnectSite(blocked), false, String(blocked))
}

// The callback refuses a login that started on another copy of CURRENT.
assert.deepEqual(checkCallbackOrigin({ authorizeRedirectUri: WWW_CALLBACK, callbackOrigin: "https://www.thecurrent.app" }), { ok: true })
assert.deepEqual(checkCallbackOrigin({ authorizeRedirectUri: WWW_CALLBACK, callbackOrigin: "https://staging.thecurrent.app" }), { ok: false, reason: "different_site" })
assert.deepEqual(
  checkCallbackOrigin({ authorizeRedirectUri: "https://pilates-v4-git-x-soulflow.vercel.app/api/social-media/oauth/callback/instagram", callbackOrigin: "https://www.thecurrent.app" }),
  { ok: false, reason: "different_site" }
)
// Exact origin only at the callback (Meta returns to exactly the registered address, so no aliases here).
assert.deepEqual(checkCallbackOrigin({ authorizeRedirectUri: WWW_CALLBACK, callbackOrigin: "https://thecurrent.app" }), { ok: false, reason: "different_site" })
assert.deepEqual(checkCallbackOrigin({ authorizeRedirectUri: null, callbackOrigin: "https://www.thecurrent.app" }), { ok: false, reason: "missing" })
assert.deepEqual(checkCallbackOrigin({ authorizeRedirectUri: "garbage", callbackOrigin: "https://www.thecurrent.app" }), { ok: false, reason: "missing" })

// Source guards: the callback checks the site before the session or any database call, and both
// routes use the shared rules.
const callbackSource = read("src/app/api/social-media/oauth/callback/[platform]/route.ts")
const originCheckAt = callbackSource.indexOf("checkCallbackOrigin(")
assert.ok(originCheckAt > 0, "callback checks the origin")
assert.ok(originCheckAt < callbackSource.indexOf("getSession()"), "origin is checked before the session")
assert.ok(originCheckAt < callbackSource.indexOf("db.socialMediaAccount"), "origin is checked before any database call")
assert.ok(callbackSource.indexOf("isInstagramConnectSite(") < callbackSource.indexOf("db.socialMediaAccount"))
assert.match(callbackSource, /exchangeInstagramCode\(request, code, statePayload\.authorizeRedirectUri\)/)
assert.match(callbackSource, /INSTAGRAM_CONNECT_ERRORS\.already_connected_elsewhere/)
assert.match(callbackSource, /INSTAGRAM_CONNECT_ERRORS\.studio_has_account/)
const startSource = read("src/app/api/social-media/oauth/start/route.ts")
assert.ok(startSource.indexOf("isInstagramConnectSite(") > 0 && startSource.indexOf("isInstagramConnectSite(") < startSource.indexOf("createSignedSocialOauthState("))
const oauthSource = read("src/lib/social/oauth.ts")
assert.match(oauthSource, /resolveSocialCallbackUrl\(/)
assert.doesNotMatch(oauthSource, /if \(config\.redirectUriOverride\) return config\.redirectUriOverride/)
// The scopes App Review must cover.
assert.match(
  oauthSource,
  /INSTAGRAM_DEFAULT_SCOPES =\s*"instagram_business_basic,instagram_business_manage_messages,instagram_business_content_publish"/
)

// Start and callback agree: the login link carries exactly the address saved in the signed state,
// and the code exchange repeats the state's address.
/* eslint-disable @typescript-eslint/no-require-imports */
const oauth = require("../../src/lib/social/oauth") as typeof import("../../src/lib/social/oauth")
/* eslint-enable @typescript-eslint/no-require-imports */
process.env.SOCIAL_INSTAGRAM_CLIENT_ID = "1465003121678193"
process.env.SOCIAL_INSTAGRAM_REDIRECT_URI = `${WWW_CALLBACK}\n`
type OauthRequest = Parameters<typeof oauth.resolveCallbackUrl>[0]
const fakeRequest = (origin: string) => ({ nextUrl: new URL(`${origin}/api/social-media/oauth/start`) }) as unknown as OauthRequest
assert.equal(oauth.resolveCallbackUrl(fakeRequest("https://www.thecurrent.app"), "INSTAGRAM"), WWW_CALLBACK)
assert.equal(
  oauth.resolveCallbackUrl(fakeRequest("https://staging.thecurrent.app"), "INSTAGRAM"),
  "https://staging.thecurrent.app/api/social-media/oauth/callback/instagram"
)
for (const origin of ["https://www.thecurrent.app", "https://staging.thecurrent.app"]) {
  const request = fakeRequest(origin)
  const redirectUri = oauth.resolveCallbackUrl(request, "INSTAGRAM")
  const link = new URL(oauth.buildAuthorizeUrl({ platform: "INSTAGRAM", request, state: "signed", redirectUri }))
  assert.equal(link.searchParams.get("redirect_uri"), redirectUri)
  assert.equal(link.searchParams.get("client_id"), "1465003121678193")
  assert.equal(link.searchParams.get("scope"), oauth.INSTAGRAM_DEFAULT_SCOPES)
  assert.equal(checkCallbackOrigin({ authorizeRedirectUri: redirectUri, callbackOrigin: origin }).ok, true, origin)
}
assert.match(startSource, /buildAuthorizeUrl\(\{[\s\S]*?redirectUri,[\s\S]*?\}\)/, "start passes the state's address into the login link")
assert.match(callbackSource, /exchangeTikTokCode\(request, code, statePayload\.authorizeRedirectUri\)/)

// The signed state (CSRF protection): only a state signed with our secret, for this platform, not expired.
process.env.SOCIAL_OAUTH_STATE_SECRET = "test-state-secret"
const statePayload = {
  userId: "user-owner-a",
  studioId: "studio-a",
  teacherId: null,
  ownerType: "STUDIO" as const,
  platform: "INSTAGRAM" as const,
  returnPath: "/studio/marketing/social?tab=tools",
  authorizeRedirectUri: WWW_CALLBACK,
}
const signedState = oauth.createSignedSocialOauthState(statePayload)
assert.equal(oauth.parseSignedSocialOauthState(signedState)?.studioId, "studio-a")
const [statePart, stateSignature] = signedState.split(".")
const editedState = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(statePart, "base64url").toString("utf8")), studioId: "studio-b" })).toString("base64url")
assert.equal(oauth.parseSignedSocialOauthState(`${editedState}.${stateSignature}`), null, "an edited state is refused")
assert.equal(oauth.parseSignedSocialOauthState(`${statePart}.${"0".repeat(stateSignature.length)}`), null)
assert.equal(oauth.parseSignedSocialOauthState(statePart), null)
assert.equal(oauth.parseSignedSocialOauthState(null), null)
assert.equal(oauth.parseSignedSocialOauthState(oauth.createSignedSocialOauthState(statePayload, -1)), null, "an expired state is refused")
process.env.SOCIAL_OAUTH_STATE_SECRET = "another-secret"
assert.equal(oauth.parseSignedSocialOauthState(signedState), null, "a state signed by another copy is refused")
process.env.SOCIAL_OAUTH_STATE_SECRET = "test-state-secret"

// Who may connect: the studio owner for the studio, a teacher for themselves.
const owner = { id: "user-owner-a", role: "OWNER", studioId: "studio-a", teacherId: null }
const teacher = { id: "user-teacher-t", role: "TEACHER", studioId: "studio-a", teacherId: "teacher-t" }
assert.equal(canConnectSocialAccount(owner, "STUDIO"), true)
assert.equal(canConnectSocialAccount(owner, "TEACHER"), false)
assert.equal(canConnectSocialAccount(teacher, "TEACHER"), true)
assert.equal(canConnectSocialAccount(teacher, "STUDIO"), false, "an instructor can't connect the studio's Instagram")
assert.equal(canConnectSocialAccount({ id: "hq", role: "HQ_ADMIN", studioId: "studio-a", teacherId: null }, "STUDIO"), false)
assert.equal(canConnectSocialAccount({ id: "sales", role: "SALES_AGENT", studioId: "studio-a", teacherId: null }, "STUDIO"), false)
assert.equal(canConnectSocialAccount({ id: "x", role: "OWNER", studioId: null, teacherId: null }, "STUDIO"), false)
assert.equal(canConnectSocialAccount(null, "STUDIO"), false)

// The callback saves the login only for the same person, studio and role as when Connect was pressed.
assert.equal(checkConnectSession(owner, statePayload), true)
assert.equal(checkConnectSession({ ...owner, id: "user-owner-b" }, statePayload), false, "another person's browser")
assert.equal(checkConnectSession({ ...owner, studioId: "studio-b" }, statePayload), false, "a studio can only connect to itself")
assert.equal(checkConnectSession({ ...owner, role: "TEACHER" }, statePayload), false)
assert.equal(checkConnectSession(null, statePayload), false)
const teacherState = { ...statePayload, userId: teacher.id, teacherId: "teacher-t", ownerType: "TEACHER" as const }
assert.equal(checkConnectSession(teacher, teacherState), true)
assert.equal(checkConnectSession({ ...teacher, teacherId: "teacher-u" }, teacherState), false)
assert.ok(
  callbackSource.indexOf("checkConnectSession(session.user, statePayload)") > 0 &&
    callbackSource.indexOf("checkConnectSession(session.user, statePayload)") < callbackSource.indexOf("exchangeInstagramCode("),
  "the callback checks the session before exchanging the code"
)
assert.match(startSource, /canConnectSocialAccount\(session\.user, ownerType\)/)
// Disconnecting the studio's account is owner-only too.
assert.match(read("src/app/api/social-media/accounts/route.ts"), /!account\.teacherId && !canConnectSocialAccount\(session\.user, "STUDIO"\)/)
// An account connected anywhere else is never taken over, even when it was disconnected in Instagram.
assert.match(callbackSource, /if \(existing && !ownedHere\)/)

// ---------------------------------------------------------------------------------------------
// 2. Meta's signed_request (Deauthorize and Data deletion callbacks)

const SECRET = "test-instagram-app-secret"
const good = buildMetaSignedRequest({ algorithm: "HMAC-SHA256", issued_at: 1762272000, user_id: "17841478667150502" }, SECRET)
const parsed = parseMetaSignedRequest(good, [SECRET])
assert.equal(parsed.ok, true)
if (parsed.ok) {
  assert.equal(parsed.payload.user_id, "17841478667150502")
  assert.equal(parsed.payload.algorithm, "HMAC-SHA256")
}
// Numeric user ids and a second (fallback) secret are fine.
const numeric = buildMetaSignedRequest({ algorithm: "HMAC-SHA256", user_id: 123456789 }, "meta-app-secret")
const numericParsed = parseMetaSignedRequest(numeric, [SECRET, "meta-app-secret"])
assert.equal(numericParsed.ok && numericParsed.payload.user_id, "123456789")
// Bad signature: wrong secret, or the payload edited after signing.
assert.deepEqual(parseMetaSignedRequest(good, ["another-secret"]), { ok: false, reason: "bad_signature" })
const [signature] = good.split(".")
const forgedPayload = Buffer.from(JSON.stringify({ algorithm: "HMAC-SHA256", user_id: "999" })).toString("base64url")
assert.deepEqual(parseMetaSignedRequest(`${signature}.${forgedPayload}`, [SECRET]), { ok: false, reason: "bad_signature" })
// Wrong algorithm is refused even with a valid signature.
const wrongAlgorithm = buildMetaSignedRequest({ algorithm: "HMAC-SHA1", user_id: "1" }, SECRET)
assert.deepEqual(parseMetaSignedRequest(wrongAlgorithm, [SECRET]), { ok: false, reason: "wrong_algorithm" })
const noAlgorithm = buildMetaSignedRequest({ user_id: "1" }, SECRET)
assert.deepEqual(parseMetaSignedRequest(noAlgorithm, [SECRET]), { ok: false, reason: "wrong_algorithm" })
// Malformed, missing, no user, no secret.
assert.deepEqual(parseMetaSignedRequest("", [SECRET]), { ok: false, reason: "missing" })
assert.deepEqual(parseMetaSignedRequest("abc", [SECRET]), { ok: false, reason: "malformed" })
assert.deepEqual(parseMetaSignedRequest("abc.def.ghi", [SECRET]), { ok: false, reason: "malformed" })
assert.deepEqual(parseMetaSignedRequest("abc.!!notbase64json", [SECRET]), { ok: false, reason: "malformed" })
assert.deepEqual(parseMetaSignedRequest(buildMetaSignedRequest({ algorithm: "HMAC-SHA256" }, SECRET), [SECRET]), { ok: false, reason: "no_user" })
assert.deepEqual(parseMetaSignedRequest(good, ["", undefined, null]), { ok: false, reason: "no_secret" })
// Meta's own documented example shape: signature over the still-encoded payload, base64url, no padding.
assert.doesNotMatch(good, /[=+/]/)

// Confirmation codes for the public status page.
const handledAt = new Date("2026-11-04T17:30:00Z")
const code = createDeletionConfirmationCode({ handledAt, removed: 1, secret: SECRET })
assert.match(code, /^[A-Z0-9]+$/, "Meta wants an alphanumeric code")
assert.deepEqual(readDeletionConfirmationCode(code, SECRET), { handledAt, removed: 1 })
assert.deepEqual(readDeletionConfirmationCode(code.toLowerCase(), SECRET), { handledAt, removed: 1 })
assert.equal(readDeletionConfirmationCode(code, "other-secret"), null)
assert.equal(readDeletionConfirmationCode(code.replace(/.$/, (last) => (last === "A" ? "B" : "A")), SECRET), null)
assert.equal(readDeletionConfirmationCode("", SECRET), null)
assert.equal(readDeletionConfirmationCode(code, ""), null)
assert.ok(!code.includes("17841478667150502"), "the code never carries the Instagram id")

// Routes wire the parser to the right secrets and answer in Meta's format.
const deletionSource = read("src/app/api/webhooks/social/instagram/data-deletion/route.ts")
assert.match(deletionSource, /parseMetaSignedRequest\(/)
assert.match(deletionSource, /confirmation_code: confirmationCode/)
assert.match(deletionSource, /\/data-deletion\/instagram/)
const deauthSource = read("src/app/api/webhooks/social/instagram/deauthorize/route.ts")
assert.match(deauthSource, /parseMetaSignedRequest\(/)
assert.match(deauthSource, /deauthorizeInstagramUser\(/)

// ---------------------------------------------------------------------------------------------
// 3. Meta's errors in plain words

const notTester = describeInstagramConnectError(
  "Instagram profile fetch failed. Meta accepted the login, but did not return a usable Instagram API profile for this account."
)
assert.equal(notTester.code, "not_tester")
assert.equal(notTester.message, "This Instagram account isn't approved for CURRENT yet. Ask CURRENT to add it — it takes a minute.")
assert.equal(describeInstagramConnectError("Instagram profile fetch failed (400): Unsupported request - method type: get").code, "not_tester")
assert.equal(describeInstagramConnectError("Insufficient Developer Role").code, "not_tester")

const personal = describeInstagramConnectError("The user is not an Instagram Business or Creator account")
assert.equal(personal.code, "personal_account")
assert.equal(personal.message, "Switch your Instagram to a Professional account first: Settings > Account type and tools. Then press Connect again.")
assert.equal(describeInstagramConnectError("Only Instagram professional accounts only are supported (account_type: PERSONAL)").code, "personal_account")

assert.equal(describeInstagramConnectError("access_denied").code, "cancelled")
assert.equal(describeInstagramConnectError("user_denied").code, "cancelled")
assert.equal(describeInstagramConnectError("Instagram token exchange failed (400): Error validating verification code. Please make sure your redirect_uri is identical").code, "wrong_address")
assert.equal(describeInstagramConnectError("Invalid or expired OAuth state").code, "login_expired")
assert.equal(describeInstagramConnectError("This authorization code has been used").code, "login_expired")
assert.equal(
  describeInstagramConnectError("OAuthException: Your account's future activity history off Meta technologies is currently turned off.").code,
  "off_meta_activity"
)
const unknown = describeInstagramConnectError("Something odd (500)")
assert.equal(unknown.code, "unknown")
assert.doesNotMatch(unknown.message, /500/, "raw text stays in the technical details")

// Already-plain sentences come back unchanged (the browser translates again).
for (const sentence of [...Object.values(INSTAGRAM_CONNECT_ERRORS), ...Object.values(CALLBACK_ORIGIN_MESSAGES)]) {
  assert.equal(describeInstagramConnectError(sentence).message, sentence)
}
for (const raw of ["Instagram profile fetch failed", "user_denied", "redirect_uri mismatch", "not a business account", "Something odd"]) {
  const once = describeInstagramConnectError(raw)
  assert.equal(describeInstagramConnectError(once.message).message, once.message, raw)
}
// The Connect feedback banner uses the same rules.
assert.match(read("src/components/social/social-oauth-feedback.tsx"), /describeInstagramConnectError\(/)

// ---------------------------------------------------------------------------------------------
// 4. Login health

const now = new Date("2026-11-04T12:00:00Z")
const days = (n: number) => new Date(now.getTime() + n * 24 * 3600 * 1000)
assert.equal(instagramLoginState({ isActive: true, isTestLogin: false, tokenExpiresAt: days(50), now }), "ok")
assert.equal(instagramLoginState({ isActive: true, isTestLogin: false, tokenExpiresAt: days(3), now }), "renewing_soon")
assert.equal(instagramLoginState({ isActive: true, isTestLogin: false, tokenExpiresAt: days(-1), now }), "expired")
assert.equal(instagramLoginState({ isActive: true, isTestLogin: true, tokenExpiresAt: days(50), now }), "test_mode")
assert.equal(instagramLoginState({ isActive: false, isTestLogin: false, tokenExpiresAt: days(50), now }), "disconnected")
assert.equal(instagramLoginState({ isActive: true, isTestLogin: false, tokenExpiresAt: null, now }), "ok")
// The renewal job covers every Instagram login, studio and teacher alike (no owner filter).
const runner = read("src/lib/instagram-stories/runner.ts")
const refresh = runner.slice(runner.indexOf("export async function refreshInstagramLogins"), runner.indexOf("export async function runInstagramStorySweep"))
assert.match(refresh, /platform: SocialPlatform\.INSTAGRAM/)
assert.doesNotMatch(refresh, /studioId|teacherId/)

// Safe to deploy before the SQL: the new table is only used inside try blocks that skip it when it
// is missing, and nothing else (Connect, replies, story posting) reads it.
const admin = read("src/lib/social/instagram-account-admin.ts")
const loginIdCalls = [...admin.matchAll(/db\.instagramLoginId\./g)].map((match) => match.index ?? 0)
assert.ok(loginIdCalls.length >= 3)
for (const at of loginIdCalls) {
  const before = admin.slice(Math.max(0, at - 220), at)
  const after = admin.slice(at, at + 600)
  assert.match(before, /try \{/, "login-id query sits in a try block")
  assert.match(after, /isMissingTable\(error\)/, "and skips a missing table")
}
for (const path of [
  "src/app/api/social-media/oauth/callback/[platform]/route.ts",
  "src/app/api/social-media/accounts/route.ts",
  "src/lib/instagram-stories/runner.ts",
  "src/lib/instagram-stories/store.ts",
  "src/lib/social/instagram-webhooks.ts",
]) {
  assert.doesNotMatch(read(path), /instagramLoginId/, `${path} does not depend on the new table`)
}

// The SQL is additive and safe to run twice.
const sql = read("prisma/sql/add_instagram_login_ids.sql")
assert.match(sql, /CREATE TABLE IF NOT EXISTS "InstagramLoginId"/)
assert.match(sql, /ENABLE ROW LEVEL SECURITY/)
assert.doesNotMatch(sql, /\bDROP\b|\bDELETE\b|\bUPDATE\b/i)

// ---------------------------------------------------------------------------------------------
// 5. Deauthorize and Data deletion, run against an in-memory database

type Row = Record<string, unknown>
function matches(row: Row, where: Row | undefined): boolean {
  if (!where) return true
  return Object.entries(where).every(([key, condition]) => {
    if (key === "OR") return (condition as Row[]).some((part) => matches(row, part))
    if (key === "NOT") return !matches(row, condition as Row)
    const value = row[key]
    if (condition && typeof condition === "object" && !(condition instanceof Date)) {
      const object = condition as Row
      if ("in" in object) return (object.in as unknown[]).includes(value)
      return value !== null && typeof value === "object" && matches(value as Row, object)
    }
    return value === condition
  })
}
function table(rows: Row[], options: { missing?: () => boolean; onDelete?: (removed: Row[]) => void } = {}) {
  const guard = () => {
    if (options.missing?.()) {
      throw new Prisma.PrismaClientKnownRequestError("The table does not exist", { code: "P2021", clientVersion: "test" })
    }
  }
  return {
    rows,
    async findMany(args: { where?: Row } = {}) {
      guard()
      return rows.filter((row) => matches(row, args.where))
    },
    async updateMany(args: { where?: Row; data: Row }) {
      guard()
      const hit = rows.filter((row) => matches(row, args.where))
      for (const row of hit) Object.assign(row, args.data)
      return { count: hit.length }
    },
    async deleteMany(args: { where?: Row } = {}) {
      guard()
      const hit = rows.filter((row) => matches(row, args.where))
      for (const row of hit) rows.splice(rows.indexOf(row), 1)
      options.onDelete?.(hit)
      return { count: hit.length }
    },
    async upsert(args: { where: Row; create: Row; update: Row }) {
      guard()
      const found = rows.find((row) => matches(row, args.where))
      if (found) Object.assign(found, args.update)
      else rows.push({ ...args.create })
      return found ?? rows[rows.length - 1]
    },
  }
}

let loginIdTableMissing = false
const fakeDb = {
  socialMediaAccount: table([]),
  instagramLoginId: table([], { missing: () => loginIdTableMissing }),
  instagramStorySettings: table([]),
  instagramStoryPost: table([]),
  socialMediaMessage: table([]),
  socialMediaFlowEvent: table([]),
  instagramStoryReply: table([]),
}
// The database cascade: a removed account takes its messages and flow history with it.
fakeDb.socialMediaAccount = table([], {
  onDelete: (removed) => {
    const ids = removed.map((row) => row.id)
    fakeDb.socialMediaMessage.rows.splice(0, fakeDb.socialMediaMessage.rows.length, ...fakeDb.socialMediaMessage.rows.filter((row) => !ids.includes(row.accountId)))
    fakeDb.socialMediaFlowEvent.rows.splice(0, fakeDb.socialMediaFlowEvent.rows.length, ...fakeDb.socialMediaFlowEvent.rows.filter((row) => !ids.includes((row.flow as Row).accountId)))
  },
})
const dbPath = require.resolve(join(root, "src", "lib", "db"))
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { db: fakeDb } } as unknown as NodeJS.Module

function seed() {
  for (const name of Object.keys(fakeDb) as Array<keyof typeof fakeDb>) fakeDb[name].rows.splice(0)
  const future = new Date(Date.now() + 50 * 24 * 3600000)
  fakeDb.socialMediaAccount.rows.push(
    { id: "acc-a", platform: "INSTAGRAM", platformUserId: "17841400000000001", studioId: "studio-a", teacherId: null, accessToken: "IGAA-a", refreshToken: null, tokenExpiresAt: future, isActive: true },
    { id: "acc-b", platform: "INSTAGRAM", platformUserId: "17841400000000002", studioId: "studio-b", teacherId: null, accessToken: "IGAA-b", refreshToken: null, tokenExpiresAt: future, isActive: true },
    { id: "acc-tt", platform: "TIKTOK", platformUserId: "17841400000000001", studioId: null, teacherId: "teacher-t", accessToken: "tt", refreshToken: null, tokenExpiresAt: future, isActive: true }
  )
  fakeDb.instagramLoginId.rows.push({ loginUserId: "9000000000000001", platformUserId: "17841400000000001" })
  fakeDb.instagramStorySettings.rows.push({ studioId: "studio-a", repliesReadyAt: new Date() }, { studioId: "studio-b", repliesReadyAt: new Date() })
  fakeDb.instagramStoryPost.rows.push(
    { id: "post-a", studioId: "studio-a", accountId: "acc-a", containerId: "c1", mediaId: "m1", status: "POSTED" },
    { id: "post-b", studioId: "studio-b", accountId: "acc-b", containerId: "c2", mediaId: "m2", status: "POSTED" }
  )
  fakeDb.socialMediaMessage.rows.push(
    { id: "msg-a", accountId: "acc-a", platform: "INSTAGRAM", platformUserId: "555", content: "hi" },
    // Studio A's own account once messaged studio B.
    { id: "msg-b-from-a", accountId: "acc-b", platform: "INSTAGRAM", platformUserId: "17841400000000001", content: "hello" },
    { id: "msg-b", accountId: "acc-b", platform: "INSTAGRAM", platformUserId: "666", content: "hey" }
  )
  fakeDb.socialMediaFlowEvent.rows.push(
    { id: "evt-a", platformUserId: "555", flow: { accountId: "acc-a", account: { platform: "INSTAGRAM" } } },
    { id: "evt-b-from-a", platformUserId: "17841400000000001", flow: { accountId: "acc-b", account: { platform: "INSTAGRAM" } } },
    { id: "evt-b", platformUserId: "666", flow: { accountId: "acc-b", account: { platform: "INSTAGRAM" } } }
  )
  fakeDb.instagramStoryReply.rows.push({ postId: "post-b", platformUserId: "17841400000000001" }, { postId: "post-b", platformUserId: "777" })
}
const ids = (rows: Row[]) => rows.map((row) => row.id ?? row.platformUserId).sort()

async function callbackTests() {
  /* eslint-disable @typescript-eslint/no-require-imports */
  const admin = require("../../src/lib/social/instagram-account-admin") as typeof import("../../src/lib/social/instagram-account-admin")
  const deauthorizeRoute = require("../../src/app/api/webhooks/social/instagram/deauthorize/route") as typeof import("../../src/app/api/webhooks/social/instagram/deauthorize/route")
  const deletionRoute = require("../../src/app/api/webhooks/social/instagram/data-deletion/route") as typeof import("../../src/app/api/webhooks/social/instagram/data-deletion/route")
  const { NextRequest } = require("next/server") as typeof import("next/server")
  /* eslint-enable @typescript-eslint/no-require-imports */

  // This test copy never changes anything in Instagram.
  assert.equal(admin.instagramChangesAllowed({ VERCEL_ENV: "preview" }), false)
  assert.equal(admin.instagramChangesAllowed({}), false)
  assert.equal(admin.instagramChangesAllowed({ VERCEL_ENV: "production" }), true)
  assert.equal(await admin.subscribeInstagramReplies("IGAA-a"), false)
  assert.equal(await admin.unsubscribeInstagramReplies("IGAA-a"), false)

  // Deauthorize by the professional account id: the login is wiped, the connection marked ended,
  // replies off; flows, messages and the other studio are untouched.
  seed()
  assert.deepEqual(await admin.deauthorizeInstagramUser("17841400000000001"), { updated: 1 })
  const a = fakeDb.socialMediaAccount.rows.find((row) => row.id === "acc-a") as Row
  assert.equal(a.isActive, false)
  assert.equal(a.accessToken, "")
  assert.ok((a.tokenExpiresAt as Date).getTime() <= Date.now())
  assert.equal(fakeDb.socialMediaAccount.rows.find((row) => row.id === "acc-b")?.isActive, true)
  assert.equal(fakeDb.socialMediaAccount.rows.find((row) => row.id === "acc-tt")?.isActive, true, "a TikTok account with the same id is untouched")
  assert.equal(fakeDb.instagramStorySettings.rows.find((row) => row.studioId === "studio-a")?.repliesReadyAt, null)
  assert.ok(fakeDb.instagramStorySettings.rows.find((row) => row.studioId === "studio-b")?.repliesReadyAt)
  assert.equal(fakeDb.socialMediaMessage.rows.length, 3)

  // By the id Instagram gave at login (mapped once the SQL has run).
  seed()
  assert.deepEqual(await admin.deauthorizeInstagramUser("9000000000000001"), { updated: 1 })
  assert.equal(fakeDb.socialMediaAccount.rows.find((row) => row.id === "acc-a")?.isActive, false)
  // Unknown id: nothing changes.
  seed()
  assert.deepEqual(await admin.deauthorizeInstagramUser("123"), { updated: 0 })
  assert.ok(fakeDb.socialMediaAccount.rows.every((row) => row.isActive === true))

  // Before the SQL: the login-id table is missing, so only the professional id matches, and nothing throws.
  seed()
  loginIdTableMissing = true
  assert.deepEqual(await admin.deauthorizeInstagramUser("9000000000000001"), { updated: 0 })
  assert.deepEqual(await admin.deauthorizeInstagramUser("17841400000000001"), { updated: 1 })
  await admin.saveInstagramLoginIds("17841400000000002", ["9000000000000002"])
  seed()
  assert.deepEqual(await admin.deleteInstagramUserData("17841400000000001"), { removed: 1 })
  loginIdTableMissing = false
  await admin.saveInstagramLoginIds("17841400000000002", ["9000000000000002", "17841400000000002", ""])
  assert.deepEqual(fakeDb.instagramLoginId.rows.map((row) => row.loginUserId).sort(), ["9000000000000001", "9000000000000002"])

  // Data deletion: the connection (and with it its flows and saved DMs), its login ids, its story
  // links, and anything the same id sent to other studios. Studio B's own data stays.
  seed()
  assert.deepEqual(await admin.deleteInstagramUserData("9000000000000001"), { removed: 1 })
  assert.deepEqual(ids(fakeDb.socialMediaAccount.rows), ["acc-b", "acc-tt"])
  assert.deepEqual(ids(fakeDb.socialMediaMessage.rows), ["msg-b"])
  assert.deepEqual(ids(fakeDb.socialMediaFlowEvent.rows), ["evt-b"])
  assert.deepEqual(fakeDb.instagramStoryReply.rows.map((row) => row.platformUserId), ["777"])
  assert.equal(fakeDb.instagramLoginId.rows.length, 0)
  assert.deepEqual(fakeDb.instagramStoryPost.rows.find((row) => row.id === "post-a"), { id: "post-a", studioId: "studio-a", accountId: null, containerId: null, mediaId: null, status: "POSTED" })
  assert.equal(fakeDb.instagramStoryPost.rows.find((row) => row.id === "post-b")?.mediaId, "m2")
  assert.equal(fakeDb.instagramStorySettings.rows.find((row) => row.studioId === "studio-a")?.repliesReadyAt, null)
  // Again (Meta may retry): nothing left, still fine.
  assert.deepEqual(await admin.deleteInstagramUserData("9000000000000001"), { removed: 0 })

  // The routes: Meta posts a form with signed_request.
  const post = (path: string, signed: string | null) => {
    const body = new URLSearchParams()
    if (signed !== null) body.set("signed_request", signed)
    return new NextRequest(`https://www.thecurrent.app${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    })
  }
  const DEAUTH = "/api/webhooks/social/instagram/deauthorize"
  const DELETE_PATH = "/api/webhooks/social/instagram/data-deletion"
  delete process.env.NEXTAUTH_URL
  delete process.env.NEXT_PUBLIC_APP_URL
  delete process.env.APP_BASE_URL
  process.env.NEXTAUTH_SECRET = ""
  process.env.SOCIAL_INSTAGRAM_CLIENT_SECRET = SECRET
  const signedFor = (userId: string, secret = SECRET) => buildMetaSignedRequest({ algorithm: "HMAC-SHA256", issued_at: Math.floor(Date.now() / 1000), user_id: userId }, secret)

  seed()
  const deauth = await deauthorizeRoute.POST(post(DEAUTH, signedFor("17841400000000001")))
  assert.equal(deauth.status, 200)
  assert.equal(fakeDb.socialMediaAccount.rows.find((row) => row.id === "acc-a")?.isActive, false)

  // Forged, wrong secret, missing: refused and nothing changes.
  for (const bad of [signedFor("17841400000000002", "wrong-secret"), "abc.def", "", null]) {
    seed()
    const refusedDeauth = await deauthorizeRoute.POST(post(DEAUTH, bad))
    assert.equal(refusedDeauth.status, 400, String(bad))
    const refusedDelete = await deletionRoute.POST(post(DELETE_PATH, bad))
    assert.equal(refusedDelete.status, 400, String(bad))
    assert.equal(fakeDb.socialMediaAccount.rows.length, 3)
    assert.ok(fakeDb.socialMediaAccount.rows.every((row) => row.isActive === true))
  }
  // A valid signature with the wrong algorithm is refused too.
  seed()
  const sha1 = buildMetaSignedRequest({ algorithm: "HMAC-SHA1", user_id: "17841400000000001" }, SECRET)
  assert.equal((await deletionRoute.POST(post(DELETE_PATH, sha1))).status, 400)
  assert.equal(fakeDb.socialMediaAccount.rows.length, 3)

  // Deletion answers in Meta's format: { url, confirmation_code }, and the code opens the status page.
  seed()
  const deleted = await deletionRoute.POST(post(DELETE_PATH, signedFor("17841400000000001")))
  assert.equal(deleted.status, 200)
  const answer = (await deleted.json()) as { url: string; confirmation_code: string }
  assert.deepEqual(Object.keys(answer).sort(), ["confirmation_code", "url"])
  assert.match(answer.confirmation_code, /^[A-Z0-9]+$/)
  const statusUrl = new URL(answer.url)
  assert.equal(statusUrl.origin + statusUrl.pathname, "https://www.thecurrent.app/data-deletion/instagram")
  assert.equal(statusUrl.searchParams.get("code"), answer.confirmation_code)
  assert.equal(readDeletionConfirmationCode(answer.confirmation_code, "test-state-secret")?.removed, 1)
  assert.deepEqual(ids(fakeDb.socialMediaAccount.rows), ["acc-b", "acc-tt"])

  // No app secret configured: refuse (503) rather than trust an unsigned request.
  seed()
  delete process.env.SOCIAL_INSTAGRAM_CLIENT_SECRET
  delete process.env.SOCIAL_INSTAGRAM_APP_SECRET
  delete process.env.SOCIAL_META_APP_SECRET
  assert.equal((await deauthorizeRoute.POST(post(DEAUTH, signedFor("17841400000000001")))).status, 503)
  assert.equal((await deletionRoute.POST(post(DELETE_PATH, signedFor("17841400000000001")))).status, 503)
  assert.ok(fakeDb.socialMediaAccount.rows.every((row) => row.isActive === true))
  assert.equal(fakeDb.socialMediaAccount.rows.length, 3)
}

callbackTests()
  .then(() => console.log("Instagram connect logic: all checks passed"))
  .catch((error) => {
    console.error(error)
    process.exit(1)
  })
