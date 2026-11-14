import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { join } from "node:path"

// 14 Nov 2026: the 5-minute cron called its own *.vercel.app address, which is
// behind Vercel sign-in since 11 Nov, so the worker never ran (no renewals, no
// automatic receipts) while the cron still answered 200. These checks keep the
// call on the public address and make any non-answer a failure.

/* eslint-disable @typescript-eslint/no-require-imports */
const workerCall = require("../../src/lib/internal-worker-call") as typeof import("../../src/lib/internal-worker-call")
/* eslint-enable @typescript-eslint/no-require-imports */
const { internalWorkerTarget, callInternalWorker } = workerCall

const deploymentOrigin = "https://pilates-v4-abc123-soulflow.vercel.app"

// Which address the cron calls.
assert.deepEqual(
  internalWorkerTarget(deploymentOrigin, { AUTOMATION_BASE_URL: "https://www.thecurrent.app/", VERCEL_ENV: "production" }),
  { baseUrl: "https://www.thecurrent.app", usesRequestOrigin: false },
  "the configured public address wins and loses its trailing slash"
)
assert.deepEqual(
  internalWorkerTarget(deploymentOrigin, { VERCEL_ENV: "production", VERCEL_PROJECT_PRODUCTION_URL: "www.thecurrent.app" }),
  { baseUrl: "https://www.thecurrent.app", usesRequestOrigin: false },
  "production without a configured address uses its production domain"
)
assert.deepEqual(
  internalWorkerTarget("https://staging.thecurrent.app", { VERCEL_ENV: "preview", VERCEL_PROJECT_PRODUCTION_URL: "www.thecurrent.app" }),
  { baseUrl: "https://staging.thecurrent.app", usesRequestOrigin: true },
  "staging must never call the live worker"
)
assert.deepEqual(
  internalWorkerTarget("http://localhost:3000", {}),
  { baseUrl: "http://localhost:3000", usesRequestOrigin: true },
  "a local copy calls itself"
)
assert.equal(
  internalWorkerTarget(deploymentOrigin, { AUTOMATION_BASE_URL: "   ", VERCEL_ENV: "production", VERCEL_PROJECT_PRODUCTION_URL: "www.thecurrent.app" }).baseUrl,
  "https://www.thecurrent.app",
  "a blank configured address is ignored"
)

type Call = { url: string; init: RequestInit }
function fakeFetch(response: Response, calls: Call[]): typeof fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init || {} })
    return response
  }) as typeof fetch
}

