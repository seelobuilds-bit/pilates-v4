import { NextRequest, NextResponse } from "next/server"
import { StudioCountry } from "@prisma/client"
import { db } from "@/lib/db"
import { requireOwnerStudioAccess } from "@/lib/owner-auth"
import { ensureCountryPolicy, getEffectiveTimeOffPolicy } from "@/modules/employees/time-off/policy"
import { buildStudioBrandingFoundation } from "@/lib/studio-branding-foundation"
import { isEmbedFontKey } from "@/lib/embed-fonts"
import { isDemoStudioId } from "@/lib/demo-studio"
import { revalidatePath } from "next/cache"
import { sanitizeStudioBookingFlowConfigInput } from "@/lib/booking-flow-config"
import {
  BOOKING_FLOW_CHANGED_MESSAGE,
  bookingFlowConfigChangedSince,
  bookingFlowConfigVersion,
} from "@/lib/booking-flow-config-version"
import {
  DEFAULT_STUDIO_FEATURE_VISIBILITY,
  preserveHqOnlyFeatureVisibility,
  resolveStudioFeatureVisibilityConfig,
  sanitizeStudioFeatureVisibilityInput,
} from "@/lib/studio-feature-visibility"
import { normalizeTimeZone } from "@/lib/timezone"
import { sanitizeGiftCreditConfig } from "@/lib/gift-credit-config"
import { MAX_EVENT_CANCELLATION_HOURS } from "@/lib/cancellation-policy"
import { getStudioFeatureValue, saveStudioFeatureSettings } from "@/lib/studio-features/store"
import { WAITLIST_PLACE_PUSH_FEATURE } from "@/lib/waitlist-place-push-logic"
import { INSTRUCTORS_SEE_WHOLE_SCHEDULE_FEATURE, SCHEDULE_BOOKED_NAMES_FEATURE } from "@/lib/studio-features/areas/timetable"

const ALLOWED_CURRENCIES = ["usd", "eur", "gbp", "cad", "aud", "nzd"]
const ALLOWED_COUNTRIES = Object.values(StudioCountry)

function hasOwn<T extends object>(obj: T, key: keyof T) {
  return Object.prototype.hasOwnProperty.call(obj, key)
}

function parseOptionalNumber(value: unknown, fieldName: string): number | null | undefined {
  if (value === undefined) return undefined
  if (value === null) return null

  const parsed = Number(value)
  if (!Number.isFinite(parsed)) {
    throw new Error(`Invalid number for ${fieldName}`)
  }

  return parsed
}

function normalizeOptionalString(value: unknown): string | null | undefined {
  if (value === undefined) return undefined
  if (value === null) return null
  const normalized = String(value).trim()
  return normalized ? normalized : null
}

