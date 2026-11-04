import type { NextRequest } from "next/server"
import { isAccountancyOwner, requireAccountancyOwner } from "@/lib/accountancy/access"
import { receiptErrorResponse, receiptJson } from "@/lib/accountancy/receipt-routes"
import { deleteReceipt, updateReceipt } from "@/lib/accountancy/receipts-service"

export const dynamic = "force-dynamic"

type Params = { params: Promise<{ receiptId: string }> }

// PATCH { receiptDate?, supplier?, category?, currency?, total?, vat? }: edit the details
// (total and VAT as typed, e.g. "12.50").
// The file is renamed and moved so it always matches its date, type and supplier.
export async function PATCH(request: NextRequest, { params }: Params) {
  const owner = await requireAccountancyOwner()
  if (!isAccountancyOwner(owner)) return owner
  try {
    const { receiptId } = await params
    const body = await request.json().catch(() => null)
    return receiptJson({ receipt: await updateReceipt(owner.studioId, receiptId, body) })
  } catch (error) {
    return receiptErrorResponse(error)
  }
}

// DELETE: removes the receipt and its file. A cost made from it stays in Costs.
export async function DELETE(_request: NextRequest, { params }: Params) {
  const owner = await requireAccountancyOwner()
  if (!isAccountancyOwner(owner)) return owner
  try {
    const { receiptId } = await params
    return receiptJson(await deleteReceipt(owner.studioId, receiptId))
  } catch (error) {
    return receiptErrorResponse(error)
  }
}
