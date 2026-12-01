import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { resolveMobileStudioAuthContext } from "@/lib/mobile-auth-context"
import { toMobileStudioSummary } from "@/lib/studio-read-models"
import { buildStudioAppBootstrap } from "@/lib/studio-app-bootstrap"
import { getPlatformSettings } from "@/lib/platform-settings"
import { isDemoStudioId } from "@/lib/demo-studio"
import { getClientCreditSummary } from "@/lib/location-scoped-credits"
import { createClientCreditSnapshot } from "@/lib/client-credit-snapshot"
import { privateJson } from "@/lib/private-api-response"
import { getAppBaseUrl } from "@/lib/studio-links"
import { loadMemberAppSettings, loadStaffAppSettings } from "@/lib/member-app-settings"

export async function GET(request: NextRequest) {
  try {
    const auth = await resolveMobileStudioAuthContext(request.headers.get("authorization"))
    if (!auth.ok) {
      if (auth.reason === "missing_token") {
        return NextResponse.json({ error: "Missing bearer token" }, { status: 401 })
      }
      if (auth.reason === "invalid_token") {
        return NextResponse.json({ error: "Invalid token" }, { status: 401 })
      }
      return NextResponse.json({ error: "Studio not found" }, { status: 401 })
    }

    const decoded = auth.decoded
    const [studio, platformSettings, isDemoStudio] = await Promise.all([
      db.studio.findUnique({
        where: { id: auth.studio.id },
        select: {
        id: true,
        name: true,
        subdomain: true,
        primaryColor: true,
        logoUrl: true,
        logoScale: true,
        stripeCurrency: true,
        locationScopedCreditsEnabled: true,
        country: true,
        invoicesEnabled: true,
        employeesEnabled: true,
        timeOffEnabled: true,
        teacherInboxEnabled: true,
        teacherReportsEnabled: true,
        typographyConfig: {
          select: {
            displayFontKey: true,
            bodyFontKey: true,
            displayFontFamily: true,
            bodyFontFamily: true,
            displayFontSourceUrl: true,
            bodyFontSourceUrl: true,
          },
        },
        brandingConfig: {
          select: {
            primaryColor: true,
            primaryColorStrong: true,
            accentSoft: true,
            canvasColor: true,
            surfaceColor: true,
            subtleColor: true,
            textPrimary: true,
            textMuted: true,
            logoUrl: true,
            logoInverseUrl: true,
            logoScale: true,
          },
        },
        appConfig: {
          select: {
            appDisplayName: true,
            supportEmail: true,
            supportUrl: true,
            privacyPolicyUrl: true,
            termsUrl: true,
            appStoreSubtitle: true,
            iconUrl: true,
            splashImageUrl: true,
            splashBackgroundColor: true,
            iosBundleIdentifier: true,
            androidPackageName: true,
            expoProjectId: true,
            featureVisibilityConfig: true,
          },
        },
        vaultCourses: {
          select: { id: true },
          take: 1,
        },
        merchStore: {
          select: { id: true },
        },
        },
      }),
      getPlatformSettings(),
      isDemoStudioId(auth.studio.id),
    ])
    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 401 })
    }
    const studioSummary = toMobileStudioSummary(studio)
    const appBaseUrl = getAppBaseUrl()
    const sharedBootstrap = buildStudioAppBootstrap({
      studio: {
        ...studio,
        globalFeatureVisibilityConfig: platformSettings.featureVisibilityConfig,
        demoFeatureVisibilityConfig: platformSettings.demoFeatureVisibilityConfig,
        isDemoStudio,
      },
      appBaseUrl,
    })

    const now = new Date()
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59)

    if (decoded.role === "OWNER") {
      const [activeClients, todayBookings, upcomingClasses, staffApp] = await Promise.all([
        db.client.count({
          where: {
            studioId: studio.id,
            isActive: true,
          },
        }),
        db.booking.count({
          where: {
            studioId: studio.id,
            createdAt: { gte: startOfToday, lte: endOfToday },
          },
        }),
        db.classSession.count({
          where: {
            studioId: studio.id,
            startTime: { gte: now },
          },
        }),
        loadStaffAppSettings(studio.id),
      ])

      return privateJson({
        role: "OWNER",
        studio: studioSummary,
        brandingFoundation: sharedBootstrap.brandingFoundation,
        features: sharedBootstrap.features,
        links: sharedBootstrap.links,
        staffApp,
        metrics: {
          activeClients,
          todayBookings,
          upcomingClasses,
        },
      })
    }

    if (decoded.role === "TEACHER") {
      const teacherId = decoded.teacherId
      if (!teacherId) {
        return NextResponse.json({ error: "Teacher session invalid" }, { status: 401 })
      }

      const [todayClasses, upcomingClasses, activeStudents, staffApp] = await Promise.all([
        db.classSession.count({
          where: {
            studioId: studio.id,
            teacherId,
            startTime: { gte: startOfToday, lte: endOfToday },
          },
        }),
        db.classSession.count({
          where: {
            studioId: studio.id,
            teacherId,
            startTime: { gte: now },
          },
        }),
        db.booking.count({
          where: {
            studioId: studio.id,
            classSession: { teacherId },
            status: { in: ["CONFIRMED", "COMPLETED"] },
          },
        }),
        loadStaffAppSettings(studio.id),
      ])

      return privateJson({
        role: "TEACHER",
        studio: studioSummary,
        brandingFoundation: sharedBootstrap.brandingFoundation,
        features: sharedBootstrap.features,
        links: sharedBootstrap.links,
        staffApp,
        metrics: {
          todayClasses,
          upcomingClasses,
          activeStudents,
        },
      })
    }

    const clientId = decoded.clientId || decoded.sub
    const [creditSummary, upcomingBookings, completedBookings, activeClassPlans, memberApp] = await Promise.all([
      getClientCreditSummary(db, {
        studio,
        studioId: studio.id,
        clientId,
      }),
      db.booking.count({
        where: {
          studioId: studio.id,
          clientId,
          classSession: { startTime: { gte: now } },
          status: { in: ["PENDING", "CONFIRMED"] },
        },
      }),
      db.booking.count({
        where: {
          studioId: studio.id,
          clientId,
          status: "COMPLETED",
        },
      }),
      db.clientBookingPlan.count({
        where: {
          studioId: studio.id,
          clientId,
          status: "active",
        },
      }),
      loadMemberAppSettings(studio.id),
    ])

    const creditSnapshot = createClientCreditSnapshot(creditSummary)
    return privateJson({
      role: "CLIENT",
      studio: studioSummary,
      brandingFoundation: sharedBootstrap.brandingFoundation,
      features: sharedBootstrap.features,
      links: sharedBootstrap.links,
      memberApp,
      metrics: {
        upcomingBookings,
        completedBookings,
        availableCredits: creditSnapshot.totalUsableCredits,
        locationScopedCreditsEnabled: creditSnapshot.locationScoped,
        creditBalances: creditSnapshot.locations.map((location) => ({
          locationId: location.locationId,
          locationName: location.locationName,
          credits: location.usableCredits,
        })),
        creditSnapshot,
        activeClassPlans,
      },
    })
  } catch (error) {
    console.error("Mobile bootstrap error:", error)
    return NextResponse.json({ error: "Failed to load mobile bootstrap data" }, { status: 500 })
  }
}
