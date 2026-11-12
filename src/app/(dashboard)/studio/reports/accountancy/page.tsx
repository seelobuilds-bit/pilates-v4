import { redirect } from "next/navigation"

// Accounting moved from Reports to the Commerce menu on 12 Nov 2026. Old links and bookmarks
// (including the "#receipts" link in the accountant's monthly email) still land in the right place.
export default function StudioAccountancyMovedPage() {
  redirect("/studio/accounting")
}
