import { Prisma, PrismaClient } from "@prisma/client"
import { buildReformedBookingFlowConfig } from "../src/lib/reformed-booking-flow-config"

const prisma = new PrismaClient()
const APPLY = process.argv.includes("--apply")
const SUBDOMAIN = process.env.REFORMED_SUBDOMAIN || "reformed"

async function main() {
  const studio = await prisma.studio.findUnique({
    where: { subdomain: SUBDOMAIN },
    select: {
      id: true,
      name: true,
      subdomain: true,
      appConfig: { select: { id: true } },
      classTypes: { select: { id: true, name: true, bookingFlowConfig: true } },
    },
  })

  if (!studio) {
    throw new Error(`Studio not found for subdomain "${SUBDOMAIN}"`)
  }

  const classOverrides = studio.classTypes.filter((classType) => classType.bookingFlowConfig !== null)

  console.log(`Studio: ${studio.name} (${studio.subdomain})`)
  console.log(`Class types: ${studio.classTypes.length}`)
  console.log(`Class-level booking overrides to clear: ${classOverrides.length}`)

  if (!APPLY) {
    console.log("Dry run only. Re-run with --apply to save the editable Reformed booking pricing.")
    return
  }

  const bookingFlowConfig = buildReformedBookingFlowConfig() as Prisma.InputJsonValue

  await prisma.$transaction([
    prisma.studioAppConfig.upsert({
      where: { studioId: studio.id },
      update: { bookingFlowConfig },
      create: {
        studioId: studio.id,
        appDisplayName: "Reformed",
        supportEmail: "info@reformedpilates.co",
        bookingFlowConfig,
      },
    }),
    prisma.classType.updateMany({
      where: { studioId: studio.id },
      data: { bookingFlowConfig: Prisma.JsonNull },
    }),
  ])

  console.log("Saved Reformed booking pricing.")
  console.log("Donegal Town: single 21, packs 100/180/340, memberships 70/140/210.")
  console.log("Enniskillen: single 14, packs 80/150/280, memberships 55/110/165.")
  console.log("Class pack expiry: 5 pack 60 days, 10 pack 120 days, 20 pack 180 days.")
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
