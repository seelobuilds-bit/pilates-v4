import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"

const root = process.cwd()
const read = (relativePath: string) => fs.readFileSync(path.join(root, relativePath), "utf8")

const schema = read("prisma/schema.prisma")
const migration = read("prisma/sql/add_studio_support_access.sql")
const session = read("src/lib/session.ts")
const support = read("src/lib/studio-support-access.ts")
const startRoute = read("src/app/api/hq/studios/[studioId]/support-access/route.ts")
const endRoute = read("src/app/api/support-access/route.ts")
const banner = read("src/components/layout/studio-support-access-banner.tsx")
const studioDetail = read("src/app/(dashboard)/hq/studios/[studioId]/page.tsx")
const payoutRoute = read("src/app/api/studio/stripe/account-session/route.ts")

assert.match(schema, /canImpersonateStudios\s+Boolean\s+@default\(false\)/)
assert.match(schema, /model StudioSupportAccessSession/)
assert.match(schema, /tokenHash\s+String\s+@unique/)
assert.match(schema, /model StudioSupportAccessEvent/)
assert.match(migration, /ENABLE ROW LEVEL SECURITY/)
assert.match(migration, /REVOKE ALL ON TABLE "StudioSupportAccessSession" FROM anon, authenticated/)
assert.match(migration, /REVOKE ALL ON TABLE "StudioSupportAccessEvent" FROM anon, authenticated/)

assert.match(startRoute, /getBaseSession/)
assert.match(startRoute, /baseSession\.user\.role !== "HQ_ADMIN"/)
assert.match(startRoute, /!actor\.canImpersonateStudios/)
assert.match(startRoute, /bcrypt\.compare\(password, actor\.password\)/)
assert.match(startRoute, /reason\.length < 10/)
assert.match(startRoute, /countRecentStudioSupportDenials/)
assert.match(startRoute, /createStudioSupportAccessToken/)
assert.match(startRoute, /hashStudioSupportAccessToken\(token\)/)
assert.doesNotMatch(startRoute, /tokenHash:\s*token[,\n]/)

assert.match(support, /randomBytes\(32\)\.toString\("base64url"\)/)
assert.match(support, /createHash\("sha256"\)/)
assert.match(support, /httpOnly:\s*true/)
assert.match(support, /sameSite:\s*"lax"/)
assert.match(support, /secure:\s*process\.env\.NODE_ENV === "production"/)
assert.match(support, /Math\.min\(60, Math\.max\(5/)

assert.match(session, /baseSession\.user\.role !== "HQ_ADMIN"/)
assert.match(session, /role:\s*"OWNER"/)
assert.match(session, /studioId:\s*access\.studioId/)
assert.match(session, /recordStudioSupportAction/)
assert.match(session, /fullAccess:\s*true as const/)
assert.doesNotMatch(session, /id:\s*access\./)

assert.match(endRoute, /actorUserId !== baseSession\.user\.id/)
assert.match(endRoute, /endedAt:\s*null/)
assert.match(endRoute, /getExpiredStudioSupportAccessCookieOptions/)
assert.match(banner, /Full support access:/)
assert.match(banner, /Payments, payouts, communications, and settings are live/)
assert.match(banner, /fetch\("\/api\/support-access"/)
assert.match(studioDetail, /Enter studio admin/)
assert.match(studioDetail, /Start full-access session/)

assert.match(payoutRoute, /requireOwnerStudioAccess/)
assert.match(payoutRoute, /payouts:\s*\{ enabled:\s*true \}/)

function routeFiles(directory: string): string[] {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolute = path.join(directory, entry.name)
    if (entry.isDirectory()) return routeFiles(absolute)
    return entry.name === "route.ts" ? [absolute] : []
  })
}

const unauditedOwnerRoutes = routeFiles(path.join(root, "src/app/api"))
  .filter((file) => !file.includes(`${path.sep}mobile${path.sep}`))
  .filter((file) => {
    const source = fs.readFileSync(file, "utf8")
    const isOwnerRoute =
      source.includes('role !== "OWNER"') ||
      source.includes('role === "OWNER"') ||
      source.includes("requireOwnerStudioAccess")
    if (!isOwnerRoute) return false
    return !source.includes("getSession") && !source.includes("requireOwnerStudioAccess")
  })

assert.deepEqual(
  unauditedOwnerRoutes,
  [],
  `Every browser owner route must resolve the audited support session. Missing: ${unauditedOwnerRoutes.join(", ")}`
)

console.log("Studio support access logic passed")
