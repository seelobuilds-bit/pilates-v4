import { NextResponse, type NextRequest } from "next/server"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import {
  executeProviderAccountTransition,
  previewProviderAccountTransition,
  ProviderAccountTransitionError,
} from "@/lib/payments/provider-switch-operation-service"
import type { ProviderAccountTransitionMode } from "@/lib/payments/provider-switch-operation"

export const dynamic = "force-dynamic"
const NO_STORE = { "Cache-Control": "no-store" }
type RouteContext = { params: Promise<{ accountId: string }> }

function mode(value: unknown): ProviderAccountTransitionMode {
  if (value !== "PLANNED_SWITCH" && value !== "ACCOUNT_LOST") {
    throw new ProviderAccountTransitionError("INVALID_INPUT", "Transition mode is invalid")
  }
  return value
}

function responseError(error: unknown) {
  if (error instanceof ProviderAccountTransitionError) {
    const status = error.code === "ACCOUNT_NOT_FOUND" ? 404 : error.code === "INVALID_INPUT" ? 400 : 409
    return NextResponse.json({ error: error.message, code: error.code }, { status, headers: NO_STORE })
  }
  console.warn("Payment provider transition failed", {
    code: "PROVIDER_ACCOUNT_TRANSITION_FAILED",
  })
  return NextResponse.json(
    { error: "The provider account transition could not be completed." },
    { status: 500, headers: NO_STORE }
  )
}

export async function GET(request: NextRequest, context: RouteContext) {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error
  try {
    const { accountId } = await context.params
    const plan = await previewProviderAccountTransition({
      studioId: auth.studioId,
      accountId,
      mode: mode(request.nextUrl.searchParams.get("mode") || "PLANNED_SWITCH"),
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
      throw new ProviderAccountTransitionError("INVALID_INPUT", "Request is invalid")
    }
    const body = JSON.parse(raw) as { mode?: unknown; confirmation?: unknown }
    if (typeof body.confirmation !== "string") {
      throw new ProviderAccountTransitionError("INVALID_INPUT", "Confirmation is required")
    }
    const { accountId } = await context.params
    const result = await executeProviderAccountTransition({
      studioId: auth.studioId,
      userId: auth.userId,
      accountId,
      mode: mode(body.mode),
      confirmation: body.confirmation,
    })
    return NextResponse.json(
      { result: { ...result, completedAt: result.completedAt.toISOString() } },
      { headers: NO_STORE }
    )
  } catch (error) {
    if (error instanceof SyntaxError) {
      return responseError(
        new ProviderAccountTransitionError("INVALID_INPUT", "Request is invalid")
      )
    }
    return responseError(error)
  }
}

