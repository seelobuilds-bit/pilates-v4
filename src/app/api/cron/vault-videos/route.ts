import { NextRequest, NextResponse } from "next/server"
import { getSession } from "@/lib/session"
import { isCronSecretAuthorization } from "@/lib/cron-auth"
import { processVaultVideoCopies } from "@/lib/vault/video-copies"

// Every 10 minutes: vault videos in studios with "Smaller vault videos" on are sent to Mux for a
// smaller copy, and copies still being made are checked. Does nothing until the Mux keys are set.

export const maxDuration = 60

export async function GET(request: NextRequest) {
  if (!isCronSecretAuthorization(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    const session = await getSession()
    if (session?.user?.role !== "HQ_ADMIN") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }
  }

  try {
    return NextResponse.json(await processVaultVideoCopies())
  } catch (error) {
    console.error("Vault video copies run failed:", error)
    return NextResponse.json({ error: "Vault video copies run failed" }, { status: 500 })
  }
}
