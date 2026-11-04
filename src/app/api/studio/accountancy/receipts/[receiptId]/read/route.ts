import type { NextRequest } from "next/server"
import { isAccountancyOwner, requireAccountancyOwner } from "@/lib/accountancy/access"
import { receiptErrorResponse, receiptJson } from "@/lib/accountancy/receipt-routes"
import { rereadReceipt } from "@/lib/accountancy/receipts-service"

export const dynamic = "force-dynamic"
export const maxDuration = 60

// POST: read the receipt again (e.g. when reading failed the first time).
export async function POST(_request: NextRequest, { params }: { params: Promise<{ receiptId: string }> }) {
  const owner = await requireAccountancyOwner()
  if (!isAccountancyOwner(owner)) return owner
  try {
    const { receiptId } = await params
    return receiptJson({ receipt: await rereadReceipt(owner.studioId, receiptId) })
  } catch (error) {
    return receiptErrorResponse(error)
  }
}
