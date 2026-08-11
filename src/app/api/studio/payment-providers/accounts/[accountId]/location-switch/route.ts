import { NextRequest, NextResponse } from "next/server"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import {
  executeProviderLocationSwitch,
  previewProviderLocationSwitch,
  ProviderLocationSwitchError,
} from "@/lib/payments/provider-location-switch-service"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const NO_STORE = { "Cache-Control": "no-store" }

type RouteContext = { params: Promise<{ accountId: string }> }

function requiredText(value: unknown, label: string) {
  const normalized = typeof value === "string" ? value.trim() : ""
  if (!normalized || normalized.length > 255 || /\p{Cc}/u.test(normalized)) {
    throw new ProviderLocationSwitchError(
      "INVALID_INPUT",
      `${label} is required.`
    )
  }
  return normalized
}

function environment(value: unknown) {
  if (value !== "SANDBOX" && value !== "LIVE") {
    throw new ProviderLocationSwitchError(
      "INVALID_INPUT",
      "Payment environment is invalid."
    )
  }
  return value
}

function responseError(error: unknown) {
  if (error instanceof ProviderLocationSwitchError) {
    const status =
      error.code === "ACCOUNT_NOT_FOUND" || error.code === "LOCATION_NOT_FOUND"
        ? 404
        : error.code === "LOCATION_SWITCH_BLOCKED" ||
            error.code === "SOURCE_ACCOUNT_UNAVAILABLE" ||
            error.code === "REPLACEMENT_ACCOUNT_UNAVAILABLE"
          ? 409
          : 400
    return NextResponse.json(
      { error: error.message, code: error.code, blockers: error.blockers },
      { status, headers: NO_STORE }
    )
  }
  console.warn("Payment provider location switch failed", {
    error: error instanceof Error ? error.message : "unknown",
  })
  return NextResponse.json(
    { error: "The payment provider location switch could not be completed." },
    { status: 500, headers: NO_STORE }
  )
}

export async function GET(request: NextRequest, context: RouteContext) {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error
  try {
    const { accountId } = await context.params
    const plan = await previewProviderLocationSwitch({
      studioId: auth.studioId,
      sourceProviderAccountId: accountId,
      replacementProviderAccountId: requiredText(
        request.nextUrl.searchParams.get("replacementProviderAccountId"),
        "Replacement provider account"
      ),
      locationId: requiredText(
        request.nextUrl.searchParams.get("locationId"),
        "Location"
      ),
      currency: requiredText(
        request.nextUrl.searchParams.get("currency"),
        "Currency"
      ),
      environment: environment(
        request.nextUrl.searchParams.get("environment")
      ),
    })
    return NextResponse.json({ plan }, { headers: NO_STORE })
  } catch (error) {
    return responseError(error)
  }
}

export async function POST(request: NextRequest, context: RouteContext) {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error
  try {
    const raw = await request.text()
    if (!raw || new TextEncoder().encode(raw).byteLength > 16 * 1024) {
      throw new ProviderLocationSwitchError(
        "INVALID_INPUT",
        "Request is invalid."
      )
    }
    const body = JSON.parse(raw) as Record<string, unknown>
    const { accountId } = await context.params
    const result = await executeProviderLocationSwitch({
      studioId: auth.studioId,
      userId: auth.userId,
      sourceProviderAccountId: accountId,
      replacementProviderAccountId: requiredText(
        body.replacementProviderAccountId,
        "Replacement provider account"
      ),
      locationId: requiredText(body.locationId, "Location"),
      currency: requiredText(body.currency, "Currency"),
      environment: environment(body.environment),
      confirmation: requiredText(body.confirmation, "Confirmation"),
    })
    return NextResponse.json(
      {
        result: {
          ...result,
          completedAt: result.completedAt.toISOString(),
        },
      },
      { headers: NO_STORE }
    )
  } catch (error) {
    if (error instanceof SyntaxError) {
      return responseError(
        new ProviderLocationSwitchError(
          "INVALID_INPUT",
          "Request is invalid."
        )
      )
    }
    return responseError(error)
  }
}
