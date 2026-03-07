import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { buildStudioBrandingFoundation } from "@/lib/studio-branding-foundation"

type RouteContext = {
  params: Promise<{
    subdomain: string
  }>
}

export async function GET(_request: Request, context: RouteContext) {
  try {
    const { subdomain } = await context.params

    const studio = await db.studio.findUnique({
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
          },
        },
      },
    })

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const appBaseUrl = process.env.NEXTAUTH_URL || "https://www.thecurrent.app"
    const normalizedBaseUrl = appBaseUrl.replace(/\/+$/, "")
    const foundation = buildStudioBrandingFoundation(studio)

    return NextResponse.json({
      studio: {
        id: studio.id,
        name: studio.name,
        subdomain: studio.subdomain,
        country: studio.country,
        currency: studio.stripeCurrency,
      },
      brandingFoundation: foundation,
      links: {
        bookingUrl: `${normalizedBaseUrl}/${studio.subdomain}`,
        accountUrl: `${normalizedBaseUrl}/${studio.subdomain}/account`,
        embedUrl: `${normalizedBaseUrl}/${studio.subdomain}/embed`,
      },
    })
  } catch (error) {
    console.error("Failed to fetch public app config:", error)
    return NextResponse.json({ error: "Failed to fetch app config" }, { status: 500 })
  }
}
