import assert from "node:assert/strict"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { cleanAppBaseUrl, getAppBaseUrl } from "../../src/lib/studio-links"
import { buildTeacherReviewLink } from "../../src/lib/teacher-reviews"

const originalEnv = {
  NEXTAUTH_URL: process.env.NEXTAUTH_URL,
  NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
  APP_BASE_URL: process.env.APP_BASE_URL,
}

function resetEnv() {
  for (const key of Object.keys(originalEnv) as Array<keyof typeof originalEnv>) {
    const value = originalEnv[key]
    if (value === undefined) {
      delete process.env[key]
    } else {
      process.env[key] = value
    }
  }
}

try {
  // Production's NEXTAUTH_URL ended in a hidden line break (Sep 2026); every variant must come out clean.
  const clean = "https://www.thecurrent.app"
  for (const messy of [
    "https://www.thecurrent.app\n",
    "https://www.thecurrent.app\r\n",
    "https://www.thecurrent.app ",
    "  https://www.thecurrent.app\t",
    "https://www.thecurrent.app/",
    "https://www.thecurrent.app//",
    "https://www.thecurrent.app/\n",
    "https://www.thecurrent.app \n",
    "https://www.thecurrent.app\\n",
    "www.thecurrent.app\n",
  ]) {
    assert.equal(cleanAppBaseUrl(messy), clean, `cleanAppBaseUrl(${JSON.stringify(messy)})`)
    process.env.NEXTAUTH_URL = messy
    assert.equal(getAppBaseUrl(), clean, `getAppBaseUrl() with NEXTAUTH_URL=${JSON.stringify(messy)}`)
    assert.equal(buildTeacherReviewLink("tok"), `${clean}/review/tok`)
  }

  assert.equal(cleanAppBaseUrl("http://localhost:3000/\n"), "http://localhost:3000")
  assert.equal(cleanAppBaseUrl(""), null)
  assert.equal(cleanAppBaseUrl(" \n"), null)
  assert.equal(cleanAppBaseUrl("not a url"), null)
  assert.equal(cleanAppBaseUrl("javascript:alert(1)"), null)

  // A blank setting falls through to the next one, then the request origin, then the live address.
  process.env.NEXTAUTH_URL = "\n"
  delete process.env.NEXT_PUBLIC_APP_URL
  delete process.env.APP_BASE_URL
  assert.equal(getAppBaseUrl("http://localhost:3100/\n"), "http://localhost:3100")
  assert.equal(getAppBaseUrl(), clean)

  // App links are built only through studio-links; NextAuth's own read of the setting is left alone.
  const allowed = new Map([
    ["src/lib/studio-links.ts", "the one place that cleans it"],
    ["src/lib/demo-session.ts", "mirrors NextAuth's secure-cookie choice"],
    ["src/lib/stripe-wallet-readiness.ts", "reads the domain name only, trimmed and parsed"],
    ["src/lib/payments/sumup-payment-host.ts", "reads the domain name only, so SumUp never takes the main address"],
  ])
  const root = join(__dirname, "../..")
  const offenders: string[] = []
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) {
        walk(path)
        continue
      }
      if (!/\.(ts|tsx|js|mjs)$/.test(name)) continue
      const file = relative(root, path)
      if (allowed.has(file)) continue
      const source = readFileSync(path, "utf8")
      for (const [index, line] of source.split("\n").entries()) {
        if (/NEXTAUTH_URL/.test(line) && !/cleanAppBaseUrl\(process\.env\.NEXTAUTH_URL\)/.test(line)) {
          offenders.push(`${file}:${index + 1}`)
        }
      }
    }
  }
  walk(join(root, "src"))
  assert.deepEqual(offenders, [], `Build app links with getAppBaseUrl() from src/lib/studio-links.ts:\n${offenders.join("\n")}`)

  console.log("app base url logic ok")
} finally {
  resetEnv()
}
