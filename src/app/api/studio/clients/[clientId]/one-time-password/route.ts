import { NextRequest, NextResponse } from "next/server"
import bcrypt from "bcryptjs"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import {
  CLIENT_ONE_TIME_PASSWORD_TTL_HOURS,
  generateClientOneTimePassword,
  generateTemporaryClientResetToken,
  markClientPasswordTemporary,
} from "@/lib/client-one-time-password"
import { isRetiredDefaultClientPassword, RETIRED_DEFAULT_PASSWORD_MESSAGE } from "@/lib/retired-default-passwords"

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ clientId: string }> }
) {
  try {
    const session = await getSession()
    if (!session?.user?.studioId || session.user.role !== "OWNER") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const { clientId } = await params
    const body = await request.json().catch(() => null)
    const requestedPassword = typeof body?.password === "string" ? body.password.trim() : ""
    const oneTimePassword = requestedPassword || generateClientOneTimePassword()

    if (oneTimePassword.length < 8) {
      return NextResponse.json({ error: "Password must be at least 8 characters" }, { status: 400 })
    }
    if (oneTimePassword.length > 128) {
      return NextResponse.json({ error: "Password must be 128 characters or fewer" }, { status: 400 })
    }
    if (isRetiredDefaultClientPassword(oneTimePassword)) {
      return NextResponse.json({ error: RETIRED_DEFAULT_PASSWORD_MESSAGE }, { status: 400 })
    }

    const client = await db.client.findFirst({
      where: {
        id: clientId,
        studioId: session.user.studioId,
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        isActive: true,
      },
    })

    if (!client) {
      return NextResponse.json({ error: "Client not found" }, { status: 404 })
    }
    if (!client.isActive) {
      return NextResponse.json({ error: "Restore this client before setting a one-time password" }, { status: 400 })
    }

    const passwordHash = await bcrypt.hash(oneTimePassword, 12)
    const resetToken = generateTemporaryClientResetToken()
    const expiresAt = new Date(Date.now() + CLIENT_ONE_TIME_PASSWORD_TTL_HOURS * 60 * 60 * 1000)

    await db.client.update({
      where: { id: client.id },
      data: {
        password: markClientPasswordTemporary(passwordHash),
        resetToken,
        resetTokenExpiry: expiresAt,
      },
    })

    return NextResponse.json({
      client: {
        id: client.id,
        name: `${client.firstName} ${client.lastName}`.trim(),
      },
      oneTimePassword,
      expiresAt,
      expiresInHours: CLIENT_ONE_TIME_PASSWORD_TTL_HOURS,
    })
  } catch (error) {
    console.error("Set client one-time password error:", error)
    return NextResponse.json({ error: "Failed to set one-time password" }, { status: 500 })
  }
}
