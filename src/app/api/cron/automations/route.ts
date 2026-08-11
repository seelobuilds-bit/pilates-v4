import { NextRequest, NextResponse } from "next/server"
import { getSession } from "@/lib/session"

function isAuthorizedCronRequest(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret) return false
  return request.headers.get("authorization") === `Bearer ${cronSecret}`
}

export async function GET(request: NextRequest) {
  if (!isAuthorizedCronRequest(request)) {
    const session = await getSession()
    if (session?.user?.role !== "HQ_ADMIN") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }
  }

  const workerSecret = process.env.AUTOMATION_WORKER_SECRET
  if (!workerSecret) {
    return NextResponse.json({ error: "AUTOMATION_WORKER_SECRET is not configured" }, { status: 500 })
  }

  const membershipPlanId =
    request.nextUrl.searchParams.get("membershipPlanId")?.trim() || ""
  if (membershipPlanId && !/^[a-z0-9]{10,64}$/.test(membershipPlanId)) {
    return NextResponse.json(
      { error: "membershipPlanId is invalid" },
      { status: 400 }
    )
  }

  try {
    const origin = request.nextUrl.origin
    const response = await fetch(`${origin}/api/internal/automations/run`, {
      method: "POST",
      headers: {
        "x-automation-secret": workerSecret,
        ...(membershipPlanId
          ? { "content-type": "application/json" }
          : {}),
      },
      ...(membershipPlanId
        ? { body: JSON.stringify({ membershipPlanId }) }
        : {}),
      cache: "no-store",
    })

    const payload = await response.json().catch(() => null)
    if (!response.ok) {
      return NextResponse.json(
        { error: payload?.error || "Failed to run automations" },
        { status: response.status }
      )
    }

    return NextResponse.json(payload)
  } catch (error) {
    console.error("Automation cron failed:", error)
    return NextResponse.json({ error: "Failed to run automations" }, { status: 500 })
  }
}
