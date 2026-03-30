import { NextRequest } from "next/server"

function getSocialWorkerSecret() {
  return (
    process.env.SOCIAL_FOLLOW_UP_WORKER_SECRET?.trim() ||
    process.env.AUTOMATION_WORKER_SECRET?.trim() ||
    ""
  )
}

export function hasSocialWorkerAccess(request: NextRequest) {
  const secret = getSocialWorkerSecret()
  if (!secret) {
    return { ok: false as const, status: 500, error: "Social follow-up worker secret is not configured" }
  }

  const incoming = request.headers.get("x-social-worker-secret")
  if (incoming !== secret) {
    return { ok: false as const, status: 401, error: "Unauthorized" }
  }

  return { ok: true as const }
}
