import { randomBytes } from "crypto"
import { NextRequest, NextResponse } from "next/server"
import { LaunchEmailRecipientStatus } from "@prisma/client"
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

    if (!clientId && !email) {
      return NextResponse.json({ error: "Choose a client or enter their email address" }, { status: 400 })
    }

    const studio = await db.studio.findUnique({
      where: { id: auth.studioId },
      select: { id: true, name: true, subdomain: true },
    })
    if (!studio) return NextResponse.json({ error: "Studio not found" }, { status: 404 })

    const client = await db.client.findFirst({
      where: {
        studioId: studio.id,
        ...(clientId
          ? { id: clientId }
          : {
              email: {
                equals: email,
                mode: "insensitive",
              },
            }),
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
      return NextResponse.json({ error: "No client with that email was found in your studio" }, { status: 404 })
    }
    if (!client.isActive) {
      return NextResponse.json({ error: "This client is inactive" }, { status: 400 })
    }
    if (!client.email.trim()) {
      return NextResponse.json({ error: "This client does not have an email address" }, { status: 400 })
    }
    if (client.password) {
      return NextResponse.json({ error: "This client has already activated their account" }, { status: 409 })
    }

    const token = randomBytes(32).toString("hex")
    const expiresAt = new Date(Date.now() + CLIENT_ACCOUNT_SETUP_LINK_TTL_HOURS * 60 * 60 * 1000)
    const clientName = `${client.firstName} ${client.lastName}`.trim()
    const message = defaultClientAccountSetupMessage(studio.name)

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
        },
        recipients: {
          create: {
            audience: "CLIENT",
            targetId: client.id,
            email: client.email,
            name: clientName,
            status: "PENDING",
            setupTokenExpiry: expiresAt,
            metadata: { ownerTriggeredClientSetup: true },
          },
        },
      },
      include: { recipients: true },
    })

    await db.client.update({
      where: { id: client.id },
      data: { resetToken: token, resetTokenExpiry: expiresAt },
    })

    const result = await sendClientAccountSetupEmail({
      studioId: studio.id,
      studioName: studio.name,
      studioSubdomain: studio.subdomain,
      clientId: client.id,
      clientEmail: client.email,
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
        email: client.email,
        name: clientName,
      },
      expiresAt,
      messageId: result.messageId || null,
    })
  } catch (error) {
    console.error("Client account setup send error:", error)
    return NextResponse.json({ error: "Failed to send setup email" }, { status: 500 })
  }
}
