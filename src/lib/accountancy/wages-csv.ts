import { getCurrencyMinorUnitMultiplier, normalizeCurrencyCode } from "../currency-minor-units"
import { PAY_TYPE_LABELS, personMonthHasActivity, type WagePersonMonth } from "./wages"

// The wages spreadsheet for the accountant: one line per person per month, with the business
// (currency) on every line so euro and sterling wages are never added together. People with
// nothing that month (no pay, hours or time off) are left out.

function csvText(value: string) {
  // Spreadsheet programs run cells that start with = + - @ as formulas.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return `"${safe.replaceAll('"', '""')}"`
}

function csvMoney(minor: number, currency: string) {
  const multiplier = getCurrencyMinorUnitMultiplier(currency)
  return (minor / multiplier).toFixed(multiplier === 1 ? 0 : 2)
}

function csvHours(hours: number) {
  return String(Math.round(hours * 100) / 100)
}

export function buildWagesCsv(
  people: readonly WagePersonMonth[],
  options: { businesses?: ReadonlyArray<{ currency: string; name: string }> } = {}
) {
  const businessName = new Map((options.businesses ?? []).map((business) => [normalizeCurrencyCode(business.currency), business.name]))
  const header = [
    "Month",
    "Business",
    "Currency",
    "Person",
    "Role",
    "Pay type",
    "Classes taught",
    "Class hours",
    "Other hours",
    "Hours worked",
    "Holiday hours",
    "Sick days",
    "Unpaid leave hours",
    "Unpaid leave taken off salary",
    "Base pay",
    "Holiday pay",
    "Employer costs",
    "Total cost",
  ]
  const lines = [header.map(csvText).join(",")]
  const sorted = people.filter(personMonthHasActivity).sort(
    (a, b) => a.month.localeCompare(b.month) || a.currency.localeCompare(b.currency) || a.displayName.localeCompare(b.displayName)
  )
  for (const person of sorted) {
    const currency = normalizeCurrencyCode(person.currency)
    lines.push(
      [
        csvText(person.month),
        csvText(businessName.get(currency) ?? currency.toUpperCase()),
        csvText(currency.toUpperCase()),
        csvText(person.displayName),
        csvText(person.role ?? ""),
        csvText(PAY_TYPE_LABELS[person.payType]),
        String(person.classCount),
        csvHours(person.classHours),
        csvHours(person.otherHours),
        csvHours(person.hoursWorked),
        csvHours(person.holidayHours),
        String(person.sickDays),
        csvHours(person.unpaidLeaveHours),
        csvMoney(person.unpaidLeaveDeductionMinor, currency),
        csvMoney(person.basePayMinor, currency),
        csvMoney(person.holidayPayMinor, currency),
        csvMoney(person.employerCostMinor, currency),
        csvMoney(person.totalMinor, currency),
      ].join(",")
    )
  }
  return `${lines.join("\r\n")}\r\n`
}
