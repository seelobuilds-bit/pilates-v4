import assert from "node:assert/strict"
import { buildStudioAccountUrl, buildStudioUrl, buildWaitlistClaimUrl, getAppBaseUrl } from "../../src/lib/studio-links"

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
  delete process.env.NEXTAUTH_URL
  delete process.env.NEXT_PUBLIC_APP_URL
  delete process.env.APP_BASE_URL
  assert.equal(getAppBaseUrl("http://localhost:3000"), "http://localhost:3000")
  assert.equal(
    buildWaitlistClaimUrl({
      subdomain: "align-pilates",
      waitlistId: "wl_123",
      requestOrigin: "http://localhost:3000",
    }),
    "http://localhost:3000/align-pilates/book?claim=wl_123"
  )

  process.env.NEXTAUTH_URL = "https://app.current.example/"
  process.env.NEXT_PUBLIC_APP_URL = "https://ignored.example"
  assert.equal(getAppBaseUrl("http://localhost:3000"), "https://app.current.example")
  assert.equal(
    buildStudioAccountUrl({ subdomain: "align-pilates", requestOrigin: "http://localhost:3000" }),
    "https://app.current.example/align-pilates/account"
  )

  process.env.NEXTAUTH_URL = "not a url"
  process.env.NEXT_PUBLIC_APP_URL = "https://public.current.example/base/"
  assert.equal(
    buildStudioUrl({
      subdomain: "space studio",
      path: "book",
      searchParams: { claim: "wl with space", ignored: null },
    }),
    "https://public.current.example/base/space%20studio/book?claim=wl+with+space"
  )

  console.log("waitlist links logic ok")
} finally {
  resetEnv()
}
