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

  const brandVariables = buildBookingBrandVariables(studio?.primaryColor) as CSSProperties

  return (
    <div className="app-ui-scope studio-brand-scope" style={brandVariables}>
      {/* The root layout only loads DM Sans up to weight 500, so headings were browser-faked bold. */}
      <link
        rel="stylesheet"
        href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@600..700&display=swap"
        precedence="default"
      />
      <BookingBrandStyle primaryColor={studio?.primaryColor} />
      <Providers>
        {children}
      </Providers>
    </div>
  )
}
