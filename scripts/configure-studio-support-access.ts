import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { PrismaClient } from "@prisma/client"

type Target = "staging" | "production"
type Action = "grant" | "revoke"

function loadEnvFile(filePath: string) {
  if (!existsSync(filePath)) return
  const source = readFileSync(filePath, "utf8")
  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith("#")) continue
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/)
    if (!match || process.env[match[1]] !== undefined) continue
    process.env[match[1]] = match[2].trim().replace(/^(['"])(.*)\1$/, "$2").replace(/\\n/g, "\n")
  }
}

function argValue(name: string) {
  const prefix = `--${name}=`
  return process.argv.find((argument) => argument.startsWith(prefix))?.slice(prefix.length) || ""
}

const repoRoot = process.cwd()
loadEnvFile(path.join(repoRoot, ".env.local"))
loadEnvFile(path.join(repoRoot, ".env"))

const target = argValue("target") as Target
const email = argValue("email").trim().toLowerCase()
const action = (process.argv.includes("--revoke") ? "revoke" : "grant") as Action
const apply = process.argv.includes("--apply")

if (target !== "staging" && target !== "production") {
  throw new Error("Pass exactly one target: --target=staging or --target=production")
}
if (!email || !email.includes("@")) {
  throw new Error("Pass the exact HQ login email with --email=user@example.com")
}

const urlKey = target === "staging" ? "SUPABASE_STAGING_DIRECT_URL" : "SUPABASE_PROD_DIRECT_URL"
const databaseUrl = process.env[urlKey]
if (!databaseUrl) {
  throw new Error(`Missing ${urlKey}. This command never falls back to DATABASE_URL or DIRECT_URL.`)
}

const expectedConfirmation = `${action.toUpperCase()}:${target}:${email}`
if (apply && argValue("confirm") !== expectedConfirmation) {
  throw new Error(`Apply requires --confirm=${expectedConfirmation}`)
}

const prisma = new PrismaClient({
  datasources: { db: { url: databaseUrl } },
})

async function main() {
  const user = await prisma.user.findUnique({
    where: { email },
    select: {
      id: true,
      email: true,
      firstName: true,
      lastName: true,
      role: true,
      canImpersonateStudios: true,
    },
  })

  if (!user) throw new Error(`No user found for ${email} in ${target}`)
  if (user.role !== "HQ_ADMIN") {
    throw new Error(`${email} is ${user.role}, not HQ_ADMIN; refusing to change support access`)
  }

  console.log(`${apply ? "APPLY" : "DRY RUN"}: ${action} full studio support access`)
  console.log(`Target: ${target}`)
  console.log(`User: ${user.firstName} ${user.lastName} <${user.email}>`)
  console.log(`Current permission: ${user.canImpersonateStudios}`)

  if (!apply) {
    console.log(`No changes made. Re-run with --apply --confirm=${expectedConfirmation}`)
    return
  }

  const enabled = action === "grant"
  const now = new Date()
  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: { canImpersonateStudios: enabled },
    })

    if (!enabled) {
      const active = await tx.studioSupportAccessSession.findMany({
        where: { actorUserId: user.id, endedAt: null },
        select: { id: true, studioId: true },
      })
      if (active.length > 0) {
        await tx.studioSupportAccessSession.updateMany({
          where: { id: { in: active.map((entry) => entry.id) }, endedAt: null },
          data: { endedAt: now, endedReason: "permission_revoked" },
        })
        for (const entry of active) {
          await tx.studioSupportAccessEvent.create({
            data: {
              type: "REVOKED",
              requestMethod: "SCRIPT",
              requestPath: "scripts/configure-studio-support-access.ts",
              metadataJson: { reason: "permission_revoked", target },
              sessionId: entry.id,
              actorUserId: user.id,
              studioId: entry.studioId,
            },
          })
        }
      }
    }
  })

  console.log(`Permission is now ${enabled ? "ENABLED" : "DISABLED"} for ${email} in ${target}.`)
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
