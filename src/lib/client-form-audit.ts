import { Prisma } from "@prisma/client"
import { db } from "./db"

export const CLIENT_FORM_AUDIT_EVENT_TYPES = [
  "REQUEST_SENT",
  "REQUEST_OPENED",
  "REQUEST_SIGNED",
  "SIGNED_COPY_SENT",
  "EVIDENCE_EXPORTED",
  "EVIDENCE_PDF_STORED",
] as const

export type ClientFormAuditEventType = (typeof CLIENT_FORM_AUDIT_EVENT_TYPES)[number]

export type ClientFormAuditMetadata = Record<string, string | number | boolean | null | string[]>

export function extractFormAuditRequestMeta(request: Request) {
  const forwardedFor = request.headers.get("x-forwarded-for") || request.headers.get("cf-connecting-ip") || ""
  const ipAddress = forwardedFor.split(",")[0]?.trim() || null
  const userAgent = request.headers.get("user-agent")?.trim() || null
  return { ipAddress, userAgent }
}

export function compactClientFormAuditMetadata(metadata: Record<string, unknown>) {
  const compacted: ClientFormAuditMetadata = {}
  for (const [key, value] of Object.entries(metadata)) {
    if (value === undefined) continue
    if (Array.isArray(value)) {
      compacted[key] = value.map(String)
      continue
    }
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean" || value === null) {
      compacted[key] = value
      continue
    }
    compacted[key] = JSON.stringify(value)
  }
  return compacted
}

export function shouldRecordClientFormOpenedEvent(openedAt: Date | string | null | undefined) {
  return !openedAt
}

export async function recordClientFormAuditEvent(params: {
  type: ClientFormAuditEventType
  studioId: string
  requestId: string
  clientId?: string | null
  templateId?: string | null
  actorUserId?: string | null
  ipAddress?: string | null
  userAgent?: string | null
  metadata?: Record<string, unknown>
}) {
  try {
    await db.clientFormAuditEvent.create({
      data: {
        type: params.type,
        studioId: params.studioId,
        requestId: params.requestId,
        clientId: params.clientId || null,
        templateId: params.templateId || null,
        actorUserId: params.actorUserId || null,
        ipAddress: params.ipAddress || null,
        userAgent: params.userAgent || null,
        metadataJson: params.metadata
          ? (compactClientFormAuditMetadata(params.metadata) as Prisma.InputJsonValue)
          : undefined,
      },
    })
  } catch (error) {
    console.warn("Client form audit event was not recorded:", error)
  }
}
