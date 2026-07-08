import { fetchTeacherPerformanceWindow } from "./teacher-performance-query"

export async function loadMobileTeacherReportData(args: {
  studioId: string
  teacherId: string
  currentStart: Date
  previousStart: Date
  periodEnd: Date
  locationId?: string
  currency?: string
}) {
  const { studioId, teacherId, currentStart, previousStart, periodEnd, locationId, currency } = args

  const [currentWindow, previousWindow] = await Promise.all([
    fetchTeacherPerformanceWindow({
      studioId,
      teacherId,
      startDate: currentStart,
      endDate: periodEnd,
      locationId,
      currency,
    }),
    fetchTeacherPerformanceWindow({
      studioId,
      teacherId,
      startDate: previousStart,
      endDate: currentStart,
      locationId,
      currency,
    }),
  ])

  return {
    currentWindow,
    previousWindow,
  }
}
