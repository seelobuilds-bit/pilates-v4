import { PrismaClient } from "@prisma/client"

type CliOptions = {
  keepSubdomains: string[]
  yes: boolean
}

function parseArgs(argv: string[]): CliOptions {
  const keepSubdomains: string[] = []
  let yes = false

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (token === "--yes") {
      yes = true
      continue
    }
    if (token === "--keep") {
      const value = argv[index + 1]
      if (value && !value.startsWith("--")) {
        keepSubdomains.push(value.trim().toLowerCase())
        index += 1
      }
    }
  }

  return {
    keepSubdomains: [...new Set(keepSubdomains.filter(Boolean))],
    yes,
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (!options.yes) {
    throw new Error("Refusing to run without --yes.")
  }
  if (options.keepSubdomains.length === 0) {
    throw new Error("Pass at least one --keep <subdomain>.")
  }

  const prisma = new PrismaClient()

  const keepStudios = await prisma.studio.findMany({
    where: { subdomain: { in: options.keepSubdomains } },
    select: { id: true, subdomain: true },
  })

  const foundKeepSubdomains = new Set(keepStudios.map((entry) => entry.subdomain))
  const missing = options.keepSubdomains.filter((entry) => !foundKeepSubdomains.has(entry))
  if (missing.length > 0) {
    throw new Error(`Missing keep studios: ${missing.join(", ")}`)
  }

  const deleteStudios = await prisma.studio.findMany({
    where: { subdomain: { notIn: options.keepSubdomains } },
    select: { id: true, subdomain: true, name: true, ownerId: true },
  })

  const deleteStudioIds = deleteStudios.map((entry) => entry.id)
  const ownerIds = [...new Set(deleteStudios.map((entry) => entry.ownerId).filter(Boolean))]

  const deleteTeachers = await prisma.teacher.findMany({
    where: { studioId: { in: deleteStudioIds } },
    select: { id: true, userId: true },
  })
  const teacherIds = deleteTeachers.map((entry) => entry.id)
  const teacherUserIds = [...new Set(deleteTeachers.map((entry) => entry.userId).filter(Boolean))]

  console.log("Keeping studios:")
  keepStudios.forEach((entry) => console.log(`  • ${entry.subdomain}`))
  console.log("Deleting studios:")
  deleteStudios.forEach((entry) => console.log(`  • ${entry.subdomain} (${entry.name})`))

  await prisma.leaderboardWinner.deleteMany({
    where: {
      OR: [
        { studioId: { in: deleteStudioIds } },
        { teacherId: { in: teacherIds } },
      ],
    },
  })

  await prisma.leaderboardEntry.deleteMany({
    where: {
      OR: [
        { studioId: { in: deleteStudioIds } },
        { teacherId: { in: teacherIds } },
      ],
    },
  })

  await prisma.hQMessage.deleteMany({
    where: { studioId: { in: deleteStudioIds } },
  })

  const studioResult = await prisma.studio.deleteMany({
    where: { id: { in: deleteStudioIds } },
  })

  const ownerResult = await prisma.user.deleteMany({
    where: {
      id: { in: ownerIds },
      role: "OWNER",
      ownedStudio: null,
    },
  })

  const teacherUserResult = await prisma.user.deleteMany({
    where: {
      id: { in: teacherUserIds },
      role: "TEACHER",
      teacher: null,
    },
  })

  console.log(`Deleted studios: ${studioResult.count}`)
  console.log(`Deleted owner users: ${ownerResult.count}`)
  console.log(`Deleted teacher users: ${teacherUserResult.count}`)

  await prisma.$disconnect()
}

main().catch(async (error) => {
  console.error("Cleanup failed:", error)
  process.exitCode = 1
})
