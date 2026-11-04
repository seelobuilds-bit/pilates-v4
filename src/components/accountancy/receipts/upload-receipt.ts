import type { ReceiptView } from "@/lib/accountancy/receipts-service"
import { normalizeReceiptMimeType, RECEIPT_MAX_BYTES } from "@/lib/accountancy/receipt-logic"
import { ACCOUNTANCY_API } from "../types"

// Phone -> private storage -> "read and file it". The file goes straight to storage with a signed
// link (no 4.5 MB server limit); the server then reads it, renames it and files it by month.

const RECEIPTS_API = `${ACCOUNTANCY_API}/receipts`
/** Photos bigger than this get a small copy made on the phone for the reader (the original is kept). */
const READING_COPY_FROM_BYTES = 1.5 * 1024 * 1024
const READING_COPY_EDGE = 1600

async function readJson(response: Response) {
  const data = await response.json().catch(() => null)
  if (!response.ok) throw new Error(typeof data?.error === "string" ? data.error : `Something went wrong (${response.status})`)
  return data
}

/** A small JPEG of a big photo, only for reading the date and total; null if the phone can't make one. */
async function makeReadingCopy(file: File, mimeType: string): Promise<string | null> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(mimeType) || file.size <= READING_COPY_FROM_BYTES) return null
  try {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, READING_COPY_EDGE / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement("canvas")
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85))
    if (!blob) return null
    const bytes = new Uint8Array(await blob.arrayBuffer())
    let binary = ""
    for (let index = 0; index < bytes.length; index += 0x8000) {
      binary += String.fromCharCode(...Array.from(bytes.subarray(index, index + 0x8000)))
    }
    return btoa(binary)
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

export async function uploadReceipt(file: File, onStage: (stage: "uploading" | "reading") => void): Promise<ReceiptView> {
  const mimeType = normalizeReceiptMimeType(file.type, file.name)
  if (!mimeType) throw new Error("Only photos and PDFs can be added")
  onStage("uploading")
  const readingCopy = makeReadingCopy(file, mimeType)
  const signed = (await readJson(
    await fetch(`${RECEIPTS_API}/upload`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fileName: file.name, contentType: mimeType, size: file.size }),
    })
  )) as { signedUploadUrl: string; path: string }

  let put: Response | null = null
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      put = await fetch(signed.signedUploadUrl, {
        method: "PUT",
        headers: { "content-type": mimeType, "cache-control": "max-age=3600", "x-upsert": "false" },
        body: file,
      })
      if (put.ok || put.status < 500) break
    } catch {
      put = null
    }
    await new Promise((resolve) => setTimeout(resolve, 1000 * attempt))
  }
  if (!put) throw new Error("The upload stopped because the internet connection dropped. Please try again.")
  if (!put.ok) throw new Error(`The upload failed (storage error ${put.status}). Please try again.`)

  onStage("reading")
  const data = await readJson(
    await fetch(RECEIPTS_API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: signed.path, originalFileName: file.name, readingCopy: await readingCopy }),
    })
  )
  return data.receipt as ReceiptView
}

export const receiptsApi = {
  base: RECEIPTS_API,
  fileUrl: (id: string, download = false) => `${RECEIPTS_API}/${encodeURIComponent(id)}/file${download ? "?download=1" : ""}`,
  async months() {
    return (await readJson(await fetch(RECEIPTS_API, { cache: "no-store" }))) as {
      months: Array<{ month: string; count: number }>
      toCheck: ReceiptView[]
    }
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
  async reread(id: string) {
    const data = await readJson(await fetch(`${RECEIPTS_API}/${encodeURIComponent(id)}/read`, { method: "POST" }))
    return data.receipt as ReceiptView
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
