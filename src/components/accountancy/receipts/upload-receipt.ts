import type { ReceiptView } from "@/lib/accountancy/receipts-service"
import { normalizeReceiptMimeType, RECEIPT_MAX_BYTES, RECEIPT_READING_COPY_MAX_BYTES } from "@/lib/accountancy/receipt-logic"
import { ACCOUNTANCY_API } from "../types"

// Phone -> private storage -> "read and file it". The file goes straight to storage with a signed
// link (no 4.5 MB server limit); the server then reads it, renames it and files it by month.

const RECEIPTS_API = `${ACCOUNTANCY_API}/receipts`
/** Photos bigger than this get a small copy made on the phone for the reader (the original is kept). */
const READING_COPY_FROM_BYTES = 1.5 * 1024 * 1024
const READING_COPY_EDGE = 1600
/** iPhone photos the reader can't open itself; Safari can turn them into a JPEG copy. */
const HEIC_TYPES = new Set(["image/heic", "image/heif"])

export type MonthsReply = { months: Array<{ month: string; count: number }>; toCheck: ReceiptView[] }

async function readJson(response: Response) {
  const data = await response.json().catch(() => null)
  if (!response.ok) throw new Error(typeof data?.error === "string" ? data.error : `Something went wrong (${response.status})`)
  return data
}

function toBase64(bytes: Uint8Array) {
  let binary = ""
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...Array.from(bytes.subarray(index, index + 0x8000)))
  }
  return btoa(binary)
}

/**
 * A small JPEG of a big (or HEIC) photo, only for reading the date and total, as base64.
 * Null when it isn't needed or the browser can't make one (the original is still read if it can be).
 */
export async function makeReadingCopy(file: Blob, mimeType: string): Promise<string | null> {
  const isHeic = HEIC_TYPES.has(mimeType)
  if (!isHeic && (!["image/jpeg", "image/png", "image/webp"].includes(mimeType) || file.size <= READING_COPY_FROM_BYTES)) return null
  try {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, READING_COPY_EDGE / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement("canvas")
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
    for (const quality of [0.85, 0.6]) {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality))
      if (blob && blob.size <= RECEIPT_READING_COPY_MAX_BYTES) return toBase64(new Uint8Array(await blob.arrayBuffer()))
    }
    return null
  } catch {
    return null
  }
}

/** Plain words for a file we won't take, or null when it's fine. */
export function receiptFileProblem(file: File) {
  if (!normalizeReceiptMimeType(file.type, file.name)) return "Only photos and PDFs can be added"
  if (file.size > RECEIPT_MAX_BYTES) return "This file is bigger than 10 MB"
  return null
}

async function putToStorage(url: string, file: File, mimeType: string) {
  let lastStatus = 0
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const put = await fetch(url, {
        method: "PUT",
        headers: { "content-type": mimeType, "cache-control": "max-age=3600", "x-upsert": "false" },
        body: file,
      })
      if (put.ok) return
      // A retry after a dropped connection can find the first try already landed: that's fine,
      // the server checks the file itself next.
      if (attempt > 1 && (put.status === 400 || put.status === 409)) return
      lastStatus = put.status
      if (put.status < 500) break
    } catch {
      lastStatus = 0
    }
    if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 1000 * attempt))
  }
  throw new Error(
    lastStatus
      ? `The upload failed (storage error ${lastStatus}). Please try again.`
      : "The upload stopped because the internet connection dropped. Please try again."
  )
}

export async function uploadReceipt(file: File, onStage: (stage: "uploading" | "reading") => void): Promise<ReceiptView> {
  const mimeType = normalizeReceiptMimeType(file.type, file.name)
  if (!mimeType) throw new Error("Only photos and PDFs can be added")
  onStage("uploading")
  const readingCopy = makeReadingCopy(file, mimeType)
  const signed = (await readJson(
    await fetch(`${RECEIPTS_API}/upload`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fileName: file.name || "receipt", contentType: mimeType, size: file.size }),
    })
  )) as { signedUploadUrl: string; path: string }

  await putToStorage(signed.signedUploadUrl, file, mimeType)

  onStage("reading")
  const body = JSON.stringify({ path: signed.path, originalFileName: file.name || "receipt", readingCopy: await readingCopy })
  const register = () => fetch(RECEIPTS_API, { method: "POST", headers: { "Content-Type": "application/json" }, body })
  let response: Response
  try {
    response = await register()
  } catch {
    // The phone lost signal while the receipt was being read: ask again (the server won't add it twice).
    await new Promise((resolve) => setTimeout(resolve, 2000))
    response = await register()
  }
  const data = await readJson(response)
  return data.receipt as ReceiptView
}

export const receiptsApi = {
  base: RECEIPTS_API,
  fileUrl: (id: string, download = false) => `${RECEIPTS_API}/${encodeURIComponent(id)}/file${download ? "?download=1" : ""}`,
  async months() {
    return (await readJson(await fetch(RECEIPTS_API, { cache: "no-store" }))) as MonthsReply
  },
  async month(month: string) {
    const data = await readJson(await fetch(`${RECEIPTS_API}?month=${encodeURIComponent(month)}`, { cache: "no-store" }))
    return data.receipts as ReceiptView[]
  },
  async update(id: string, body: Record<string, unknown>) {
    const data = await readJson(
      await fetch(`${RECEIPTS_API}/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
    )
    return data.receipt as ReceiptView
  },
  async remove(id: string) {
    await readJson(await fetch(`${RECEIPTS_API}/${encodeURIComponent(id)}`, { method: "DELETE" }))
  },
  /** Read a receipt again; big or HEIC photos are shrunk in the browser first so they can be read. */
  async reread(receipt: Pick<ReceiptView, "id" | "mimeType" | "sizeBytes">) {
    let readingCopy: string | null = null
    if (receipt.mimeType.startsWith("image/") && (HEIC_TYPES.has(receipt.mimeType) || receipt.sizeBytes > READING_COPY_FROM_BYTES)) {
      const file = await fetch(receiptsApi.fileUrl(receipt.id), { cache: "no-store" })
        .then((response) => (response.ok ? response.blob() : null))
        .catch(() => null)
      if (file) readingCopy = await makeReadingCopy(file, receipt.mimeType)
    }
    const data = await readJson(
      await fetch(`${RECEIPTS_API}/${encodeURIComponent(receipt.id)}/read`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ readingCopy }),
      })
    )
    return data as { receipt: ReceiptView; found: boolean }
  },
  async addToCosts(id: string, method: string) {
    return (await readJson(
      await fetch(`${RECEIPTS_API}/${encodeURIComponent(id)}/expense`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ method }),
      })
    )) as { expenseId: string; alreadyAdded: boolean }
  },
}
