import { ClassSheet } from "./class-sheet"
import { GiftSheet } from "./gift-sheet"
import { OfferSheet } from "./offer-sheet"
import { MemberBookingProvider } from "./use-member-booking"

/**
 * Mounted around the tabs only for members when the studio's new look is on: one shared set of
 * classes, bookings and offers for Home, Book and Shop, plus the class and purchase sheets.
 * When `enabled` is false it renders its children and nothing else.
 */
export function MemberAppGate({ enabled, children }: { enabled: boolean; children: React.ReactNode }) {
  if (!enabled) return <>{children}</>
  return <MemberBookingProvider>
    {children}
    <ClassSheet />
    <OfferSheet />
    <GiftSheet />
  </MemberBookingProvider>
}
