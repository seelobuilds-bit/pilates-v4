import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import { isDemoStudioId } from "@/lib/demo-studio"

function normalizeRequiredString(value: unknown) {
  return typeof value === "string" ? value.trim() : ""
}

function normalizeEmail(value: unknown) {
  return typeof value === "string" ? value.trim().toLowerCase() : ""
}

function isValidEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
}

function serializeOwner(owner: { firstName: string; lastName: string; email: string }) {
  return {
    firstName: owner.firstName,
    lastName: owner.lastName,
    email: owner.email,
  }
}

export async function GET() {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error

  const owner = await db.user.findUnique({
    where: { id: auth.userId },
    select: { firstName: true, lastName: true, email: true },
  })

  if (!owner) return NextResponse.json({ error: "Owner account not found" }, { status: 404 })

  return NextResponse.json({ owner: serializeOwner(owner) })
}

export async function PATCH(request: NextRequest) {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error

  if (await isDemoStudioId(auth.studioId)) {
    return NextResponse.json({ error: "Demo account is read-only." }, { status: 403 })
  }

  try {
    const body = await request.json()
    const firstName = normalizeRequiredString(body.firstName)
    const lastName = normalizeRequiredString(body.lastName)
    const email = normalizeEmail(body.email)

    if (!firstName || !lastName || !email) {
      return NextResponse.json({ error: "First name, last name, and email are required" }, { status: 400 })
    }

    if (!isValidEmail(email)) {
      return NextResponse.json({ error: "Enter a valid email address" }, { status: 400 })
    }

    const duplicate = await db.user.findFirst({
      where: {
        email,
        id: { not: auth.userId },
      },
      select: { id: true },
    })

    if (duplicate) {
      return NextResponse.json({ error: "That email is already used by another account" }, { status: 409 })
    }

    const owner = await db.user.update({
      where: { id: auth.userId },
      data: { firstName, lastName, email },
      select: { firstName: true, lastName: true, email: true },
    })

    return NextResponse.json({ owner: serializeOwner(owner) })
  } catch (error) {
    console.error("Failed to update studio owner account:", error)
    return NextResponse.json({ error: "Failed to update owner account" }, { status: 500 })
  }
}
