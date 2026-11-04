import { db } from "@/lib/db"
import { type AccountingBusiness, buildStudioBusinesses } from "./businesses"

/** The studio's businesses (one per currency it takes money in), for pages and API routes. */
export async function loadStudioBusinesses(studioId: string): Promise<{ studioName: string; businesses: AccountingBusiness[] }> {
  const [studio, accounts, locations, currencies] = await Promise.all([
    db.studio.findUnique({ where: { id: studioId }, select: { name: true, stripeCurrency: true } }),
    db.studioStripeAccount.findMany({
      where: { studioId },
      select: { currency: true, label: true, businessName: true, isDefault: true, disabledAt: true, status: true, createdAt: true, locationId: true },
    }),
    db.location.findMany({ where: { studioId }, select: { id: true, name: true } }),
    db.payment.groupBy({ by: ["currency"], where: { studioId } }),
  ])
  const studioName = studio?.name ?? "Studio"
  const extraCurrencies = currencies.map((row) => row.currency)
  if (accounts.length === 0 && extraCurrencies.length === 0 && studio?.stripeCurrency) extraCurrencies.push(studio.stripeCurrency)
  return { studioName, businesses: buildStudioBusinesses({ studioName, accounts, locations, extraCurrencies }) }
}
