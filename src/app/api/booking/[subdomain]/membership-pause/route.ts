import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { cancelScheduledMembershipPause, endMembershipPauseNow } from "@/lib/membership-pause-actions"
import { isStudioFeatureOn } from "@/lib/studio-features/store"

// A member ending their own pause from their account: "Restart now" on a pause
// in progress, or "Cancel pause" before it starts. Only for studios that switch
// on "Members can end a pause early"; staff can always do it from the profile.
export async function POST(request: NextRequest, { params }: { params: Promise<{ subdomain: string }> }) {
  const { subdomain } = await params
  const studio = await db.studio.findUnique({ where: { subdomain }, select: { id: true } })
  if (!studio) return NextResponse.json({ error: "Studio not found" }, { status: 404 })
  const decoded = await verifyClientTokenFromRequest(request, subdomain)
  if (!decoded || decoded.studioId !== studio.id) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 })
  }
  if (!(await isStudioFeatureOn(studio.id, "memberships.memberEndsPauseEarly"))) {
    return NextResponse.json(
      { error: "Please contact the studio to end your pause early." },
      { status: 403 }
    )
  }

  const body = (await request.json().catch(() => null)) as { bookingPlanId?: unknown; action?: unknown } | null
  const planId = typeof body?.bookingPlanId === "string" ? body.bookingPlanId : ""
  const action = body?.action === "end_now" || body?.action === "cancel_scheduled" ? body.action : null
  if (!planId || !action) return NextResponse.json({ error: "Choose a membership and what to do." }, { status: 400 })

  const client = await db.client.findFirst({
    where: { id: decoded.clientId, studioId: studio.id },
    select: { id: true, firstName: true, lastName: true },
  })
  if (!client) return NextResponse.json({ error: "Not authenticated" }, { status: 401 })
  const actor = {
    kind: "member" as const,
    clientId: client.id,
    name: `${client.firstName} ${client.lastName}`.trim() || "Member",
  }

  try {
    const result =
      action === "end_now"
        ? await endMembershipPauseNow({ studioId: studio.id, clientId: client.id, planId, actor })
        : await cancelScheduledMembershipPause({ studioId: studio.id, clientId: client.id, planId, actor })
    if (!result.ok) {
      return NextResponse.json(
        {
          error:
            result.code === "payment_link_open" || result.code === "renewals_off" || result.code === "no_renewal_setup"
              ? "Your membership can't be restarted from here right now. Please contact the studio."
              : result.message,
          code: result.code,
        },
        { status: result.code === "not_found" ? 404 : 409 }
      )
    }
    if ("outcome" in result) {
      const amount = result.amountLabel || "your membership payment"
      return NextResponse.json({
        ...result,
        message: result.alreadyEnded
          ? "Your pause has already ended. Nothing else was charged."
          : result.outcome === "paid"
            ? `Welcome back! Your membership has restarted and ${amount} was paid today.`
            : result.outcome === "declined"
              ? `Your pause has ended, but your ${amount} payment was declined. We'll let you know what to do next by email. If you'd like to pay another way, please contact the studio.`
              : result.outcome === "needs_review"
                ? `Your pause has ended, but your ${amount} payment couldn't be taken automatically. Nothing was charged. The studio will be in touch.`
                : `Your pause has ended. Your ${amount} payment is being taken now, and your classes appear as soon as it's confirmed.`,
      })
    }
    return NextResponse.json({
      ...result,
      message: result.alreadyDone ? "There's no planned pause on this membership." : result.message.replace("The membership renews", "Your membership renews"),
    })
  } catch (error) {
    console.error("Member pause action failed", { planId, action, error })
    return NextResponse.json({ error: "Something went wrong and nothing was changed. Please try again." }, { status: 500 })
  }
}
