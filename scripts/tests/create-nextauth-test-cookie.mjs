import { PrismaClient } from "@prisma/client"
import { encode } from "next-auth/jwt"

const prisma = new PrismaClient()

const role = String(process.env.TEST_AUTH_ROLE || "OWNER").trim().toUpperCase()
const subdomain = String(process.env.TEST_AUTH_SUBDOMAIN || "current-demo-admin").trim()
const explicitEmail = String(process.env.TEST_AUTH_EMAIL || "").trim().toLowerCase()
const secret = process.env.NEXTAUTH_SECRET
const maxAge = Number(process.env.TEST_AUTH_COOKIE_MAX_AGE_SECONDS || 60 * 60)

function cookieName() {
  const nextAuthUrl = process.env.NEXTAUTH_URL || process.env.TEST_BASE_URL || ""
  return nextAuthUrl.startsWith("https://") || Boolean(process.env.VERCEL)
    ? "__Secure-next-auth.session-token"
    : "next-auth.session-token"
}

async function findOwner() {
  if (explicitEmail) {
    return prisma.user.findFirst({
      where: { email: explicitEmail, role: "OWNER" },
      include: { ownedStudio: true },
    })
  }

  return prisma.user.findFirst({
    where: {
      role: "OWNER",
      ownedStudio: { subdomain },
    },
    include: { ownedStudio: true },
  })
}

async function findTeacher() {
  if (explicitEmail) {
    return prisma.user.findFirst({
      where: { email: explicitEmail, role: "TEACHER" },
      include: {
        teacher: {
          include: { studio: true },
        },
      },
    })
  }

  return prisma.user.findFirst({
    where: {
      role: "TEACHER",
      teacher: {
        studio: { subdomain },
        isActive: true,
      },
    },
    include: {
      teacher: {
        include: { studio: true },
      },
    },
  })
}

function buildToken(user) {
  const studio = role === "TEACHER" ? user.teacher?.studio : user.ownedStudio

  return {
    sub: user.id,
    id: user.id,
    email: user.email,
    name: `${user.firstName} ${user.lastName}`.trim(),
    role: user.role,
    firstName: user.firstName,
    lastName: user.lastName,
    studioId: studio?.id ?? null,
    studioName: studio?.name ?? null,
    teacherId: user.teacher?.id ?? null,
    isDemoSession: false,
  }
}

async function main() {
  if (!secret) {
    throw new Error("NEXTAUTH_SECRET is required to create a test session cookie")
  }

  const user = role === "TEACHER" ? await findTeacher() : await findOwner()
  if (!user) {
    throw new Error(`Could not find ${role} user for ${explicitEmail || subdomain}`)
  }

  const value = await encode({
    token: buildToken(user),
    secret,
    maxAge,
  })

  process.stdout.write(`${cookieName()}=${value}`)
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
