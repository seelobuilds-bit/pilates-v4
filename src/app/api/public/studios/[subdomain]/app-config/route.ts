import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { buildStudioAppBootstrap } from "@/lib/studio-app-bootstrap"
import { getPlatformSettings } from "@/lib/platform-settings"
import { isDemoStudioId } from "@/lib/demo-studio"

type RouteContext = {
  params: Promise<{
    subdomain: string
  }>
}

export async function GET(_request: Request, context: RouteContext) {
  try {
    const { subdomain } = await context.params

    const [studio, platformSettings] = await Promise.all([
      db.studio.findUnique({
        where: { subdomain },
        select: {
        id: true,
        name: true,
        subdomain: true,
        country: true,
        primaryColor: true,
        logoUrl: true,
        logoScale: true,
        stripeCurrency: true,
        paymentProvider: true,
        paymentAccounts: {
          where: { provider: "RYFT", disabledAt: null },
          orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
          select: {
            currency: true,
            locationId: true,
            isDefault: true,
            status: true,
            chargesEnabled: true,
            payoutsEnabled: true,
            onboardingComplete: true,
            disabledAt: true,
          },
        },
        invoicesEnabled: true,
        employeesEnabled: true,
        timeOffEnabled: true,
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
    ])

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const isDemoStudio = await isDemoStudioId(studio.id)
    const appBaseUrl = process.env.NEXTAUTH_URL || "https://www.thecurrent.app"
    const normalizedBaseUrl = appBaseUrl.replace(/\/+$/, "")
    return NextResponse.json(
      buildStudioAppBootstrap({
        studio: {
          ...studio,
          globalFeatureVisibilityConfig: platformSettings.featureVisibilityConfig,
          demoFeatureVisibilityConfig: platformSettings.demoFeatureVisibilityConfig,
          isDemoStudio,
        },
        appBaseUrl: normalizedBaseUrl,
      })
    )
  } catch (error) {
    console.error("Failed to fetch public app config:", error)
    return NextResponse.json({ error: "Failed to fetch app config" }, { status: 500 })
  }
}
