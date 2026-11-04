import type { NextRequest } from "next/server"
import { isAccountancyOwner, requireAccountancyOwner } from "@/lib/accountancy/access"
import { receiptErrorResponse, receiptJson } from "@/lib/accountancy/receipt-routes"
import { startReceiptUpload } from "@/lib/accountancy/receipts-service"

export const dynamic = "force-dynamic"

// POST { fileName, contentType, size }: a signed link to upload one receipt straight from the phone
// to private storage (accountancy/<studio>/receipts/incoming/...). Not the generic /api/upload/direct:
// that files under studio/<id>/..., which /api/media lets any staff member or client of the studio read.
export async function POST(request: NextRequest) {
  const owner = await requireAccountancyOwner()
  if (!isAccountancyOwner(owner)) return owner
  try {
    const body = await request.json().catch(() => null)
    return receiptJson(await startReceiptUpload(owner.studioId, body))
  } catch (error) {
    return receiptErrorResponse(error)
  }
}
