import type { AccountingBusiness } from "@/lib/accountancy/businesses"

/** Every Accountancy section gets the studio's businesses (one per currency). */
export type AccountancySectionProps = {
  studioName: string
  businesses: AccountingBusiness[]
}

export const ACCOUNTANCY_API = "/api/studio/accountancy"
