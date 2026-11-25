import type { Metadata } from "next"
import { headers } from "next/headers"
import StudioLandingPage, { type LandingCurrency } from "@/components/marketing/studio-landing-page"

const title = "CURRENT for Pilates studios: better software for 30% less"
const description =
  "Booking, payments, your own app, marketing and reports in one place. Tell us what you pay now and see your price, 30% lower."

// Landing page for outreach to studio owners (cold email). Kept out of search results on purpose:
// it carries a campaign offer, so people should arrive from a link, not from Google.
export const metadata: Metadata = {
  metadataBase: new URL("https://www.thecurrent.app"),
  title,
  description,
  robots: { index: false, follow: true },
  openGraph: {
    title: "Better studio software. For 30% less.",
    description,
    url: "/studios",
    siteName: "CURRENT",
    type: "website",
    images: [{ url: "/studios/og.jpg", width: 1200, height: 630, alt: "CURRENT for Pilates studios" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Better studio software. For 30% less.",
    description,
    images: ["/studios/og.jpg"],
  },
}

export default async function StudiosLandingRoute() {
  const requestHeaders = await headers()
  const country = (
    requestHeaders.get("x-vercel-ip-country") ||
    requestHeaders.get("cf-ipcountry") ||
    requestHeaders.get("x-country-code") ||
    ""
  ).toUpperCase()
  const initialCurrency: LandingCurrency = country === "GB" ? "GBP" : "EUR"

  return <StudioLandingPage initialCurrency={initialCurrency} />
}
