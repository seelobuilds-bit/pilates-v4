import { db } from "@/lib/db"
import { PRIVATE_STORAGE_BUCKET } from "@/lib/storage"
import { encodeStoragePath } from "@/lib/upload-scope"
import { receiptStoragePath } from "./receipt-logic"

// CONTRACT between the Receipts tab and the accountant's monthly pack: receiptStoragePath,
// listReceiptsForMonth and readReceiptFile keep their names and fields.
//
// Receipt files live in the PRIVATE bucket under accountancy/<studio>/..., which /api/media does
// not serve (it only serves studio/... and hq/...). The only way to see one is
// /api/studio/accountancy/receipts/<id>/file, which is owner-only.

export { receiptStoragePath }

export const RECEIPT_BUCKET = PRIVATE_STORAGE_BUCKET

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

function storageConfig() {
  const url = process.env.SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error("Storage is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.")
  return { url, headers: { Authorization: `Bearer ${key}`, apikey: key } }
}

/** The file's bytes from private storage (throws if it can't be read within 30 seconds). */
export async function readReceiptFile(receipt: Pick<ReceiptForPack, "storageBucket" | "storagePath">): Promise<Buffer> {
  const response = await fetchReceiptObject(receipt, AbortSignal.timeout(30_000))
  if (!response.ok) throw new Error(`Could not read the receipt file (storage ${response.status})`)
  return Buffer.from(await response.arrayBuffer())
}

/** The raw storage response, for streaming a file to the browser. */
export async function fetchReceiptObject(receipt: Pick<ReceiptForPack, "storageBucket" | "storagePath">, signal?: AbortSignal) {
  const { url, headers } = storageConfig()
  return fetch(`${url}/storage/v1/object/${encodeURIComponent(receipt.storageBucket)}/${encodeStoragePath(receipt.storagePath)}`, {
    method: "GET",
    headers,
    cache: "no-store",
    signal,
  })
}

/** Move (rename) a file inside one bucket. */
export async function moveReceiptObject(bucket: string, fromPath: string, toPath: string) {
  if (fromPath === toPath) return
  const { url, headers } = storageConfig()
  const response = await fetch(`${url}/storage/v1/object/move`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ bucketId: bucket, sourceKey: fromPath, destinationKey: toPath }),
  })
  if (!response.ok) throw new Error(`Could not file the receipt (storage ${response.status})`)
}

/** Delete a file; a file that is already gone counts as deleted. */
export async function deleteReceiptObject(bucket: string, path: string) {
  const { url, headers } = storageConfig()
  const response = await fetch(`${url}/storage/v1/object/${encodeURIComponent(bucket)}/${encodeStoragePath(path)}`, {
    method: "DELETE",
    headers,
  })
  if (!response.ok && response.status !== 404 && response.status !== 400) {
    throw new Error(`Could not delete the receipt file (storage ${response.status})`)
  }
}

/** A signed one-off upload link for a fresh receipt, straight from the phone to private storage. */
export async function signReceiptUpload(path: string) {
  const { url, headers } = storageConfig()
  const response = await fetch(`${url}/storage/v1/object/upload/sign/${encodeURIComponent(RECEIPT_BUCKET)}/${encodeStoragePath(path)}`, {
    method: "POST",
    headers: { ...headers, "x-upsert": "false" },
  })
  if (!response.ok) throw new Error(`Could not start the upload (storage ${response.status})`)
  const signed = (await response.json().catch(() => null)) as { url?: unknown } | null
  const signedPath = typeof signed?.url === "string" ? signed.url : ""
  if (!new URL(signedPath, "http://localhost").searchParams.get("token")) throw new Error("Could not start the upload (no upload token)")
  return { signedUploadUrl: `${url}/storage/v1${signedPath}`, bucket: RECEIPT_BUCKET, path }
}
