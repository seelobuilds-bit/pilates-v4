import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"
import { resolvePaymentProviderForStudio } from "@/lib/payments/config"

export async function GET() {
  const session = await getSession()

  if (!session?.user?.studioId || session.user.role !== "OWNER") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const studioId = session.user.studioId
  const [studio, locations, paymentCurrencyRows] = await Promise.all([
    db.studio.findUnique({
      where: { id: studioId },
      select: {
        id: true,
        subdomain: true,
        country: true,
        paymentProvider: true,
        stripeCurrency: true,
        paymentAccounts: {
          where: {
            provider: "RYFT",
            disabledAt: null,
            status: "ACTIVE",
            chargesEnabled: true,
            payoutsEnabled: true,
            detailsSubmitted: true,
            onboardingComplete: true,
          },
          orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
          select: {
            currency: true,
            isDefault: true,
            status: true,
            chargesEnabled: true,
            payoutsEnabled: true,
            detailsSubmitted: true,
            onboardingComplete: true,
          },
        },
        stripeAccounts: {
          where: {
            disabledAt: null,
            status: { not: "DISABLED" },
          },
          select: {
            currency: true,
          },
        },
      },
    }),
    db.location.findMany({
      where: { studioId, isActive: true },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    db.payment.findMany({
      where: { studioId },
      distinct: ["currency"],
      select: { currency: true },
    }),
  ])

  if (!studio) {
    return NextResponse.json({ error: "Studio not found" }, { status: 404 })
  }

  let provider: "STRIPE" | "RYFT"
  try {
    provider = resolvePaymentProviderForStudio(studio)
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Payment provider is unavailable" },
      { status: 409 }
    )
  }

  const ryftAccountIsReady = (account: (typeof studio.paymentAccounts)[number]) =>
    account.status === "ACTIVE" &&
    account.chargesEnabled &&
    account.payoutsEnabled &&
    account.detailsSubmitted &&
    account.onboardingComplete
  const readyRyftAccount = studio.paymentAccounts.find(ryftAccountIsReady)
  const defaultRyftAccount =
    studio.paymentAccounts.find((account) => account.isDefault && ryftAccountIsReady(account)) ||
    readyRyftAccount ||
    studio.paymentAccounts.find((account) => account.isDefault)
  const defaultCurrency = String(
    provider === "RYFT"
      ? defaultRyftAccount?.currency ||
          (studio.country === "IE" ? "eur" : studio.country === "US" ? "usd" : "gbp")
      : studio.stripeCurrency || "usd"
  ).toLowerCase()
  const paymentCurrencies = Array.from(
    new Set([
      defaultCurrency,
      ...paymentCurrencyRows.map((row) => row.currency?.toLowerCase()).filter(Boolean),
      ...(provider === "RYFT"
        ? studio.paymentAccounts.map((account) => account.currency.toLowerCase())
        : studio.stripeAccounts
            .map((account) => account.currency?.toLowerCase())
            .filter(Boolean)),
    ])
  ).sort()

  return NextResponse.json({
    defaultCurrency,
    locations,
    paymentCurrencies,
  })
}
