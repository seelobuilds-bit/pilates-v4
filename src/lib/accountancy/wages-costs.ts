// CONTRACT between the Wages tab and the profit/VAT reports + the accountant's monthly pack.
// The wages work replaces the body; keep the exported names and fields (adding fields is fine).

export type WageCostRow = {
  /** YYYY-MM */
  month: string
  /** lower-case currency code = the business key */
  currency: string
  people: number
  hours: number
  /** Pay for hours worked and classes taught, before holiday pay. */
  basePayMinor: number
  /** Holiday pay paid out for holiday hours taken in the month. */
  holidayPayMinor: number
  /** Employer's PRSI / National Insurance / pension on top. */
  employerCostMinor: number
  /** basePay + holidayPay + employerCost: the month's wage cost for the profit report. */
  totalMinor: number
}

export async function loadWageCosts(_studioId: string, _range: { fromMonth: string; toMonth: string }): Promise<WageCostRow[]> {
  return []
}
