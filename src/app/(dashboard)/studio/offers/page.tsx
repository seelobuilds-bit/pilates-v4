import { OffersPage } from "@/components/studio/offers/offers-page"

// Offers & codes: its own page (29 Nov 2026). It was a tab of Marketing; Marketing still shows a
// summary that opens it, and every old address is sent on here.
export default async function StudioOffersPage({
  searchParams,
}: {
  searchParams: Promise<{ section?: string | string[] }>
}) {
  const { section } = await searchParams
  return <OffersPage initialSection={typeof section === "string" ? section : null} />
}
