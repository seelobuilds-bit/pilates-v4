import { assertMobileReportsAuth } from "@/lib/reporting/mobile-report-auth"
import { loadMobileClientReportData } from "@/lib/reporting/mobile-client-report-loader"
import { buildMobileReportContext } from "@/lib/reporting/mobile-report-context"
import { runMobileClientReport } from "@/lib/reporting/mobile-client-report-runner"
import { type MobileReportsPayload } from "@/lib/reporting/mobile-report-payload"
import { loadMobileOwnerReportData } from "@/lib/reporting/mobile-owner-report-loader"
import { runMobileOwnerReport } from "@/lib/reporting/mobile-owner-report-runner"
import { loadMobileTeacherReportData } from "@/lib/reporting/mobile-teacher-report-loader"
import { runMobileTeacherReport } from "@/lib/reporting/mobile-teacher-report-runner"
import { runMobileReportByRole } from "@/lib/reporting/mobile-report-role-runner"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { type ReportRangeInput } from "@/lib/reporting/date-range"
import { db } from "@/lib/db"

async function loadMobileReportFilterMetadata(studioId: string, defaultCurrency?: string | null, selectedCurrency?: string) {
  const [locations, paymentCurrencyRows, stripeAccountCurrencyRows] = await Promise.all([
    db.location.findMany({
      where: { studioId, isActive: true },
      select: { id: true, name: true, isActive: true },
      orderBy: { name: "asc" },
    }),
    db.payment.findMany({
      where: { studioId },
      distinct: ["currency"],
      select: { currency: true },
    }),
    db.studioStripeAccount.findMany({
      where: { studioId, disabledAt: null, status: { not: "DISABLED" } },
      distinct: ["currency"],
      select: { currency: true },
    }),
  ])
  const availableCurrencies = Array.from(
    new Set([
      defaultCurrency?.toLowerCase() || "usd",
      selectedCurrency?.toLowerCase(),
      ...paymentCurrencyRows.map((row) => row.currency?.toLowerCase()).filter(Boolean),
      ...stripeAccountCurrencyRows.map((row) => row.currency?.toLowerCase()).filter(Boolean),
    ].filter(Boolean) as string[])
  ).sort()
  return { locations, availableCurrencies }
}

export async function getMobileReports(
  authorizationHeader: string | null,
  input: ReportRangeInput
): Promise<MobileReportsPayload> {
  const auth = await resolveMobileStudioAuthContext(authorizationHeader)
  assertMobileReportsAuth(auth)

  const { decoded, studio, studioSummary, periodDays, periodEnd, currentStart, previousStart, responseEnd } =
    buildMobileReportContext(auth, input)
  const rawLocationId = input.locationId?.trim()
  const locationId = rawLocationId && rawLocationId !== "all" ? rawLocationId : undefined
  const rawCurrency = input.currency?.trim().toLowerCase()
  const currency = rawCurrency && rawCurrency !== "all" ? rawCurrency : undefined
  const displayCurrency = input.displayCurrency?.trim().toLowerCase() || currency || studio.stripeCurrency || undefined

  return runMobileReportByRole({
    decoded,
    runOwner: async () => {
      const { currentBase, previousSessions, availableCurrencies, selectedLocationId, locations } = await loadMobileOwnerReportData({
        studioId: studio.id,
        currentStart,
        previousStart,
        periodEnd,
        displayCurrency,
        locationId,
        currency,
      })

      return runMobileOwnerReport({
        studio: studioSummary,
        periodDays,
        currentStart,
        previousStart,
        periodEnd,
        responseEnd,
        currentBase,
        previousSessions,
        displayCurrency,
        availableCurrencies,
        selectedLocationId,
        locations,
      })
    },
    runTeacher: async (teacherId) => {
      const [{ currentWindow, previousWindow }, metadata] = await Promise.all([
        loadMobileTeacherReportData({
          studioId: studio.id,
          teacherId,
          currentStart,
          previousStart,
          periodEnd,
          locationId,
          currency,
        }),
        loadMobileReportFilterMetadata(studio.id, studio.stripeCurrency, currency || displayCurrency),
      ])

      return runMobileTeacherReport({
        studio: studioSummary,
        periodDays,
        currentStart,
        periodEnd,
        responseEnd,
        currentWindow,
        previousWindow,
        displayCurrency,
        availableCurrencies: metadata.availableCurrencies,
        selectedLocationId: locationId ?? null,
        locations: metadata.locations,
      })
    },
    runClient: async (clientId) => {
      const { currentBookings, previousBookings, nextBooking } = await loadMobileClientReportData({
        studioId: studio.id,
        clientId,
        currentStart,
        previousStart,
        periodEnd,
      })

      return runMobileClientReport({
        studio: studioSummary,
        periodDays,
        currentStart,
        periodEnd,
        responseEnd,
        currentBookings,
        previousBookings,
        nextBooking,
      })
    },
  })
}
