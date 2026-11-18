import { NextRequest, NextResponse } from "next/server"
import type { MobilePushActorType, MobilePushPlatform, MobilePushRole } from "@prisma/client"
import { db } from "@/lib/db"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import {
  isPrismaMissingColumnError,
  normalizeMobilePushCategories,
} from "@/lib/mobile-push-categories"
import { isMobileViewAsSession } from "@/lib/mobile-view-as"
import { isAcceptablePushToken, MAX_PUSH_DEVICES_PER_PERSON } from "@/lib/mobile-push-registration"

function normalizePlatform(value: unknown): MobilePushPlatform {
  const normalized = String(value || "")
    .trim()
    .toUpperCase()

  if (normalized === "IOS" || normalized === "ANDROID" || normalized === "WEB") {
    return normalized
  }

  return "UNKNOWN"
}

export async function POST(request: NextRequest) {
  try {
    const auth = await resolveMobileStudioAuthContext(request.headers.get("authorization"))
    if (!auth.ok) {
      if (auth.reason === "missing_token") {
        return NextResponse.json({ error: "Missing bearer token" }, { status: 401 })
      }
      if (auth.reason === "invalid_token") {
        return NextResponse.json({ error: "Invalid token" }, { status: 401 })
      }
      return NextResponse.json({ error: "Studio not found" }, { status: 401 })
    }

    const decoded = auth.decoded
    if (isMobileViewAsSession(decoded)) {
      // The phone stays registered to the owner while they look at another side of the app.
      return NextResponse.json({ success: true, skipped: "view_as" })
    }

    const body = await request.json()
    const expoPushToken = String(body?.expoPushToken || "").trim()
    const deviceId = String(body?.deviceId || "").trim() || null
    const appVersion = String(body?.appVersion || "").trim() || null
    const buildNumber = String(body?.buildNumber || "").trim() || null
    const notificationCategories = normalizeMobilePushCategories(body?.notificationCategories)

    if (!expoPushToken) {
      return NextResponse.json({ error: "expoPushToken is required" }, { status: 400 })
    }
    if (!isAcceptablePushToken(expoPushToken)) {
      return NextResponse.json({ error: "expoPushToken is not valid" }, { status: 400 })
    }

    const actorType: MobilePushActorType = decoded.actorType === "CLIENT" ? "CLIENT" : "USER"
    const role = decoded.role as MobilePushRole

    if (role !== "OWNER" && role !== "TEACHER" && role !== "CLIENT") {
      return NextResponse.json({ error: "Invalid role" }, { status: 400 })
    }

    const userId = actorType === "USER" ? decoded.sub : null
    const clientId = actorType === "CLIENT" ? decoded.clientId || decoded.sub : null

    const now = new Date()
    const platform: MobilePushPlatform = normalizePlatform(body?.platform)
    const where = {
      studioId_expoPushToken: {
        studioId: auth.studio.id,
        expoPushToken,
      },
    }
    const createData = {
      studioId: auth.studio.id,
      actorType,
      role,
      userId,
      clientId,
      expoPushToken,
      platform,
      deviceId,
      appVersion,
      buildNumber,
      isEnabled: true,
      lastSeenAt: now,
      disabledAt: null as Date | null,
    }
    const updateData = {
      actorType,
      role,
      userId,
      clientId,
      platform,
      deviceId,
      appVersion,
      buildNumber,
      isEnabled: true,
      lastSeenAt: now,
      disabledAt: null as Date | null,
    }

    let device: {
      id: string
      platform: "IOS" | "ANDROID" | "WEB" | "UNKNOWN"
      isEnabled: boolean
      updatedAt: Date
      notificationCategories?: string[]
    }

    try {
      device = await db.mobilePushDevice.upsert({
        where,
        create: {
          ...createData,
          notificationCategories,
        },
        update: {
          ...updateData,
          notificationCategories,
        },
        select: {
          id: true,
          platform: true,
          isEnabled: true,
          notificationCategories: true,
          updatedAt: true,
        },
      })
    } catch (error) {
      if (!isPrismaMissingColumnError(error)) {
        throw error
      }

      // Rollout-safe fallback when DB schema has not yet added notificationCategories.
      const legacyDevice = await db.mobilePushDevice.upsert({
        where,
        create: createData,
        update: updateData,
        select: {
          id: true,
          platform: true,
          isEnabled: true,
          updatedAt: true,
        },
      })

      device = {
        ...legacyDevice,
        notificationCategories,
      }
    }

    // One person has a handful of phones at most. Anything beyond the newest few is switched off,
    // so nobody can make every send slow by registering thousands of made-up phones.
    const extras = await db.mobilePushDevice.findMany({
      where: { studioId: auth.studio.id, isEnabled: true, ...(clientId ? { clientId } : { userId }) },
      orderBy: [{ lastSeenAt: "desc" }, { id: "desc" }],
      skip: MAX_PUSH_DEVICES_PER_PERSON,
      take: 500,
      select: { id: true },
    })
    if (extras.length > 0) {
      await db.mobilePushDevice.updateMany({
        where: { id: { in: extras.map((extra) => extra.id) } },
        data: { isEnabled: false, disabledAt: now },
      })
    }

    return NextResponse.json({
      success: true,
      device,
    })
  } catch (error) {
    console.error("Mobile push register error:", error)
    return NextResponse.json({ error: "Failed to register push token" }, { status: 500 })
  }
}
