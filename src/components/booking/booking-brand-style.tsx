// Renders the studio brand layer (see ./booking-brand-css.ts) for customer pages.
// Presentation only. Used once by the booking layout.

import { buildBookingBrandCss } from "@/components/booking/booking-brand-css"

/** The `<style>` tag carrying the brand layer. Render it once inside the studio scope. */
export function BookingBrandStyle({ primaryColor }: { primaryColor: string | null | undefined }) {
  return <style dangerouslySetInnerHTML={{ __html: buildBookingBrandCss(primaryColor) }} />
}
