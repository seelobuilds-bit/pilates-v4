import { notFound, redirect } from "next/navigation"
import Link from "next/link"
import { db } from "@/lib/db"
import { referralCodeFromMissingSlash } from "@/lib/referral-logic"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { ShoppingBag } from "lucide-react"

export default async function StudioLandingPage({
  params,
  searchParams,
}: {
  params: Promise<{ subdomain: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { subdomain } = await params
  const resolvedSearchParams = await searchParams
  // Case-insensitive subdomain lookup
  const studio = await db.studio.findFirst({
    where: { 
      subdomain: { 
        equals: subdomain, 
        mode: 'insensitive' 
      } 
    },
    include: {
      locations: true,
      merchStore: {
        select: { isEnabled: true }
      }
    }
  })

  if (!studio) {
    // A member's share link typed with the slash missing ("thecurrent.app/rEMMA7K2Q"): open it.
    const referralCode = referralCodeFromMissingSlash(subdomain)
    if (referralCode) {
      const link = await db.clientReferralLink.findUnique({ where: { code: referralCode }, select: { code: true } }).catch(() => null)
      if (link) redirect(`/r/${link.code}`)
    }
    notFound()
  }

  const bookingQueryParams = new URLSearchParams()
  for (const [key, value] of Object.entries(resolvedSearchParams)) {
    if (typeof value === "string" && value.length > 0) {
      bookingQueryParams.set(key, value)
      continue
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item.length > 0) {
          bookingQueryParams.append(key, item)
        }
      }
    }
  }
  const bookingQuerySuffix = bookingQueryParams.toString()

  return (
    <div className="min-h-screen bg-white">
      <div className="container mx-auto px-4 py-16">
        <div className="text-center mb-12">
          <h1 className="text-4xl font-bold mb-4" style={{ color: studio.primaryColor || "#e3120b" }}>
            {studio.name}
          </h1>
          <p className="text-lg text-muted-foreground">
            Book your next class with us
          </p>
        </div>

        <div className="max-w-md mx-auto">
          <Card>
            <CardHeader>
              <CardTitle>Ready to book?</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <Link href={`/${subdomain}/book${bookingQuerySuffix ? `?${bookingQuerySuffix}` : ""}`} className="block">
                <Button className="w-full" style={{ backgroundColor: studio.primaryColor || "#e3120b" }}>
                  Book a Class
                </Button>
              </Link>
              <Link href={`/${subdomain}/account`} className="block">
                <Button variant="outline" className="w-full">
                  My Account
                </Button>
              </Link>
              {studio.merchStore?.isEnabled && (
                <Link href={`/${subdomain}/store`} className="block">
                  <Button variant="outline" className="w-full">
                    <ShoppingBag className="h-4 w-4 mr-2" />
                    Shop
                  </Button>
                </Link>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}

