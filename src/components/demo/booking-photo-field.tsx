// The demo dashboard mirrors the studio class and location pages. The demo studio never has its
// own booking page look switched on, so the photo field shows nothing there.
export function BookingPhotoField(_props: {
  kind: "classType" | "location"
  id: string
  initialUrl: string | null | undefined
  label?: string
  help?: string
}) {
  return null
}
