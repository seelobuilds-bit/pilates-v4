import { NextRequest } from "next/server"
import { isAccountancyOwner, requireAccountancyOwner } from "@/lib/accountancy/access"
import { isMonthKey, summariseWageCosts } from "@/lib/accountancy/wages"
import { wagesError, wagesJson } from "@/lib/accountancy/wages-api"
import { loadWageReport } from "@/lib/accountancy/wages-costs"
import type { WagesMonthView } from "@/lib/accountancy/wages-views"

export const dynamic = "force-dynamic"

// Accountancy > Wages for one month: ?month=YYYY-MM. Four queries.
export async function GET(request: NextRequest) {
  const owner = await requireAccountancyOwner()
  if (!isAccountancyOwner(owner)) return owner
  const month = request.nextUrl.searchParams.get("month")
  if (!isMonthKey(month)) return wagesError("Pick a month.")

  try {
    const report = await loadWageReport(owner.studioId, { fromMonth: month, toMonth: month })
    const nameById = new Map(report.profiles.map((profile) => [profile.id, profile.displayName]))
    const body: WagesMonthView = {
      month,
      timeZone: report.timeZone,
      people: report.people,
      balances: report.balances,
      costs: summariseWageCosts(report.people),
      entries: report.entries.map((entry) => ({ ...entry, personName: nameById.get(entry.profileId) ?? "Someone" })),
    }
    return wagesJson(body)
  } catch (error) {
    console.error("Failed to load wages month:", error)
    return wagesError("Could not work out wages. Please try again.", 500)
  }
}
