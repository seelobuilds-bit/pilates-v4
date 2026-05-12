const BASE_URL = process.env.TEST_BASE_URL || "http://localhost:3000"
const REQUEST_TIMEOUT_MS = Number.parseInt(process.env.TEST_HTTP_TIMEOUT_MS || "15000", 10)

function toUrl(path) {
  return path.startsWith("http") ? path : `${BASE_URL}${path}`
}

export async function request(path, options = {}) {
  const timeoutMs = Number.isFinite(REQUEST_TIMEOUT_MS) && REQUEST_TIMEOUT_MS > 0 ? REQUEST_TIMEOUT_MS : 15000
  const timeoutSignal = AbortSignal.timeout(timeoutMs)
  const signal = options.signal ? AbortSignal.any([options.signal, timeoutSignal]) : timeoutSignal
  return fetch(toUrl(path), {
    ...options,
    signal,
  })
}

export function assertStatus(name, response, expected) {
  const expectedSet = Array.isArray(expected) ? expected : [expected]
  if (!expectedSet.includes(response.status)) {
    throw new Error(`${name} expected status ${expectedSet.join(" or ")} but got ${response.status}`)
  }
}

export async function runChecks(checks) {
  for (const check of checks) {
    const response = await request(check.path, check.options)
    assertStatus(check.name, response, check.expectedStatus)
    console.log(`PASS ${check.name} -> ${response.status}`)
  }
}

export function printSuiteStart(name) {
  console.log(`\n=== ${name} (${BASE_URL}) ===`)
}
