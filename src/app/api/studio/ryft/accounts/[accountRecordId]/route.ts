import { NextRequest, NextResponse } from "next/server"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import {
  activateStudioRyftProvider,
  getOwnedRyftAccount,
  serializeRyftPaymentAccount,
  syncRyftAccount,
  updateRyftAccountRouting,
} from "@/lib/ryft-account-service"
import { ryftAccountRouteError } from "@/lib/ryft-account-route"

type RouteContext = { params: Promise<{ accountRecordId: string }> }

async function requireOwnedAccount(studioId: string, accountRecordId: string) {
  const account = await getOwnedRyftAccount(studioId, accountRecordId)
  return account || null
}

export async function GET(_request: NextRequest, context: RouteContext) {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error
  const { accountRecordId } = await context.params
  const account = await requireOwnedAccount(auth.studioId, accountRecordId)
  if (!account) return NextResponse.json({ error: "Ryft account not found" }, { status: 404 })
  return NextResponse.json(
    { account: serializeRyftPaymentAccount(account) },
    { headers: { "Cache-Control": "no-store" } },
  )
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error
  const { accountRecordId } = await context.params
  const account = await requireOwnedAccount(auth.studioId, accountRecordId)
  if (!account) return NextResponse.json({ error: "Ryft account not found" }, { status: 404 })

  try {
    const body = (await request.json()) as Record<string, unknown>
    const updated = await updateRyftAccountRouting({
      account,
      label: typeof body.label === "string" ? body.label : undefined,
      locationId:
        body.locationId === null ? null : typeof body.locationId === "string" ? body.locationId : undefined,
      currency: typeof body.currency === "string" ? body.currency : undefined,
      isDefault: typeof body.isDefault === "boolean" ? body.isDefault : undefined,
    })
    return NextResponse.json({ account: serializeRyftPaymentAccount(updated) })
  } catch (error) {
    return ryftAccountRouteError(error, "Failed to update Ryft account")
  }
}

export async function POST(request: NextRequest, context: RouteContext) {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error
  const { accountRecordId } = await context.params
  const account = await requireOwnedAccount(auth.studioId, accountRecordId)
  if (!account) return NextResponse.json({ error: "Ryft account not found" }, { status: 404 })

  try {
    const body = await request.json().catch(() => ({}))
    const action = body && typeof body === "object" && "action" in body ? body.action : "sync"
    if (action !== "sync" && action !== "activate") {
      return NextResponse.json({ error: "Unsupported action" }, { status: 400 })
    }
    const synced = await syncRyftAccount(account)
    if (action === "activate") await activateStudioRyftProvider(synced)
    return NextResponse.json({
      account: serializeRyftPaymentAccount(synced),
      activated: action === "activate",
    })
  } catch (error) {
    return ryftAccountRouteError(error, "Failed to sync Ryft account")
  }
}
