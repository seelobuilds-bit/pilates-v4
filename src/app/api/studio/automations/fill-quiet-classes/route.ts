import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { getSession } from "@/lib/session"
import { getAppBaseUrl } from "@/lib/studio-links"
import { evaluateStoredSegments } from "@/lib/segments"
import { formatDateInTimeZone, formatTimeInTimeZone } from "@/lib/timezone"
import {
  isWithinFillQuietClassesSendingHours,
  nextFillQuietClassesSendingStart,
  normalizeFillQuietClassesSettings,
} from "@/lib/marketing/fill-quiet-classes"
import { FILL_QUIET_CLASSES_OFF_ERROR, isFillQuietClassesAvailable } from "@/lib/marketing/fill-quiet-classes-gate"
import { loadFillQuietClassesStudio, planFillQuietClasses } from "@/lib/marketing/fill-quiet-classes-planner"

// "Fill quiet classes" for the automation builder.
// GET: is it available to this studio (CURRENT's switch)?
// POST: with the settings on screen, which classes are running low right now and how many regulars
// would get the email. Reads only: it never queues or sends anything.

async function ownerStudioId() {
  const session = await getSession()
  if (!session?.user?.studioId || session.user.role !== "OWNER") return null
  return session.user.studioId
}

export async function GET() {
  const studioId = await ownerStudioId()
  if (!studioId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const disabledResponse = await requireStudioFeatureGate(studioId, "marketingEnabled", "Marketing")
  if (disabledResponse) return disabledResponse
  return NextResponse.json({ available: await isFillQuietClassesAvailable(studioId) })
}

export async function POST(request: NextRequest) {
  try {
    const studioId = await ownerStudioId()
    if (!studioId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    const disabledResponse = await requireStudioFeatureGate(studioId, "marketingEnabled", "Marketing")
    if (disabledResponse) return disabledResponse
    if (!(await isFillQuietClassesAvailable(studioId))) {
      return NextResponse.json({ error: FILL_QUIET_CLASSES_OFF_ERROR }, { status: 403 })
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const settings = normalizeFillQuietClassesSettings(body?.settings)
    const locationId = typeof body?.locationId === "string" && body.locationId.trim() ? body.locationId.trim() : null
    const segmentIds = Array.isArray(body?.segmentIds)
      ? body.segmentIds.filter((value): value is string => typeof value === "string" && value.trim().length > 0)
      : []

    const studio = await loadFillQuietClassesStudio(studioId)
    if (!studio) return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    if (locationId) {
      const location = await db.location.findFirst({ where: { id: locationId, studioId }, select: { id: true } })
      if (!location) return NextResponse.json({ error: "Location not found" }, { status: 404 })
    }
    const segments = segmentIds.length
      ? await db.segment.findMany({ where: { studioId, id: { in: segmentIds } }, select: { studioId: true, rules: true } })
      : []

    const now = new Date()
    const plans = await planFillQuietClasses({
      studio,
      automation: { id: "preview", locationId },
      settings,
      now,
      baseUrl: getAppBaseUrl(),
      filterToGroups: segments.length
        ? async (clientIds) => {
            const results = await evaluateStoredSegments(studioId, segments, { clientIds })
            return new Set(results.flatMap((result) => result.clients.map((client) => client.id)))
          }
        : undefined,
    })

    const sendingNow = isWithinFillQuietClassesSendingHours(now, studio.timeZone)
    return NextResponse.json({
      sendingNow,
      nextSendingStart: sendingNow
        ? null
        : formatTimeInTimeZone(nextFillQuietClassesSendingStart(now, studio.timeZone), studio.timeZone),
      classes: plans.map((plan) => ({
        classSessionId: plan.classSessionId,
        className: plan.className,
        when: `${formatDateInTimeZone(plan.startTime, plan.timeZone, { weekday: "short", day: "numeric", month: "short" })}, ${formatTimeInTimeZone(plan.startTime, plan.timeZone)}`,
        locationName: plan.locationName,
        booked: plan.booked,
        capacity: plan.capacity,
        regulars: plan.regulars,
        alreadyEmailed: plan.alreadyEmailed,
        wouldEmail: plan.recipients.length,
        // First names only, so the owner can sanity-check who it picks.
        sampleNames: plan.recipients.slice(0, 5).map((recipient) => recipient.client.firstName).filter(Boolean),
      })),
    })
  } catch (error) {
    console.error("Error previewing fill quiet classes:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
