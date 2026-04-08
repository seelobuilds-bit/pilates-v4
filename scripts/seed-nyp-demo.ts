/**
 * Seed script: Create a New York Pilates demo studio
 * with their real locations, class types, and instructors.
 *
 * Run: npx tsx scripts/seed-nyp-demo.ts
 */

import { PrismaClient } from "@prisma/client"
import * as bcrypt from "bcryptjs"

const db = new PrismaClient()

const STUDIO_CONFIG = {
  name: "New York Pilates",
  subdomain: "new-york-pilates-demo",
  primaryColor: "#262262",
  logoUrl: "https://www.newyorkpilates.com/wp-content/uploads/elementor/thumbs/new-york-pilates-logo-purple-qol60h257tmcwre17p7u555mxwzgr12vc6gqit32zu.png",
  timezone: "America/New_York",
  currency: "USD",
}

const LOCATIONS = [
  { name: "Flatiron", address: "17 W 17th St, Grnd Floor", city: "New York", state: "NY", zipCode: "10011" },
  { name: "West Village", address: "124 W Houston, Grnd Floor", city: "New York", state: "NY", zipCode: "10012" },
  { name: "SoHo", address: "25 Howard St, 3rd Floor", city: "New York", state: "NY", zipCode: "10013" },
  { name: "Bowery", address: "262 Bowery, 2nd Floor", city: "New York", state: "NY", zipCode: "10013" },
  { name: "Montauk", address: "649 Montauk Hwy, Grnd Floor", city: "Montauk", state: "NY", zipCode: "11954" },
  { name: "East Hampton", address: "86 Park Place, Grnd Floor", city: "East Hampton", state: "NY", zipCode: "11937" },
  { name: "Bridgehampton", address: "2426 Main St, Grnd Floor", city: "Bridgehampton", state: "NY", zipCode: "11932" },
  { name: "Southampton", address: "5 Windmill Ln, Grnd Floor", city: "Southampton", state: "NY", zipCode: "11968" },
]

const CLASS_TYPES = [
  {
    name: "Abs Arms Ass™",
    description: "The signature NYP class. 45 minutes of full-body reformer Pilates targeting your abs, arms, and glutes with killer playlists.",
    duration: 45,
    capacity: 14,
    price: 55,
  },
  {
    name: "Full Body Reformer",
    description: "A complete head-to-toe reformer session focusing on strength, flexibility, and control.",
    duration: 45,
    capacity: 14,
    price: 55,
  },
  {
    name: "Stretch & Recover",
    description: "A slower-paced reformer class focused on deep stretching, mobility, and active recovery.",
    duration: 45,
    capacity: 14,
    price: 55,
  },
]

const INSTRUCTORS = [
  { firstName: "Heather", lastName: "Andersen", bio: "Founder & CEO of New York Pilates. 15+ years of reformer Pilates experience.", specialties: ["Abs Arms Ass™", "Full Body"] },
  { firstName: "Tanya", lastName: "Becker", bio: "Senior instructor specializing in form-focused reformer sequences. 400+ hours certified.", specialties: ["Full Body Reformer", "Abs Arms Ass™"] },
  { firstName: "Kara", lastName: "Liotta", bio: "Expert in athletic reformer Pilates. Known for high-energy classes and precision cueing.", specialties: ["Abs Arms Ass™", "Full Body Reformer"] },
  { firstName: "Jessica", lastName: "Brooks", bio: "Certified instructor with a background in dance. Focuses on fluid movement and core strength.", specialties: ["Full Body Reformer", "Stretch & Recover"] },
  { firstName: "Samantha", lastName: "Cruz", bio: "Reformer Pilates specialist passionate about building strength and confidence.", specialties: ["Abs Arms Ass™"] },
  { firstName: "Lauren", lastName: "Park", bio: "Hamptons-based instructor. Brings energy and precision to every reformer class.", specialties: ["Full Body Reformer", "Abs Arms Ass™"] },
  { firstName: "Maya", lastName: "Chen", bio: "Trained in classical and contemporary Pilates. 500+ hours certified.", specialties: ["Stretch & Recover", "Full Body Reformer"] },
  { firstName: "Danielle", lastName: "Torres", bio: "Former professional dancer turned Pilates instructor. Expert in alignment and body mechanics.", specialties: ["Abs Arms Ass™", "Full Body Reformer"] },
]

