import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { privateJson } from "@/lib/private-api-response"
import { extractFormAuditRequestMeta } from "@/lib/client-form-audit"
import {
  loadClientWaiverState,
  parseWaiverAcceptanceInput,
  publicWaiverPayload,
  recordWaiverAcceptance,
} from "@/lib/studio-waiver"

export const dynamic = "force-dynamic"

async function resolveClient(request: NextRequest, subdomain: string) {
  const studio = await db.studio.findUnique({
    where: { subdomain },
    select: { id: true, name: true, subdomain: true },
  })
  if (!studio) return { error: privateJson({ error: "Studio not found" }, { status: 404 }) }
  const decoded = await verifyClientTokenFromRequest(request, subdomain)
  if (!decoded || decoded.studioId !== studio.id) {
    return {
      error: privateJson(
        { error: "Your session has expired. Please sign in again.", code: "CLIENT_SESSION_INVALID" },
        { status: 401 }
      ),
    }
  }
  const client = await db.client.findFirst({
    where: { id: decoded.clientId, studioId: studio.id },
    select: { id: true, firstName: true, lastName: true, email: true, phone: true },
  })
  if (!client) return { error: privateJson({ error: "Client not found" }, { status: 404 }) }
  return { studio, client }
}

/** Whether the signed-in customer still has to agree to the studio's waiver, with its wording. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ subdomain: string }> }) {
  const { subdomain } = await params
  const resolved = await resolveClient(request, subdomain)
  if ("error" in resolved) return resolved.error
  const state = await loadClientWaiverState({ studioId: resolved.studio.id, clientId: resolved.client.id })
  return privateJson({
    mode: state.mode,
    needsAcceptance: state.needsAcceptance,
    template: state.needsAcceptance ? publicWaiverPayload(state.waiver) : null,
    acceptedAt: state.acceptance?.acceptedAt.toISOString() || null,
  })
}

/** Records the customer's agreement to the current waiver wording. Agreements are never edited. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ subdomain: string }> }) {
  try {
    const { subdomain } = await params
    const resolved = await resolveClient(request, subdomain)
    if ("error" in resolved) return resolved.error

    const acceptance = parseWaiverAcceptanceInput(await request.json().catch(() => null))
    if (!acceptance) {
      return privateJson({ error: "Tick the box and type your full name to agree." }, { status: 400 })
    }
    if (!acceptance.signatureName) {
      return privateJson({ error: "Type your full name to agree." }, { status: 400 })
    }

    const state = await loadClientWaiverState({ studioId: resolved.studio.id, clientId: resolved.client.id })
    if (!state.waiver) {
      return privateJson({ error: "This studio has no waiver to agree to." }, { status: 404 })
    }
    if (state.waiver.id !== acceptance.templateId || state.waiver.versionHash !== acceptance.versionHash) {
      return privateJson(
        {
          error: "The waiver has just been updated. Please read the new wording and agree again.",
          code: "WAIVER_CHANGED",
          template: publicWaiverPayload(state.waiver),
        },
        { status: 409 }
      )
    }
    if (!state.needsAcceptance) {
      return privateJson({ accepted: true, alreadyAccepted: true })
    }

    const { ipAddress, userAgent } = extractFormAuditRequestMeta(request)
    const recorded = await recordWaiverAcceptance({
      studio: resolved.studio,
      client: resolved.client,
      waiver: state.waiver,
      signatureName: acceptance.signatureName,
      source: "booking_checkout",
      ipAddress,
      userAgent,
    })
    return privateJson({ accepted: true, acceptedAt: recorded.acceptedAt.toISOString() })
  } catch (error) {
    console.error("Failed to record waiver agreement:", error)
    return privateJson({ error: "Your agreement could not be saved. Please try again." }, { status: 500 })
  }
}
