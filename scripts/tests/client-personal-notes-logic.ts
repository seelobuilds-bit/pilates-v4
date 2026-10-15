import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"
import ts from "typescript"
import { parseClientPersonalNotes } from "../../src/lib/client-personal-notes"

type Response = { status: number; payload: Record<string, unknown> }
type Handler = (request: unknown, context?: unknown) => Promise<Response>

function loadRoute(file: string, dependencies: Record<string, unknown>) {
  const exports: Record<string, Handler> = {}
  runInNewContext(ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    exports, console,
    require: (name: string) => {
      assert.ok(name in dependencies, `Unexpected dependency ${name}`)
      return dependencies[name]
    },
  })
  return exports
}

async function main() {
  assert.deepEqual(parseClientPersonalNotes({ classNotes: "  Experienced now\nReady for more  " }), { classNotes: "Experienced now\nReady for more" })
  assert.deepEqual(parseClientPersonalNotes({ classNotes: " \n ", healthIssues: null }), { classNotes: null, healthIssues: null })
  assert.deepEqual(parseClientPersonalNotes({ staffNotes: "private", credits: 900, id: "other" }), {})
  assert.deepEqual(parseClientPersonalNotes({ healthIssues: "x".repeat(5000) }), { healthIssues: "x".repeat(5000) })
  for (const input of [null, [], "note", { classNotes: 12 }, { healthIssues: {} }, { classNotes: "x".repeat(5001) }]) {
    assert.throws(() => parseClientPersonalNotes(input))
  }

  let signedIn = true
  let role = "CLIENT"
  let clientStudioId = "studio-a"
  let active = true
  let state = { classNotes: "Beginner", healthIssues: "Knee injury", staffNotes: "Private staff note" }
  let updates = 0
  const json = (payload: Record<string, unknown>, options?: { status?: number }) => ({ status: options?.status || 200, payload })
  const db = {
    studio: { findUnique: async () => ({ id: "studio-a" }) },
    client: {
      findFirst: async ({ where, select }: { where: Record<string, unknown>; select: Record<string, boolean> }) => {
        assert.equal(where.id, "member-a")
        assert.equal(where.studioId, "studio-a")
        assert.equal(where.isActive, true)
        return clientStudioId === where.studioId && active
          ? Object.fromEntries(Object.entries({ id: "member-a", ...state }).filter(([key]) => select[key]))
          : null
      },
      findUnique: async ({ where }: { where: Record<string, unknown> }) => {
        assert.equal(where.id, "member-a")
        assert.equal(where.studioId, "studio-a")
        assert.equal(where.isActive, true)
        return clientStudioId === where.studioId && active ? { id: "member-a", phone: null, birthday: null, ...state } : null
      },
      update: async ({ where, data, select }: { where: Record<string, unknown>; data: Record<string, unknown>; select: Record<string, boolean> }) => {
        assert.equal(where.id, "member-a")
        assert.equal(where.studioId, "studio-a")
        assert.equal(where.isActive, true)
        assert.equal("staffNotes" in data, false)
        assert.equal("credits" in data, false)
        state = { ...state, ...data }
        updates++
        return Object.fromEntries(Object.entries(state).filter(([key]) => select[key]))
      },
    },
  }
  const dependencies = {
    "next/server": { NextResponse: { json } },
    "@/lib/db": { db },
    "@/lib/private-api-response": { privateJson: json },
    "@/lib/client-personal-notes": { parseClientPersonalNotes },
    "@/lib/mobile-auth-context": {
      resolveMobileStudioAuthContext: async () => signedIn ? { ok: true, decoded: { actorType: role === "CLIENT" ? "CLIENT" : "USER", role, sub: "member-a" }, studio: { id: "studio-a" } } : { ok: false },
    },
    "@/lib/client-auth": { verifyClientTokenFromRequest: async () => signedIn ? { clientId: "member-a", studioId: "studio-a" } : null },
    "@/lib/automation-jobs": { resyncClientBirthdayAutomationJobs: async () => undefined },
    "@/lib/marketing/consent": { marketingConsentUpdateData: () => ({}) },
  }
  const mobile = loadRoute("src/app/api/mobile/profile/route.ts", dependencies)
  const web = loadRoute("src/app/api/booking/[subdomain]/profile/route.ts", dependencies)
  const request = (body?: unknown) => ({ headers: { get: () => "Bearer token" }, json: async () => body })
  const params = { params: Promise.resolve({ subdomain: "studio-a" }) }

  for (const route of [mobile, web]) {
    state = { classNotes: "Beginner", healthIssues: "Knee injury", staffNotes: "Private staff note" }
    signedIn = false
    const before = updates
    assert.equal((await route.PUT(request({ classNotes: "Experienced" }), params)).status, 401)
    assert.equal(updates, before)
    signedIn = true
    clientStudioId = "studio-b"
    assert.ok((await route.PUT(request({ classNotes: "Experienced" }), params)).status >= 400)
    clientStudioId = "studio-a"
    active = false
    assert.ok((await route.PUT(request({ classNotes: "Experienced" }), params)).status >= 400)
    active = true
    assert.equal(updates, before)
    assert.equal((await route.PUT(request({ classNotes: 5 }), params)).status, 400)
    assert.equal((await route.PUT(request({ healthIssues: "x".repeat(5001) }), params)).status, 400)
    assert.equal(updates, before)
    const edited = await route.PUT(request({ classNotes: "Experienced", staffNotes: "override", credits: 900, clientId: "someone-else" }), params)
    assert.equal(edited.status, 200)
    assert.equal(edited.payload.classNotes, "Experienced")
    assert.equal(state.healthIssues, "Knee injury", "Updating experience must preserve the other note")
    assert.equal(state.staffNotes, "Private staff note")
    assert.equal("staffNotes" in edited.payload, false)
    assert.equal((await route.PUT(request({ classNotes: "" }), params)).status, 200)
    assert.equal(state.classNotes, null)
    assert.equal((await route.PUT(request({ healthIssues: null }), params)).status, 200)
    assert.equal(state.healthIssues, null)
  }
  role = "OWNER"
  const before = updates
  assert.equal((await mobile.GET(request())).status, 403)
  assert.equal((await mobile.PUT(request({ classNotes: "override" }))).status, 403)
  assert.equal(updates, before)
  role = "CLIENT"
  const loaded = await mobile.GET(request())
  assert.equal(loaded.status, 200)
  assert.deepEqual(loaded.payload, { classNotes: null, healthIssues: null }, "Reload returns the saved notes and excludes staff notes")
  assert.equal((await mobile.PUT(request({ staffNotes: "override" }))).status, 400)
  assert.equal((await mobile.PUT({ ...request(), json: async () => { throw new SyntaxError("Invalid JSON") } })).status, 400)
  console.log("Client personal notes validation and web/mobile access tests passed")
}

main().catch(error => { console.error(error); process.exitCode = 1 })
