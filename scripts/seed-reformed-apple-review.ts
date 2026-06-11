import { PrismaClient, Role, BookingStatus } from "@prisma/client"
import bcrypt from "bcryptjs"

const db = new PrismaClient()

const studioSubdomain = (process.env.APP_STORE_REVIEW_STUDIO_SUBDOMAIN || "reformed-review").trim().toLowerCase()
const studioName = process.env.APP_STORE_REVIEW_STUDIO_NAME?.trim() || "Reformed Pilates"
const appDisplayName = process.env.APP_STORE_REVIEW_APP_DISPLAY_NAME?.trim() || "Reformed Pilates"
const password = process.env.APP_STORE_REVIEW_PASSWORD || "ReformedReview2026!"
const ownerEmail = (process.env.APP_STORE_REVIEW_OWNER_EMAIL || "apple-review-owner+reformed@thecurrent.app").trim().toLowerCase()
const teacherEmail = (process.env.APP_STORE_REVIEW_TEACHER_EMAIL || "apple-review-teacher+reformed@thecurrent.app").trim().toLowerCase()
const clientEmail = (process.env.APP_STORE_REVIEW_CLIENT_EMAIL || "apple-review-client+reformed@thecurrent.app").trim().toLowerCase()

function addDays(value: Date, days: number) {
  const next = new Date(value)
  next.setDate(next.getDate() + days)
  return next
}

function atHour(value: Date, hour: number, minute = 0) {
  const next = new Date(value)
  next.setHours(hour, minute, 0, 0)
  return next
}

