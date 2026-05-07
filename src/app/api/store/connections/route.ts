import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { getSession } from "@/lib/session"

async function requireOwnerStore() {
  const session = await getSession()
  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) }
  }

  const disabledResponse = await requireStudioFeatureGate(session.user.studioId, "storeEnabled", "Store")
  if (disabledResponse) {
    return { error: disabledResponse }
  }

  let store = await db.studioStore.findUnique({
    where: { studioId: session.user.studioId },
  })

  if (!store) {
    store = await db.studioStore.create({
      data: {
        studioId: session.user.studioId,
        isEnabled: false,
      },
    })
  }

  return {
    store,
  }
}

export async function GET() {
  const auth = await requireOwnerStore()
  if ("error" in auth) {
    return auth.error
  }

  const connections = await db.studioStoreConnection.findMany({
    where: { storeId: auth.store.id },
    orderBy: { updatedAt: "desc" },
  })

  return NextResponse.json({ connections })
}

export async function POST(request: NextRequest) {
  const auth = await requireOwnerStore()
  if ("error" in auth) {
    return auth.error
  }

  try {
    const body = await request.json()
    const platform = String(body?.platform || "TIKTOK_SHOP")
    const externalAccountId = String(body?.externalAccountId || "").trim() || null
    const displayName = String(body?.displayName || "").trim() || null
    const shopHandle = String(body?.shopHandle || "").trim() || null
    const shopUrl = String(body?.shopUrl || "").trim() || null
    const status = String(body?.status || "connected").trim() || "connected"

    if (platform !== "TIKTOK_SHOP") {
      return NextResponse.json({ error: "Unsupported store connection platform" }, { status: 400 })
    }

    const connection = await db.studioStoreConnection.upsert({
      where: {
        storeId_platform: {
          storeId: auth.store.id,
          platform: "TIKTOK_SHOP",
        },
      },
      update: {
        externalAccountId,
        displayName,
        status,
        metadata: {
          shopHandle,
          shopUrl,
        },
      },
      create: {
        storeId: auth.store.id,
        platform: "TIKTOK_SHOP",
        externalAccountId,
        displayName,
        status,
        metadata: {
          shopHandle,
          shopUrl,
        },
      },
    })

    return NextResponse.json({ connection })
  } catch (error) {
    console.error("Failed to save store connection:", error)
    return NextResponse.json({ error: "Failed to save store connection" }, { status: 500 })
  }
}

export async function DELETE(request: NextRequest) {
  const auth = await requireOwnerStore()
  if ("error" in auth) {
    return auth.error
  }

  const platform = String(request.nextUrl.searchParams.get("platform") || "TIKTOK_SHOP")
  if (platform !== "TIKTOK_SHOP") {
    return NextResponse.json({ error: "Unsupported store connection platform" }, { status: 400 })
  }

  const existing = await db.studioStoreConnection.findUnique({
    where: {
      storeId_platform: {
        storeId: auth.store.id,
        platform: "TIKTOK_SHOP",
      },
    },
  })

  if (!existing) {
    return NextResponse.json({ success: true })
  }

  await db.studioStoreConnection.update({
    where: { id: existing.id },
    data: {
      status: "disconnected",
      externalAccountId: null,
      displayName: null,
      accessToken: null,
      refreshToken: null,
      tokenExpiresAt: null,
      metadata: {},
    },
  })

  return NextResponse.json({ success: true })
}
