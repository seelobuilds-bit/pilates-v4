import { Prisma } from "@prisma/client"
import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { getSession } from "@/lib/session"
import {
  currentVaultSubscriptionAccessWhere,
  isVaultBillingInterval,
  sessionCanOwnVaultAudience,
  vaultPlanCurrency,
  vaultPlanPriceForInterval,
} from "@/lib/vault-access"

// GET - Fetch all subscription plans for the studio
export async function GET(request: NextRequest) {
  const session = await getSession()
  const { searchParams } = new URL(request.url)
  const audience = searchParams.get("audience")

  try {
    const studioId = session?.user?.studioId

    if (!studioId) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const disabledResponse = await requireStudioFeatureGate(studioId, "vaultEnabled", "Vault")
    if (disabledResponse) return disabledResponse

    // Build query
    const where: Record<string, unknown> = { studioId }
    if (audience) {
      where.audience = audience
    }

    // Get all subscription plans
    const plans = await db.vaultSubscriptionPlan.findMany({
      where,
      include: {
        communityChat: {
          select: { id: true, isEnabled: true }
        },
        _count: { select: { subscribers: true } }
      },
      orderBy: { createdAt: "asc" }
    })

    // Get courses by audience for each plan
    const plansWithCourses = await Promise.all(
      plans.map(async (plan) => {
        const courses = await db.vaultCourse.findMany({
          where: {
            studioId,
            audience: plan.audience,
            includeInSubscription: true,
            isPublished: true
          },
          select: {
            id: true,
            title: true,
            slug: true,
            thumbnailUrl: true,
            enrollmentCount: true
          }
        })

        // Get active subscriber count
        const activeSubscribers = await db.vaultSubscriber.count({
          where: {
            planId: plan.id,
            ...currentVaultSubscriptionAccessWhere(),
          }
        })

        return {
          ...plan,
          includedCourses: courses,
          activeSubscribers
        }
      })
    )

    // The currency a plan saved now is charged in, so the owner form shows the right symbol.
    const studio = await db.studio.findUnique({ where: { id: studioId }, select: { stripeCurrency: true } })

    return NextResponse.json({ plans: plansWithCourses, currency: vaultPlanCurrency(undefined, studio?.stripeCurrency) })
  } catch (error) {
    console.error("Failed to fetch subscription plans:", error)
    return NextResponse.json({ error: "Failed to fetch subscription plans" }, { status: 500 })
  }
}

// POST - Create or update a subscription plan for an audience
export async function POST(request: NextRequest) {
  const session = await getSession()

  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const disabledResponse = await requireStudioFeatureGate(session.user.studioId, "vaultEnabled", "Vault")
    if (disabledResponse) return disabledResponse

    const body = await request.json()
    const {
      audience, // Required: STUDIO_OWNERS, TEACHERS, or CLIENTS
      name,
      description,
      monthlyPrice,
      quarterlyPrice,
      yearlyPrice,
      currency,
      includesAllCourses,
      includesClasses,
      classCreditsPerMonth,
      features
    } = body

    if (!audience || !["STUDIO_OWNERS", "TEACHERS", "CLIENTS"].includes(audience)) {
      return NextResponse.json({ error: "Invalid audience" }, { status: 400 })
    }

    const studio = await db.studio.findUnique({
      where: { id: session.user.studioId },
      select: { stripeCurrency: true }
    })
    const planCurrency = vaultPlanCurrency(currency, studio?.stripeCurrency)

    // Check if plan exists for this audience
    const existingPlan = await db.vaultSubscriptionPlan.findUnique({
      where: {
        studioId_audience: {
          studioId: session.user.studioId,
          audience
        }
      }
    })

    let plan
    if (existingPlan) {
      // Update existing plan
      plan = await db.vaultSubscriptionPlan.update({
        where: { id: existingPlan.id },
        data: {
          name,
          description,
          monthlyPrice,
          quarterlyPrice,
          yearlyPrice,
          currency: planCurrency,
          includesAllCourses: includesAllCourses ?? true,
          includesClasses: includesClasses ?? false,
          classCreditsPerMonth,
          features: features || []
        },
        include: {
          communityChat: true
        }
      })
    } else {
      // Create new plan
      plan = await db.vaultSubscriptionPlan.create({
        data: {
          name,
          description,
          audience,
          monthlyPrice,
          quarterlyPrice,
          yearlyPrice,
          currency: planCurrency,
          includesAllCourses: includesAllCourses ?? true,
          includesClasses: includesClasses ?? false,
          classCreditsPerMonth,
          features: features || [],
          studioId: session.user.studioId
        },
        include: {
          communityChat: true
        }
      })

      // Create community chat for this subscription tier
      await db.vaultSubscriptionChat.create({
        data: {
          planId: plan.id,
          name: `${name} Community`,
          isEnabled: true
        }
      })
    }

    return NextResponse.json(plan)
  } catch (error) {
    console.error("Failed to save subscription plan:", error)
    return NextResponse.json({ error: "Failed to save subscription plan" }, { status: 500 })
  }
}

