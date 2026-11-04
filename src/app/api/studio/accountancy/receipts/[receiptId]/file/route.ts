import { type NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { ACCOUNTANCY_NO_STORE, isAccountancyOwner, requireAccountancyOwner } from "@/lib/accountancy/access"
import { fetchReceiptObject } from "@/lib/accountancy/receipt-store"
import { canOpenMediaInline, normalizeMediaContentType } from "@/lib/media-response-headers"

export const dynamic = "force-dynamic"

function contentDisposition(kind: "inline" | "attachment", fileName: string) {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_")
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`
}

// GET: the receipt file under its filed name, to view (inline) or ?download=1 to save. Owner only.
export async function GET(request: NextRequest, { params }: { params: Promise<{ receiptId: string }> }) {
  const owner = await requireAccountancyOwner()
  if (!isAccountancyOwner(owner)) return owner
  const { receiptId } = await params
  const receipt = await db.accountingReceipt.findFirst({
    where: { id: receiptId, studioId: owner.studioId },
    select: { fileName: true, mimeType: true, storageBucket: true, storagePath: true },
  })
  if (!receipt) return NextResponse.json({ error: "Receipt not found" }, { status: 404, headers: ACCOUNTANCY_NO_STORE })

  let upstream: Response
  try {
    upstream = await fetchReceiptObject(receipt)
  } catch {
    return NextResponse.json({ error: "Storage is not available" }, { status: 502, headers: ACCOUNTANCY_NO_STORE })
  }
  if (!upstream.ok || !upstream.body) {
    return NextResponse.json(
      { error: "We couldn't open the file" },
      { status: upstream.status === 404 ? 404 : 502, headers: ACCOUNTANCY_NO_STORE }
    )
  }

  const type = normalizeMediaContentType(receipt.mimeType) || "application/octet-stream"
  const download = request.nextUrl.searchParams.get("download") === "1" || !canOpenMediaInline(type)
  const headers = new Headers({
    "Content-Type": type,
    "Content-Disposition": contentDisposition(download ? "attachment" : "inline", receipt.fileName),
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  })
  const length = upstream.headers.get("content-length")
  if (length) headers.set("Content-Length", length)
  // Browsers won't show a PDF inside a sandbox; pictures can't run anything anyway.
  if (type !== "application/pdf") headers.set("Content-Security-Policy", "sandbox; default-src 'none'")
  return new NextResponse(upstream.body, { status: 200, headers })
}
