import { NextRequest } from "next/server"

export function hasAutomationWorkerAccess(request: NextRequest) {
  const secret = process.env.AUTOMATION_WORKER_SECRET
  if (!secret) {
    return { ok: false as const, status: 500, error: "AUTOMATION_WORKER_SECRET is not configured" }
  }

  const incoming = request.headers.get("x-automation-secret")
  if (incoming !== secret) {
    return { ok: false as const, status: 401, error: "Unauthorized" }
  }

  return { ok: true as const }
}
