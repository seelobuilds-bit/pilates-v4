import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import ts from "typescript"
import { encode, type JWT } from "next-auth/jwt"
import { NextRequest } from "next/server"
import { config, middleware } from "../../middleware"
import { DEMO_READ_ONLY_EXEMPT_API_PREFIXES, isDemoReadOnlyExemptApiPath } from "@/lib/demo-read-only"

// "Try the demo" leaves a read-only demo login cookie in the browser for 7 days.
// Found 16 Sep 2026: the read-only check also caught members' own purchases, so
// card checkout answered "Demo account is read-only" after the payment was taken.
// The demo must stay read-only without blocking members, payment links or public
// forms that happen to carry the cookie.

const SECRET = "demo-read-only-scope-test-secret"
process.env.NEXTAUTH_SECRET = SECRET
process.env.NEXTAUTH_URL = "http://localhost:3000"
delete process.env.VERCEL

const root = process.cwd()

async function sessionCookie(token: JWT) {
  const value = await encode({ token, secret: SECRET, maxAge: 60 * 60 })
  return `next-auth.session-token=${value}`
}

async function callMiddleware(method: string, url: string, cookie?: string) {
  const request = new NextRequest(new URL(url, "http://localhost:3000"), {
    method,
    headers: cookie ? { cookie } : {},
  })
  const response = await middleware(request)
  const passed = response.headers.get("x-middleware-next") === "1"
  return {
    passed,
    status: response.status,
    error: passed ? null : ((await response.json()) as { error?: string }).error,
  }
}

async function testMiddlewareBehaviour() {
  const demo = await sessionCookie({
    sub: "demo-owner",
    id: "demo-owner",
    email: "demo@thecurrent.app",
    role: "OWNER",
    firstName: "Demo",
    lastName: "Owner",
    studioId: "studio_demo",
    studioName: "Demo Studio",
    teacherId: null,
    isDemoSession: true,
  })
  const owner = await sessionCookie({
    sub: "real-owner",
    id: "real-owner",
    email: "owner@example.com",
    role: "OWNER",
    firstName: "Real",
    lastName: "Owner",
    studioId: "studio_real",
    studioName: "Real Studio",
    teacherId: null,
  })

  const memberAndPublicWrites: Array<[string, string]> = [
    ["POST", "/api/payments/checkouts/op_123/complete?token=signed"],
    ["POST", "/api/payments/checkouts/op_123/abandon?token=signed"],
    ["POST", "/api/booking/reformed/create-payment-intent"],
    ["POST", "/api/booking/reformed/confirm-credit-purchase"],
    ["POST", "/api/booking/reformed/store/checkout"],
    ["POST", "/api/booking/reformed/gifts/claim"],
    ["DELETE", "/api/booking/reformed/my-bookings/booking_1"],
    ["PUT", "/api/booking/reformed/profile"],
    ["POST", "/api/membership-arrangements/link-token/checkout"],
    ["POST", "/api/membership-arrangements/link-token/payment-method"],
    ["POST", "/api/forms/form-token"],
    ["POST", "/api/forms/form-token/open"],
    ["POST", "/api/reviews/review-token"],
    ["POST", "/api/marketing/opt-out?token=opt-out-token"],
    ["POST", "/api/demo-booking"],
    ["POST", "/api/auth/signout"],
    ["POST", "/api/monitoring/frontend-error"],
    ["POST", "/api/site-access/unlock"],
    // Sprint release (26 Sep 2026): the waiver a member agrees to, pausing their own membership,
    // and signing up at checkout.
    ["POST", "/api/booking/reformed/waiver"],
    ["POST", "/api/booking/reformed/membership-pause"],
    ["POST", "/api/booking/reformed/register"],
  ]
  for (const [method, url] of memberAndPublicWrites) {
    const result = await callMiddleware(method, url, demo)
    assert.ok(result.passed, `${method} ${url} must not be blocked by a leftover demo cookie`)
  }

  const demoAccountWrites: Array<[string, string]> = [
    ["POST", "/api/studio/schedule"],
    ["PATCH", "/api/studio/settings"],
    ["DELETE", "/api/studio/clients/client_1"],
    ["PATCH", "/api/demo/clients/client_1"],
    ["POST", "/api/demo/schedule"],
    ["POST", "/api/vault/courses"],
    ["PATCH", "/api/vault/affiliates"],
    ["POST", "/api/store/products"],
    ["POST", "/api/communications"],
    ["POST", "/api/upload"],
    ["POST", "/api/bookings/lookalike"],
    ["POST", "/api/payments/checkouts-admin"],
    ["POST", "/api/demo-bookings"],
    ["POST", "/api/formsx/lookalike"],
    // Sprint release (26 Sep 2026): studio offers, studio texts, automation test sends and HQ text setup.
    ["POST", "/api/studio/offers"],
    ["PATCH", "/api/studio/offers/offer_1"],
    ["PATCH", "/api/studio/texts"],
    ["POST", "/api/studio/automations/test-send"],
    ["PUT", "/api/hq/studios/studio_1/texts"],
    ["DELETE", "/api/hq/studios/studio_1/texts"],
    ["POST", "/api/hq/studios/studio_1/texts/test"],
  ]
  for (const [method, url] of demoAccountWrites) {
    const result = await callMiddleware(method, url, demo)
    assert.equal(result.status, 403, `${method} ${url} must stay blocked for the demo login`)
    assert.equal(result.error, "Demo account is read-only")
  }

  for (const method of ["GET", "HEAD", "OPTIONS"]) {
    const result = await callMiddleware(method, "/api/studio/clients", demo)
    assert.ok(result.passed, `demo ${method} reads stay allowed`)
  }
  assert.ok((await callMiddleware("POST", "/api/studio/schedule", owner)).passed, "a real owner can still save")
  assert.ok((await callMiddleware("POST", "/api/studio/schedule")).passed, "signed-out writes reach the route's own auth")
  // The matcher also lists the dashboard pages since the signed-out fix (29 Nov 2026); every API route must stay covered.
  assert.ok(config.matcher.includes("/api/:path*"), "the demo check still covers every API route")
  assert.deepEqual(
    config.matcher.filter((entry: string) => entry !== "/api/:path*"),
    ["/studio/:path*", "/teacher/:path*", "/hq/:path*", "/sales/:path*"],
    "besides the API, only the four dashboards go through the middleware"
  )
}

function listRouteFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const next = path.join(dir, entry.name)
    if (entry.isDirectory()) return listRouteFiles(next)
    return entry.name === "route.ts" ? [next] : []
  })
}

function parse(file: string) {
  const source = fs.readFileSync(path.join(root, file), "utf8")
  const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  return ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind)
}

function resolveLocalModule(fromFile: string, specifier: string) {
  const base = specifier.startsWith("@/")
    ? path.join("src", specifier.slice(2))
    : specifier.startsWith(".")
      ? path.join(path.dirname(fromFile), specifier)
      : null
  if (!base) return null
  const candidates = [base, `${base}.ts`, `${base}.tsx`, `${base}.js`, `${base}.mjs`, path.join(base, "index.ts"), path.join(base, "index.tsx")]
  return candidates.find((candidate) => fs.existsSync(path.join(root, candidate)) && fs.statSync(path.join(root, candidate)).isFile()) || null
}

const importCache = new Map<string, string[]>()
function runtimeImports(file: string) {
  const cached = importCache.get(file)
  if (cached) return cached
  const specifiers: string[] = []
  const visit = (node: ts.Node) => {
    if (
      (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly) ||
      (ts.isExportDeclaration(node) && !node.isTypeOnly)
    ) {
      if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) specifiers.push(node.moduleSpecifier.text)
    } else if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === "require")) &&
      node.arguments[0] &&
      ts.isStringLiteralLike(node.arguments[0])
    ) {
      specifiers.push(node.arguments[0].text)
    }
    ts.forEachChild(node, visit)
  }
  visit(parse(file))
  importCache.set(file, specifiers)
  return specifiers
}

// Returns the import chain from a route to the studio login, or null if it never gets there.
function pathToStudioLogin(route: string) {
  const parent = new Map<string, string | null>([[route, null]])
  const queue = [route]
  while (queue.length > 0) {
    const file = queue.shift() as string
    for (const specifier of runtimeImports(file)) {
      const local = resolveLocalModule(file, specifier)
      const reachesLogin = specifier === "next-auth" || specifier.startsWith("next-auth/") || local === path.join("src", "lib", "session.ts")
      if (reachesLogin) {
        const chain = [specifier]
        for (let step: string | null = file; step; step = parent.get(step) ?? null) chain.unshift(step)
        return chain.join(" -> ")
      }
      if (local && !parent.has(local)) {
        parent.set(local, file)
        queue.push(local)
      }
    }
  }
  return null
}

