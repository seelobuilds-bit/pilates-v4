import type { NextRequest } from "next/server"
import { isAccountancyOwner } from "@/lib/accountancy/access"
import { requireMobileAccountancyOwner } from "@/lib/accountancy/mobile-access"
import { receiptErrorResponse, receiptJson } from "@/lib/accountancy/receipt-routes"
import { startReceiptUpload } from "@/lib/accountancy/receipts-service"

export const dynamic = "force-dynamic"

// The phone apps' copy of /api/studio/accountancy/receipts/upload (same service, app login).
// POST { fileName, contentType, size }: a signed link to PUT one receipt photo or PDF straight to
// private storage. Reply: { signedUploadUrl, bucket, path, mimeType }.
export async function POST(request: NextRequest) {
  const owner = await requireMobileAccountancyOwner(request.headers.get("authorization"))
  if (!isAccountancyOwner(owner)) return owner
  try {
    const body = await request.json().catch(() => null)
    return receiptJson(await startReceiptUpload(owner.studioId, body))
  } catch (error) {
    return receiptErrorResponse(error)
  }
}
