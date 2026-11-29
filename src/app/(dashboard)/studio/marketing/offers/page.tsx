import { redirect } from "next/navigation"

// Special offer links now live in Marketing > Offers.
export default function SpecialOffersPage() {
  redirect("/studio/offers?section=links")
}
