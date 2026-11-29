import { Prisma } from "@prisma/client"
import { NextResponse } from "next/server"
import { requireStudioFeatureGate } from "@/lib/feature-gates"
import { getSession } from "@/lib/session"
import { isStudioFeatureOn } from "@/lib/studio-features/store"
import { ADS_SWITCH } from "./clip-logic"

// Every /api/studio/ads route starts here: studio owners only, Marketing on, and the
// "Ads: clip library and edit plans" switch (ads.contentLibrary) on for the studio.

export type AdsOwner = { studioId: string; userId: string }

export async function isAdsOn(studioId: string) {
  return isStudioFeatureOn(studioId, ADS_SWITCH)
}

export async function requireAdsOwner(): Promise<AdsOwner | NextResponse> {
  const session = await getSession()
  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const studioId = session.user.studioId
  const disabled = await requireStudioFeatureGate(studioId, "marketingEnabled", "Marketing")
  if (disabled) return disabled
  if (!(await isAdsOn(studioId))) {
    return NextResponse.json({ error: "Ads is not switched on for this studio." }, { status: 404 })
  }
  return { studioId, userId: session.user.id }
}

export function isAdsOwner(value: AdsOwner | NextResponse): value is AdsOwner {
  return !(value instanceof NextResponse)
}

const NO_STORE = { "Cache-Control": "private, no-store" } as const

/** A problem the owner can read and act on. Anything else becomes a generic line. */
export class AdsError extends Error {
  constructor(message: string, public readonly status = 400) {
    super(message)
    this.name = "AdsError"
  }
}

/** True until prisma/sql/add_ads_content_library.sql has been applied. */
export function isMissingAdsTables(error: unknown) {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false
  if (error.code === "P2021") return true
  return error.code === "P2010" && error.meta?.code === "42P01"
}

export function adsJson(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE })
}

export function adsErrorResponse(error: unknown) {
  if (error instanceof AdsError) return adsJson({ error: error.message }, error.status)
  if (isMissingAdsTables(error)) {
    return adsJson({ error: "Ads needs a database update before it can be used. Ask CURRENT to finish the set-up.", schemaReady: false }, 409)
  }
  console.error("[ads]", error instanceof Error ? `${error.name}: ${error.message}` : "unknown error")
  return adsJson({ error: "Something went wrong. Please try again." }, 500)
}
