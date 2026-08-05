import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getSession } from "@/lib/session"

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
        stripeCurrency: true,
        stripeAccounts: {
          where: {
            disabledAt: null,
            status: { not: "DISABLED" },
          },
          select: {
            currency: true,
          },
        },
        paymentProviderAccounts: {
          where: { status: { notIn: ["DISABLED", "REVOKED"] } },
          select: { defaultCurrency: true, supportedCurrencies: true },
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

  const defaultCurrency = String(studio?.stripeCurrency || "usd").toLowerCase()
  const paymentCurrencies = Array.from(
    new Set([
      defaultCurrency,
      ...paymentCurrencyRows.map((row) => row.currency?.toLowerCase()).filter(Boolean),
      ...(studio?.stripeAccounts || []).map((account) => account.currency?.toLowerCase()).filter(Boolean),
      ...(studio?.paymentProviderAccounts || []).flatMap((account) => [
        ...(account.defaultCurrency ? [account.defaultCurrency.toLowerCase()] : []),
        ...account.supportedCurrencies.map((currency) => currency.toLowerCase()),
      ]),
    ])
  ).sort()

  return NextResponse.json({
    defaultCurrency,
    locations,
    paymentCurrencies,
  })
}
