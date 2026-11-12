import assert from "node:assert/strict"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import {
  decideMobileAccountancyAccess,
  MOBILE_ACCOUNTANCY_OFF,
  MOBILE_ACCOUNTANCY_OWNER_ONLY,
  type MobileAccountancyFacts,
  mobileTokenCouldBeOwner,
} from "../../src/lib/accountancy/mobile-access-logic"

// The phone apps' way in to Accounting (receipt photos): the studio's owner only, with Reports
// and the Accounting switch on. Same rule as the website, checked against the app's login.

const owner: MobileAccountancyFacts = {
  auth: { ok: true, actorType: "USER", role: "OWNER", viewAsOwnerId: null },
  ownsStudio: true,
  reportsOn: true,
  accountancyOn: true,
}

// --- The rule ------------------------------------------------------------------------------------
assert.deepEqual(decideMobileAccountancyAccess(owner), { ok: true }, "the owner of a studio with Accounting on gets in")

for (const reason of ["missing_token", "invalid_token", "studio_not_found"] as const) {
  const decision = decideMobileAccountancyAccess({ ...owner, auth: { ok: false, reason } })
  assert.equal(decision.ok, false)
  assert.equal(decision.ok === false && decision.status, 401, `${reason} is a sign-in problem`)
}

const refused = (facts: MobileAccountancyFacts) => {
  const decision = decideMobileAccountancyAccess(facts)
  assert.equal(decision.ok, false)
  return decision.ok === false ? decision : null
}
assert.deepEqual(refused({ ...owner, auth: { ok: true, actorType: "USER", role: "TEACHER" } }), { ok: false, status: 403, error: MOBILE_ACCOUNTANCY_OWNER_ONLY }, "teachers never")
assert.deepEqual(refused({ ...owner, auth: { ok: true, actorType: "CLIENT", role: "CLIENT" } }), { ok: false, status: 403, error: MOBILE_ACCOUNTANCY_OWNER_ONLY }, "members never")
assert.equal(refused({ ...owner, auth: { ok: true, actorType: "CLIENT", role: "OWNER" } })?.status, 403, "a member token that claims to be an owner is still a member")
assert.equal(refused({ ...owner, auth: { ok: true, actorType: "USER", role: "OWNER", viewAsOwnerId: "user_1" } })?.status, 403, "an owner's View as login never reaches the money")
assert.equal(refused({ ...owner, auth: { ok: true, actorType: "USER", role: "TEACHER", viewAsOwnerId: "user_1" } })?.status, 403)
assert.equal(refused({ ...owner, ownsStudio: false })?.status, 403, "an old owner login for a studio they no longer own is refused")
assert.deepEqual(refused({ ...owner, accountancyOn: false }), { ok: false, status: 404, error: MOBILE_ACCOUNTANCY_OFF }, "switch off: not there")
assert.equal(refused({ ...owner, reportsOn: false })?.status, 404, "Reports off: not there, as on the website")
// Who you are is decided before what the studio has switched on, so a teacher learns nothing.
assert.equal(refused({ ...owner, auth: { ok: true, actorType: "USER", role: "TEACHER" }, accountancyOn: false })?.status, 403)

// Nothing is looked up in the database for anyone who is not an owner login.
assert.equal(mobileTokenCouldBeOwner(owner.auth), true)
assert.equal(mobileTokenCouldBeOwner({ ok: true, actorType: "USER", role: "TEACHER" }), false)
assert.equal(mobileTokenCouldBeOwner({ ok: true, actorType: "CLIENT", role: "CLIENT" }), false)
assert.equal(mobileTokenCouldBeOwner({ ok: true, actorType: "USER", role: "OWNER", viewAsOwnerId: "user_1" }), false)
assert.equal(mobileTokenCouldBeOwner({ ok: false, reason: "invalid_token" }), false)

// --- Wiring: every app route for Accounting goes through the app login check ---------------------
{
  const files: string[] = []
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) walk(path)
      else if (name === "route.ts") files.push(path)
    }
  }
  walk("src/app/api/mobile/accountancy")
  assert.equal(files.length, 4, "status, upload, receipts and one receipt")
  for (const file of files) {
    const code = readFileSync(file, "utf8")
    assert.doesNotMatch(code, /getSession|next-auth|requireAccountancyOwner\(/, `${file} must not use the website's sign-in`)
    // Every way of exporting a handler, so one written another way cannot slip past unchecked.
    const exported = (code.match(/export\s+(?:async\s+)?(?:function|const|let|var)\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b|export\s*\{[^}]*\b(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g) ?? []).length
    // ...and the only accepted shape: an async function whose first statement is the app login check.
    const guarded = (
      code.match(
        /export async function (GET|POST|PATCH|DELETE)\(request: NextRequest(?:, \{ params \}: Params)?\) \{\n  const (?:owner|check) = await (?:requireMobileAccountancyOwner|checkMobileAccountancyOwner)\(request\.headers\.get\("authorization"\)\)\n/g
      ) ?? []
    ).length
    const handlers = exported
    assert.ok(handlers > 0 && guarded === handlers, `${file}: every handler checks the app login as its first step (${guarded} of ${handlers})`)
    if (!file.includes("/status/")) {
      assert.equal((code.match(/if \(!isAccountancyOwner\(owner\)\) return owner/g) ?? []).length, handlers, `${file}: a refused caller gets the refusal, nothing else`)
    }
  }
  const access = readFileSync("src/lib/accountancy/mobile-access.ts", "utf8")
  assert.match(access, /db\.studio\.findFirst\(\{ where: \{ id: studioId, ownerId: context\.decoded\.sub \}/, "ownership is checked against the studio today")
  assert.match(access, /const decision = decideMobileAccountancyAccess\(\{ auth, ownsStudio, reportsOn, accountancyOn \}\)/, "the tested rule decides")
  assert.match(access, /accountancyOn = switchedOn && !isDemo/, "never for the public demo studio")
  // The receipts themselves are the website's service, so both doors file and delete the same way.
  const receipts = readFileSync("src/app/api/mobile/accountancy/receipts/route.ts", "utf8")
  assert.match(receipts, /registerReceipt\(owner, body\)/)
  assert.match(receipts, /export const maxDuration = 60/, "reading a receipt can take 20 seconds")
}

console.log("accountancy mobile access logic: all checks passed")
