import { redirect } from "next/navigation"

// Gift vouchers now live in Marketing > Offers.
export default function StudioGiftsPage() {
  redirect("/studio/marketing?tab=offers&section=gifts")
}