// GET - Fetch studio settings
export async function GET() {
  const auth = await requireOwnerStudioAccess()

  if ("error" in auth) {
    return auth.error
  }

  try {
    const [studio, isDemoStudio] = await Promise.all([
      db.studio.findUnique({
        where: { id: auth.studioId },
        select: {
          id: true,
          name: true,
          subdomain: true,
          primaryColor: true,
          logoUrl: true,
          logoScale: true,
          stripeCurrency: true,
          locationScopedCreditsEnabled: true,
          requiresClassSwapApproval: true,
          invoicesEnabled: true,
          employeesEnabled: true,
          timeOffEnabled: true,
          teacherInboxEnabled: true,
          teacherReportsEnabled: true,
          nonRefundableCancellationHours: true,
          country: true,
          timezone: true,
          owner: {
            select: {
              firstName: true,
              lastName: true,
              email: true,
            },
          },
          timeOffPolicyOverride: {
            select: {
              annualLeaveWeeksOverride: true,
              paidSickDaysOverride: true,
              workingDaysPerWeekOverride: true,
              metadata: true,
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
              waitlistEmailEnabled: true,
              waitlistSmsEnabled: true,
              waitlistChatEnabled: true,
              reviewAutoPublishMinRating: true,
              teacherClassFlowContributionEnabled: true,
              bookingFlowConfig: true,
              giftCreditConfig: true,
              featureVisibilityConfig: true,
            },
          },
        },
      }),
      isDemoStudioId(auth.studioId),
    ])

    if (!studio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const [policy, eventCancellationHours, waitlistAppNotifications, showBookedNamesOnSchedule, instructorsSeeWholeSchedule] = await Promise.all([
      getEffectiveTimeOffPolicy(auth.studioId),
      getStudioFeatureValue(auth.studioId, "booking.eventCancellationHours"),
      getStudioFeatureValue(auth.studioId, WAITLIST_PLACE_PUSH_FEATURE),
      getStudioFeatureValue(auth.studioId, SCHEDULE_BOOKED_NAMES_FEATURE),
      getStudioFeatureValue(auth.studioId, INSTRUCTORS_SEE_WHOLE_SCHEDULE_FEATURE),
    ])
    const foundation = buildStudioBrandingFoundation({
      id: studio.id,
      name: studio.name,
      subdomain: studio.subdomain,
      primaryColor: studio.primaryColor,
      logoUrl: studio.logoUrl,
      logoScale: studio.logoScale,
      stripeCurrency: studio.stripeCurrency,
      typographyConfig: studio.typographyConfig,
      brandingConfig: studio.brandingConfig,
      appConfig: studio.appConfig,
    })

    return NextResponse.json({
      ...studio,
      eventCancellationHours,
      waitlistAppNotifications,
      showBookedNamesOnSchedule,
      instructorsSeeWholeSchedule,
      employeesEnabled: isDemoStudio ? false : studio.employeesEnabled,
      brandingFoundation: foundation,
      bookingFlowConfigVersion: bookingFlowConfigVersion(studio.appConfig?.bookingFlowConfig),
      timeOffPolicy: {
        annualLeaveWeeks: policy.annualLeaveWeeks,
        paidSickDaysPerYear: policy.paidSickDaysPerYear,
        workingDaysPerWeek: policy.workingDaysPerWeek,
        metadata: policy.metadata,
        overrides: {
          annualLeaveWeeksOverride: studio.timeOffPolicyOverride?.annualLeaveWeeksOverride ?? null,
          paidSickDaysOverride: studio.timeOffPolicyOverride?.paidSickDaysOverride ?? null,
          workingDaysPerWeekOverride: studio.timeOffPolicyOverride?.workingDaysPerWeekOverride ?? null,
          metadata: studio.timeOffPolicyOverride?.metadata ?? null,
        },
      },
    }, {
      headers: {
        "Cache-Control": "no-store, max-age=0",
      },
    })
  } catch (error) {
    console.error("Failed to fetch studio settings:", error)
    return NextResponse.json({ error: "Failed to fetch studio settings" }, { status: 500 })
  }
}

// PATCH - Update studio settings
export async function PATCH(request: NextRequest) {
  const auth = await requireOwnerStudioAccess()

  if ("error" in auth) {
    return auth.error
  }

  try {
    const body = await request.json()
    const {
      name,
      primaryColor,
      logoUrl,
      logoScale,
      currency,
      requiresClassSwapApproval,
      invoicesEnabled,
      employeesEnabled,
      timeOffEnabled,
      teacherInboxEnabled,
      teacherReportsEnabled,
      nonRefundableCancellationHours,
      eventCancellationHours,
      waitlistAppNotifications,
      showBookedNamesOnSchedule,
      instructorsSeeWholeSchedule,
      country,
      timezone,
      timeOffPolicy,
      typography,
      appConfig,
    } = body

    const normalizedCurrency = currency ? String(currency).toLowerCase() : undefined
    if (normalizedCurrency && !ALLOWED_CURRENCIES.includes(normalizedCurrency)) {
      return NextResponse.json({ error: "Invalid currency code" }, { status: 400 })
    }

    const normalizedCountry =
      country === undefined || country === null ? undefined : String(country).toUpperCase()
    if (normalizedCountry && !ALLOWED_COUNTRIES.includes(normalizedCountry as StudioCountry)) {
      return NextResponse.json({ error: "Invalid country" }, { status: 400 })
    }
    const normalizedTimeZone =
      timezone === undefined ? undefined : normalizeTimeZone(typeof timezone === "string" ? timezone : null)
    if (timezone !== undefined && !normalizedTimeZone) {
      return NextResponse.json({ error: "Invalid timezone" }, { status: 400 })
    }

    const [currentStudio, isDemoStudio] = await Promise.all([
      db.studio.findUnique({
        where: { id: auth.studioId },
        select: {
          id: true,
          country: true,
          appConfig: { select: { bookingFlowConfig: true, giftCreditConfig: true, featureVisibilityConfig: true } },
        },
      }),
      isDemoStudioId(auth.studioId),
    ])

    if (!currentStudio) {
      return NextResponse.json({ error: "Studio not found" }, { status: 404 })
    }

    const targetCountry = (normalizedCountry as StudioCountry | undefined) ?? currentStudio.country

    let annualLeaveWeeksRaw: number | null | undefined
    let paidSickDaysRaw: number | null | undefined
    let workingDaysRaw: number | null | undefined

    try {
      annualLeaveWeeksRaw =
        timeOffPolicy && hasOwn(timeOffPolicy, "annualLeaveWeeks")
          ? parseOptionalNumber(timeOffPolicy.annualLeaveWeeks, "annualLeaveWeeks")
          : undefined
      paidSickDaysRaw =
        timeOffPolicy && hasOwn(timeOffPolicy, "paidSickDaysPerYear")
          ? parseOptionalNumber(timeOffPolicy.paidSickDaysPerYear, "paidSickDaysPerYear")
          : undefined
      workingDaysRaw =
        timeOffPolicy && hasOwn(timeOffPolicy, "workingDaysPerWeek")
          ? parseOptionalNumber(timeOffPolicy.workingDaysPerWeek, "workingDaysPerWeek")
          : undefined
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : "Invalid policy payload"
      return NextResponse.json({ error: errorMessage }, { status: 400 })
    }

    const annualLeaveWeeks =
      typeof annualLeaveWeeksRaw === "number" ? Number(annualLeaveWeeksRaw.toFixed(2)) : annualLeaveWeeksRaw
    const paidSickDays =
      typeof paidSickDaysRaw === "number" ? Math.round(paidSickDaysRaw) : paidSickDaysRaw
    const workingDaysPerWeek =
      typeof workingDaysRaw === "number" ? Math.round(workingDaysRaw) : workingDaysRaw

    if (typeof annualLeaveWeeks === "number" && (annualLeaveWeeks <= 0 || annualLeaveWeeks > 12)) {
      return NextResponse.json({ error: "Annual leave weeks must be between 0 and 12" }, { status: 400 })
    }
    if (typeof paidSickDays === "number" && (paidSickDays < 0 || paidSickDays > 365)) {
      return NextResponse.json({ error: "Paid sick days must be between 0 and 365" }, { status: 400 })
    }
    if (typeof workingDaysPerWeek === "number" && (workingDaysPerWeek < 1 || workingDaysPerWeek > 7)) {
      return NextResponse.json({ error: "Working days/week must be between 1 and 7" }, { status: 400 })
    }

    const normalizedLogoScale =
      logoScale === undefined || logoScale === null ? undefined : Math.round(Number(logoScale))
    if (
      normalizedLogoScale !== undefined &&
      (!Number.isFinite(normalizedLogoScale) || normalizedLogoScale < 50 || normalizedLogoScale > 200)
    ) {
      return NextResponse.json({ error: "Logo size must be between 50 and 200" }, { status: 400 })
    }

    const normalizedNonRefundableCancellationHours =
      nonRefundableCancellationHours === undefined || nonRefundableCancellationHours === null
        ? undefined
        : Math.round(Number(nonRefundableCancellationHours))

    if (
      normalizedNonRefundableCancellationHours !== undefined &&
      (!Number.isFinite(normalizedNonRefundableCancellationHours) ||
        normalizedNonRefundableCancellationHours < 1 ||
        normalizedNonRefundableCancellationHours > 72)
    ) {
      return NextResponse.json(
        { error: "Non-refundable cancellation window must be between 1 and 72 hours" },
        { status: 400 }
      )
    }

    // Stored with the studio's Features & rules (no database change); CURRENT can set it there too.
    const normalizedEventCancellationHours =
      eventCancellationHours === undefined || eventCancellationHours === null
        ? undefined
        : Math.round(Number(eventCancellationHours))

    if (
      normalizedEventCancellationHours !== undefined &&
      (!Number.isFinite(normalizedEventCancellationHours) ||
        normalizedEventCancellationHours < 0 ||
        normalizedEventCancellationHours > MAX_EVENT_CANCELLATION_HOURS)
    ) {
      return NextResponse.json(
        { error: `Event cancellation window must be between 0 and ${MAX_EVENT_CANCELLATION_HOURS} hours` },
        { status: 400 }
      )
    }

    const nextDisplayFontKey =
      typography?.displayFontKey === undefined ? undefined : String(typography.displayFontKey || "").trim().toLowerCase()
    const nextBodyFontKey =
      typography?.bodyFontKey === undefined ? undefined : String(typography.bodyFontKey || "").trim().toLowerCase()

    if (nextDisplayFontKey !== undefined && !isEmbedFontKey(nextDisplayFontKey)) {
      return NextResponse.json({ error: "Invalid display font key" }, { status: 400 })
    }

    if (nextBodyFontKey !== undefined && !isEmbedFontKey(nextBodyFontKey)) {
      return NextResponse.json({ error: "Invalid body font key" }, { status: 400 })
    }

    const nextAppDisplayName = normalizeOptionalString(appConfig?.appDisplayName)
    const nextSupportEmail = normalizeOptionalString(appConfig?.supportEmail)
    const nextSupportUrl = normalizeOptionalString(appConfig?.supportUrl)
    const nextPrivacyPolicyUrl = normalizeOptionalString(appConfig?.privacyPolicyUrl)
    const nextTermsUrl = normalizeOptionalString(appConfig?.termsUrl)
    const nextAppStoreSubtitle = normalizeOptionalString(appConfig?.appStoreSubtitle)
    const nextExpoProjectId = normalizeOptionalString(appConfig?.expoProjectId)
    const nextIconUrl = normalizeOptionalString(appConfig?.iconUrl)
    const nextSplashImageUrl = normalizeOptionalString(appConfig?.splashImageUrl)
    const nextSplashBackgroundColor = normalizeOptionalString(appConfig?.splashBackgroundColor)
    const nextWaitlistEmailEnabled =
      appConfig?.waitlistEmailEnabled === undefined ? undefined : Boolean(appConfig.waitlistEmailEnabled)
    const nextWaitlistSmsEnabled =
      appConfig?.waitlistSmsEnabled === undefined ? undefined : Boolean(appConfig.waitlistSmsEnabled)
    const nextWaitlistChatEnabled =
      appConfig?.waitlistChatEnabled === undefined ? undefined : Boolean(appConfig.waitlistChatEnabled)
    const requestedReviewAutoPublishMinRating =
      appConfig?.reviewAutoPublishMinRating === undefined
        ? undefined
        : Math.round(Number(appConfig.reviewAutoPublishMinRating))
    const nextReviewAutoPublishMinRating =
      requestedReviewAutoPublishMinRating === undefined || !Number.isFinite(requestedReviewAutoPublishMinRating)
        ? undefined
        : Math.min(5, Math.max(1, requestedReviewAutoPublishMinRating))
    const nextTeacherClassFlowContributionEnabled =
      appConfig?.teacherClassFlowContributionEnabled === undefined
        ? undefined
        : Boolean(appConfig.teacherClassFlowContributionEnabled)
    const requestedFeatureVisibilityConfig =
      appConfig?.featureVisibilityConfig === undefined
        ? undefined
        : sanitizeStudioFeatureVisibilityInput(appConfig.featureVisibilityConfig)
    // Studio owners cannot change HQ-only visibility (for example the Task Tracker); CURRENT's stored decision is kept.
    const nextFeatureVisibilityConfig =
      requestedFeatureVisibilityConfig === undefined
        ? undefined
        : preserveHqOnlyFeatureVisibility(
            requestedFeatureVisibilityConfig,
            currentStudio.appConfig?.featureVisibilityConfig
          )
    // A page that loaded the booking flow settings sends back their fingerprint; if they were saved
    // from somewhere else since (Booking flow page or Marketing > Offers), don't overwrite that.
    if (
      appConfig?.bookingFlowConfig !== undefined &&
      bookingFlowConfigChangedSince(appConfig?.bookingFlowConfigVersion, currentStudio.appConfig?.bookingFlowConfig)
    ) {
      return NextResponse.json(
        { error: BOOKING_FLOW_CHANGED_MESSAGE, code: "BOOKING_FLOW_CHANGED" },
        { status: 409 }
      )
    }
    let nextBookingFlowConfig: ReturnType<typeof sanitizeStudioBookingFlowConfigInput> | undefined
    const nextGiftCreditConfig =
      appConfig?.giftCreditConfig === undefined
        ? undefined
        : sanitizeGiftCreditConfig(appConfig.giftCreditConfig)
    try {
      nextBookingFlowConfig =
        appConfig?.bookingFlowConfig === undefined
          ? undefined
          : sanitizeStudioBookingFlowConfigInput(appConfig.bookingFlowConfig, {
              existingValue: currentStudio.appConfig?.bookingFlowConfig,
            })
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Invalid booking flow configuration" },
        { status: 400 }
      )
    }

    const studio = await db.studio.update({
      where: { id: auth.studioId },
      data: {
        ...(name !== undefined && { name }),
        ...(primaryColor !== undefined && { primaryColor }),
        ...(logoUrl !== undefined && { logoUrl: logoUrl || null }),
        ...(normalizedLogoScale !== undefined && { logoScale: normalizedLogoScale }),
        ...(normalizedCurrency !== undefined && { stripeCurrency: normalizedCurrency }),
        ...(requiresClassSwapApproval !== undefined && {
          requiresClassSwapApproval: Boolean(requiresClassSwapApproval),
        }),
        ...(invoicesEnabled !== undefined && { invoicesEnabled: Boolean(invoicesEnabled) }),
        ...(employeesEnabled !== undefined && { employeesEnabled: Boolean(employeesEnabled) }),
        ...(timeOffEnabled !== undefined && { timeOffEnabled: Boolean(timeOffEnabled) }),
        ...(teacherInboxEnabled !== undefined && { teacherInboxEnabled: Boolean(teacherInboxEnabled) }),
        ...(teacherReportsEnabled !== undefined && { teacherReportsEnabled: Boolean(teacherReportsEnabled) }),
        ...(normalizedNonRefundableCancellationHours !== undefined && {
          nonRefundableCancellationHours: normalizedNonRefundableCancellationHours,
        }),
        ...(normalizedCountry !== undefined && { country: targetCountry }),
        ...(normalizedTimeZone !== undefined && { timezone: normalizedTimeZone }),
      },
      select: {
        id: true,
        name: true,
        subdomain: true,
        primaryColor: true,
        logoUrl: true,
        logoScale: true,
        stripeCurrency: true,
        requiresClassSwapApproval: true,
        invoicesEnabled: true,
        employeesEnabled: true,
        timeOffEnabled: true,
        teacherInboxEnabled: true,
        teacherReportsEnabled: true,
        nonRefundableCancellationHours: true,
        country: true,
        timezone: true,
        timeOffPolicyOverride: {
          select: {
            annualLeaveWeeksOverride: true,
            paidSickDaysOverride: true,
            workingDaysPerWeekOverride: true,
            metadata: true,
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
            waitlistEmailEnabled: true,
            waitlistSmsEnabled: true,
            waitlistChatEnabled: true,
            reviewAutoPublishMinRating: true,
            teacherClassFlowContributionEnabled: true,
            bookingFlowConfig: true,
            giftCreditConfig: true,
            featureVisibilityConfig: true,
          },
        },
      }
    })

    const shouldUpsertPolicyOverride =
      timeOffPolicy !== undefined || normalizedCountry !== undefined

    if (shouldUpsertPolicyOverride) {
      const policy = await ensureCountryPolicy(targetCountry)

      await db.studioTimeOffPolicyOverride.upsert({
        where: { studioId: auth.studioId },
        create: {
          studioId: auth.studioId,
          policyId: policy.id,
          annualLeaveWeeksOverride:
            annualLeaveWeeks === undefined ? null : annualLeaveWeeks,
          paidSickDaysOverride:
            paidSickDays === undefined ? null : paidSickDays,
          workingDaysPerWeekOverride:
            workingDaysPerWeek === undefined ? null : workingDaysPerWeek,
        },
        update: {
          policyId: policy.id,
          ...(annualLeaveWeeks !== undefined && { annualLeaveWeeksOverride: annualLeaveWeeks }),
          ...(paidSickDays !== undefined && { paidSickDaysOverride: paidSickDays }),
          ...(workingDaysPerWeek !== undefined && { workingDaysPerWeekOverride: workingDaysPerWeek }),
        },
      })
    }

    if (nextDisplayFontKey !== undefined || nextBodyFontKey !== undefined) {
      await db.studioTypographyConfig.upsert({
        where: { studioId: auth.studioId },
        create: {
          studioId: auth.studioId,
          ...(nextDisplayFontKey !== undefined && { displayFontKey: nextDisplayFontKey }),
          ...(nextBodyFontKey !== undefined && { bodyFontKey: nextBodyFontKey }),
        },
        update: {
          ...(nextDisplayFontKey !== undefined && { displayFontKey: nextDisplayFontKey }),
          ...(nextBodyFontKey !== undefined && { bodyFontKey: nextBodyFontKey }),
        },
      })
    }

    if (
      nextAppDisplayName !== undefined ||
      nextSupportEmail !== undefined ||
      nextSupportUrl !== undefined ||
      nextPrivacyPolicyUrl !== undefined ||
      nextTermsUrl !== undefined ||
      nextAppStoreSubtitle !== undefined ||
      nextExpoProjectId !== undefined ||
      nextIconUrl !== undefined ||
      nextSplashImageUrl !== undefined ||
      nextSplashBackgroundColor !== undefined ||
      nextWaitlistEmailEnabled !== undefined ||
      nextWaitlistSmsEnabled !== undefined ||
      nextWaitlistChatEnabled !== undefined ||
      nextReviewAutoPublishMinRating !== undefined ||
      nextTeacherClassFlowContributionEnabled !== undefined ||
      nextFeatureVisibilityConfig !== undefined ||
      nextBookingFlowConfig !== undefined ||
      nextGiftCreditConfig !== undefined
    ) {
      await db.studioAppConfig.upsert({
        where: { studioId: auth.studioId },
        create: {
          studioId: auth.studioId,
          ...(nextAppDisplayName !== undefined && { appDisplayName: nextAppDisplayName }),
          ...(nextSupportEmail !== undefined && { supportEmail: nextSupportEmail }),
          ...(nextSupportUrl !== undefined && { supportUrl: nextSupportUrl }),
          ...(nextPrivacyPolicyUrl !== undefined && { privacyPolicyUrl: nextPrivacyPolicyUrl }),
          ...(nextTermsUrl !== undefined && { termsUrl: nextTermsUrl }),
          ...(nextAppStoreSubtitle !== undefined && { appStoreSubtitle: nextAppStoreSubtitle }),
          ...(nextExpoProjectId !== undefined && { expoProjectId: nextExpoProjectId }),
          ...(nextIconUrl !== undefined && { iconUrl: nextIconUrl }),
          ...(nextSplashImageUrl !== undefined && { splashImageUrl: nextSplashImageUrl }),
          ...(nextSplashBackgroundColor !== undefined && { splashBackgroundColor: nextSplashBackgroundColor }),
          ...(nextWaitlistEmailEnabled !== undefined && { waitlistEmailEnabled: nextWaitlistEmailEnabled }),
          ...(nextWaitlistSmsEnabled !== undefined && { waitlistSmsEnabled: nextWaitlistSmsEnabled }),
          ...(nextWaitlistChatEnabled !== undefined && { waitlistChatEnabled: nextWaitlistChatEnabled }),
          ...(nextReviewAutoPublishMinRating !== undefined && {
            reviewAutoPublishMinRating: nextReviewAutoPublishMinRating,
          }),
          ...(nextTeacherClassFlowContributionEnabled !== undefined && {
            teacherClassFlowContributionEnabled: nextTeacherClassFlowContributionEnabled,
          }),
          ...(nextFeatureVisibilityConfig !== undefined && { featureVisibilityConfig: nextFeatureVisibilityConfig }),
          ...(nextBookingFlowConfig !== undefined && { bookingFlowConfig: nextBookingFlowConfig }),
          ...(nextGiftCreditConfig !== undefined && { giftCreditConfig: nextGiftCreditConfig }),
        },
        update: {
          ...(nextAppDisplayName !== undefined && { appDisplayName: nextAppDisplayName }),
          ...(nextSupportEmail !== undefined && { supportEmail: nextSupportEmail }),
          ...(nextSupportUrl !== undefined && { supportUrl: nextSupportUrl }),
          ...(nextPrivacyPolicyUrl !== undefined && { privacyPolicyUrl: nextPrivacyPolicyUrl }),
          ...(nextTermsUrl !== undefined && { termsUrl: nextTermsUrl }),
          ...(nextAppStoreSubtitle !== undefined && { appStoreSubtitle: nextAppStoreSubtitle }),
          ...(nextExpoProjectId !== undefined && { expoProjectId: nextExpoProjectId }),
          ...(nextIconUrl !== undefined && { iconUrl: nextIconUrl }),
          ...(nextSplashImageUrl !== undefined && { splashImageUrl: nextSplashImageUrl }),
          ...(nextSplashBackgroundColor !== undefined && { splashBackgroundColor: nextSplashBackgroundColor }),
          ...(nextWaitlistEmailEnabled !== undefined && { waitlistEmailEnabled: nextWaitlistEmailEnabled }),
          ...(nextWaitlistSmsEnabled !== undefined && { waitlistSmsEnabled: nextWaitlistSmsEnabled }),
          ...(nextWaitlistChatEnabled !== undefined && { waitlistChatEnabled: nextWaitlistChatEnabled }),
          ...(nextReviewAutoPublishMinRating !== undefined && {
            reviewAutoPublishMinRating: nextReviewAutoPublishMinRating,
          }),
          ...(nextTeacherClassFlowContributionEnabled !== undefined && {
            teacherClassFlowContributionEnabled: nextTeacherClassFlowContributionEnabled,
          }),
          ...(nextFeatureVisibilityConfig !== undefined && { featureVisibilityConfig: nextFeatureVisibilityConfig }),
          ...(nextBookingFlowConfig !== undefined && { bookingFlowConfig: nextBookingFlowConfig }),
          ...(nextGiftCreditConfig !== undefined && { giftCreditConfig: nextGiftCreditConfig }),
        },
      })
    }

    // Only a real change is saved, so Features & rules keeps showing who last changed it.
    const currentEventCancellationHours = await getStudioFeatureValue(auth.studioId, "booking.eventCancellationHours")
    if (
      normalizedEventCancellationHours !== undefined &&
      normalizedEventCancellationHours !== currentEventCancellationHours
    ) {
      await saveStudioFeatureSettings(
        auth.studioId,
        [{ key: "booking.eventCancellationHours", value: normalizedEventCancellationHours }],
        auth.userId
      )
    }

    // The phone notification for waiting lists: also kept with Features & rules, saved only when it changes.
    const nextWaitlistAppNotifications = typeof waitlistAppNotifications === "boolean" ? waitlistAppNotifications : undefined
    const currentWaitlistAppNotifications = await getStudioFeatureValue(auth.studioId, WAITLIST_PLACE_PUSH_FEATURE)
    if (nextWaitlistAppNotifications !== undefined && nextWaitlistAppNotifications !== currentWaitlistAppNotifications) {
      await saveStudioFeatureSettings(
        auth.studioId,
        [{ key: WAITLIST_PLACE_PUSH_FEATURE, value: nextWaitlistAppNotifications }],
        auth.userId
      )
    }

    // Who's booked on the schedule cards: also kept with Features & rules, saved only when it changes.
    const nextShowBookedNamesOnSchedule = typeof showBookedNamesOnSchedule === "boolean" ? showBookedNamesOnSchedule : undefined
    const currentShowBookedNamesOnSchedule = await getStudioFeatureValue(auth.studioId, SCHEDULE_BOOKED_NAMES_FEATURE)
    if (
      nextShowBookedNamesOnSchedule !== undefined &&
      nextShowBookedNamesOnSchedule !== currentShowBookedNamesOnSchedule
    ) {
      await saveStudioFeatureSettings(
        auth.studioId,
        [{ key: SCHEDULE_BOOKED_NAMES_FEATURE, value: nextShowBookedNamesOnSchedule }],
        auth.userId
      )
    }

    // Whether instructors can look at the whole studio's schedule: also kept with Features & rules, saved only when it changes.
    const nextInstructorsSeeWholeSchedule =
      typeof instructorsSeeWholeSchedule === "boolean" ? instructorsSeeWholeSchedule : undefined
    const currentInstructorsSeeWholeSchedule = await getStudioFeatureValue(auth.studioId, INSTRUCTORS_SEE_WHOLE_SCHEDULE_FEATURE)
    if (
      nextInstructorsSeeWholeSchedule !== undefined &&
      nextInstructorsSeeWholeSchedule !== currentInstructorsSeeWholeSchedule
    ) {
      await saveStudioFeatureSettings(
        auth.studioId,
        [{ key: INSTRUCTORS_SEE_WHOLE_SCHEDULE_FEATURE, value: nextInstructorsSeeWholeSchedule }],
        auth.userId
      )
    }

    const effectivePolicy = await getEffectiveTimeOffPolicy(auth.studioId)
    const mergedTypographyConfig = {
      displayFontKey: nextDisplayFontKey ?? studio.typographyConfig?.displayFontKey ?? null,
      bodyFontKey: nextBodyFontKey ?? studio.typographyConfig?.bodyFontKey ?? null,
      displayFontFamily: studio.typographyConfig?.displayFontFamily ?? null,
      bodyFontFamily: studio.typographyConfig?.bodyFontFamily ?? null,
      displayFontSourceUrl: studio.typographyConfig?.displayFontSourceUrl ?? null,
      bodyFontSourceUrl: studio.typographyConfig?.bodyFontSourceUrl ?? null,
    }
    const foundation = buildStudioBrandingFoundation({
      id: studio.id,
      name: studio.name,
      subdomain: studio.subdomain,
      primaryColor: studio.primaryColor,
      logoUrl: studio.logoUrl,
      logoScale: studio.logoScale,
      stripeCurrency: studio.stripeCurrency,
      typographyConfig: mergedTypographyConfig,
      brandingConfig: studio.brandingConfig,
      appConfig: {
        appDisplayName: nextAppDisplayName ?? studio.appConfig?.appDisplayName ?? null,
        supportEmail: nextSupportEmail ?? studio.appConfig?.supportEmail ?? null,
        supportUrl: nextSupportUrl ?? studio.appConfig?.supportUrl ?? null,
        privacyPolicyUrl: nextPrivacyPolicyUrl ?? studio.appConfig?.privacyPolicyUrl ?? null,
        termsUrl: nextTermsUrl ?? studio.appConfig?.termsUrl ?? null,
        appStoreSubtitle: nextAppStoreSubtitle ?? studio.appConfig?.appStoreSubtitle ?? null,
        iconUrl: nextIconUrl ?? studio.appConfig?.iconUrl ?? null,
        splashImageUrl: nextSplashImageUrl ?? studio.appConfig?.splashImageUrl ?? null,
        splashBackgroundColor: nextSplashBackgroundColor ?? studio.appConfig?.splashBackgroundColor ?? null,
        iosBundleIdentifier: studio.appConfig?.iosBundleIdentifier ?? null,
        androidPackageName: studio.appConfig?.androidPackageName ?? null,
        expoProjectId: nextExpoProjectId ?? studio.appConfig?.expoProjectId ?? null,
        waitlistEmailEnabled: nextWaitlistEmailEnabled ?? studio.appConfig?.waitlistEmailEnabled ?? true,
        waitlistSmsEnabled: nextWaitlistSmsEnabled ?? studio.appConfig?.waitlistSmsEnabled ?? false,
        waitlistChatEnabled: nextWaitlistChatEnabled ?? studio.appConfig?.waitlistChatEnabled ?? false,
        reviewAutoPublishMinRating:
          nextReviewAutoPublishMinRating ?? studio.appConfig?.reviewAutoPublishMinRating ?? 5,
        bookingFlowConfig: nextBookingFlowConfig ?? studio.appConfig?.bookingFlowConfig ?? null,
      },
    })

    const mergedAppConfig = {
      ...studio.appConfig,
      teacherClassFlowContributionEnabled:
        nextTeacherClassFlowContributionEnabled ?? studio.appConfig?.teacherClassFlowContributionEnabled ?? false,
      featureVisibilityConfig:
        nextFeatureVisibilityConfig ??
        resolveStudioFeatureVisibilityConfig(studio.appConfig?.featureVisibilityConfig ?? DEFAULT_STUDIO_FEATURE_VISIBILITY),
      bookingFlowConfig: nextBookingFlowConfig ?? studio.appConfig?.bookingFlowConfig ?? null,
      giftCreditConfig: nextGiftCreditConfig ?? studio.appConfig?.giftCreditConfig ?? null,
    }

    revalidatePath("/studio")
    revalidatePath("/teacher")
    revalidatePath("/studio/settings")
    revalidatePath("/studio/booking-flow")
    revalidatePath("/studio/gifts")
    revalidatePath("/teacher/clients")

    return NextResponse.json({
      ...studio,
      eventCancellationHours: normalizedEventCancellationHours ?? currentEventCancellationHours,
      waitlistAppNotifications: nextWaitlistAppNotifications ?? currentWaitlistAppNotifications,
      showBookedNamesOnSchedule: nextShowBookedNamesOnSchedule ?? currentShowBookedNamesOnSchedule,
      instructorsSeeWholeSchedule: nextInstructorsSeeWholeSchedule ?? currentInstructorsSeeWholeSchedule,
      appConfig: mergedAppConfig,
      employeesEnabled: isDemoStudio ? false : studio.employeesEnabled,
      brandingFoundation: foundation,
      // As stored: JSON drops undefined values, so fingerprint the JSON form.
      bookingFlowConfigVersion: bookingFlowConfigVersion(JSON.parse(JSON.stringify(mergedAppConfig.bookingFlowConfig ?? null))),
      timeOffPolicy: {
        annualLeaveWeeks: effectivePolicy.annualLeaveWeeks,
        paidSickDaysPerYear: effectivePolicy.paidSickDaysPerYear,
        workingDaysPerWeek: effectivePolicy.workingDaysPerWeek,
        metadata: effectivePolicy.metadata,
      },
    }, {
      headers: {
        "Cache-Control": "no-store, max-age=0",
      },
    })
  } catch (error) {
    console.error("Failed to update studio settings:", error)
    const errorMessage = error instanceof Error ? error.message : "Failed to update studio settings"
    return NextResponse.json({ error: errorMessage }, { status: 500 })
  }
}
