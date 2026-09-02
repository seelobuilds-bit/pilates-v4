import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"

export async function GET(request: NextRequest) {
  try {
    const auth = await resolveMobileStudioAuthContext(
      request.headers.get("authorization")
    )
    if (!auth.ok) {
      return NextResponse.json(
        { error: auth.reason === "missing_token" ? "Missing bearer token" : "Invalid token" },
        { status: 401 }
      )
    }
    if (auth.decoded.role !== "CLIENT") {
      return NextResponse.json(
        { error: "Only clients can view payment methods" },
        { status: 403 }
      )
    }

    const clientId = auth.decoded.clientId || auth.decoded.sub
    const methods = await db.providerPaymentMethod.findMany({
      where: {
        studioId: auth.studio.id,
        clientId,
        status: "ACTIVE",
        revokedAt: null,
        deletedAt: null,
        reusable: true,
        OR: [
          { mandates: { some: { status: "ACTIVE", revokedAt: null } } },
          {
            metadata: {
              path: ["customerSaveAuthority", "allowedInitiator"],
              equals: "CUSTOMER",
            },
          },
        ],
      },
      orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
      take: 20,
      select: {
        id: true,
        type: true,
        brand: true,
        last4: true,
        expiryMonth: true,
        expiryYear: true,
        isDefault: true,
        providerAccount: { select: { provider: true } },
      },
    })

    return NextResponse.json({
      role: "CLIENT",
      studio: {
        id: auth.studio.id,
        name: auth.studio.name,
        subdomain: auth.studio.subdomain,
      },
      methods: methods.map((method) => ({
        id: method.id,
        type: method.type,
        brand: method.brand,
        last4: method.last4,
        expiryMonth: method.expiryMonth,
        expiryYear: method.expiryYear,
        isDefault: method.isDefault,
        provider: method.providerAccount.provider,
      })),
    })
  } catch (error) {
    console.error("Mobile payment methods error:", error)
    return NextResponse.json(
      { error: "Failed to load payment methods" },
      { status: 500 }
    )
  }
}
