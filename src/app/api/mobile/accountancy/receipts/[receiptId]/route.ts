import type { NextRequest } from "next/server"
import { isAccountancyOwner } from "@/lib/accountancy/access"
import { requireMobileAccountancyOwner } from "@/lib/accountancy/mobile-access"
import { receiptErrorResponse, receiptJson } from "@/lib/accountancy/receipt-routes"
import { deleteReceipt, updateReceipt } from "@/lib/accountancy/receipts-service"

export const dynamic = "force-dynamic"

type Params = { params: Promise<{ receiptId: string }> }

// The phone apps' copy of /api/studio/accountancy/receipts/<id> (same service, app login).

// PATCH { receiptDate?, supplier?, category?, currency?, total?, vat? }: correct what was read.
export async function PATCH(request: NextRequest, { params }: Params) {
  const owner = await requireMobileAccountancyOwner(request.headers.get("authorization"))
  if (!isAccountancyOwner(owner)) return owner
  try {
    const { receiptId } = await params
    const body = await request.json().catch(() => null)
    return receiptJson({ receipt: await updateReceipt(owner.studioId, receiptId, body) })
  } catch (error) {
    return receiptErrorResponse(error)
  }
}

// DELETE: removes the receipt and its file (a wrong photo). A cost made from it stays in Costs.
export async function DELETE(request: NextRequest, { params }: Params) {
  const owner = await requireMobileAccountancyOwner(request.headers.get("authorization"))
  if (!isAccountancyOwner(owner)) return owner
  try {
    const { receiptId } = await params
    return receiptJson(await deleteReceipt(owner.studioId, receiptId))
  } catch (error) {
    return receiptErrorResponse(error)
  }
}
