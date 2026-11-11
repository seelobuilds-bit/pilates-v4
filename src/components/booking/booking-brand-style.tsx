// Renders the studio brand layer (see ./booking-brand-css.ts) for customer pages.
// Presentation only. Used once by the booking layout, and by `BookingBrandScope` for public link
// pages that live outside that layout.

import type { CSSProperties, ReactNode } from "react"
import { buildBookingBrandCss, buildBookingBrandVariables } from "@/components/booking/booking-brand-css"
import { PortalScopeProvider } from "@/components/ui/portal-scope"

/** The `<style>` tag carrying the brand layer. Render it once inside the studio scope. */
export function BookingBrandStyle({ primaryColor }: { primaryColor: string | null | undefined }) {
  return <style dangerouslySetInnerHTML={{ __html: buildBookingBrandCss(primaryColor) }} />
}

/**
 * The studio scope for public link pages that live outside the booking layout (receipts, forms,
 * reviews, payment links). Gives them the same studio colours and the same basics.
 */
export function BookingBrandScope({
  primaryColor,
  className,
  children,
}: {
  primaryColor: string | null | undefined
  className?: string
  children: ReactNode
}) {
  const style = buildBookingBrandVariables(primaryColor) as CSSProperties
  return (
    <PortalScopeProvider className="app-ui-scope studio-brand-scope" style={style}>
      <div className={`app-ui-scope studio-brand-scope${className ? ` ${className}` : ""}`} style={style}>
        <BookingBrandStyle primaryColor={primaryColor} />
        {children}
      </div>
    </PortalScopeProvider>
  )
}
