import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { resolve, join } from "node:path"
import { spawnSync } from "node:child_process"
import { buildStagingEnvironment, STAGING_PROJECT_REF } from "../select-staging-ci-env.mjs"

// Explicit local fixtures; these are not fetched credentials or delivery evidence.
const fixtureToken = ref => `fixture.${Buffer.from(JSON.stringify({ref,role:"service_role"})).toString("base64url")}.not-a-signature`
const fixture = {
  SUPABASE_STAGING_DATABASE_URL: `postgresql://postgres.${STAGING_PROJECT_REF}:fixture@aws-0-eu-west-1.pooler.supabase.com:6543/postgres`,
  SUPABASE_STAGING_DIRECT_URL: `postgresql://postgres:fixture@db.${STAGING_PROJECT_REF}.supabase.co:5432/postgres`,
  SUPABASE_STAGING_URL: `https://${STAGING_PROJECT_REF}.supabase.co`,
  SUPABASE_STAGING_SERVICE_ROLE_KEY: fixtureToken(STAGING_PROJECT_REF),
}
const generic = { DATABASE_URL: "generic-must-not-be-used", DIRECT_URL: "generic-must-not-be-used" }
const expected = [
  `DATABASE_URL=${fixture.SUPABASE_STAGING_DATABASE_URL}`,
  `DIRECT_URL=${fixture.SUPABASE_STAGING_DIRECT_URL}`,
  `SUPABASE_URL=${fixture.SUPABASE_STAGING_URL}`,
  `SUPABASE_SERVICE_ROLE_KEY=${fixture.SUPABASE_STAGING_SERVICE_ROLE_KEY}`,
  "SUPABASE_STORAGE_BUCKET=uploads",
  "CURRENT_QA_READ_ONLY=true",
  "",
].join("\n")
assert.equal(buildStagingEnvironment({ ...fixture, ...generic }), expected)
assert.throws(() => buildStagingEnvironment(generic), /staging-only credential/)
for (const key of Object.keys(fixture)) {
  for (const invalid of [undefined, "", "   ", "fixture\nINJECTED=value", "fixture\rINJECTED=value", "fixture\0value"]) {
    assert.throws(() => buildStagingEnvironment({ ...fixture, [key]: invalid }), /staging-only credential/)
  }
}

const dir = mkdtempSync(resolve(".staging-ci-env-test-"))
let cases = 0
try {
  const output = join(dir, "github-env")
  const script = resolve("scripts/select-staging-ci-env.mjs")
  function run(env, succeeds, hasOutput = true, expectedEnvironment = expected) {
    writeFileSync(output, "EXISTING=value\n")
    const result = spawnSync(process.execPath, [script], {
      env: { ...env, ...(hasOutput ? { GITHUB_ENV: output } : {}) },
      encoding: "utf8",
      timeout: 5000,
    })
    assert.ifError(result.error)
    assert.equal(result.status, succeeds ? 0 : 1, result.stderr)
    assert.equal(readFileSync(output, "utf8"), "EXISTING=value\n" + (succeeds ? expectedEnvironment : ""))
    assert.doesNotMatch(result.stdout + result.stderr, /not-a-signature|postgresql:\/\/|generic-must-not-be-used|INJECTED=value/)
    cases += 1
  }
  run({ ...fixture, ...generic }, true)
  const noStorage = { ...fixture, SUPABASE_STAGING_SERVICE_ROLE_KEY: "" }
  run(noStorage, true, true, buildStagingEnvironment(noStorage, { allowDisabledStorage: true }))
  run({ ...noStorage, SUPABASE_STAGING_URL: "https://different-project.supabase.co" }, false)
  run(generic, false)
  run(fixture, false, false)
  for (const key of Object.keys(fixture)) {
    const missing = { ...fixture, ...generic }
    delete missing[key]
    run(missing, false)
    run({ ...fixture, [key]: "fixture\nINJECTED=value" }, false)
  }
  const wrongTargets = [
    { SUPABASE_STAGING_DATABASE_URL: fixture.SUPABASE_STAGING_DATABASE_URL.replace(STAGING_PROJECT_REF,"different-project") },
    { SUPABASE_STAGING_DIRECT_URL: fixture.SUPABASE_STAGING_DIRECT_URL.replace(STAGING_PROJECT_REF,"different-project") },
    { SUPABASE_STAGING_URL: "https://different-project.supabase.co" },
    { SUPABASE_STAGING_SERVICE_ROLE_KEY: fixtureToken("different-project") },
    { SUPABASE_STAGING_URL: `${fixture.SUPABASE_STAGING_URL}.attacker.invalid` },
    { SUPABASE_STAGING_DATABASE_URL: fixture.SUPABASE_STAGING_DATABASE_URL.replace("pooler.supabase.com","pooler.supabase.com.attacker.invalid") },
    { SUPABASE_STAGING_SERVICE_ROLE_KEY: "malformed" },
  ]
  for (const changes of wrongTargets) run({ ...fixture, ...changes }, false)
  console.log(`Staging CI environment logic passed (${cases} real subprocess cases plus value-validation cases)`)
} finally {
  rmSync(dir, { recursive: true, force: true })
}