async function main() {
  // A redirect (Vercel's sign-in page) is a failure, never followed.
  {
    const calls: Call[] = []
    const result = await callInternalWorker({
      requestOrigin: deploymentOrigin,
      path: "/api/internal/automations/run",
      workerSecret: "worker-secret",
      env: {},
      fetchImpl: fakeFetch(
        new Response(null, { status: 302, headers: { location: "https://vercel.com/sso-api?url=x" } }),
        calls
      ),
    })
    assert.equal(result.ok, false)
    assert.equal(result.ok === false && result.status, 502)
    assert.match(result.ok === false ? result.error : "", /redirected to vercel\.com; the worker did not run/)
    assert.equal(calls[0].init.redirect, "manual", "redirects must not be followed")
    assert.equal(calls[0].init.method, "POST")
  }

  // A 200 that isn't the worker's JSON (a sign-in or error page) is a failure.
  {
    const result = await callInternalWorker({
      requestOrigin: deploymentOrigin,
      path: "/api/internal/automations/run",
      workerSecret: "worker-secret",
      env: { AUTOMATION_BASE_URL: "https://www.thecurrent.app" },
      fetchImpl: fakeFetch(new Response("<html>Log in to Vercel</html>", { status: 200 }), []),
    })
    assert.equal(result.ok, false)
    assert.match(result.ok === false ? result.error : "", /did not send its result/)
  }

  // The worker's own error keeps its status and message.
  {
    const result = await callInternalWorker({
      requestOrigin: deploymentOrigin,
      path: "/api/internal/automations/run",
      workerSecret: "worker-secret",
      env: { AUTOMATION_BASE_URL: "https://www.thecurrent.app" },
      fetchImpl: fakeFetch(Response.json({ error: "Automation worker failed" }, { status: 500 }), []),
    })
    assert.deepEqual(result, { ok: false, status: 500, error: "Automation worker failed" })
  }

  // A good answer goes to the public address with the secret, the body and no bypass header.
  {
    const calls: Call[] = []
    const result = await callInternalWorker({
      requestOrigin: deploymentOrigin,
      path: "/api/internal/automations/run",
      workerSecret: "worker-secret",
      body: { membershipPlanId: "plan1234567" },
      env: { AUTOMATION_BASE_URL: "https://www.thecurrent.app", VERCEL_AUTOMATION_BYPASS_SECRET: "bypass" },
      fetchImpl: fakeFetch(Response.json({ ok: true, ranAt: "2026-11-14T12:00:00.000Z" }), calls),
    })
    assert.deepEqual(result, { ok: true, status: 200, payload: { ok: true, ranAt: "2026-11-14T12:00:00.000Z" } })
    assert.equal(calls[0].url, "https://www.thecurrent.app/api/internal/automations/run")
    const headers = calls[0].init.headers as Record<string, string>
    assert.equal(headers["x-automation-secret"], "worker-secret")
    assert.equal(headers["content-type"], "application/json")
    assert.equal(headers["x-vercel-protection-bypass"], undefined, "the bypass secret only goes to the request's own address")
    assert.equal(calls[0].init.body, JSON.stringify({ membershipPlanId: "plan1234567" }))
  }

  // Falling back to the request's own address sends Vercel's automation bypass header.
  {
    const calls: Call[] = []
    await callInternalWorker({
      requestOrigin: "https://staging.thecurrent.app",
      path: "/api/internal/campaigns/run",
      workerSecret: "worker-secret",
      env: { VERCEL_ENV: "preview", VERCEL_AUTOMATION_BYPASS_SECRET: "bypass" },
      fetchImpl: fakeFetch(Response.json({ ok: true }), calls),
    })
    const headers = calls[0].init.headers as Record<string, string>
    assert.equal(headers["x-vercel-protection-bypass"], "bypass")
    assert.equal(headers["content-type"], undefined, "no body, no content type")
    assert.equal(calls[0].init.body, undefined)
  }

  // Real fetch against a local server that answers like Vercel's sign-in wall.
  {
    let workerHits = 0
    const server = createServer((request, response) => {
      if (request.url === "/sso") {
        response.writeHead(200, { "content-type": "text/html" })
        response.end("<html>Log in</html>")
        return
      }
      if (request.url === "/api/internal/automations/run") workerHits += 1
      response.writeHead(302, { location: "/sso" })
      response.end()
    })
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    try {
      const result = await callInternalWorker({
        requestOrigin: origin,
        path: "/api/internal/automations/run",
        workerSecret: "worker-secret",
        env: {},
      })
      assert.equal(result.ok, false, "a real redirect is reported, not followed to a 200 page")
      assert.equal(workerHits, 1)
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  }

  // Both cron routes use the helper and never build the address from the request themselves.
  const root = process.cwd()
  for (const route of ["src/app/api/cron/automations/route.ts", "src/app/api/cron/campaigns/route.ts"]) {
    const source = readFileSync(join(root, route), "utf8")
    assert.match(source, /callInternalWorker\(\{/, `${route} calls the worker through the helper`)
    assert.doesNotMatch(source, /fetch\(/, `${route} must not fetch its own address directly`)
    assert.doesNotMatch(source, /NextResponse\.json\(payload\)/, `${route} must not pass on an empty answer as success`)
  }

  console.log("Internal worker call logic passed")
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
