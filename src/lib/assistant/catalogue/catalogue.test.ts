// Checks Breeze's action catalogue against the real route files.
// Run: npx ts-node --compiler-options '{"module":"CommonJS"}' src/lib/assistant/catalogue/catalogue.test.ts
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { STUDIO_ACTIONS, STUDIO_GLOSSARY, STUDIO_PAGES, findGlossary, findStudioActions } from "./index"

const repoRoot = path.resolve(__dirname, "../../../..")
const RISKS = new Set(["normal", "sends", "money", "destructive", "connection"])
const METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"])

function exportsMethod(source: string, method: string) {
  if (new RegExp(`export\\s+(async\\s+)?function\\s+${method}\\b`).test(source)) return true
  if (new RegExp(`export\\s+const\\s+${method}\\b`).test(source)) return true
  // export { GET, POST } from "..."  /  export { handler as POST }
  for (const match of source.matchAll(/export\s*\{([^}]*)\}/g)) {
    const names = match[1].split(",").map((part) => part.trim().split(/\s+as\s+/).pop()?.trim())
    if (names.includes(method)) return true
  }
  return false
}

// --- ids, shapes, risk ------------------------------------------------------
assert.ok(STUDIO_ACTIONS.length > 100, "the catalogue covers the dashboard")
const ids = new Set<string>()
for (const entry of STUDIO_ACTIONS) {
  assert.ok(!ids.has(entry.id), `duplicate id ${entry.id}`)
  ids.add(entry.id)
  assert.match(entry.id, /^[a-z][a-zA-Z0-9_]*(\.[a-zA-Z0-9_]+)+$/, `${entry.id}: dotted id`)
  assert.ok(entry.name.trim().length > 0, `${entry.id}: has a name`)
  assert.ok(METHODS.has(entry.method), `${entry.id}: method ${entry.method}`)
  assert.ok(RISKS.has(entry.risk), `${entry.id}: risk ${entry.risk}`)
  assert.ok(entry.changes.trim().length > 0, `${entry.id}: says what changes`)
  assert.ok(entry.words.length >= 2, `${entry.id}: has owner phrasings`)
  assert.ok(entry.page.startsWith("/studio"), `${entry.id}: page ${entry.page} is a dashboard page`)
  assert.ok(entry.path.startsWith("/api/"), `${entry.id}: path ${entry.path}`)
  if (entry.notForBreeze !== undefined) assert.ok(entry.notForBreeze.trim().length > 0, `${entry.id}: notForBreeze gives a reason`)
}

// --- every handler file exists, is the path's route file, and exports the method ----
const sources = new Map<string, string>()
for (const entry of STUDIO_ACTIONS) {
  assert.equal(entry.handler, `src/app${entry.path}/route.ts`, `${entry.id}: handler matches path`)
  const file = path.join(repoRoot, entry.handler)
  assert.ok(fs.existsSync(file), `${entry.id}: ${entry.handler} exists`)
  if (!sources.has(file)) sources.set(file, fs.readFileSync(file, "utf8"))
  assert.ok(exportsMethod(sources.get(file)!, entry.method), `${entry.id}: ${entry.handler} exports ${entry.method}`)
}

// --- every [param] in the path is explained, and nothing else -----------------
for (const entry of STUDIO_ACTIONS) {
  const pathParams = [...entry.path.matchAll(/\[([^\]]+)\]/g)].map((match) => match[1])
  for (const param of pathParams) {
    assert.ok(entry.params[param]?.trim(), `${entry.id}: params explains [${param}]`)
  }
  for (const key of Object.keys(entry.params)) {
    assert.ok(pathParams.includes(key), `${entry.id}: params.${key} is in the path`)
  }
}

// --- pages listed exist -------------------------------------------------------
for (const page of STUDIO_PAGES) {
  const file = path.join(repoRoot, "src/app/(dashboard)", page.path, "page.tsx")
  assert.ok(fs.existsSync(file), `page ${page.path} exists`)
}
assert.ok(STUDIO_GLOSSARY.length >= 40 && STUDIO_GLOSSARY.length <= 80, "40-80 glossary terms")
const terms = new Set<string>()
for (const term of STUDIO_GLOSSARY) {
  assert.ok(!terms.has(term.term), `duplicate glossary term ${term.term}`)
  terms.add(term.term)
}

// --- search -----------------------------------------------------------------
const cancel = findStudioActions("cancel class")
assert.ok(cancel.length > 0, "cancel class finds something")
assert.equal(cancel[0].id, "class.cancel", `cancel class -> ${cancel.map((entry) => entry.id).join(", ")}`)
assert.ok(findStudioActions("cancel class", 3).length <= 3, "limit is respected")
assert.deepEqual(findStudioActions("the of and"), [], "stop words alone find nothing")
assert.equal(findStudioActions("add credits to a client")[0]?.id, "credits.add")
assert.equal(findGlossary("waiting list")[0]?.term, "waitlist")
assert.equal(findGlossary("promo code")[0]?.term, "discount code")

console.log(`catalogue: ${STUDIO_ACTIONS.length} actions, ${STUDIO_GLOSSARY.length} terms, ${STUDIO_PAGES.length} pages OK`)