async function main() {
  const passwordHash = await bcrypt.hash(password, 10)

  const owner = await db.user.upsert({
    where: { email: ownerEmail },
    update: {
      password: passwordHash,
      firstName: "Apple",
      lastName: "Reviewer",
      role: Role.OWNER,
    },
    create: {
      email: ownerEmail,
      password: passwordHash,
      firstName: "Apple",
      lastName: "Reviewer",
      role: Role.OWNER,
    },
  })

  const studio = await db.studio.upsert({
    where: { subdomain: studioSubdomain },
    update: {
      name: studioName,
      primaryColor: "#111111",
      ownerId: owner.id,
      stripeAccountId: "acct_review_reformed_donegal",
      stripeCurrency: "eur",
      country: "IE",
      timezone: "Europe/Dublin",
      locationScopedCreditsEnabled: true,
      multiStripeAccountsAllowed: true,
      multiStripeAccountsEnabled: true,
      stripeOnboardingComplete: true,
      stripeChargesEnabled: true,
      stripePayoutsEnabled: true,
      stripeDetailsSubmitted: true,
    },
    create: {
      name: studioName,
      subdomain: studioSubdomain,
      primaryColor: "#111111",
      ownerId: owner.id,
      stripeAccountId: "acct_review_reformed_donegal",
      stripeCurrency: "eur",
      country: "IE",
      timezone: "Europe/Dublin",
      locationScopedCreditsEnabled: true,
      multiStripeAccountsAllowed: true,
      multiStripeAccountsEnabled: true,
      stripeOnboardingComplete: true,
      stripeChargesEnabled: true,
      stripePayoutsEnabled: true,
      stripeDetailsSubmitted: true,
    },
  })

  await db.studioAppConfig.upsert({
    where: { studioId: studio.id },
    update: {
      appDisplayName,
      appStoreSubtitle: "Book and manage classes",
      supportEmail: process.env.APP_STORE_REVIEW_SUPPORT_EMAIL || "support@thecurrent.app",
      supportUrl: process.env.APP_STORE_REVIEW_SUPPORT_URL || "https://reformed-topaz.vercel.app/app-support",
      privacyPolicyUrl: process.env.APP_STORE_REVIEW_PRIVACY_POLICY_URL || "https://reformed-topaz.vercel.app/app-privacy",
      termsUrl: process.env.APP_STORE_REVIEW_TERMS_URL || "https://reformed-topaz.vercel.app/app-terms",
      iosBundleIdentifier: process.env.APP_STORE_REVIEW_IOS_BUNDLE_IDENTIFIER || "com.reformedpilates.app",
      androidPackageName: process.env.APP_STORE_REVIEW_ANDROID_PACKAGE_NAME || "com.reformedpilates.app",
      expoProjectId: process.env.APP_STORE_REVIEW_EXPO_PROJECT_ID || "039490c7-07d7-4df8-89d5-b3afe03d2d50",
      waitlistEmailEnabled: false,
      waitlistSmsEnabled: false,
      waitlistChatEnabled: true,
    },
    create: {
      studioId: studio.id,
      appDisplayName,
      appStoreSubtitle: "Book and manage classes",
      supportEmail: process.env.APP_STORE_REVIEW_SUPPORT_EMAIL || "support@thecurrent.app",
      supportUrl: process.env.APP_STORE_REVIEW_SUPPORT_URL || "https://reformed-topaz.vercel.app/app-support",
      privacyPolicyUrl: process.env.APP_STORE_REVIEW_PRIVACY_POLICY_URL || "https://reformed-topaz.vercel.app/app-privacy",
      termsUrl: process.env.APP_STORE_REVIEW_TERMS_URL || "https://reformed-topaz.vercel.app/app-terms",
      iosBundleIdentifier: process.env.APP_STORE_REVIEW_IOS_BUNDLE_IDENTIFIER || "com.reformedpilates.app",
      androidPackageName: process.env.APP_STORE_REVIEW_ANDROID_PACKAGE_NAME || "com.reformedpilates.app",
      expoProjectId: process.env.APP_STORE_REVIEW_EXPO_PROJECT_ID || "039490c7-07d7-4df8-89d5-b3afe03d2d50",
      waitlistEmailEnabled: false,
      waitlistSmsEnabled: false,
      waitlistChatEnabled: true,
    },
  })

  await db.studioBrandingConfig.upsert({
    where: { studioId: studio.id },
    update: {
      primaryColor: "#111111",
      primaryColorStrong: "#000000",
      accentSoft: "#f2f2f2",
      canvasColor: "#f9f9f9",
      surfaceColor: "#ffffff",
      subtleColor: "#ebebeb",
      textPrimary: "#0d0d0d",
      textMuted: "#706f6e",
      logoScale: 100,
    },
    create: {
      studioId: studio.id,
      primaryColor: "#111111",
      primaryColorStrong: "#000000",
      accentSoft: "#f2f2f2",
      canvasColor: "#f9f9f9",
      surfaceColor: "#ffffff",
      subtleColor: "#ebebeb",
      textPrimary: "#0d0d0d",
      textMuted: "#706f6e",
      logoScale: 100,
    },
  })

  await db.studioEmailConfig.upsert({
    where: { studioId: studio.id },
    update: {
      fromName: studioName,
      fromEmail: "review",
      replyToEmail: process.env.APP_STORE_REVIEW_SUPPORT_EMAIL || "support@thecurrent.app",
      useFallback: true,
      domainStatus: "pending",
    },
    create: {
      studioId: studio.id,
      fromName: studioName,
      fromEmail: "review",
      replyToEmail: process.env.APP_STORE_REVIEW_SUPPORT_EMAIL || "support@thecurrent.app",
      useFallback: true,
      domainStatus: "pending",
    },
  })

  const donegal = await db.location.upsert({
    where: { id: `${studioSubdomain}-donegal` },
    update: {
      name: "Donegal Town",
      address: "Review tenant address, Donegal Town",
      city: "Donegal Town",
      state: "County Donegal",
      zipCode: "F94 REVIEW",
      phone: "+353871137843",
      studioId: studio.id,
    },
    create: {
      id: `${studioSubdomain}-donegal`,
      name: "Donegal Town",
      address: "Review tenant address, Donegal Town",
      city: "Donegal Town",
      state: "County Donegal",
      zipCode: "F94 REVIEW",
      phone: "+353871137843",
      studioId: studio.id,
    },
  })

  const enniskillen = await db.location.upsert({
    where: { id: `${studioSubdomain}-enniskillen` },
    update: {
      name: "Enniskillen",
      address: "Review tenant address, Enniskillen",
      city: "Enniskillen",
      state: "County Fermanagh",
      zipCode: "BT74 REVIEW",
      phone: "+442800000000",
      studioId: studio.id,
    },
    create: {
      id: `${studioSubdomain}-enniskillen`,
      name: "Enniskillen",
      address: "Review tenant address, Enniskillen",
      city: "Enniskillen",
      state: "County Fermanagh",
      zipCode: "BT74 REVIEW",
      phone: "+442800000000",
      studioId: studio.id,
    },
  })

  const donegalStripeAccount = await db.studioStripeAccount.upsert({
    where: { stripeAccountId: "acct_review_reformed_donegal" },
    update: {
      studioId: studio.id,
      locationId: donegal.id,
      label: "Donegal Town Review Account",
      currency: "eur",
      country: "IE",
      businessName: "Reformed Pilates Review",
      isDefault: true,
      status: "ACTIVE",
      chargesEnabled: true,
      payoutsEnabled: true,
      detailsSubmitted: true,
      onboardingComplete: true,
      disabledAt: null,
    },
    create: {
      studioId: studio.id,
      locationId: donegal.id,
      label: "Donegal Town Review Account",
      stripeAccountId: "acct_review_reformed_donegal",
      currency: "eur",
      country: "IE",
      businessName: "Reformed Pilates Review",
      isDefault: true,
      status: "ACTIVE",
      chargesEnabled: true,
      payoutsEnabled: true,
      detailsSubmitted: true,
      onboardingComplete: true,
    },
  })

  const enniskillenStripeAccount = await db.studioStripeAccount.upsert({
    where: { stripeAccountId: "acct_review_reformed_enniskillen" },
    update: {
      studioId: studio.id,
      locationId: enniskillen.id,
      label: "Enniskillen Review Account",
      currency: "gbp",
      country: "GB",
      businessName: "Reformed Pilates Review",
      isDefault: false,
      status: "ACTIVE",
      chargesEnabled: true,
      payoutsEnabled: true,
      detailsSubmitted: true,
      onboardingComplete: true,
      disabledAt: null,
    },
    create: {
      studioId: studio.id,
      locationId: enniskillen.id,
      label: "Enniskillen Review Account",
      stripeAccountId: "acct_review_reformed_enniskillen",
      currency: "gbp",
      country: "GB",
      businessName: "Reformed Pilates Review",
      isDefault: false,
      status: "ACTIVE",
      chargesEnabled: true,
      payoutsEnabled: true,
      detailsSubmitted: true,
      onboardingComplete: true,
    },
  })

  const classType = await db.classType.upsert({
    where: { id: `${studioSubdomain}-reformer-beginner` },
    update: {
      name: "Reformer Beginner",
      description: "A fake-data review class for Apple App Review.",
      duration: 50,
      capacity: 10,
      price: 21,
      studioId: studio.id,
    },
    create: {
      id: `${studioSubdomain}-reformer-beginner`,
      name: "Reformer Beginner",
      description: "A fake-data review class for Apple App Review.",
      duration: 50,
      capacity: 10,
      price: 21,
      studioId: studio.id,
    },
  })

  const teacherUser = await db.user.upsert({
    where: { email: teacherEmail },
    update: {
      password: passwordHash,
      firstName: "Apple",
      lastName: "Teacher",
      role: Role.TEACHER,
    },
    create: {
      email: teacherEmail,
      password: passwordHash,
      firstName: "Apple",
      lastName: "Teacher",
      role: Role.TEACHER,
    },
  })

  const teacher = await db.teacher.upsert({
    where: { userId: teacherUser.id },
    update: {
      studioId: studio.id,
      bio: "Fake-data teacher account for Apple App Review.",
      specialties: ["Reformer Beginner", "Mobility"],
      isActive: true,
    },
    create: {
      userId: teacherUser.id,
      studioId: studio.id,
      bio: "Fake-data teacher account for Apple App Review.",
      specialties: ["Reformer Beginner", "Mobility"],
      isActive: true,
    },
  })

  await db.teacherPayRate.upsert({
    where: { teacherId: teacher.id },
    update: { type: "PER_CLASS", rate: 30, currency: "EUR" },
    create: { teacherId: teacher.id, type: "PER_CLASS", rate: 30, currency: "EUR" },
  })

  const client = await db.client.upsert({
    where: { email_studioId: { email: clientEmail, studioId: studio.id } },
    update: {
      password: passwordHash,
      firstName: "Apple",
      lastName: "Client",
      phone: "+353870000000",
      credits: 6,
      isActive: true,
      marketingEmailOptIn: false,
      marketingSmsOptIn: false,
      stripeCustomerId: "cus_review_reformed_client",
    },
    create: {
      email: clientEmail,
      password: passwordHash,
      firstName: "Apple",
      lastName: "Client",
      phone: "+353870000000",
      credits: 6,
      stripeCustomerId: "cus_review_reformed_client",
      studioId: studio.id,
      isActive: true,
      marketingEmailOptIn: false,
      marketingSmsOptIn: false,
    },
  })

  await db.clientStripeCustomer.upsert({
    where: {
      clientId_stripeConnectedAccountId: {
        clientId: client.id,
        stripeConnectedAccountId: donegalStripeAccount.stripeAccountId,
      },
    },
    update: {
      studioId: studio.id,
      stripeCustomerId: "cus_review_reformed_donegal",
    },
    create: {
      studioId: studio.id,
      clientId: client.id,
      stripeConnectedAccountId: donegalStripeAccount.stripeAccountId,
      stripeCustomerId: "cus_review_reformed_donegal",
    },
  })

  await db.clientStripeCustomer.upsert({
    where: {
      clientId_stripeConnectedAccountId: {
        clientId: client.id,
        stripeConnectedAccountId: enniskillenStripeAccount.stripeAccountId,
      },
    },
    update: {
      studioId: studio.id,
      stripeCustomerId: "cus_review_reformed_enniskillen",
    },
    create: {
      studioId: studio.id,
      clientId: client.id,
      stripeConnectedAccountId: enniskillenStripeAccount.stripeAccountId,
      stripeCustomerId: "cus_review_reformed_enniskillen",
    },
  })

  await db.clientBookingPlan.upsert({
    where: { id: `${studioSubdomain}-client-review-plan` },
    update: {
      studioId: studio.id,
      clientId: client.id,
      locationId: donegal.id,
      kind: "PACK",
      title: "Review 5 Class Pack",
      description: "Fake-data class pack for Apple App Review.",
      creditsPerRenewal: 5,
      pricePerCycle: 100,
      currency: "eur",
      autoRenew: false,
      status: "active",
    },
    create: {
      id: `${studioSubdomain}-client-review-plan`,
      studioId: studio.id,
      clientId: client.id,
      locationId: donegal.id,
      kind: "PACK",
      title: "Review 5 Class Pack",
      description: "Fake-data class pack for Apple App Review.",
      creditsPerRenewal: 5,
      pricePerCycle: 100,
      currency: "eur",
      autoRenew: false,
      status: "active",
    },
  })

  await db.clientBookingPlan.upsert({
    where: { id: `${studioSubdomain}-client-review-plan-enniskillen` },
    update: {
      studioId: studio.id,
      clientId: client.id,
      locationId: enniskillen.id,
      kind: "PACK",
      title: "Review NI 5 Class Pack",
      description: "Fake-data class pack for Apple App Review.",
      creditsPerRenewal: 5,
      pricePerCycle: 80,
      currency: "gbp",
      autoRenew: false,
      status: "active",
    },
    create: {
      id: `${studioSubdomain}-client-review-plan-enniskillen`,
      studioId: studio.id,
      clientId: client.id,
      locationId: enniskillen.id,
      kind: "PACK",
      title: "Review NI 5 Class Pack",
      description: "Fake-data class pack for Apple App Review.",
      creditsPerRenewal: 5,
      pricePerCycle: 80,
      currency: "gbp",
      autoRenew: false,
      status: "active",
    },
  })

  await db.clientLocationCreditBalance.upsert({
    where: {
      clientId_locationId: {
        clientId: client.id,
        locationId: donegal.id,
      },
    },
    update: { credits: 6 },
    create: {
      studioId: studio.id,
      clientId: client.id,
      locationId: donegal.id,
      credits: 6,
    },
  })

  await db.clientLocationCreditBalance.upsert({
    where: {
      clientId_locationId: {
        clientId: client.id,
        locationId: enniskillen.id,
      },
    },
    update: { credits: 6 },
    create: {
      studioId: studio.id,
      clientId: client.id,
      locationId: enniskillen.id,
      credits: 6,
    },
  })

  const reviewLocations = [donegal, enniskillen]
  const reviewBookings: { id: string; locationId: string }[] = []
  const todayStart = atHour(new Date(), 23, 55)
  const todaySession = await db.classSession.upsert({
    where: { id: `${studioSubdomain}-session-today` },
    update: {
      studioId: studio.id,
      classTypeId: classType.id,
      teacherId: teacher.id,
      locationId: donegal.id,
      startTime: todayStart,
      endTime: new Date(todayStart.getTime() + 50 * 60 * 1000),
      capacity: 10,
      timezone: "Europe/Dublin",
      notes: "Fake-data Apple Review class for today's schedule.",
    },
    create: {
      id: `${studioSubdomain}-session-today`,
      studioId: studio.id,
      classTypeId: classType.id,
      teacherId: teacher.id,
      locationId: donegal.id,
      startTime: todayStart,
      endTime: new Date(todayStart.getTime() + 50 * 60 * 1000),
      capacity: 10,
      timezone: "Europe/Dublin",
      notes: "Fake-data Apple Review class for today's schedule.",
    },
  })

  const todayBooking = await db.booking.upsert({
    where: { id: `${studioSubdomain}-booking-today` },
    update: {
      studioId: studio.id,
      clientId: client.id,
      classSessionId: todaySession.id,
      status: BookingStatus.CONFIRMED,
      paidAmount: null,
      notes: "Fake-data Apple Review booking. No live charge.",
    },
    create: {
      id: `${studioSubdomain}-booking-today`,
      studioId: studio.id,
      clientId: client.id,
      classSessionId: todaySession.id,
      status: BookingStatus.CONFIRMED,
      paidAmount: null,
      notes: "Fake-data Apple Review booking. No live charge.",
    },
  })
  reviewBookings.push({ id: todayBooking.id, locationId: donegal.id })

  for (let index = 0; index < reviewLocations.length; index += 1) {
    const location = reviewLocations[index]
    const start = atHour(addDays(new Date(), index + 1), index === 0 ? 10 : 18, index === 0 ? 0 : 30)
    const session = await db.classSession.upsert({
      where: { id: `${studioSubdomain}-session-${index + 1}` },
      update: {
        studioId: studio.id,
        classTypeId: classType.id,
        teacherId: teacher.id,
        locationId: location.id,
        startTime: start,
        endTime: new Date(start.getTime() + 50 * 60 * 1000),
        capacity: 10,
        timezone: "Europe/Dublin",
        notes: "Fake-data Apple Review class.",
      },
      create: {
        id: `${studioSubdomain}-session-${index + 1}`,
        studioId: studio.id,
        classTypeId: classType.id,
        teacherId: teacher.id,
        locationId: location.id,
        startTime: start,
        endTime: new Date(start.getTime() + 50 * 60 * 1000),
        capacity: 10,
        timezone: "Europe/Dublin",
        notes: "Fake-data Apple Review class.",
      },
    })

    const booking = await db.booking.upsert({
      where: { id: `${studioSubdomain}-booking-${index + 1}` },
      update: {
        studioId: studio.id,
        clientId: client.id,
        classSessionId: session.id,
        status: BookingStatus.CONFIRMED,
        paidAmount: null,
        notes: "Fake-data Apple Review booking. No live charge.",
      },
      create: {
        id: `${studioSubdomain}-booking-${index + 1}`,
        studioId: studio.id,
        clientId: client.id,
        classSessionId: session.id,
        status: BookingStatus.CONFIRMED,
        paidAmount: null,
        notes: "Fake-data Apple Review booking. No live charge.",
      },
    })

    reviewBookings.push({ id: booking.id, locationId: location.id })
  }

  for (let index = 0; index < reviewLocations.length; index += 1) {
    const location = reviewLocations[index]
    const start = atHour(addDays(new Date(), index + 3), index === 0 ? 12 : 19, index === 0 ? 15 : 0)

    await db.classSession.upsert({
      where: { id: `${studioSubdomain}-bookable-session-${index + 1}` },
      update: {
        studioId: studio.id,
        classTypeId: classType.id,
        teacherId: teacher.id,
        locationId: location.id,
        startTime: start,
        endTime: new Date(start.getTime() + 50 * 60 * 1000),
        capacity: 10,
        timezone: location.id === enniskillen.id ? "Europe/London" : "Europe/Dublin",
        notes: "Unbooked fake-data Apple Review class for testing the booking flow.",
      },
      create: {
        id: `${studioSubdomain}-bookable-session-${index + 1}`,
        studioId: studio.id,
        classTypeId: classType.id,
        teacherId: teacher.id,
        locationId: location.id,
        startTime: start,
        endTime: new Date(start.getTime() + 50 * 60 * 1000),
        capacity: 10,
        timezone: location.id === enniskillen.id ? "Europe/London" : "Europe/Dublin",
        notes: "Unbooked fake-data Apple Review class for testing the booking flow.",
      },
    })
  }

  const paymentSeed = [
    {
      id: `${studioSubdomain}-payment-donegal-pack`,
      amount: 10000,
      currency: "eur",
      description: "Review 5 Class Pack - Donegal Town",
      stripeConnectedAccountId: donegalStripeAccount.stripeAccountId,
      stripePaymentIntentId: "pi_review_reformed_donegal_pack",
      stripeChargeId: "ch_review_reformed_donegal_pack",
      receiptUrl: "https://dashboard.stripe.com/test/payments/pi_review_reformed_donegal_pack",
      origin: "BOOKING" as const,
      collectionMethod: "ONLINE" as const,
      createdAt: addDays(new Date(), -5),
    },
    {
      id: `${studioSubdomain}-payment-enniskillen-single`,
      amount: 1400,
      currency: "gbp",
      description: "Review Single Class - Enniskillen",
      stripeConnectedAccountId: enniskillenStripeAccount.stripeAccountId,
      stripePaymentIntentId: "pi_review_reformed_enniskillen_single",
      stripeChargeId: "ch_review_reformed_enniskillen_single",
      receiptUrl: "https://dashboard.stripe.com/test/payments/pi_review_reformed_enniskillen_single",
      origin: "BOOKING" as const,
      collectionMethod: "CARD_ON_FILE" as const,
      createdAt: addDays(new Date(), -3),
    },
    {
      id: `${studioSubdomain}-payment-partial-refund`,
      amount: 2100,
      currency: "eur",
      description: "Review Single Class - Partial Refund",
      stripeConnectedAccountId: donegalStripeAccount.stripeAccountId,
      stripePaymentIntentId: "pi_review_reformed_partial_refund",
      stripeChargeId: "ch_review_reformed_partial_refund",
      receiptUrl: "https://dashboard.stripe.com/test/payments/pi_review_reformed_partial_refund",
      origin: "BOOKING" as const,
      collectionMethod: "ONLINE" as const,
      createdAt: addDays(new Date(), -2),
      refundedAmount: 700,
      refundedAt: addDays(new Date(), -1),
    },
  ]

  for (const payment of paymentSeed) {
    await db.payment.upsert({
      where: { id: payment.id },
      update: {
        studioId: studio.id,
        clientId: client.id,
        amount: payment.amount,
        currency: payment.currency,
        status: payment.refundedAmount ? "PARTIALLY_REFUNDED" : "SUCCEEDED",
        stripePaymentIntentId: payment.stripePaymentIntentId,
        stripeChargeId: payment.stripeChargeId,
        stripeRefundId: payment.refundedAmount ? "re_review_reformed_partial_refund" : null,
        stripeCheckoutSessionId: null,
        stripeFee: Math.round(payment.amount * 0.029),
        applicationFee: 0,
        netAmount: payment.amount - Math.round(payment.amount * 0.029),
        description: payment.description,
        receiptUrl: payment.receiptUrl,
        failureMessage: null,
        refundedAmount: payment.refundedAmount ?? null,
        refundedAt: payment.refundedAt ?? null,
        origin: payment.origin,
        collectionMethod: payment.collectionMethod,
        cardPresent: false,
        mobileTapToPayReference: null,
        stripeConnectedAccountId: payment.stripeConnectedAccountId,
        createdAt: payment.createdAt,
        initiatedByUserId: owner.id,
      },
      create: {
        id: payment.id,
        studioId: studio.id,
        clientId: client.id,
        amount: payment.amount,
        currency: payment.currency,
        status: payment.refundedAmount ? "PARTIALLY_REFUNDED" : "SUCCEEDED",
        stripePaymentIntentId: payment.stripePaymentIntentId,
        stripeChargeId: payment.stripeChargeId,
        stripeRefundId: payment.refundedAmount ? "re_review_reformed_partial_refund" : null,
        stripeCheckoutSessionId: null,
        stripeFee: Math.round(payment.amount * 0.029),
        applicationFee: 0,
        netAmount: payment.amount - Math.round(payment.amount * 0.029),
        description: payment.description,
        receiptUrl: payment.receiptUrl,
        failureMessage: null,
        refundedAmount: payment.refundedAmount ?? null,
        refundedAt: payment.refundedAt ?? null,
        origin: payment.origin,
        collectionMethod: payment.collectionMethod,
        cardPresent: false,
        mobileTapToPayReference: null,
        stripeConnectedAccountId: payment.stripeConnectedAccountId,
        createdAt: payment.createdAt,
        initiatedByUserId: owner.id,
      },
    })
  }

  await db.booking.updateMany({
    where: { id: { in: reviewBookings.map((booking) => booking.id) } },
    data: { paidAmount: 21, paymentId: `${studioSubdomain}-payment-donegal-pack` },
  })

  console.log(`Seeded Apple Review tenant ${studio.name} (${studio.subdomain})`)
  console.log(`Owner: ${ownerEmail}`)
  console.log(`Teacher: ${teacherEmail}`)
  console.log(`Client: ${clientEmail}`)
}

main()
  .catch((error) => {
    console.error("Failed to seed Reformed Apple Review tenant:", error)
    process.exitCode = 1
  })
  .finally(async () => {
    await db.$disconnect()
  })
