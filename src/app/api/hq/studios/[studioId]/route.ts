import { NextRequest, NextResponse } from "next/server"
import { Prisma, StudioMigrationSource } from "@prisma/client"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { sanitizeStudioFeatureVisibilityInput } from "@/lib/studio-feature-visibility"

const ALLOWED_MIGRATION_SOURCES = Object.values(StudioMigrationSource)

function normalizeOptionalString(value: unknown) {
  if (value === undefined) return undefined
  if (value === null) return null
  const normalized = String(value).trim()
  return normalized ? normalized : null
}

function normalizeOptionalBoolean(value: unknown) {
  if (value === undefined) return undefined
  if (value === null) return false
  return Boolean(value)
}

function hasOwn(obj: Record<string, unknown>, key: string) {
  return Object.prototype.hasOwnProperty.call(obj, key)
}

// GET - Fetch a specific studio
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ studioId: string }> }
) {
  try {
    const session = await getSession()
    
    if (!session?.user || session.user.role !== "HQ_ADMIN") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const { studioId } = await params

    const [studio, actor] = await Promise.all([
      db.studio.findUnique({
        where: { id: studioId },
        include: {
          owner: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              email: true,
            },
          },
          locations: true,
          teachers: {
            include: {
              user: {
                select: {
                  firstName: true,
                  lastName: true,
                  email: true,
                },
              },
            },
          },
          _count: {
            select: {
              clients: true,
              classSessions: true,
              bookings: true,
            },
          },
          onboardingConfig: true,
          appConfig: {
            select: {
              featureVisibilityConfig: true,
            },
          },
        },
      }),
      db.user.findUnique({
        where: { id: session.user.id },
        select: {
          role: true,
          canImpersonateStudios: true,
        },
      }),
    ])

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    return NextResponse.json({
      ...studio,
      supportAccessAllowed:
        actor?.role === "HQ_ADMIN" && actor.canImpersonateStudios === true,
    })
  } catch (error) {
    console.error("Error fetching studio:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}

// PATCH - Update a studio
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ studioId: string }> }
) {
  try {
    const session = await getSession()
    
    if (!session?.user || session.user.role !== "HQ_ADMIN") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const { studioId } = await params
    const body = await request.json()
    const { name, subdomain, primaryColor, onboardingConfig, featureVisibilityConfig } = body
    const multiStripeAccountsAllowedProvided =
      body && typeof body === "object" && hasOwn(body as Record<string, unknown>, "multiStripeAccountsAllowed")
    const multiStripeAccountsAllowed =
      multiStripeAccountsAllowedProvided ? Boolean(body.multiStripeAccountsAllowed) : undefined
    const locationScopedCreditsEnabledProvided =
      body && typeof body === "object" && hasOwn(body as Record<string, unknown>, "locationScopedCreditsEnabled")
    const locationScopedCreditsEnabled =
      locationScopedCreditsEnabledProvided ? Boolean(body.locationScopedCreditsEnabled) : undefined

    const existingStudio = await db.studio.findUnique({
      where: { id: studioId },
      select: { locationScopedCreditsEnabled: true },
    })
    if (!existingStudio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    if (
      locationScopedCreditsEnabled !== undefined &&
      locationScopedCreditsEnabled !== existingStudio.locationScopedCreditsEnabled
    ) {
      const [
        grants,
        ledgerRows,
        legacyBalances,
        locationBalances,
        bookingPlans,
        giftPurchases,
        creditPurchasePayments,
      ] = await Promise.all([
        db.clientCreditGrant.count({ where: { studioId } }),
        db.clientCreditLedger.count({ where: { studioId } }),
        db.client.count({ where: { studioId, credits: { not: 0 } } }),
        db.clientLocationCreditBalance.count({ where: { studioId } }),
        db.clientBookingPlan.count({ where: { studioId } }),
        db.giftPurchase.count({ where: { studioId } }),
        db.payment.count({
          where: {
            studioId,
            bookingSettlementPlan: { not: Prisma.DbNull },
          },
        }),
      ])
      const activity = {
        grants,
        ledgerRows,
        legacyBalances,
        locationBalances,
        bookingPlans,
        giftPurchases,
        creditPurchasePayments,
      }
      if (Object.values(activity).some((count) => count > 0)) {
        return NextResponse.json(
          {
            error:
              "Credit scope cannot be changed after credit activity. Run an audited credit-scope migration instead.",
            code: "CREDIT_SCOPE_MIGRATION_REQUIRED",
            activity,
          },
          { status: 409 }
        )
      }
    }

    const sourceSystemProvided = Boolean(
      onboardingConfig &&
        typeof onboardingConfig === "object" &&
        hasOwn(onboardingConfig as Record<string, unknown>, "sourceSystem")
    )
    const normalizedMigrationSource =
      !sourceSystemProvided
        ? undefined
        : onboardingConfig?.sourceSystem === null
          ? null
          : String(onboardingConfig?.sourceSystem).toUpperCase()

    if (
      normalizedMigrationSource !== undefined &&
      normalizedMigrationSource !== null &&
      !ALLOWED_MIGRATION_SOURCES.includes(normalizedMigrationSource as StudioMigrationSource)
    ) {
      return NextResponse.json({ error: "Invalid migration source" }, { status: 400 })
    }

    const nextFeatureVisibilityConfig = sanitizeStudioFeatureVisibilityInput(featureVisibilityConfig)
    const usableMultiStripeAccountCount =
      multiStripeAccountsAllowed === true
        ? await db.studioStripeAccount.count({
            where: {
              studioId,
              status: { not: "DISABLED" },
              disabledAt: null,
            },
          })
        : 0

    const studio = await db.studio.update({
      where: { id: studioId },
      data: {
        ...(name && { name }),
        ...(subdomain && { subdomain }),
        ...(primaryColor && { primaryColor }),
        ...(multiStripeAccountsAllowed !== undefined
          ? {
              multiStripeAccountsAllowed,
              multiStripeAccountsEnabled: multiStripeAccountsAllowed && usableMultiStripeAccountCount > 0,
            }
          : {}),
        ...(locationScopedCreditsEnabled !== undefined ? { locationScopedCreditsEnabled } : {}),
        ...(onboardingConfig
          ? {
              onboardingConfig: {
                upsert: {
                  create: {
                    sourceSystem:
                      (normalizedMigrationSource as StudioMigrationSource | null | undefined) ?? null,
                    sourceLabel: normalizeOptionalString(onboardingConfig.sourceLabel) ?? null,
                    exportReceived: normalizeOptionalBoolean(onboardingConfig.exportReceived) ?? false,
                    importValidated: normalizeOptionalBoolean(onboardingConfig.importValidated) ?? false,
                    historicalDataImported:
                      normalizeOptionalBoolean(onboardingConfig.historicalDataImported) ?? false,
                    cutoverScheduled: normalizeOptionalBoolean(onboardingConfig.cutoverScheduled) ?? false,
                    notes: normalizeOptionalString(onboardingConfig.notes) ?? null,
                  },
                  update: {
                    ...(normalizedMigrationSource !== undefined
                      ? { sourceSystem: normalizedMigrationSource as StudioMigrationSource | null }
                      : {}),
                    ...(normalizeOptionalString(onboardingConfig.sourceLabel) !== undefined
                      ? { sourceLabel: normalizeOptionalString(onboardingConfig.sourceLabel) }
                      : {}),
                    ...(onboardingConfig.exportReceived !== undefined
                      ? { exportReceived: Boolean(onboardingConfig.exportReceived) }
                      : {}),
                    ...(onboardingConfig.importValidated !== undefined
                      ? { importValidated: Boolean(onboardingConfig.importValidated) }
                      : {}),
                    ...(onboardingConfig.historicalDataImported !== undefined
                      ? { historicalDataImported: Boolean(onboardingConfig.historicalDataImported) }
                      : {}),
                    ...(onboardingConfig.cutoverScheduled !== undefined
                      ? { cutoverScheduled: Boolean(onboardingConfig.cutoverScheduled) }
                      : {}),
                    ...(normalizeOptionalString(onboardingConfig.notes) !== undefined
                      ? { notes: normalizeOptionalString(onboardingConfig.notes) }
                      : {}),
                  },
                },
              },
            }
          : {}),
      },
      include: {
        owner: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
          },
        },
        locations: true,
        teachers: {
          include: {
            user: {
              select: {
                firstName: true,
                lastName: true,
                email: true,
              },
            },
          },
        },
        _count: {
          select: {
            clients: true,
            classSessions: true,
            bookings: true,
          },
        },
        onboardingConfig: true,
        appConfig: {
          select: {
            featureVisibilityConfig: true,
          },
        },
      },
    })

    if (nextFeatureVisibilityConfig !== undefined) {
      await db.studioAppConfig.upsert({
        where: { studioId },
        create: {
          studioId,
          featureVisibilityConfig: nextFeatureVisibilityConfig,
        },
        update: {
          featureVisibilityConfig: nextFeatureVisibilityConfig,
        },
      })

      const refreshedStudio = await db.studio.findUnique({
        where: { id: studioId },
        include: {
          owner: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              email: true,
            },
          },
          locations: true,
          teachers: {
            include: {
              user: {
                select: {
                  firstName: true,
                  lastName: true,
                  email: true,
                },
              },
            },
          },
          _count: {
            select: {
              clients: true,
              classSessions: true,
              bookings: true,
            },
          },
          onboardingConfig: true,
          appConfig: {
            select: {
              featureVisibilityConfig: true,
            },
          },
        },
      })

      return NextResponse.json(refreshedStudio)
    }

    return NextResponse.json(studio)
  } catch (error) {
    console.error("Error updating studio:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}

// DELETE - Delete a studio
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ studioId: string }> }
) {
  try {
    const session = await getSession()
    
    if (!session?.user || session.user.role !== "HQ_ADMIN") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const { studioId } = await params

    // Get the studio first to find the owner
    const studio = await db.studio.findUnique({
      where: { id: studioId },
      select: { ownerId: true }
    })

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    // Delete the studio (cascades to related data)
    await db.studio.delete({
      where: { id: studioId },
    })

    // Also delete the owner user so the email can be reused
    await db.user.delete({
      where: { id: studio.ownerId }
    })

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("Error deleting studio:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
