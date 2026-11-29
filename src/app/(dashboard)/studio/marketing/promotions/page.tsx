import { redirect } from "next/navigation"

// Discount codes now live in Marketing > Offers.
export default function PromotionsPage() {
  redirect("/studio/offers?section=codes")
}
