import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getPaymentProviderExecutionResolver } from "@/lib/payments/provider-platform-runtime"
import { parsePaymentProvider, type ProviderWebhookEvent } from "@/lib/payments/provider-types"
import { selectProviderWebhookCredentialCandidates } from "@/lib/payments/provider-webhook-readiness"
import { providerPaymentInfrastructureEnabled } from "@/lib/payments/provider-infrastructure-rollout"
import {
  markProviderWebhookEndpointVerified,
  storeVerifiedProviderWebhookEvent,
} from "@/lib/payments/provider-webhook-store"

const MAX_WEBHOOK_BYTES = 512 * 1024
const MAX_NORMALIZED_EVENTS = 100

export const maxDuration = 60

function requestHeaders(request: NextRequest) {
  const headers: Record<string, string> = {}
  request.headers.forEach((value, key) => {
    headers[key] = value
  })
  return headers
}

export async function POST(
  request: NextRequest,
  {
    params,
  }: { params: Promise<{ provider: string; accountId: string }> }
) {
  if (!providerPaymentInfrastructureEnabled()) {
    return NextResponse.json(
      { error: "Payment provider infrastructure is not enabled" },
      { status: 503 }
    )
  }
  try {
    const { provider: providerValue, accountId } = await params
    const provider = parsePaymentProvider(providerValue)
    const endpoint = await db.providerWebhookEndpoint.findFirst({
      where: {
        providerAccountId: accountId,
        externalEndpointId: "current-platform",
        status: { in: ["PENDING", "ACTIVE", "ROTATING"] },
        providerAccount: { provider },
      },
      include: {
        providerAccount: {
          select: {
            id: true,
            studioId: true,
            provider: true,
            externalMerchantAccountId: true,
            credentialVersions: {
              where: { status: { in: ["ACTIVE", "HISTORICAL"] } },
              orderBy: { version: "desc" },
              take: 2,
              select: {
                id: true,
                credentialRef: true,
                version: true,
                status: true,
              },
            },
          },
        },
      },
    })
    if (!endpoint) {
      return NextResponse.json({ error: "Webhook endpoint not found" }, { status: 404 })
    }
    const credentialCandidates = selectProviderWebhookCredentialCandidates({
      endpoint,
      credentials: endpoint.providerAccount.credentialVersions,
    })
    if (credentialCandidates.length === 0) {
      return NextResponse.json({ error: "Webhook endpoint not found" }, { status: 404 })
    }

    const rawBody = await request.text()
    if (Buffer.byteLength(rawBody, "utf8") > MAX_WEBHOOK_BYTES) {
      return NextResponse.json({ error: "Webhook payload is too large" }, { status: 413 })
    }
    let verifiedCandidate: (typeof credentialCandidates)[number] | null = null
    let events: ProviderWebhookEvent[] | null = null
    const headers = requestHeaders(request)
    for (const candidate of credentialCandidates) {
      try {
        const execution = await getPaymentProviderExecutionResolver().resolve({
          providerAccountId: endpoint.providerAccount.id,
          credentialVersionId: candidate.credentialVersionId,
          expectedStudioId: endpoint.providerAccount.studioId,
          purpose: "WEBHOOK",
        })
        if (
          !execution.adapter.capabilities.has("WEBHOOKS") ||
          !execution.adapter.verifyAndNormalizeWebhook
        ) {
          return NextResponse.json(
            { error: "Webhook verification is unavailable" },
            { status: 503 }
          )
        }
        events = await execution.adapter.verifyAndNormalizeWebhook(
          execution.context,
          { rawBody, headers }
        )
        verifiedCandidate = candidate
        break
      } catch {
        // Providers can briefly keep signing with the immediately previous
        // secret while their dashboard applies a credential rotation.
      }
    }
    if (!verifiedCandidate || !events) {
      return NextResponse.json({ error: "Webhook could not be verified" }, { status: 400 })
    }
    if (events.length === 0 || events.length > MAX_NORMALIZED_EVENTS) {
      return NextResponse.json({ error: "Webhook event count is invalid" }, { status: 400 })
    }
    const stored: Awaited<
      ReturnType<typeof storeVerifiedProviderWebhookEvent>
    >[] = []
    for (const event of events) {
      stored.push(
        await storeVerifiedProviderWebhookEvent({
          endpointId: endpoint.id,
          providerAccountId: endpoint.providerAccount.id,
          studioId: endpoint.providerAccount.studioId,
          accountProvider: endpoint.providerAccount.provider,
          externalMerchantAccountId:
            endpoint.providerAccount.externalMerchantAccountId,
          event,
        })
      )
    }
    // Some processors can verify a signature without proving that a manually
    // entered endpoint secret belongs to the configured merchant. Those events
    // remain useful audit evidence, but cannot unlock payment routes until an
    // adapter has bound at least one event to the account canonically.
    const webhookAccountVerified = events.every(
      (event) => event.webhookAccountVerified !== false
    )
    if (verifiedCandidate.role === "CURRENT" && webhookAccountVerified) {
      await markProviderWebhookEndpointVerified({
        endpointId: endpoint.id,
        providerAccountId: endpoint.providerAccount.id,
        provider: endpoint.providerAccount.provider,
        signingSecretRef: verifiedCandidate.credentialRef,
      })
    }
    // A verified webhook must be acknowledged quickly. Do not start the inbox
    // worker in this request: even an unawaited/`after()` database promise can
    // keep a serverless invocation alive long enough for the provider to see a
    // gateway timeout. The event is already durable; the scheduled
    // provider-webhooks worker applies it idempotently outside this request.
    return NextResponse.json(
      {
        accepted: true,
        created: stored.filter((entry) => entry.created).length,
        duplicates: stored.filter((entry) => !entry.created).length,
      },
      { status: 202 }
    )
  } catch {
    // Never echo adapter/provider errors: they can contain request details.
    return NextResponse.json({ error: "Webhook could not be verified" }, { status: 400 })
  }
}
