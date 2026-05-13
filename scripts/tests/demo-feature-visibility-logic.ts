import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import {
  DEFAULT_STUDIO_FEATURE_VISIBILITY,
  STUDIO_FEATURE_VISIBILITY_FIELDS,
  applyGlobalFeatureVisibility,
  type StudioFeatureVisibilityConfig,
} from "../../src/lib/studio-feature-visibility"

const repoRoot = process.cwd()

function config(overrides: Partial<StudioFeatureVisibilityConfig> = {}): StudioFeatureVisibilityConfig {
  return { ...DEFAULT_STUDIO_FEATURE_VISIBILITY, ...overrides }
}

function readSource(file: string) {
  const absolutePath = path.join(repoRoot, file)
  assert.equal(existsSync(absolutePath), true, `Expected ${file} to exist`)
  return readFileSync(absolutePath, "utf8")
}

const liveResult = applyGlobalFeatureVisibility(
  config(),
  config(),
  {
    demoValue: config({ reportsEnabled: false, storeEnabled: false }),
    isDemoStudio: false,
  }
)
assert.equal(liveResult.reportsEnabled, true, "Demo visibility must not hide reports for live studios")
assert.equal(liveResult.storeEnabled, true, "Demo visibility must not hide store for live studios")

const demoResult = applyGlobalFeatureVisibility(
  config(),
  config(),
  {
    demoValue: config({ reportsEnabled: false, storeEnabled: false }),
    isDemoStudio: true,
  }
)
assert.equal(demoResult.reportsEnabled, false, "Demo visibility should hide reports for demo studios")
assert.equal(demoResult.storeEnabled, false, "Demo visibility should hide store for demo studios")
assert.equal(demoResult.formsEnabled, true, "Unchanged demo visibility should preserve enabled features")

const globalOffResult = applyGlobalFeatureVisibility(
  config(),
  config({ formsEnabled: false }),
  {
    demoValue: config({ formsEnabled: true }),
    isDemoStudio: true,
  }
)
assert.equal(globalOffResult.formsEnabled, false, "Demo visibility must not override global disables")

const studioOffResult = applyGlobalFeatureVisibility(
  config({ vaultEnabled: false }),
  config(),
  {
    demoValue: config({ vaultEnabled: true }),
    isDemoStudio: true,
  }
)
assert.equal(studioOffResult.vaultEnabled, false, "Demo visibility must not override studio disables")

const missingDemoConfig = applyGlobalFeatureVisibility(config(), config(), { isDemoStudio: true })
for (const key of STUDIO_FEATURE_VISIBILITY_FIELDS) {
  assert.equal(missingDemoConfig[key], true, `Missing demo config should default ${key} to enabled`)
}

assert.match(
  readSource("prisma/schema.prisma"),
  /demoFeatureVisibilityConfig\s+Json\?/,
  "Prisma schema should include demo feature visibility config"
)
assert.match(
  readSource("prisma/sql/add_demo_feature_visibility_config.sql"),
  /"demoFeatureVisibilityConfig"\s+JSONB/,
  "SQL rollout should add demo feature visibility config"
)
assert.match(
  readSource("src/modules/employees/module-access.ts"),
  /demoValue:\s*platformSettings\.demoFeatureVisibilityConfig[\s\S]*isDemoStudio/,
  "Module access should apply demo visibility only for demo studios"
)
assert.match(
  readSource("src/lib/studio-app-bootstrap.ts"),
  /demoFeatureVisibilityConfig[\s\S]*isDemoStudio/,
  "Mobile/public bootstrap should understand demo visibility"
)
assert.match(
  readSource("src/app/(dashboard)/hq/settings/page.tsx"),
  /Demo Account Feature Visibility/,
  "HQ settings should expose demo feature visibility controls"
)
assert.match(
  readSource(".github/workflows/ci.yml"),
  /pnpm test:demo-feature-visibility/,
  "CI quality should run demo feature visibility regression"
)

console.log("Demo feature visibility logic passed")
