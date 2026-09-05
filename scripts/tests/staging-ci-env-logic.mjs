import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { resolve, join } from "node:path"
import { spawnSync } from "node:child_process"
import { buildStagingEnvironment } from "../select-staging-ci-env.mjs"

// Explicit local fixtures; these are not fetched credentials or delivery evidence.
const fixture = {
  SUPABASE_STAGING_DATABASE_URL: "postgresql://fixture:fixture@staging.invalid/pool",
  SUPABASE_STAGING_DIRECT_URL: "postgresql://fixture:fixture@staging.invalid/direct",
  SUPABASE_STAGING_URL: "https://staging.invalid",
  SUPABASE_STAGING_SERVICE_ROLE_KEY: "fixture-only-key",
}
const generic = { DATABASE_URL: "generic-must-not-be-used", DIRECT_URL: "generic-must-not-be-used" }
const expected = [
  `DATABASE_URL=${fixture.SUPABASE_STAGING_DATABASE_URL}`,
  `DIRECT_URL=${fixture.SUPABASE_STAGING_DIRECT_URL}`,
  `SUPABASE_URL=${fixture.SUPABASE_STAGING_URL}`,
  `SUPABASE_SERVICE_ROLE_KEY=${fixture.SUPABASE_STAGING_SERVICE_ROLE_KEY}`,
  "SUPABASE_STORAGE_BUCKET=uploads",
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
  function run(env, succeeds, hasOutput = true) {
    writeFileSync(output, "EXISTING=value\n")
    const result = spawnSync(process.execPath, [script], {
      env: { ...env, ...(hasOutput ? { GITHUB_ENV: output } : {}) },
      encoding: "utf8",
      timeout: 5000,
    })
    assert.ifError(result.error)
    assert.equal(result.status, succeeds ? 0 : 1, result.stderr)
    assert.equal(readFileSync(output, "utf8"), "EXISTING=value\n" + (succeeds ? expected : ""))
    assert.doesNotMatch(result.stdout + result.stderr, /fixture-only-key|postgresql:\/\/|generic-must-not-be-used|INJECTED=value/)
    cases += 1
  }
  run({ ...fixture, ...generic }, true)
  run(generic, false)
  run(fixture, false, false)
  for (const key of Object.keys(fixture)) {
    const missing = { ...fixture, ...generic }
    delete missing[key]
    run(missing, false)
    run({ ...fixture, [key]: "fixture\nINJECTED=value" }, false)
  }
  console.log(`Staging CI environment logic passed (${cases} real subprocess cases plus value-validation cases)`)
} finally {
  rmSync(dir, { recursive: true, force: true })
}
