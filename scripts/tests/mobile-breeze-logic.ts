import assert from "node:assert/strict"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import type { Session } from "next-auth"
// The app's own sign-in fields (a type-only import, so nothing loads at run time).
import type {} from "../../src/types/next-auth"
import { mobileOwnerSessionOverride, runAsMobileOwner } from "../../src/lib/mobile-owner-session"
import { breezeFinishedPush, breezeReportMessage, mobileBreezeFileUrl } from "../../src/lib/mobile-breeze"

// Breeze in the owner's phone app (December 2026). The phone routes run Breeze's dashboard
// routes as the owner, so these checks guard the one way in: an owner's own app login.

const root = process.cwd()
const read = (path: string) => readFileSync(join(root, path), "utf8")

function routeFiles(dir: string): string[] {
  return readdirSync(join(root, dir)).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(join(root, path)).isDirectory()) return routeFiles(path)
    return name === "route.ts" ? [path] : []
  })
}

async function main() {
  // --- Every phone route checks the owner's app login itself ----------------------------------
  const routes = routeFiles("src/app/api/mobile/breeze")
  assert.ok(routes.length >= 8, `expected the Breeze phone routes, found ${routes.length}`)
  for (const route of routes) {
    const source = read(route)
    assert.ok(
      source.includes("asMobileBreezeOwner(") || source.includes("resolveMobileOwnerSession("),
      `${route} must check the owner's app login`
    )
    assert.ok(!/from "@\/lib\/session"/.test(source), `${route} must not read the website sign-in directly`)
  }

  // --- Only an owner's own login, still the owner today, gets a session -----------------------
  const ownerSession = read("src/lib/mobile-owner-session.ts")
  assert.match(ownerSession, /decoded\.actorType !== "USER" \|\| decoded\.role !== "OWNER" \|\| isMobileViewAsSession\(decoded\)/)
  assert.match(ownerSession, /role: "OWNER", ownedStudio: \{ is: \{ id: auth\.studio\.id \} \}/)
  assert.ok(!/headers\.get\("x-/.test(ownerSession), "no request header can turn it on")

  // --- The website sign-in looks at the checked app owner first, and only that -----------------
  const session = read("src/lib/session.ts")
  const base = session.slice(session.indexOf("export const getBaseSession"), session.indexOf("export const getSession"))
  assert.ok(base.indexOf("mobileOwnerSessionOverride()") < base.indexOf("getServerSession("), "the checked app owner is read first")

  // --- The session exists only inside runAsMobileOwner, including its async work ---------------
  const fake = { expires: "2099-01-01T00:00:00.000Z", user: { id: "u1", email: "o@example.com", role: "OWNER", firstName: "O", lastName: "", studioId: "s1", studioName: "S", teacherId: null } } as unknown as Session
  assert.equal(mobileOwnerSessionOverride(), null)
  const seen = await runAsMobileOwner(fake, async () => {
    await new Promise((resolve) => setTimeout(resolve, 5))
    return (mobileOwnerSessionOverride() as { user?: { id?: string } } | null)?.user?.id
  })
  assert.equal(seen, "u1", "async work inside the call sees the owner")
  assert.equal(mobileOwnerSessionOverride(), null, "and nothing outside it does")

  // --- Small wording and address helpers ------------------------------------------------------
  assert.equal(mobileBreezeFileUrl("/api/studio/assistant/reports/abc123"), "/api/mobile/breeze/reports/abc123")
  assert.equal(mobileBreezeFileUrl("/api/studio/assistant/reports/churn-retention?days=30"), "/api/mobile/breeze/reports/churn-retention?days=30")
  assert.equal(mobileBreezeFileUrl("/studio/clients"), "/studio/clients")
  const push = breezeFinishedPush("  How   did this week go?  ")
  assert.equal(push.title, "Breeze has finished")
  assert.equal(push.body, "“How did this week go?” is ready to read.")
  assert.ok(breezeFinishedPush("x".repeat(200)).body.length < 90, "long questions are shortened")
  const report = breezeReportMessage({ reason: "offensive", note: "Rude", question: "Q?", answer: "A", runId: "r1" })
  assert.match(report, /It's offensive/)
  assert.match(report, /Owner's note: Rude/)
  assert.match(report, /Question: Q\?/)

  // --- The apps ask before the first question and offer Report --------------------------------
  const iphone = read("ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/BreezeViews.swift")
  assert.match(iphone, /Allow and continue/)
  assert.match(iphone, /Anthropic/)
  assert.match(iphone, /Stop Breeze using AI/)
  assert.match(read("ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation/BreezeStore.swift"), /api\/mobile\/breeze\/report/)

  console.log("Breeze in the owner app: phone routes, owner check, session scope and wording passed")
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
