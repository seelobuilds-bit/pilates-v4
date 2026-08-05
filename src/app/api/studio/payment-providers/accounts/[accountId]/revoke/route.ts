import { NextResponse, type NextRequest } from "next/server"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import { getProviderAccountRetirementService } from "@/lib/payments/provider-account-retirement-runtime"
import { ProviderAccountRetirementError } from "@/lib/payments/provider-account-retirement-service"

export const dynamic = "force-dynamic"
const NO_STORE = { "Cache-Control": "no-store" }
const MAX_REQUEST_BYTES = 16 * 1024

type RouteContext = { params: Promise<{ accountId: string }> }

function errorResponse(error: unknown) {
  if (error instanceof ProviderAccountRetirementError) {
    const status =
      error.code === "INVALID_INPUT"
        ? 400
        : error.code === "ACCOUNT_NOT_FOUND"
          ? 404
          : error.code === "LOCAL_CREDENTIAL_REVOCATION_FAILED"
            ? 503
            : 409
    return NextResponse.json(
      {
        error: error.message,
        code: error.code,
        blockingReasons: [...error.blockingReasons],
      },
      { status, headers: NO_STORE }
    )
  }
  console.warn("Payment provider retirement failed", {
    code: "PROVIDER_ACCOUNT_RETIREMENT_FAILED",
  })
  return NextResponse.json(
    {
      error: "The payment provider account retirement could not be completed.",
      code: "INTERNAL_ERROR",
    },
    { status: 500, headers: NO_STORE }
  )
}

async function body(request: NextRequest) {
  const advertised = Number(request.headers.get("content-length"))
  if (
    request.headers.has("content-length") &&
    (!Number.isSafeInteger(advertised) ||
      advertised < 0 ||
      advertised > MAX_REQUEST_BYTES)
  ) {
    throw new ProviderAccountRetirementError("INVALID_INPUT")
  }
  const raw = await request.text()
  if (!raw || Buffer.byteLength(raw, "utf8") > MAX_REQUEST_BYTES) {
    throw new ProviderAccountRetirementError("INVALID_INPUT")
  }
  try {
    return JSON.parse(raw) as unknown
  } catch {
    throw new ProviderAccountRetirementError("INVALID_INPUT")
  }
}

export async function GET(_request: NextRequest, context: RouteContext) {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error
  try {
    const { accountId } = await context.params
    const plan = await getProviderAccountRetirementService().preview(
      auth.studioId,
      accountId
    )
    return NextResponse.json({ plan }, { headers: NO_STORE })
  } catch (error) {
    return errorResponse(error)
  }
}

export async function POST(request: NextRequest, context: RouteContext) {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error
  try {
    const { accountId } = await context.params
    const result = await getProviderAccountRetirementService().finalize({
      studioId: auth.studioId,
      userId: auth.userId,
      accountId,
      request: await body(request),
    })
    return NextResponse.json({ result }, { headers: NO_STORE })
  } catch (error) {
    return errorResponse(error)
  }
}
