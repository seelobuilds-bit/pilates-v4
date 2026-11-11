import { Providers } from "@/components/providers"
import { db } from "@/lib/db"
import { buildBookingBrandVariables } from "@/components/booking/booking-brand-css"
import { BookingBrandStyle } from "@/components/booking/booking-brand-style"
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

  // The shared studio variables plus contrast-safe extras, so pale studio colours stay readable.
  const brandVariables = buildBookingBrandVariables(studio?.primaryColor) as CSSProperties

  return (
    <div className="app-ui-scope studio-brand-scope" style={brandVariables}>
      <BookingBrandStyle primaryColor={studio?.primaryColor} />
      <Providers>
        {children}
      </Providers>
    </div>
  )
}