function testExemptRoutesNeverActAsTheStudioAccount() {
  const nextAuthHandler = path.join("src", "app", "api", "auth", "[...nextauth]", "route.ts")
  let checked = 0
  for (const prefix of DEMO_READ_ONLY_EXEMPT_API_PREFIXES) {
    const routes = listRouteFiles(path.join("src", "app", prefix))
    assert.ok(routes.length > 0, `${prefix} has route files to check`)
    for (const route of routes) {
      if (route === nextAuthHandler) continue
      const chain = pathToStudioLogin(route)
      assert.equal(chain, null, `${route} is open to the demo cookie but can read the studio login: ${chain}`)
      checked += 1
    }
  }
  assert.ok(checked >= 60, `expected to check the member and public routes, checked ${checked}`)
}

const MEMBER_AND_PUBLIC_SOURCES = [
  "src/app/(booking)",
  "src/app/payments",
  "src/app/membership",
  "src/app/forms",
  "src/app/review",
  "src/app/receipts",
  "src/app/book-demo",
  "src/app/price-comparison",
  "src/app/studios",
  "src/app/data-deletion",
  "src/app/page.tsx",
  "src/app/homepage-live",
  "src/app/homepage-v6",
  "src/components/booking",
  "src/components/payments",
  "src/components/marketing",
  "src/lib/client-browser-session.ts",
]

// Mutating calls whose address is not written in the file itself; each one is checked below.
const REVIEWED_DYNAMIC_ADDRESSES = new Set([
  "src/components/payments/provider-embedded-checkout.tsx callUrl(checkout.abandonUrl)", // same link; on SumUp's payment address only the host changes
  "src/components/payments/provider-embedded-checkout.tsx callUrl(checkout.completeUrl)",
  "src/components/payments/provider-payment-method-setup.tsx input.endpoint",
  "src/app/(booking)/[subdomain]/payment-return/payment-return-client.tsx stripePaymentConfirmationPath(subdomain, kind)",
])

// Affiliate click counter only: the same route also saves studio affiliate edits, so it stays locked.
const KNOWN_LOCKED_MEMBER_CALLS = new Set(["src/app/(booking)/[subdomain]/vault/page.tsx PATCH /api/vault/affiliates"])

function sourceFiles(entry: string): string[] {
  const full = path.join(root, entry)
  if (!fs.existsSync(full)) return []
  if (fs.statSync(full).isFile()) return [entry]
  return fs.readdirSync(full, { withFileTypes: true }).flatMap((child) => {
    const next = path.join(entry, child.name)
    if (child.isDirectory()) return sourceFiles(next)
    return /\.(ts|tsx)$/.test(child.name) ? [next] : []
  })
}

function addressesOf(expression: ts.Expression, sourceFile: ts.SourceFile, seen = new Set<string>()): { literals: string[]; dynamic: string[] } {
  if (ts.isParenthesizedExpression(expression)) return addressesOf(expression.expression, sourceFile, seen)
  if (ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression)) return { literals: [expression.text], dynamic: [] }
  if (ts.isTemplateExpression(expression) && expression.head.text.startsWith("/")) return { literals: [expression.head.text], dynamic: [] }
  if (ts.isConditionalExpression(expression)) {
    const whenTrue = addressesOf(expression.whenTrue, sourceFile, seen)
    const whenFalse = addressesOf(expression.whenFalse, sourceFile, seen)
    return { literals: [...whenTrue.literals, ...whenFalse.literals], dynamic: [...whenTrue.dynamic, ...whenFalse.dynamic] }
  }
  if (ts.isIdentifier(expression) && !seen.has(expression.text)) {
    seen.add(expression.text)
    const initializers: ts.Expression[] = []
    const visit = (node: ts.Node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === expression.text && node.initializer) {
        initializers.push(node.initializer)
      }
      ts.forEachChild(node, visit)
    }
    visit(sourceFile)
    if (initializers.length > 0) {
      const resolved = initializers.map((initializer) => addressesOf(initializer, sourceFile, seen))
      return { literals: resolved.flatMap((item) => item.literals), dynamic: resolved.flatMap((item) => item.dynamic) }
    }
  }
  return { literals: [], dynamic: [expression.getText(sourceFile).replace(/\s+/g, " ")] }
}