// PATCH - Toggle course subscription inclusion or manage subscriptions
export async function PATCH(request: NextRequest) {
  const session = await getSession()

  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const body = await request.json()
    const { courseId, includeInSubscription, action, planId, interval } = body

    // Subscribe to a plan
    if (action === "subscribe" && planId) {
      if (session.user.isDemoSession) {
        return NextResponse.json({ error: "Demo sessions cannot create subscriptions" }, { status: 403 })
      }

      const plan = await db.vaultSubscriptionPlan.findUnique({
        where: { id: planId },
        include: { communityChat: true }
      })

      if (!plan || !plan.isActive) {
        return NextResponse.json({ error: "Subscription plan not available" }, { status: 400 })
      }

      if (!session.user.studioId || session.user.studioId !== plan.studioId) {
        return NextResponse.json({ error: "Subscription plan not available" }, { status: 404 })
      }

      if (!sessionCanOwnVaultAudience(session.user, plan.audience)) {
        return NextResponse.json({ error: "This subscription is not available for your account type" }, { status: 403 })
      }

      if (!isVaultBillingInterval(interval)) {
        return NextResponse.json({ error: "Invalid billing interval" }, { status: 400 })
      }

      const selectedPrice = vaultPlanPriceForInterval(plan, interval)
      if (selectedPrice === null) {
        return NextResponse.json({ error: "Selected interval is not available" }, { status: 400 })
      }
      if (selectedPrice !== 0) {
        return NextResponse.json(
          { error: "Paid subscriptions require provider-verified checkout" },
          { status: 409 }
        )
      }

      const disabledResponse = await requireStudioFeatureGate(plan.studioId, "vaultEnabled", "Vault")
      if (disabledResponse) return disabledResponse

      // Calculate period dates
      const now = new Date()
      const periodEnd = new Date(now)
      if (interval === "monthly") {
        periodEnd.setMonth(periodEnd.getMonth() + 1)
      } else if (interval === "quarterly") {
        periodEnd.setMonth(periodEnd.getMonth() + 3)
      } else if (interval === "yearly") {
        periodEnd.setFullYear(periodEnd.getFullYear() + 1)
      }

      const subscriber = await db.$transaction(async (tx) => {
        const identity = session.user.teacherId
          ? { teacherId: session.user.teacherId }
          : { userId: session.user.id }
        const lockKey = `vault-free-subscribe:${plan.id}:${session.user.id}`
        await tx.$queryRaw(
          Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`
        )

        const existingSubscriber = await tx.vaultSubscriber.findFirst({
          where: {
            planId: plan.id,
            ...identity,
            ...currentVaultSubscriptionAccessWhere(now),
          },
          include: { plan: true },
        })
        if (existingSubscriber) return existingSubscriber

        const createdSubscriber = await tx.vaultSubscriber.create({
          data: {
            ...identity,
            planId: plan.id,
            interval,
            currentPeriodStart: now,
            currentPeriodEnd: periodEnd,
            status: "active",
            paidAmount: 0,
          },
          include: { plan: true },
        })

        if (plan.communityChat?.isEnabled) {
          await tx.vaultSubscriptionChatMember.create({
            data: {
              chatId: plan.communityChat.id,
              subscriberId: createdSubscriber.id,
              role: "member"
            }
          })
        }

        return createdSubscriber
      })

      return NextResponse.json(subscriber)
    }

    // Toggle course subscription inclusion (studio admin only)
    if (courseId && session.user.studioId) {
      if (session.user.role !== "OWNER" || session.user.isDemoSession) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 })
      }
      const disabledResponse = await requireStudioFeatureGate(session.user.studioId, "vaultEnabled", "Vault")
      if (disabledResponse) return disabledResponse

      const ownedCourse = await db.vaultCourse.findFirst({
        where: { id: courseId, studioId: session.user.studioId },
        select: { id: true },
      })
      if (!ownedCourse) {
        return NextResponse.json({ error: "Course not found" }, { status: 404 })
      }

      const course = await db.vaultCourse.update({
        where: { id: ownedCourse.id },
        data: { includeInSubscription }
      })

      return NextResponse.json(course)
    }

    return NextResponse.json({ error: "Invalid request" }, { status: 400 })
  } catch (error) {
    console.error("Failed to update:", error)
    return NextResponse.json({ error: "Failed to update" }, { status: 500 })
  }
}













