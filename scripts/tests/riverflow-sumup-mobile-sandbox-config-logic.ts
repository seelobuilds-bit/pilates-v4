import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"

const eas = JSON.parse(readFileSync("mobile/eas.json", "utf8"))
const profile = eas.build["riverflow-sumup-sandbox"]
const catalog = JSON.parse(readFileSync("mobile/android-release-catalog.json", "utf8"))
assert.equal(eas.build[profile.extends].distribution, "internal")
assert.equal(profile.channel, "riverflow-sumup-sandbox")
assert.notEqual(profile.channel, eas.build.production.channel)
assert.equal(profile.env.EXPO_NO_DOTENV, "1")
assert.equal(profile.env.EXPO_PUBLIC_ALLOW_SUBDOMAIN_OVERRIDE, "0")

// Evaluate the real app config with conflicting release inputs underneath the
// sandbox profile, as can happen when a build host has inherited environment.
const config = JSON.parse(execFileSync(process.execPath, [
  "-r", "ts-node/register/transpile-only", "-e",
  'console.log(JSON.stringify(require("./mobile/app.config.ts").default))',
], {
  cwd: process.cwd(),
  env: {
    PATH: process.env.PATH,
    TS_NODE_COMPILER_OPTIONS: JSON.stringify({ module: "CommonJS", moduleResolution: "Node" }),
    ANDROID_STUDIO: "riverflow",
    EXPO_PUBLIC_API_BASE_URL: catalog.releases.riverflow.baseURL,
    ...profile.env,
  },
  encoding: "utf8",
}))

assert.equal(config.extra.apiBaseUrl, "https://current-sumup-staging.vercel.app")
assert.equal(config.extra.studioSubdomain, "riverflow-sumup-test")
assert.equal(config.extra.urlScheme, "current-riverflow-sumup-test")
assert.equal(config.ios.bundleIdentifier, "app.current.studio.riverflowsumupsandbox")
assert.equal(config.android.package, config.ios.bundleIdentifier)
for (const release of Object.values(catalog.releases) as Array<Record<string, string>>) {
  assert.notEqual(config.android.package, release.package)
  assert.notEqual(config.extra.apiBaseUrl, release.baseURL)
  assert.notEqual(config.extra.urlScheme, release.scheme)
  if (config.extra.eas.projectId && release.expoProjectId) {
    assert.notEqual(config.extra.eas.projectId, release.expoProjectId)
  }
}
console.log("Riverflow SumUp sandbox mobile config stays isolated from existing release accounts, origins and app identities")
