import { Providers } from "@/components/providers"
import { db } from "@/lib/db"
import { buildBookingBrandVariables } from "@/components/booking/booking-brand-css"
import { BookingBrandStyle } from "@/components/booking/booking-brand-style"
import { PortalScopeProvider } from "@/components/ui/portal-scope"
import type { CSSProperties } from "react"

export default async function BookingLayout({
  children,
  params,
}: {
  children: React.ReactNode
  params: Promise<{ subdomain: string }>
}) {
  const { subdomain } = await params
  const studio = await db.studio.findFirst({
    where: {
      subdomain: {
        equals: subdomain,
        mode: "insensitive",
      },
    },
    select: { primaryColor: true },
  })

  const brandVariables = buildBookingBrandVariables(studio?.primaryColor) as CSSProperties

  return (
    // Pop-ups are drawn under <body>; the provider hands them the same studio scope as the page.
    <PortalScopeProvider className="app-ui-scope studio-brand-scope" style={brandVariables}>
      <div className="app-ui-scope studio-brand-scope" style={brandVariables}>
        <BookingBrandStyle primaryColor={studio?.primaryColor} />
        <Providers>
          {children}
        </Providers>
      </div>
    </PortalScopeProvider>
  )
}
