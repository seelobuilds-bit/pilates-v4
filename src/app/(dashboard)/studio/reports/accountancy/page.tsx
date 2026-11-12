import { redirect } from "next/navigation"

// Accounting moved from Reports to the Commerce menu on 12 Nov 2026. next.config.ts forwards
// this address before it gets here (keeping "#receipts"); this page is only the fallback.
export default function StudioAccountancyMovedPage() {
  redirect("/studio/accounting")
}
