import { getStudioFeatures } from "@/lib/studio-features/store"
import { normalizeWaiverMode, type StudioWaiverMode } from "@/lib/studio-waiver"

// The booking-page switches the public page and the apps need. Only these go to the browser,
// never the studio's whole Features & rules list.
export type BookingPageFeatures = {
  locationFirst: boolean
  scrollToConfirm: boolean
  chooseCredits: boolean
  addPersonLater: boolean
  waiver: StudioWaiverMode
  /** The studio's full look (logo, colours, fonts, photos) on booking pages. */
  studioBranding: boolean
}

export async function loadBookingPageFeatures(studioId: string): Promise<BookingPageFeatures> {
  const values = await getStudioFeatures(studioId)
  return {
    locationFirst: values["booking.locationFirst"] === true,
    scrollToConfirm: values["booking.scrollToConfirm"] === true,
    chooseCredits: values["booking.chooseCredits"] === true,
    addPersonLater: values["booking.addPersonLater"] === true,
    waiver: normalizeWaiverMode(values["booking.waiver"]),
    studioBranding: values["booking.studioBranding"] === true,
  }
}
