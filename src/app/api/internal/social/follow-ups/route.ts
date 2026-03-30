import { NextRequest, NextResponse } from "next/server"
import { processInstagramFollowUpDelivery } from "@/lib/social/follow-ups"
import { hasSocialWorkerAccess } from "@/lib/social/worker-auth"

export async function POST(request: NextRequest) {
  const auth = hasSocialWorkerAccess(request)
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status })
  }

  try {
    const payload = (await request.json().catch(() => null)) as Parameters<
      typeof processInstagramFollowUpDelivery
    >[0] | null

    if (
      !payload?.referenceId ||
      !payload?.accountId ||
      !payload?.flowId ||
      !payload?.platformUserId ||
      !payload?.baseTimeIso
    ) {
      return NextResponse.json({ error: "Invalid follow-up payload" }, { status: 400 })
    }

    const result = await processInstagramFollowUpDelivery(payload)
    if (!result.ok) {
      return NextResponse.json(result, { status: 502 })
    }

    return NextResponse.json(result)
  } catch (error) {
    console.error("Instagram follow-up worker failed:", error)
    return NextResponse.json({ error: "Instagram follow-up worker failed" }, { status: 500 })
  }
}
