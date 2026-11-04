import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { verifyClientTokenFromRequest } from "@/lib/client-auth"
import { privateJson } from "@/lib/private-api-response"
import { getOrCreateReferralLink, isMissingReferralTable, loadLiveReferralProgram, loadMemberReferralSummary } from "@/lib/referrals"
import { recordReferralVersionUse } from "@/lib/referral-split-test"

// The signed-in member's Refer a friend box: their link, how the reward works and their rewards.
// GET only reads; POST makes the member's link the first time they ask for it.

async function signedInMember(request: NextRequest, subdomain: string) {
  const studio = await db.studio.findUnique({ where: { subdomain }, select: { id: true, timezone: true } })
  if (!studio) return { error: privateJson({ error: "Studio not found" }, { status: 404 }) }
  const decoded = await verifyClientTokenFromRequest(request, subdomain)
  if (!decoded || decoded.studioId !== studio.id) return { error: privateJson({ error: "Not authenticated" }, { status: 401 }) }
  const client = await db.client.findFirst({
    where: { id: decoded.clientId, studioId: studio.id, isActive: true },
    select: { id: true, firstName: true },
  })
  if (!client) return { error: privateJson({ error: "Not authenticated" }, { status: 401 }) }
  return { studio, client }
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ subdomain: string }> }) {
  const { subdomain } = await params
  try {
    const member = await signedInMember(request, subdomain)
    if ("error" in member) return member.error
    return privateJson(await loadMemberReferralSummary(member.studio, member.client.id))
  } catch (error) {
    if (isMissingReferralTable(error)) return privateJson({ enabled: false })
    console.error("Failed to load member referral box:", error)
    return privateJson({ error: "Refer a friend could not be loaded." }, { status: 500 })
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ subdomain: string }> }) {
  const { subdomain } = await params
  try {
    const member = await signedInMember(request, subdomain)
    if ("error" in member) return member.error
    if (!(await loadLiveReferralProgram(member.studio.id))) {
      return privateJson({ error: "Refer a friend isn't available at this studio right now." }, { status: 404 })
    }
    const link = await getOrCreateReferralLink(member.studio.id, member.client)
    // While a split test runs, the member's version is written on their link (never throws).
    await recordReferralVersionUse({ studioId: member.studio.id, link })
    return privateJson(await loadMemberReferralSummary(member.studio, member.client.id))
  } catch (error) {
    if (isMissingReferralTable(error)) return privateJson({ error: "Refer a friend isn't available yet." }, { status: 404 })
    console.error("Failed to make member referral link:", error)
    return privateJson({ error: "Your link could not be made. Please try again." }, { status: 500 })
  }
}
