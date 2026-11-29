"use client"

import { PageHeader, PageShell } from "@/components/ui/page-header"
import { OffersHub } from "./offers-hub"

export function OffersPage({ initialSection }: { initialSection: string | null }) {
  return (
    <PageShell data-testid="offers-page">
      <PageHeader title="Offers & codes" description="Welcome offers, special offers, gift vouchers, discount codes and more." />
      <OffersHub key={initialSection || "overview"} initialSection={initialSection} />
    </PageShell>
  )
}
