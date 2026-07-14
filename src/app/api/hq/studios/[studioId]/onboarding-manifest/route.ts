import { NextResponse } from "next/server"
import { getSession } from "@/lib/session"
import { db } from "@/lib/db"
import { buildStudioOnboardingManifest } from "@/lib/studio-onboarding-manifest"

type RouteContext = {
  params: Promise<{
    studioId: string
  }>
}

export async function GET(_request: Request, context: RouteContext) {
  const session = await getSession()
  if (!session?.user || session.user.role !== "HQ_ADMIN") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  try {
    const { studioId } = await context.params

    const studio = await db.studio.findUnique({
      where: { id: studioId },
      select: {
        id: true,
        name: true,
        subdomain: true,
        country: true,
        primaryColor: true,
        logoUrl: true,
        logoScale: true,
        paymentProvider: true,
        stripeCurrency: true,
        multiStripeAccountsAllowed: true,
        multiStripeAccountsEnabled: true,
        locationScopedCreditsEnabled: true,
        paymentAccounts: {
          where: { provider: "RYFT" },
          orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
          select: {
            id: true,
            provider: true,
            providerAccountId: true,
            label: true,
            currency: true,
            country: true,
            businessName: true,
            isDefault: true,
            status: true,
            chargesEnabled: true,
            payoutsEnabled: true,
            detailsSubmitted: true,
            onboardingComplete: true,
            disabledAt: true,
            locationId: true,
            location: {
              select: {
                id: true,
                name: true,
              },
            },
          },
        },
        stripeAccounts: {
          orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
          select: {
            id: true,
            label: true,
            stripeAccountId: true,
            currency: true,
            country: true,
            businessName: true,
            isDefault: true,
            status: true,
            chargesEnabled: true,
            payoutsEnabled: true,
            detailsSubmitted: true,
            onboardingComplete: true,
            locationId: true,
            location: {
              select: {
                id: true,
                name: true,
              },
            },
          },
        },
        owner: {
          select: {
            email: true,
            firstName: true,
            lastName: true,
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
          },
        },
        onboardingConfig: {
          select: {
            sourceSystem: true,
            sourceLabel: true,
            exportReceived: true,
            importValidated: true,
            historicalDataImported: true,
            cutoverScheduled: true,
            notes: true,
          },
        },
      },
    })

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const appBaseUrl = process.env.NEXTAUTH_URL || "https://www.thecurrent.app"
    const manifest = buildStudioOnboardingManifest({
      studio,
      appBaseUrl,
    })

    return NextResponse.json(manifest, {
      headers: {
        "Cache-Control": "no-store",
        "Content-Disposition": `inline; filename="${studio.subdomain}-onboarding-manifest.json"`,
      },
    })
  } catch (error) {
    console.error("Failed to build onboarding manifest:", error)
    return NextResponse.json({ error: "Failed to build onboarding manifest" }, { status: 500 })
  }
}
