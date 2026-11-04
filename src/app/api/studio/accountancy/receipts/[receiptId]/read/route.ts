import type { NextRequest } from "next/server"
import { isAccountancyOwner, requireAccountancyOwner } from "@/lib/accountancy/access"
import { receiptErrorResponse, receiptJson } from "@/lib/accountancy/receipt-routes"
import { rereadReceipt } from "@/lib/accountancy/receipts-service"

export const dynamic = "force-dynamic"
export const maxDuration = 60

// POST { readingCopy? }: read the receipt again (e.g. when reading failed the first time).
// Answers { receipt, found }: found is false when nothing better than before could be read.
export async function POST(request: NextRequest, { params }: { params: Promise<{ receiptId: string }> }) {
  const owner = await requireAccountancyOwner()
  if (!isAccountancyOwner(owner)) return owner
  try {
    const { receiptId } = await params
    const body = await request.json().catch(() => null)
    return receiptJson(await rereadReceipt(owner.studioId, receiptId, body))
  } catch (error) {
    return receiptErrorResponse(error)
  }
}
