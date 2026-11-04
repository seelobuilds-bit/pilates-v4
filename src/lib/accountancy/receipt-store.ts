import { db } from "@/lib/db"

// CONTRACT between the Receipts tab and the accountant's monthly pack. The receipts work fills in
// readReceiptFile (and may add helpers); keep the exported names and fields.

/** Where receipt files live in the private storage bucket: one folder per studio per month. */
export function receiptStoragePath(studioId: string, folderMonth: string, receiptId: string, fileName: string) {
  return `accountancy/${studioId}/receipts/${folderMonth}/${receiptId}/${fileName}`
}

export type ReceiptForPack = {
  id: string
  fileName: string
  mimeType: string
  sizeBytes: number
  folderMonth: string
  receiptDate: Date | null
  supplier: string | null
  category: string
  totalMinor: number | null
  vatMinor: number | null
  currency: string | null
  storageBucket: string
  storagePath: string
}

/** The receipts filed in one month's folder, oldest first. */
export async function listReceiptsForMonth(studioId: string, month: string): Promise<ReceiptForPack[]> {
  return db.accountingReceipt.findMany({
    where: { studioId, folderMonth: month },
    orderBy: [{ receiptDate: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      fileName: true,
      mimeType: true,
      sizeBytes: true,
      folderMonth: true,
      receiptDate: true,
      supplier: true,
      category: true,
      totalMinor: true,
      vatMinor: true,
      currency: true,
      storageBucket: true,
      storagePath: true,
    },
  })
}

/** The file's bytes from private storage. */
export async function readReceiptFile(_receipt: Pick<ReceiptForPack, "storageBucket" | "storagePath">): Promise<Buffer> {
  throw new Error("Receipt files are not readable yet")
}
