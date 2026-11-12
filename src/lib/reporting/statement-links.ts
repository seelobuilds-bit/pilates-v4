// Pure helpers for the statements panel (no React, no database), so the links it builds can
// be tested: which cards to show, and the address of each printable statement and spreadsheet.

export type StatementBusiness = { key: string; name: string; currency: string }

/** One card per business; a currency with sales but no business of its own gets a card too. */
export type StatementCard = { id: string; title: string; currency: string; businessKey: string | null }

export function statementCards(
  businesses: readonly StatementBusiness[],
  currencies: ReadonlyArray<{ currency: string; name: string; business?: { key: string; name: string } | null }>
): StatementCard[] {
  const cards: StatementCard[] = businesses.map((business) => ({
    id: business.key,
    title: business.name,
    currency: business.currency,
    businessKey: business.key,
  }))
  for (const totals of currencies) {
    if (cards.some((card) => card.currency === totals.currency)) continue
    cards.push({
      id: totals.currency,
      title: totals.business?.name ?? `${totals.name} (${totals.currency.toUpperCase()})`,
      currency: totals.currency,
      businessKey: totals.business?.key ?? null,
    })
  }
  return cards
}

/**
 * The business a card's files are for. A studio with one business gets the whole-studio file
 * (headed with the studio's name), exactly as before there were statements per business.
 */
export function statementFileBusinessKey(cards: readonly StatementCard[], card: StatementCard) {
  return cards.length > 1 ? card.businessKey : null
}

export type StatementPeriod = { kind: "month"; month: string } | { kind: "year"; from: string }

/** Monthly: ?month=YYYY-MM[&business=key]&format=…  Yearly: ?period=year&from=YYYY-MM[&business=key]&format=… */
export function statementFileHref(input: {
  apiPath: string
  period: StatementPeriod
  format: "print" | "csv"
  businessKey?: string | null
}) {
  const period =
    input.period.kind === "month"
      ? `month=${encodeURIComponent(input.period.month)}`
      : `period=year&from=${encodeURIComponent(input.period.from)}`
  const business = input.businessKey ? `&business=${encodeURIComponent(input.businessKey)}` : ""
  return `${input.apiPath}?${period}${business}&format=${input.format}`
}
