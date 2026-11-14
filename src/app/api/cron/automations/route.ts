import { NextRequest, NextResponse } from "next/server"
import { getSession } from "@/lib/session"
import { callInternalWorker } from "@/lib/internal-worker-call"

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
    // Calls the public address, not this deployment's *.vercel.app one (behind
    // Vercel sign-in since 11 Nov 2026), and fails loudly if the worker didn't run.
    const result = await callInternalWorker({
      requestOrigin: request.nextUrl.origin,
      path: "/api/internal/automations/run",
      workerSecret,
      body: membershipPlanId ? { membershipPlanId } : undefined,
    })
    if (!result.ok) {
      console.error("Automation cron could not run the worker:", result.error)
      return NextResponse.json({ error: result.error }, { status: result.status })
    }

    return NextResponse.json(result.payload)
  } catch (error) {
    console.error("Automation cron failed:", error)
    return NextResponse.json({ error: "Failed to run automations" }, { status: 500 })
  }
}
