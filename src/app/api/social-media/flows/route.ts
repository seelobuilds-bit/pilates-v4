import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { buildSocialAccountScope } from "@/lib/social/access"
import { getSession } from "@/lib/session"
import { requireSocialFeatureGate } from "@/lib/social/feature-gate"
import { getAppBaseUrl } from "@/lib/studio-links"

const publicAccountSelect = {
  id: true,
  platform: true,
  platformUserId: true,
  username: true,
  displayName: true,
  profilePicture: true,
  followerCount: true,
  followingCount: true,
  postsCount: true,
  isActive: true,
  lastSyncedAt: true,
  createdAt: true,
  studioId: true,
  teacherId: true,
  _count: {
    select: {
      flows: true,
      messages: true,
    },
  },
} as const

const publicFlowAccountSelect = {
  id: true,
  platform: true,
  username: true,
  displayName: true,
  profilePicture: true,
  followerCount: true,
  isActive: true,
  studioId: true,
  teacherId: true,
} as const

function serializeAccountOwnerType<T extends { teacherId: string | null }>(item: T) {
  return {
    ...item,
    ownerType: item.teacherId ? "TEACHER" : "STUDIO",
  }
}

function parseFollowUpMessages(value: string | null) {
  if (!value) return []
  try {
    const parsed = JSON.parse(value) as Array<{ message?: string; delayMinutes?: number }>
    return Array.isArray(parsed)
      ? parsed
          .map((item) => ({
            message: String(item?.message || "").trim(),
            delayMinutes: Math.max(0, Number(item?.delayMinutes) || 0),
          }))
          .filter((item) => item.message)
      : []
  } catch {
    return []
  }
}

function withEventCountFallback<
  T extends {
    totalTriggered: number
    _count?: { events?: number }
  }
>(flow: T) {
  return {
    ...flow,
    _count: {
      ...flow._count,
      events: Math.max(flow._count?.events || 0, flow.totalTriggered || 0),
    },
  }
}

// GET - Fetch social media flows
export async function GET() {
  const session = await getSession()

  if (!session?.user?.studioId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const disabledResponse = await requireSocialFeatureGate(session.user.studioId)
  if (disabledResponse) return disabledResponse

  try {
    // Get accounts for this studio/teacher
    const accounts = await db.socialMediaAccount.findMany({
      where: {
        ...buildSocialAccountScope({
          studioId: session.user.studioId,
          teacherId: session.user.teacherId,
        }),
        isActive: true
      },
      select: publicAccountSelect,
    })

    const accountIds = accounts.map(a => a.id)

    const flows = await db.socialMediaFlow.findMany({
      where: {
        accountId: { in: accountIds }
      },
      include: {
        account: {
          select: publicFlowAccountSelect,
        },
        trackingLinks: true,
        _count: {
          select: { events: true }
        }
      },
      orderBy: { createdAt: "desc" }
    })

    return NextResponse.json({
      accounts: accounts.map(serializeAccountOwnerType),
      flows: flows.map((flow) =>
        withEventCountFallback({
          ...flow,
          followUpMessages: parseFollowUpMessages(flow.followUpMessages),
          account: serializeAccountOwnerType(flow.account),
        })
      ),
    })
  } catch (error) {
    console.error("Failed to fetch flows:", error)
    return NextResponse.json({ error: "Failed to fetch flows" }, { status: 500 })
  }
}

// POST - Create new flow
export async function POST(request: NextRequest) {
  const session = await getSession()

  if (!session?.user?.studioId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const disabledResponse = await requireSocialFeatureGate(session.user.studioId)
  if (disabledResponse) return disabledResponse

  try {
    const body = await request.json()
    const {
      accountId,
      name,
      description,
      triggerType,
      triggerKeywords,
      responseMessage,
      followUpMessages,
      includeBookingLink,
      bookingMessage,
      postId,
      postUrl
    } = body

    // Verify account belongs to user
    const account = await db.socialMediaAccount.findFirst({
      where: {
        id: accountId,
        ...buildSocialAccountScope({
          studioId: session.user.studioId,
          teacherId: session.user.teacherId,
        }),
      },
      select: {
        id: true,
        platform: true,
      },
    })

    if (!account) {
      return NextResponse.json({ error: "Account not found" }, { status: 404 })
    }

    const flow = await db.socialMediaFlow.create({
      data: {
        accountId,
        name,
        description,
        triggerType,
        triggerKeywords: triggerKeywords || [],
        responseMessage,
        followUpMessages: followUpMessages ? JSON.stringify(followUpMessages) : null,
        includeBookingLink: includeBookingLink !== false,
        bookingMessage,
        postId,
        postUrl
      },
      include: {
        account: {
          select: publicFlowAccountSelect,
        },
      },
    })

    // Create tracking link for this flow
    const studio = await db.studio.findUnique({
      where: { id: session.user.studioId }
    })

    const baseUrl = getAppBaseUrl(request.nextUrl.origin)
    const code = `flow_${flow.id.slice(-8)}_${Date.now().toString(36)}`
    
    const params = new URLSearchParams({
      utm_source: account.platform.toLowerCase(),
      utm_medium: triggerType.toLowerCase(),
      utm_campaign: name.toLowerCase().replace(/\s+/g, "_"),
      sf_track: code
    })

    await db.socialMediaTrackingLink.create({
      data: {
        code,
        campaign: name,
        source: account.platform.toLowerCase(),
        medium: triggerType.toLowerCase(),
        destinationUrl: `${baseUrl}/${studio?.subdomain}`,
        fullTrackingUrl: `${baseUrl}/${studio?.subdomain}?${params.toString()}`,
        flowId: flow.id,
        accountId: account.id,
        studioId: session.user.studioId,
        teacherId: session.user.teacherId
      }
    })

    return NextResponse.json({
      ...flow,
      followUpMessages: parseFollowUpMessages(flow.followUpMessages),
      account: serializeAccountOwnerType(flow.account),
    })
  } catch (error) {
    console.error("Failed to create flow:", error)
    return NextResponse.json({ error: "Failed to create flow" }, { status: 500 })
  }
}










