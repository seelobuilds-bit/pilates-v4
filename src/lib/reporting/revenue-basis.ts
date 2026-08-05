export const SALE_PERIOD_REVENUE_BASIS = Object.freeze({
  kind: "SALE_PERIOD_AFTER_REFUNDS" as const,
  label: "Sale-period revenue after refunds" as const,
  description:
    "Refunds are assigned back to the original payment date, so past periods can change. This is not cash collected, processor fees, or payout settlement." as const,
})

export type SalePeriodRevenueBasis = typeof SALE_PERIOD_REVENUE_BASIS
