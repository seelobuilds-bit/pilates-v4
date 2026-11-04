import type { AccountingBusiness } from "./businesses"

// CONTRACT between the profit/VAT reports and the accountant's monthly pack (and the Overview
// tab). The costs/reports work replaces the body; keep the exported names and fields (adding
// fields is fine). All money is minor units in the business's own currency; nothing is converted.

export type IncomeSourceKey =
  | "classes"
  | "class_packs"
  | "memberships"
  | "gift_cards"
  | "shop"
  | "videos"
  | "in_studio"
  | "previous_system"
  | "other"

export type AccountancyBusinessMonth = {
  businessKey: string
  currency: string
  /** YYYY-MM */
  month: string
  income: {
    /** Sales minus refunds by where the money came from. */
    sources: Array<{ key: IncomeSourceKey; label: string; netMinor: number }>
    salesMinor: number
    refundsMinor: number
    netMinor: number
    /** VAT inside net sales; null when no sales VAT rate is set for the business. */
    vatMinor: number | null
  }
  costs: {
    byCategory: Array<{ category: string; label: string; grossMinor: number; vatMinor: number }>
    grossMinor: number
    /** VAT inside costs that the business can usually claim back. */
    vatMinor: number
    /** Included in grossMinor (category WAGES). */
    wagesMinor: number
  }
  /** Net sales minus costs; both without VAT when the business charges VAT. */
  profitMinor: number
  /** Sales VAT minus costs VAT; null when no sales VAT rate is set. */
  vatToPayMinor: number | null
}

export type AccountancySummary = {
  businesses: AccountingBusiness[]
  months: string[]
  rows: AccountancyBusinessMonth[]
}

export async function loadAccountancySummary(
  _studioId: string,
  _range: { fromMonth: string; toMonth: string }
): Promise<AccountancySummary> {
  return { businesses: [], months: [], rows: [] }
}
