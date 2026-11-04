import { toMajorCurrencyAmount } from "./currency-minor-units"

/**
 * Commission owed to a teacher when a paid course sells through their affiliate
 * link. Same rule as the Affiliate report's estimate: the link's own rate when
 * it has one, otherwise the course's rate. Rates are kept between 0 and 100 %.
 */
export function resolveVaultAffiliateCommissionRate(input: {
  customCommission: number | null | undefined
  courseCommissionPercent: number | null | undefined
}) {
  const custom = input.customCommission
  const rate =
    typeof custom === "number" && Number.isFinite(custom)
      ? custom
      : input.courseCommissionPercent
  if (typeof rate !== "number" || !Number.isFinite(rate)) return 0
  return Math.min(100, Math.max(0, rate))
}

export function buildVaultAffiliateSale(input: {
  saleAmountMinor: number
  currency: string
  customCommission: number | null | undefined
  courseCommissionPercent: number | null | undefined
}) {
  const saleAmountMinor = Math.max(0, Math.round(input.saleAmountMinor))
  const commissionRate = resolveVaultAffiliateCommissionRate(input)
  const commissionMinor = Math.round((saleAmountMinor * commissionRate) / 100)
  return {
    saleAmount: toMajorCurrencyAmount(saleAmountMinor, input.currency),
    commissionRate,
    commissionAmount: toMajorCurrencyAmount(commissionMinor, input.currency),
    status: "pending" as const,
  }
}
