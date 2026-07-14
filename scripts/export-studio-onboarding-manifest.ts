import { mkdirSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { db } from "../src/lib/db"
import { buildStudioOnboardingManifest } from "../src/lib/studio-onboarding-manifest"

function getArg(name: string) {
  const token = `--${name}`
  const index = process.argv.indexOf(token)
  if (index === -1) return ""
  const next = process.argv[index + 1]
  if (!next || next.startsWith("--")) return ""
  return next
}

async function main() {
  const studioId = getArg("studioId")
  const subdomain = getArg("subdomain")
  const out = getArg("out")
  const appBaseUrl = getArg("appBaseUrl") || process.env.NEXTAUTH_URL || "https://www.thecurrent.app"

  if (!studioId && !subdomain) {
    throw new Error("Provide --studioId or --subdomain")
  }

  const studio = await db.studio.findFirst({
    where: studioId ? { id: studioId } : { subdomain },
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
    throw new Error("Studio not found")
  }

  const manifest = buildStudioOnboardingManifest({
    studio,
    appBaseUrl,
  })

  const outputPath =
    out || join(process.cwd(), "releases", studio.subdomain, "studio-onboarding-manifest.json")

  mkdirSync(dirname(outputPath), { recursive: true })
  writeFileSync(resolve(outputPath), `${JSON.stringify(manifest, null, 2)}\n`)
  console.log(`Manifest written to ${resolve(outputPath)}`)
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  })
  .finally(async () => {
    await db.$disconnect()
  })
