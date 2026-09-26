import { redirect } from "next/navigation"
import { buildSpecialOfferBookingPath } from "@/lib/special-offer-flow"

// No-referrer and noindex for this address come from next.config.ts headers: this page never renders.
export const dynamic = "force-dynamic"

// A special offer link opens the normal booking page in offer mode: the customer picks a location
// and a class as usual, and the offer is the only thing on sale at checkout. Anything else in the
// link (tracking, utm, a location) comes along.
export default async function SpecialOfferPage({
  params,
  searchParams,
}: {
  params: Promise<{ subdomain: string; token: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { subdomain, token } = await params
  redirect(buildSpecialOfferBookingPath(subdomain, token, await searchParams))
}
