import { Providers } from "@/components/providers"
import { buildBookingBrandVariables } from "@/components/booking/booking-brand-css"
import { BookingBrandStyle } from "@/components/booking/booking-brand-style"
import { StudioBrandHeader } from "@/components/booking/studio-brand-header"
import { loadStudioPageBranding } from "@/lib/studio-page-branding"
import type { CSSProperties } from "react"

export default async function BookingLayout({
  children,
  params,
}: {
  children: React.ReactNode
  params: Promise<{ subdomain: string }>
}) {
  const { subdomain } = await params
  const studio = await loadStudioPageBranding(subdomain)

  // The shared studio variables plus contrast-safe extras, so pale studio colours stay readable.
  // With the studio's full look switched on, its background, second colour and fonts go on top.
  const fullBranding = studio?.enabled ? studio.branding : null
  const brandVariables = {
    ...buildBookingBrandVariables(studio?.primaryColor),
    ...(fullBranding?.variables || {}),
  } as CSSProperties

  return (
    <div className={`app-ui-scope studio-brand-scope${fullBranding ? " studio-brand-full" : ""}`} style={brandVariables}>
      <BookingBrandStyle primaryColor={studio?.primaryColor} />
      {fullBranding ? (
        <>
          {fullBranding.fontHrefs.map((href) => (
            <link key={href} rel="stylesheet" href={href} precedence="default" />
          ))}
          {fullBranding.css ? <style dangerouslySetInnerHTML={{ __html: fullBranding.css }} /> : null}
        </>
      ) : null}
      <Providers>
        {fullBranding && studio ? (
          <StudioBrandHeader
            subdomain={studio.subdomain}
            studioName={studio.name}
            logoUrl={studio.logoUrl}
            logoScale={studio.logoScale}
          />
        ) : null}
        {children}
      </Providers>
    </div>
  )
}
