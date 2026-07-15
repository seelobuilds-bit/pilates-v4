import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { createDomain, checkDomainStatus, verifyDomain, deleteDomain } from "@/lib/email"
import { Prisma } from "@prisma/client"
import {
  normalizeStudioEmailDomain,
  validateStudioEmailConfigInput,
} from "@/lib/studio-email-routing"

function toJsonField(value: unknown): Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput {
  return value === null || value === undefined
    ? Prisma.JsonNull
    : (value as Prisma.InputJsonValue)
}

// GET - Fetch studio email config
export async function GET() {
  try {
    const session = await getSession()
    
    if (!session?.user?.studioId || session.user.role !== "OWNER") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const studioId = session.user.studioId

    const studio = await db.studio.findUnique({
      where: { id: studioId },
      include: { emailConfig: true }
    })

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    return NextResponse.json({ 
      config: studio.emailConfig,
      studioName: studio.name,
      subdomain: studio.subdomain
    })
  } catch (error) {
    console.error("Error fetching email config:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}

// POST - Create/Update email config and start domain verification
export async function POST(request: NextRequest) {
  try {
    const session = await getSession()
    
    if (!session?.user?.studioId || session.user.role !== "OWNER") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const studioId = session.user.studioId
    const body = await request.json()

    // Check if config exists
    const existingConfig = await db.studioEmailConfig.findUnique({
      where: { studioId }
    })

    const validation = validateStudioEmailConfigInput({
      fromName: body?.fromName,
      fromEmail: body?.fromEmail,
      replyToEmail: body?.replyToEmail,
      domain: body?.domain,
    })
    if (!validation.success) {
      return NextResponse.json({ error: validation.error }, { status: 400 })
    }

    const normalized = validation.value
    const existingDomainResult = normalizeStudioEmailDomain(existingConfig?.domain)
    const existingDomain = existingDomainResult.success
      ? existingDomainResult.value
      : existingConfig?.domain?.trim().toLowerCase() || null
    const domainChanged = existingDomain !== normalized.domain

    if (normalized.domain) {
      const conflictingConfig = await db.studioEmailConfig.findFirst({
        where: {
          studioId: { not: studioId },
          domain: { equals: normalized.domain, mode: "insensitive" },
        },
        select: { id: true },
      })
      if (conflictingConfig) {
        return NextResponse.json(
          { error: "This sending domain is already assigned to another studio" },
          { status: 409 }
        )
      }
    }

    let domainData: {
      domain: string
      resendDomainId: string
      domainStatus: string
      dnsRecords: unknown
    } | null = null

    // Only register a provider domain when the normalized domain actually changes.
    if (domainChanged && normalized.domain) {
      const result = await createDomain(normalized.domain)
      if (result.success && result.domainId) {
        domainData = {
          domain: normalized.domain,
          resendDomainId: result.domainId,
          domainStatus: result.status || "pending",
          dnsRecords: result.records,
        }
      } else {
        return NextResponse.json({ error: result.error || "Failed to create domain" }, { status: 400 })
      }
    }

    // Upsert the config
    const config = await db.studioEmailConfig.upsert({
      where: { studioId },
      update: {
        fromName: normalized.fromName,
        fromEmail: normalized.fromEmail,
        replyToEmail: normalized.replyToEmail,
        domain: normalized.domain,
        ...(domainChanged
          ? domainData
            ? {
                resendDomainId: domainData.resendDomainId,
                domainStatus: domainData.domainStatus,
                dnsRecords: toJsonField(domainData.dnsRecords),
                verifiedAt: domainData.domainStatus === "verified" ? new Date() : null,
                useFallback: domainData.domainStatus !== "verified",
              }
            : {
                resendDomainId: null,
                domainStatus: "not_started",
                dnsRecords: Prisma.JsonNull,
                verifiedAt: null,
                useFallback: true,
              }
          : {}),
      },
      create: {
        studioId,
        fromName: normalized.fromName,
        fromEmail: normalized.fromEmail,
        replyToEmail: normalized.replyToEmail,
        domain: domainData?.domain || null,
        resendDomainId: domainData?.resendDomainId || null,
        domainStatus: domainData?.domainStatus || "not_started",
        dnsRecords: toJsonField(domainData?.dnsRecords),
        verifiedAt: domainData?.domainStatus === "verified" ? new Date() : null,
        useFallback: domainData?.domainStatus !== "verified",
      }
    })

    // Remove the old provider registration only after the new local configuration
    // has been saved, so a failed replacement cannot break the active sender.
    if (
      domainChanged &&
      existingConfig?.resendDomainId &&
      existingConfig.resendDomainId !== domainData?.resendDomainId
    ) {
      const removal = await deleteDomain(existingConfig.resendDomainId)
      if (!removal.success) {
        console.error("Failed to remove replaced studio email domain:", removal.error)
      }
    }

    return NextResponse.json({ 
      config,
      message: domainData
        ? "Domain verification started. Add the DNS records below."
        : "Email settings saved."
    })
  } catch (error) {
    console.error("Error updating email config:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}

// PATCH - Check domain verification status or trigger verification
export async function PATCH(request: NextRequest) {
  try {
    const session = await getSession()
    
    if (!session?.user?.studioId || session.user.role !== "OWNER") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const studioId = session.user.studioId
    const body = await request.json()
    const { action } = body // "check" or "verify"

    const config = await db.studioEmailConfig.findUnique({
      where: { studioId }
    })

    if (!config || !config.resendDomainId) {
      return NextResponse.json({ error: "No domain configured" }, { status: 400 })
    }

    let result
    if (action === "verify") {
      // Trigger verification check
      result = await verifyDomain(config.resendDomainId)
    } else {
      // Just check status
      result = await checkDomainStatus(config.resendDomainId)
    }

    if (!result.success) {
      return NextResponse.json({ error: result.error }, { status: 400 })
    }

    // Update local status
    const updatedConfig = await db.studioEmailConfig.update({
      where: { studioId },
      data: {
        domainStatus: result.status || config.domainStatus,
        dnsRecords: result.records
          ? toJsonField(result.records)
          : toJsonField(config.dnsRecords),
        verifiedAt: result.status === "verified" ? new Date() : null,
        useFallback: result.status === "verified" ? false : config.useFallback,
      }
    })

    return NextResponse.json({ 
      config: updatedConfig,
      status: result.status,
      records: result.records
    })
  } catch (error) {
    console.error("Error checking domain status:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}

// DELETE - Remove email config and domain
export async function DELETE() {
  try {
    const session = await getSession()
    
    if (!session?.user?.studioId || session.user.role !== "OWNER") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const studioId = session.user.studioId

    const config = await db.studioEmailConfig.findUnique({
      where: { studioId }
    })

    if (!config) {
      return NextResponse.json({ error: "No config found" }, { status: 404 })
    }

    // Delete domain from Resend if exists
    if (config.resendDomainId) {
      await deleteDomain(config.resendDomainId)
    }

    // Delete config
    await db.studioEmailConfig.delete({
      where: { studioId }
    })

    return NextResponse.json({ message: "Email config deleted" })
  } catch (error) {
    console.error("Error deleting email config:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
