import { headers } from "next/headers"
import PriceComparisonPage from "@/components/marketing/price-comparison-page"

export default async function PriceComparisonLandingPage() {
  const requestHeaders = await headers()
  const initialCountryCode =
    requestHeaders.get("x-vercel-ip-country") ||
    requestHeaders.get("cf-ipcountry") ||
    requestHeaders.get("x-country-code") ||
    null

  return (
    <PriceComparisonPage
      className=""
      initialCountryCode={initialCountryCode}
    />
  )
}
