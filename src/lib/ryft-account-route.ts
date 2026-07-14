import { NextResponse } from "next/server"
import { normalizeCurrencyCode } from "@/lib/currency-minor-units"
import {
  createHostedRyftStudioAccount,
  createRyftPortalLink,
  getApplicationBaseUrl,
  RyftAccountProvisioningError,
  serializeRyftPaymentAccount,
} from "@/lib/ryft-account-service"
import { isRyftApiError } from "@/lib/ryft/client"

function optionalString(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null
}

export type RyftAccountRequestBody = {
  label: string
  locationId: string | null
  currency: string
  country: string | null
  isDefault: boolean
}

export function parseRyftAccountRequestBody(body: unknown): RyftAccountRequestBody {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Request body is required")
  const input = body as Record<string, unknown>
  const label = optionalString(input.label) || "Payment account"
  const currency = normalizeCurrencyCode(optionalString(input.currency) || "gbp")
  return {
    label,
    locationId: optionalString(input.locationId),
    currency,
    country: optionalString(input.country),
    isDefault: input.isDefault === true,
  }
}

export async function provisionRyftAccountAndPortalLink(input: {
  studioId: string
  body: RyftAccountRequestBody
  returnPath: string
}) {
  const account = await createHostedRyftStudioAccount({ studioId: input.studioId, ...input.body })
  let onboardingUrl: string | null = null
  let onboardingLinkError: string | null = null

  try {
    const link = await createRyftPortalLink({
      account,
      redirectUrl: `${getApplicationBaseUrl()}${input.returnPath}`,
    })
    onboardingUrl = link.url
  } catch (error) {
    console.error("Ryft account was created but the portal link failed", {
      paymentAccountId: account.id,
      error,
    })
    onboardingLinkError = "Account created, but the portal link could not be generated. Request a new link."
  }

  return { account: serializeRyftPaymentAccount(account), onboardingUrl, onboardingLinkError }
}

export function ryftAccountRouteError(error: unknown, fallback: string) {
  if (error instanceof RyftAccountProvisioningError) {
    console.error(fallback, { paymentAccountId: error.paymentAccountId, cause: error.cause })
    return NextResponse.json(
      {
        error: error.message,
        accountRecordId: error.paymentAccountId,
        reviewRequired: true,
      },
      { status: 502 },
    )
  }
  if (isRyftApiError(error)) {
    console.error(fallback, error)
    return NextResponse.json({ error: fallback }, { status: 502 })
  }
  if (error instanceof Error) {
    const isValidation = /required|invalid|must be|not found|before activation|not been provisioned/i.test(error.message)
    if (isValidation) return NextResponse.json({ error: error.message }, { status: 400 })
  }
  console.error(fallback, error)
  return NextResponse.json({ error: fallback }, { status: 500 })
}