async function main() {
  console.log("Seeding New York Pilates demo studio...")

  // Check if already exists - clean up fully
  const existing = await db.studio.findFirst({
    where: { subdomain: STUDIO_CONFIG.subdomain },
    include: { teachers: true },
  })
  if (existing) {
    console.log("Studio already exists, deleting and re-creating...")
    const teacherUserIds = existing.teachers.map((t) => t.userId)
    await db.studio.delete({ where: { id: existing.id } })
    // Delete the owner and teacher users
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
      email: "demo@newyorkpilates.com",
      password: hashedPassword,
      firstName: "Heather",
      lastName: "Andersen",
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

  // Typography config - Instrument Serif (display) + Lato (body)
  await db.studioTypographyConfig.create({
    data: {
      studioId: studio.id,
      displayFontKey: "instrument-serif",
      bodyFontKey: "lato",
      displayFontFamily: "'Instrument Serif', Georgia, serif",
      bodyFontFamily: "'Lato', ui-sans-serif, system-ui, sans-serif",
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

  // Create instructors (each needs a User + Teacher)
  const teacherRecords = []
  for (const inst of INSTRUCTORS) {
    const user = await db.user.create({
      data: {
        email: `${inst.firstName.toLowerCase()}.${inst.lastName.toLowerCase()}@nypdemo.com`,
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
        profileImageUrl: `https://api.dicebear.com/9.x/notionists/svg?seed=${inst.firstName}${inst.lastName}&backgroundColor=f3ecfd`,
      },
    })
    teacherRecords.push(teacher)
  }
  console.log(`Created ${teacherRecords.length} instructors`)

  // Create class sessions for the next 7 days
  const now = new Date()
  const sessionTimes = [
    { hour: 6, minute: 0 },
    { hour: 7, minute: 0 },
    { hour: 8, minute: 30 },
    { hour: 10, minute: 0 },
    { hour: 12, minute: 0 },
    { hour: 17, minute: 30 },
    { hour: 18, minute: 30 },
    { hour: 19, minute: 30 },
  ]

  let sessionCount = 0
  for (let dayOffset = 0; dayOffset < 14; dayOffset++) {
    const date = new Date(now)
    date.setDate(date.getDate() + dayOffset)

    // NYC locations get full schedules
    for (let locIdx = 0; locIdx < 4; locIdx++) {
      const location = locationRecords[locIdx]
      for (const time of sessionTimes) {
        const startTime = new Date(date)
        startTime.setHours(time.hour, time.minute, 0, 0)

        const endTime = new Date(startTime)
        endTime.setMinutes(endTime.getMinutes() + 45)

        // Pick a random class type and teacher
        const classType = classTypeRecords[sessionCount % classTypeRecords.length]
        const teacher = teacherRecords[sessionCount % teacherRecords.length]

        // Random spots taken (0-12 out of 14)
        const spotsTaken = Math.floor(Math.random() * 13)

        await db.classSession.create({
          data: {
            startTime,
            endTime,
            locationId: location.id,
            classTypeId: classType.id,
            teacherId: teacher.id,
            studioId: studio.id,
            capacity: 14,
          },
        })
        sessionCount++
      }
    }

    // Hamptons locations get fewer sessions
    for (let locIdx = 4; locIdx < locationRecords.length; locIdx++) {
      const location = locationRecords[locIdx]
      const hamptonsSlots = sessionTimes.slice(0, 4) // morning only
      for (const time of hamptonsSlots) {
        const startTime = new Date(date)
        startTime.setHours(time.hour, time.minute, 0, 0)

        const endTime = new Date(startTime)
        endTime.setMinutes(endTime.getMinutes() + 45)

        const classType = classTypeRecords[sessionCount % classTypeRecords.length]
        const teacher = teacherRecords[(sessionCount + 3) % teacherRecords.length]
        const spotsTaken = Math.floor(Math.random() * 11)

        await db.classSession.create({
          data: {
            startTime,
            endTime,
            locationId: location.id,
            classTypeId: classType.id,
            teacherId: teacher.id,
            studioId: studio.id,
            capacity: 14,
          },
        })
        sessionCount++
      }
    }
  }
  console.log(`Created ${sessionCount} class sessions over 14 days`)

  console.log("\n✓ Done!")
  console.log(`\nEmbed URL: http://localhost:3000/${STUDIO_CONFIG.subdomain}/embed`)
  console.log(`NYP theme: http://localhost:3000/${STUDIO_CONFIG.subdomain}/embed?theme=nyp`)
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(() => db.$disconnect())
