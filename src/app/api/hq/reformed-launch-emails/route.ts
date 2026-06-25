import { NextRequest, NextResponse } from "next/server"
import { LaunchEmailRunStatus } from "@prisma/client"
import { getSession } from "@/lib/session"
import {
  confirmLaunchRun,
  createLaunchRun,
  getConfirmationPhrase,
  getLaunchAuditReport,
  normalizeLaunchAudience,
  recordTestSend,
  resendLaunchRecipient,
} from "@/lib/reformed-launch-emails"

async function requireHqAdmin() {
  const session = await getSession()
  if (!session?.user || session.user.role !== "HQ_ADMIN") return null
  return session
}

function errorResponse(error: unknown, status = 400) {
  const message = error instanceof Error ? error.message : "Launch email request failed"
  return NextResponse.json({ error: message }, { status })
}

export async function GET() {
  const session = await requireHqAdmin()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const report = await getLaunchAuditReport()
  return NextResponse.json(report)
}

export async function POST(request: NextRequest) {
  const session = await requireHqAdmin()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const body = await request.json()
    const action = String(body?.action || "")

    if (action === "dry-run") {
      const audience = normalizeLaunchAudience(body?.audience)
      if (!audience) return NextResponse.json({ error: "Audience must be CLIENT or TEACHER" }, { status: 400 })

      const run = await createLaunchRun({
        audience,
        subject: body?.subject,
        body: body?.body,
        testRecipientEmail: body?.testRecipientEmail,
        status: LaunchEmailRunStatus.DRY_RUN,
        createdByUserId: session.user.id,
      })

      return NextResponse.json({ run, confirmationPhrase: getConfirmationPhrase(audience) })
    }

    if (action === "test-send") {
      const runId = String(body?.runId || "")
      const testRecipientEmail = String(body?.testRecipientEmail || "").trim().toLowerCase()
      if (!runId || !testRecipientEmail) {
        return NextResponse.json({ error: "Run ID and test recipient email are required" }, { status: 400 })
      }

      const run = await recordTestSend({
        runId,
        testRecipientEmail,
        createdByUserId: session.user.id,
      })

      return NextResponse.json({ run })
    }

    if (action === "confirm-send") {
      const run = await confirmLaunchRun({
        runId: String(body?.runId || ""),
        confirmationPhrase: String(body?.confirmationPhrase || ""),
        confirmedByUserId: session.user.id,
      })

      return NextResponse.json({ run })
    }

    if (action === "resend") {
      const recipient = await resendLaunchRecipient({
        recipientId: String(body?.recipientId || ""),
        confirmationPhrase: String(body?.confirmationPhrase || ""),
      })

      return NextResponse.json({ recipient })
    }

    return NextResponse.json({ error: "Unsupported launch email action" }, { status: 400 })
  } catch (error) {
    return errorResponse(error)
  }
}
