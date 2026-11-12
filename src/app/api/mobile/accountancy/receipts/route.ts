import type { NextRequest } from "next/server"
import { isAccountancyOwner } from "@/lib/accountancy/access"
import { requireMobileAccountancyOwner } from "@/lib/accountancy/mobile-access"
import { receiptErrorResponse, receiptJson } from "@/lib/accountancy/receipt-routes"
import { listReceiptMonths, listReceiptsInMonth, registerReceipt } from "@/lib/accountancy/receipts-service"

export const dynamic = "force-dynamic"
// Reading a receipt can take up to 20 seconds (the AI) plus storage round trips.
export const maxDuration = 60

// The phone apps' copy of /api/studio/accountancy/receipts (same service, app login).

// GET: { months, toCheck }; ?month=YYYY-MM: { receipts } for that month's folder.
export async function GET(request: NextRequest) {
  const owner = await requireMobileAccountancyOwner(request.headers.get("authorization"))
  if (!isAccountancyOwner(owner)) return owner
  try {
    const month = request.nextUrl.searchParams.get("month")
    if (month) return receiptJson({ receipts: await listReceiptsInMonth(owner.studioId, month) })
    return receiptJson(await listReceiptMonths(owner.studioId))
  } catch (error) {
    return receiptErrorResponse(error)
  }
}

// POST { path, originalFileName, readingCopy? }: read a just-uploaded receipt, rename it and file
// it by month. Reply 201 { receipt }. Sending the same path again returns the same receipt.
export async function POST(request: NextRequest) {
  const owner = await requireMobileAccountancyOwner(request.headers.get("authorization"))
  if (!isAccountancyOwner(owner)) return owner
  try {
    const body = await request.json().catch(() => null)
    return receiptJson({ receipt: await registerReceipt(owner, body) }, 201)
  } catch (error) {
    return receiptErrorResponse(error)
  }
}
