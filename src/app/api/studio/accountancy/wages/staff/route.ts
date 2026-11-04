import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { isAccountancyOwner, requireAccountancyOwner } from "@/lib/accountancy/access"
import { localDateIn } from "@/lib/accountancy/wages"
import { WAGE_PROFILE_SELECT, loadStudioTimeZone, toWageProfile } from "@/lib/accountancy/wages-costs"
import { isUniqueClash, parseProfileForStudio, readJsonObject, wagesError, wagesJson } from "@/lib/accountancy/wages-api"
import type { StaffListView } from "@/lib/accountancy/wages-views"

export const dynamic = "force-dynamic"

// Accountancy > Wages > Staff: the people on the wages list, and the studio's instructors to link.
export async function GET() {
  const owner = await requireAccountancyOwner()
  if (!isAccountancyOwner(owner)) return owner

  try {
    const [profiles, teachers, timeZone] = await Promise.all([
      db.staffWageProfile.findMany({ where: { studioId: owner.studioId }, select: WAGE_PROFILE_SELECT, orderBy: { displayName: "asc" } }),
      db.teacher.findMany({
        where: { studioId: owner.studioId },
        select: {
          id: true,
          isActive: true,
          engagementType: true,
          payrollHourlyRate: true,
          payrollAnnualSalary: true,
          user: { select: { firstName: true, lastName: true } },
          payRate: { select: { type: true, rate: true } },
        },
      }),
      loadStudioTimeZone(owner.studioId),
    ])
    const teacherOptions = teachers
      .map((teacher) => ({
        id: teacher.id,
        name: `${teacher.user.firstName} ${teacher.user.lastName}`.trim() || "Instructor",
        isActive: teacher.isActive,
        engagementType: teacher.engagementType,
        payrollHourlyRate: teacher.payrollHourlyRate,
        payrollAnnualSalary: teacher.payrollAnnualSalary,
        payRate: teacher.payRate,
      }))
      .sort((a, b) => Number(b.isActive) - Number(a.isActive) || a.name.localeCompare(b.name))
    const nameById = new Map(teacherOptions.map((teacher) => [teacher.id, teacher.name]))
    const body: StaffListView = {
      profiles: profiles.map((row) => ({ ...toWageProfile(row), teacherName: row.teacherId ? nameById.get(row.teacherId) ?? null : null })),
      teachers: teacherOptions,
      today: localDateIn(new Date(), timeZone),
    }
    return wagesJson(body)
  } catch (error) {
    console.error("Failed to load wages staff:", error)
    return wagesError("Could not load your staff. Please try again.", 500)
  }
}

// Add a person to the wages list.
export async function POST(request: NextRequest) {
  const owner = await requireAccountancyOwner()
  if (!isAccountancyOwner(owner)) return owner
  const body = await readJsonObject(request)
  if (!body) return wagesError("Nothing was sent.")

  try {
    const parsed = await parseProfileForStudio(owner.studioId, body)
    if (!parsed.ok) return wagesError(parsed.error)
    const created = await db.staffWageProfile.create({
      data: { ...parsed.data, studioId: owner.studioId, isActive: true },
      select: WAGE_PROFILE_SELECT,
    })
    return wagesJson({ profile: toWageProfile(created) }, 201)
  } catch (error) {
    if (isUniqueClash(error)) return wagesError("That instructor is already on your wages list.", 409)
    console.error("Failed to add wages person:", error)
    return wagesError("Could not save. Please try again.", 500)
  }
}
