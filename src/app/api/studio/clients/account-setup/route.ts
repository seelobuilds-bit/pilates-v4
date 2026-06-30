import { randomBytes } from "crypto"
import { NextRequest, NextResponse } from "next/server"
import { LaunchEmailRecipientStatus, Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import { normalizePublicEmail } from "@/lib/public-request-security"
import {
  CLIENT_ACCOUNT_SETUP_LINK_TTL_HOURS,
  defaultClientAccountSetupMessage,
  sendClientAccountSetupEmail,
} from "@/lib/client-account-setup-email"

function resolveBaseUrl(request: NextRequest) {
  const configured = process.env.NEXTAUTH_URL?.trim()
  if (configured) return configured
  return new URL(request.url).origin
}

function resolveRecipientStatus(result: { success: boolean; messageId?: string; error?: string }) {
  if (!result.success) return LaunchEmailRecipientStatus.FAILED
  if (!result.messageId || result.messageId.startsWith("blocked_") || result.messageId.startsWith("dry_run_")) {
    return LaunchEmailRecipientStatus.BLOCKED
  }
  return LaunchEmailRecipientStatus.SENT
}

export async function GET() {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error

  try {
    const clients = await db.client.findMany({
      where: {
        studioId: auth.studioId,
        isActive: true,
        email: { not: "" },
        OR: [{ password: null }, { password: "" }],
      },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        resetTokenExpiry: true,
      },
      orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
    })

    return NextResponse.json(
      {
        count: clients.length,
        clients: clients.map((client) => ({
          id: client.id,
          email: client.email,
          name: `${client.firstName} ${client.lastName}`.trim(),
          resetTokenExpiry: client.resetTokenExpiry,
        })),
      },
      {
        headers: {
          "Cache-Control": "no-store, max-age=0",
        },
      }
    )
  } catch (error) {
    console.error("Client account setup list error:", error)
    return NextResponse.json({ error: "Failed to load clients needing account setup" }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error

  try {
    const body = await request.json().catch(() => null)
    const clientId = typeof body?.clientId === "string" ? body.clientId.trim() : ""
    const email = normalizePublicEmail(body?.email)

    if (!clientId) {
      return NextResponse.json({ error: "Select the client profile before sending a setup link" }, { status: 400 })
    }
    if (!email) {
      return NextResponse.json({ error: "Enter the email address to send the setup link to" }, { status: 400 })
    }
    if (!email.includes("@")) {
      return NextResponse.json({ error: "Enter a valid email address" }, { status: 400 })
    }

    const studio = await db.studio.findUnique({
      where: { id: auth.studioId },
      select: { id: true, name: true, subdomain: true },
    })
    if (!studio) return NextResponse.json({ error: "Studio not found" }, { status: 404 })

    const client = await db.client.findFirst({
      where: {
        studioId: studio.id,
        id: clientId,
      },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        isActive: true,
        password: true,
      },
    })

    if (!client) {
      return NextResponse.json({ error: "Client profile not found in your studio" }, { status: 404 })
    }
    if (!client.isActive) {
      return NextResponse.json({ error: "This client is inactive" }, { status: 400 })
    }
    if (client.password) {
      return NextResponse.json({ error: "This client has already activated their account" }, { status: 409 })
    }
    const existingEmailOwner = await db.client.findFirst({
      where: {
        studioId: studio.id,
        email: {
          equals: email,
          mode: "insensitive",
        },
        id: { not: client.id },
      },
      select: { firstName: true, lastName: true },
    })
    if (existingEmailOwner) {
      const existingName = `${existingEmailOwner.firstName} ${existingEmailOwner.lastName}`.trim() || "another client"
      return NextResponse.json(
        { error: `That email is already attached to ${existingName}. Select that profile or use another email.` },
        { status: 409 }
      )
    }

    const token = randomBytes(32).toString("hex")
    const expiresAt = new Date(Date.now() + CLIENT_ACCOUNT_SETUP_LINK_TTL_HOURS * 60 * 60 * 1000)
    const clientName = `${client.firstName} ${client.lastName}`.trim()
    const message = defaultClientAccountSetupMessage(studio.name)
    const previousEmail = client.email
    const emailChanged = previousEmail.trim().toLowerCase() !== email

    const run = await db.launchEmailAuditRun.create({
      data: {
        studioId: studio.id,
        studioSubdomain: studio.subdomain,
        audience: "CLIENT",
        status: "CONFIRMED",
        subject: message.subject,
        body: message.body,
        confirmationPhrase: "OWNER CLIENT ACCOUNT SETUP SEND",
        providerSend: true,
        totalRecipients: 1,
        confirmedByUserId: auth.userId,
        confirmedAt: new Date(),
        metadata: {
          ownerTriggeredClientSetup: true,
          linkTtlHours: CLIENT_ACCOUNT_SETUP_LINK_TTL_HOURS,
          previousEmail,
          sendEmail: email,
          emailUpdated: emailChanged,
        },
        recipients: {
          create: {
            audience: "CLIENT",
            targetId: client.id,
            email,
            name: clientName,
            status: "PENDING",
            setupTokenExpiry: expiresAt,
            metadata: { ownerTriggeredClientSetup: true },
          },
        },
      },
      include: { recipients: true },
    })

    try {
      await db.client.update({
        where: { id: client.id },
        data: { email, resetToken: token, resetTokenExpiry: expiresAt },
      })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        return NextResponse.json(
          { error: "That email is already attached to another client profile." },
          { status: 409 }
        )
      }
      throw error
    }

    const result = await sendClientAccountSetupEmail({
      studioId: studio.id,
      studioName: studio.name,
      studioSubdomain: studio.subdomain,
      clientId: client.id,
      clientEmail: email,
      clientName,
      clientFirstName: client.firstName,
      token,
      baseUrl: resolveBaseUrl(request),
    })
    const status = resolveRecipientStatus(result)

    await db.launchEmailAuditRecipient.update({
      where: { id: run.recipients[0].id },
      data: {
        status,
        messageId: result.messageId || null,
        error: result.error || null,
        sentAt: status === LaunchEmailRecipientStatus.SENT ? new Date() : null,
        setupTokenExpiry: expiresAt,
        metadata: {
          ownerTriggeredClientSetup: true,
          dbMessageId: result.dbMessageId || null,
          previousEmail,
          sendEmail: email,
          emailUpdated: emailChanged,
          lastAttemptAt: new Date().toISOString(),
        },
      },
    })
    await db.launchEmailAuditRun.update({
      where: { id: run.id },
      data: {
        sentCount: status === LaunchEmailRecipientStatus.SENT ? 1 : 0,
        blockedCount: status === LaunchEmailRecipientStatus.BLOCKED ? 1 : 0,
        failedCount: status === LaunchEmailRecipientStatus.FAILED ? 1 : 0,
      },
    })

    if (status !== LaunchEmailRecipientStatus.SENT) {
      return NextResponse.json(
        {
          error:
            status === LaunchEmailRecipientStatus.BLOCKED
              ? "The setup email was blocked by outbound communication settings"
              : result.error || "Failed to send setup email",
          status,
          runId: run.id,
        },
        { status: 502 }
      )
    }

    return NextResponse.json({
      status,
      runId: run.id,
      client: {
        id: client.id,
        email,
        name: clientName,
        previousEmail,
        emailUpdated: emailChanged,
      },
      expiresAt,
      messageId: result.messageId || null,
    })
  } catch (error) {
    console.error("Client account setup send error:", error)
    return NextResponse.json({ error: "Failed to send setup email" }, { status: 500 })
  }
}