function testEveryMemberWriteIsOpenToDemoVisitors() {
  const blocked: string[] = []
  const unreviewed: string[] = []
  let checked = 0
  for (const file of MEMBER_AND_PUBLIC_SOURCES.flatMap(sourceFiles)) {
    const sourceFile = parse(file)
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && /^(?:(?:window|globalThis|self)\.)?fetch$/.test(node.expression.getText(sourceFile)) && node.arguments[0]) {
        const options = node.arguments[1]
        if (options && (!ts.isObjectLiteralExpression(options) || options.properties.some((property) => !ts.isPropertyAssignment(property) && !ts.isMethodDeclaration(property)))) {
          unreviewed.push(`${file} options ${options.getText(sourceFile).replace(/\s+/g, " ").slice(0, 80)}`)
        }
        const methodProperty =
          options && ts.isObjectLiteralExpression(options)
            ? options.properties.find(
                (property): property is ts.PropertyAssignment =>
                  ts.isPropertyAssignment(property) && property.name.getText(sourceFile) === "method"
              )
            : undefined
        const method = methodProperty && ts.isStringLiteralLike(methodProperty.initializer) ? methodProperty.initializer.text.toUpperCase() : "GET"
        if (methodProperty && !ts.isStringLiteralLike(methodProperty.initializer)) {
          unreviewed.push(`${file} method ${methodProperty.initializer.getText(sourceFile)}`)
        }
        if (!["GET", "HEAD", "OPTIONS"].includes(method)) {
          const { literals, dynamic } = addressesOf(node.arguments[0], sourceFile)
          for (const address of literals.filter((literal) => literal.startsWith("/api/"))) {
            checked += 1
            if (!isDemoReadOnlyExemptApiPath(address.split("?")[0]) && !KNOWN_LOCKED_MEMBER_CALLS.has(`${file} ${method} ${address}`)) {
              blocked.push(`${file} ${method} ${address}`)
            }
          }
          for (const address of dynamic) {
            checked += 1
            if (!REVIEWED_DYNAMIC_ADDRESSES.has(`${file} ${address}`)) unreviewed.push(`${file} ${method} ${address}`)
          }
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(sourceFile)
  }
  assert.deepEqual(blocked, [], "member and public pages must not write to API routes that a leftover demo cookie blocks")
  assert.deepEqual(unreviewed, [], "new member or public writes with a computed address need a check in this test")
  assert.ok(checked >= 60, `expected to check the member and public writes, checked ${checked}`)

  const checkoutService = fs.readFileSync(path.join(root, "src/lib/payments/provider-checkout-service.ts"), "utf8")
  for (const action of ["complete", "abandon"]) {
    assert.match(
      checkoutService,
      new RegExp(`\`/api/payments/checkouts/\\$\\{encodeURIComponent\\(input\\.operationId\\)\\}/${action}\``),
      `checkout ${action} links stay under /api/payments/checkouts`
    )
  }
  const paymentReturn = fs.readFileSync(path.join(root, "src/lib/stripe-payment-return.ts"), "utf8")
  const confirmationPaths = [...paymentReturn.matchAll(/`(\/api\/[^`$]*)/g)].map((match) => match[1])
  assert.ok(confirmationPaths.length > 0, "payment return confirmation paths are written in the file")
  for (const address of confirmationPaths) {
    assert.ok(isDemoReadOnlyExemptApiPath(address), `payment return confirmation ${address} is open to demo visitors`)
  }
  for (const file of [...MEMBER_AND_PUBLIC_SOURCES, "src/app/api"].flatMap(sourceFiles)) {
    const source = fs.readFileSync(path.join(root, file), "utf8")
    for (const match of source.matchAll(/<form\b[^>]*\baction=["'{`]*(\/api\/[^"'?$`]*)/gi)) {
      assert.ok(isDemoReadOnlyExemptApiPath(match[1]), `${file} has a page form posting to ${match[1]}, which a leftover demo cookie blocks`)
    }
  }
  for (const file of MEMBER_AND_PUBLIC_SOURCES.flatMap(sourceFiles)) {
    const source = fs.readFileSync(path.join(root, file), "utf8")
    if (!source.includes("<ProviderPaymentMethodSetup")) continue
    const endpoints = [...source.matchAll(/<ProviderPaymentMethodSetup[\s\S]*?endpoint=\{`([^`$]*)/g)].map((match) => match[1])
    assert.ok(endpoints.length > 0, `${file} passes a written payment method endpoint`)
    for (const address of endpoints) {
      assert.ok(isDemoReadOnlyExemptApiPath(address), `${file} payment method endpoint ${address} is open to demo visitors`)
    }
  }
}

async function main() {
  await testMiddlewareBehaviour()
  testExemptRoutesNeverActAsTheStudioAccount()
  testEveryMemberWriteIsOpenToDemoVisitors()
  console.log("demo read-only scope logic: ok")
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
