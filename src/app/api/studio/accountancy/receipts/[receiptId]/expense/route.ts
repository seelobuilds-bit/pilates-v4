import type { NextRequest } from "next/server"
import { isAccountancyOwner, requireAccountancyOwner } from "@/lib/accountancy/access"
import { receiptErrorResponse, receiptJson } from "@/lib/accountancy/receipt-routes"
import { addReceiptToCosts } from "@/lib/accountancy/receipts-service"

export const dynamic = "force-dynamic"

// POST { method? }: "Add to costs" makes one cost from the receipt, linked to it by receiptId.
export async function POST(request: NextRequest, { params }: { params: Promise<{ receiptId: string }> }) {
  const owner = await requireAccountancyOwner()
  if (!isAccountancyOwner(owner)) return owner
  try {
    const { receiptId } = await params
    const body = await request.json().catch(() => null)
    return receiptJson(await addReceiptToCosts(owner, receiptId, body))
  } catch (error) {
    return receiptErrorResponse(error)
  }
}
