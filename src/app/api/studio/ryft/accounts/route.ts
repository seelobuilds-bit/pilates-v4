import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import {
  listStudioRyftAccounts,
  serializeRyftPaymentAccount,
} from "@/lib/ryft-account-service"
import {
  parseRyftAccountRequestBody,
  provisionRyftAccountAndPortalLink,
  ryftAccountRouteError,
} from "@/lib/ryft-account-route"
import { isRyftEnabled } from "@/lib/ryft/config"
import { isStripeEmergencyFallbackEnabled } from "@/lib/payments/config"

export const dynamic = "force-dynamic"

export async function GET() {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error

  const [accounts, studio] = await Promise.all([
    listStudioRyftAccounts(auth.studioId),
    db.studio.findUnique({
      where: { id: auth.studioId },
      select: {
        id: true,
        name: true,
        paymentProvider: true,
        country: true,
        locations: {
          select: { id: true, name: true },
          orderBy: { name: "asc" },
        },
      },
    }),
  ])
  if (!studio) return NextResponse.json({ error: "Studio not found" }, { status: 404 })
  return NextResponse.json(
    {
      configured: isRyftEnabled(),
      stripeEmergencyFallbackEnabled: isStripeEmergencyFallbackEnabled(),
      studio: {
        id: studio.id,
        name: studio.name,
        paymentProvider: studio.paymentProvider,
        currency:
          accounts.find((account) => account.isDefault && account.disabledAt === null)?.currency ||
          accounts.find((account) => account.disabledAt === null)?.currency ||
          (studio.country === "IE" ? "eur" : studio.country === "US" ? "usd" : "gbp"),
        country: studio.country,
      },
      locations: studio.locations,
      accounts: accounts.map(serializeRyftPaymentAccount),
    },
    { headers: { "Cache-Control": "no-store" } },
  )
}

export async function POST(request: NextRequest) {
  const auth = await requireOwnerStudioAccess()
  if ("error" in auth) return auth.error
  if (!isRyftEnabled()) return NextResponse.json({ error: "Ryft is not enabled" }, { status: 503 })

  try {
    const body = parseRyftAccountRequestBody(await request.json())
    const result = await provisionRyftAccountAndPortalLink({
      studioId: auth.studioId,
      body,
      returnPath: "/studio/payments/ryft?onboarding=return",
    })
    return NextResponse.json(result, { status: 201 })
  } catch (error) {
    return ryftAccountRouteError(error, "Failed to create Ryft account")
  }
}
