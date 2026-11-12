import type { StudioFeatureDefinition } from "../types"

// Commerce > Accounting. Needs prisma/sql/add_accountancy.sql on the database first.
export const accountsFeatures = [
  {
    key: "accounts.accountancyTab",
    area: "accounts",
    type: "boolean",
    default: false,
    label: "Accounting in the Commerce menu",
    description:
      "Adds Accounting to the Commerce menu: one statement per business, profit, VAT, regular costs like rent and direct debits, receipts filed by month, staff wages and holidays, and a monthly email to the studio's accountant. Off hides all of it; nothing is emailed until the studio sets up its accountant.",
    refs: ["ACC-2026-11"],
  },
] as const satisfies readonly StudioFeatureDefinition[]
