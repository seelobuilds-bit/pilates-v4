/**
 * Seed script: Create a Joy Pilates & Wellness demo studio
 * with their real location, class types, and placeholder instructors.
 *
 * Run: npx tsx scripts/seed-joy-demo.ts
 */

import { PrismaClient } from "@prisma/client"
import * as bcrypt from "bcryptjs"

const db = new PrismaClient()

const STUDIO_CONFIG = {
  name: "Joy Pilates & Wellness",
  subdomain: "joy-pilates-demo",
  primaryColor: "#000000",
  logoUrl: "https://images.squarespace-cdn.com/content/v1/67e01fbf9b9ec255bea71b6c/5650dc64-7b0a-41a4-a5ae-9b8a3e7cd6cc/Transparent.png",
  timezone: "America/Chicago",
  currency: "USD",
}

const LOCATIONS = [
  { name: "Milton", address: "5941 Berryhill Rd", city: "Milton", state: "FL", zipCode: "32570" },
]

const CLASS_TYPES = [
  {
    name: "Reformer Pilates",
    description: "A 60-minute full-body workout using the Pilates Reformer machine with springs and pulleys for resistance training.",
    duration: 60,
    capacity: 8,
    price: 34,
  },
  {
    name: "Barre",
    description: "A 60-minute low-impact, high-intensity workout combining ballet, Pilates, and yoga movements.",
    duration: 60,
    capacity: 12,
    price: 29,
  },
]

const INSTRUCTORS = [
  { firstName: "Sarah", lastName: "Robertson", bio: "Certified Pilates instructor specializing in reformer techniques.", specialties: ["Reformer Pilates", "Barre"], profileImage: "/demo-avatars/sarah-robertson.png" },
  { firstName: "Katie", lastName: "Needles", bio: "Pilates and barre instructor dedicated to helping clients move with joy.", specialties: ["Reformer Pilates", "Barre"], profileImage: "/demo-avatars/katie-needles.png" },
  { firstName: "Cameron", lastName: "Martin", bio: "Pilates instructor and member of the founding Martin family.", specialties: ["Reformer Pilates", "Barre"], profileImage: "/demo-avatars/cameron-martin.png" },
]

async function main() {
  console.log("Seeding Joy Pilates & Wellness demo studio...")

  // Check if already exists - clean up fully
  const existing = await db.studio.findFirst({
    where: { subdomain: STUDIO_CONFIG.subdomain },
    include: { teachers: true },
  })
  if (existing) {
    console.log("Studio already exists, deleting and re-creating...")
    const teacherUserIds = existing.teachers.map((t) => t.userId)
    await db.studio.delete({ where: { id: existing.id } })
    await db.user.deleteMany({
      where: {
        OR: [
          { id: existing.ownerId },
          { id: { in: teacherUserIds } },
        ],
      },
    })
  }

  // Create owner user
  const hashedPassword = await bcrypt.hash("demo1234", 10)
  const owner = await db.user.create({
    data: {
      email: "demo@joypilates.com",
      password: hashedPassword,
      firstName: "Joy",
      lastName: "Martin",
      role: "OWNER",
    },
  })

  // Create studio
  const studio = await db.studio.create({
    data: {
      name: STUDIO_CONFIG.name,
      subdomain: STUDIO_CONFIG.subdomain,
      primaryColor: STUDIO_CONFIG.primaryColor,
      logoUrl: STUDIO_CONFIG.logoUrl,
      ownerId: owner.id,
      timezone: STUDIO_CONFIG.timezone,
      stripeCurrency: STUDIO_CONFIG.currency,
    },
  })

  // Create locations
  const locationRecords = await Promise.all(
    LOCATIONS.map((loc) =>
      db.location.create({
        data: {
          ...loc,
          timezone: STUDIO_CONFIG.timezone,
          studioId: studio.id,
        },
      })
    )
  )
  console.log(`Created ${locationRecords.length} locations`)

  // Create class types
  const classTypeRecords = await Promise.all(
    CLASS_TYPES.map((ct) =>
      db.classType.create({
        data: {
          ...ct,
          studioId: studio.id,
        },
      })
    )
  )
  console.log(`Created ${classTypeRecords.length} class types`)

  // Create instructors
  const teacherRecords = []
  for (const inst of INSTRUCTORS) {
    const user = await db.user.create({
      data: {
        email: `${inst.firstName.toLowerCase()}.${inst.lastName.toLowerCase().replace(".", "")}@joydemo.com`,
        password: hashedPassword,
        firstName: inst.firstName,
        lastName: inst.lastName,
        role: "TEACHER",
      },
    })

    const teacher = await db.teacher.create({
      data: {
        userId: user.id,
        studioId: studio.id,
        bio: inst.bio,
        specialties: inst.specialties,
        profileImageUrl: inst.profileImage,
      },
    })
    teacherRecords.push(teacher)
  }
  console.log(`Created ${teacherRecords.length} instructors`)

  // Create class sessions for the next 14 days
  const now = new Date()
  const sessionTimes = [
    { hour: 6, minute: 0 },
    { hour: 7, minute: 30 },
    { hour: 9, minute: 0 },
    { hour: 10, minute: 30 },
    { hour: 12, minute: 0 },
    { hour: 16, minute: 30 },
    { hour: 17, minute: 30 },
    { hour: 18, minute: 30 },
  ]

  let sessionCount = 0
  for (let dayOffset = 0; dayOffset < 14; dayOffset++) {
    const date = new Date(now)
    date.setDate(date.getDate() + dayOffset)

    for (const time of sessionTimes) {
      const startTime = new Date(date)
      startTime.setHours(time.hour, time.minute, 0, 0)

      if (startTime < now) continue

      const classType = classTypeRecords[sessionCount % classTypeRecords.length]
      const teacher = teacherRecords[sessionCount % teacherRecords.length]
      const location = locationRecords[0]

      const endTime = new Date(startTime)
      endTime.setMinutes(endTime.getMinutes() + classType.duration)

      await db.classSession.create({
        data: {
          classTypeId: classType.id,
          teacherId: teacher.id,
          locationId: location.id,
          studioId: studio.id,
          startTime,
          endTime,
          capacity: classType.capacity,
          timezone: STUDIO_CONFIG.timezone,
        },
      })
      sessionCount++
    }
  }
  console.log(`Created ${sessionCount} class sessions`)

  // Create a demo client with password for testing payments
  await db.client.create({
    data: {
      email: "current@joypilates.com",
      firstName: "Guest",
      lastName: "User",
      password: hashedPassword,
      studioId: studio.id,
    },
  })
  console.log("Created demo client: current@joypilates.com / demo1234")

  console.log("\n✅ Joy Pilates & Wellness demo seeded!")
  console.log(`   Studio: ${STUDIO_CONFIG.name}`)
  console.log(`   Subdomain: ${STUDIO_CONFIG.subdomain}`)
  console.log(`   Owner login: demo@joypilates.com / demo1234`)
  console.log(`   Guest login: current@joypilates.com`)
}

main()
  .catch(console.error)
  .finally(() => db.$disconnect())
