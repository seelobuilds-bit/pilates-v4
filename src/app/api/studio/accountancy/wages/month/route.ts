import { NextRequest } from "next/server"
import { isAccountancyOwner, requireAccountancyOwner } from "@/lib/accountancy/access"
import { firstDayOf, isMonthKey, lastDayOf, listClassesTaught, localDateIn, profileInMonth, summariseWageCosts } from "@/lib/accountancy/wages"
import { wagesError, wagesJson } from "@/lib/accountancy/wages-api"
import { loadStudioTimeZone, loadWageReport } from "@/lib/accountancy/wages-costs"
import type { WagesMonthView } from "@/lib/accountancy/wages-views"

export const dynamic = "force-dynamic"

// Accountancy > Wages for one month: ?month=YYYY-MM (this month in the studio's time zone when left out).
export async function GET(request: NextRequest) {
  const owner = await requireAccountancyOwner()
  if (!isAccountancyOwner(owner)) return owner
  const asked = request.nextUrl.searchParams.get("month")
  if (asked !== null && !isMonthKey(asked)) return wagesError("Pick a month.")

  try {
    const now = new Date()
    const today = localDateIn(now, await loadStudioTimeZone(owner.studioId))
    const month = asked ?? today.slice(0, 7)
    const report = await loadWageReport(owner.studioId, { fromMonth: month, toMonth: month }, now)
    const nameById = new Map(report.profiles.map((profile) => [profile.id, profile.displayName]))
    const classes = report.profiles
      .filter((profile) => profileInMonth(profile, month))
      .flatMap((profile) =>
        listClassesTaught(profile, report.taught, firstDayOf(month), lastDayOf(month)).map((taught) => ({
          profileId: profile.id,
          date: taught.date,
          time: taught.time,
          hours: Math.round(taught.hours * 100) / 100,
          name: taught.name,
        }))
      )
    const body: WagesMonthView = {
      month,
      timeZone: report.timeZone,
      today,
      people: report.people,
      balances: report.balances,
      costs: summariseWageCosts(report.people),
      entries: report.entries.map((entry) => ({ ...entry, personName: nameById.get(entry.profileId) ?? "Someone" })),
      classes,
    }
    return wagesJson(body)
  } catch (error) {
    console.error("Failed to load wages month:", error)
    return wagesError("Could not work out wages. Please try again.", 500)
  }
}
