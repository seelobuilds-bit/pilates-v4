import { Instrument_Serif, Urbanist } from "next/font/google"
import { headers } from "next/headers"
import PriceComparisonPage from "@/components/marketing/price-comparison-page"

const urbanist = Urbanist({
  subsets: ["latin"],
  weight: ["200", "300", "400", "500", "600", "700"],
  variable: "--font-v6-body",
})

const instrumentSerif = Instrument_Serif({
  subsets: ["latin"],
  weight: ["400"],
  style: ["normal", "italic"],
  variable: "--font-v6-display",
})

export default async function PriceComparisonLandingPage() {
  const requestHeaders = await headers()
  const initialCountryCode =
    requestHeaders.get("x-vercel-ip-country") ||
    requestHeaders.get("cf-ipcountry") ||
    requestHeaders.get("x-country-code") ||
    null

  return (
    <PriceComparisonPage
      className={`${urbanist.variable} ${instrumentSerif.variable}`}
      initialCountryCode={initialCountryCode}
    />
  )
}
