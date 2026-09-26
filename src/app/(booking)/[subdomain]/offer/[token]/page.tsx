import { redirect } from "next/navigation"
import { buildSpecialOfferBookingPath } from "@/lib/special-offer-flow"

export const metadata = {
  title: "Special offer",
  robots: { index: false, follow: false },
  referrer: "no-referrer" as const,
}

export const dynamic = "force-dynamic"

// A special offer link opens the normal booking page in offer mode: the customer picks a location
// and a class as usual, and the offer is the only thing on sale at checkout.
export default async function SpecialOfferPage({
  params,
}: {
  params: Promise<{ subdomain: string; token: string }>
}) {
  const { subdomain, token } = await params
  redirect(buildSpecialOfferBookingPath(subdomain, token))
}
