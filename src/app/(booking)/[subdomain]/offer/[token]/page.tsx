import OfferPageClient from "./offer-page-client"

export const metadata = {
  title: "Special offer",
  robots: { index: false, follow: false },
  referrer: "no-referrer" as const,
}

export const dynamic = "force-dynamic"

// A special offer link: shows only the studio's offer, then location, class and payment.
export default async function SpecialOfferPage({
  params,
}: {
  params: Promise<{ subdomain: string; token: string }>
}) {
  const { subdomain, token } = await params
  return <OfferPageClient subdomain={subdomain} token={token} />
}
