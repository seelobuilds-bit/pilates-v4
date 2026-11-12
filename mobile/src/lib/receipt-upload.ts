// "Add a receipt" for studio owners: the same steps as the website's Accounting > Receipts.
//   1. POST /api/mobile/accountancy/receipts/upload { fileName, contentType, size }
//        -> { signedUploadUrl, path, ... }
//   2. PUT the photo straight to private storage with that signed link
//   3. POST /api/mobile/accountancy/receipts { path, originalFileName } -> 201 { receipt }
//      (the server reads it, renames it and files it by month; the same path twice gives the same receipt)
// No React Native imports here, so scripts/tests/mobile-add-receipt-logic.ts can check it.

/** The website's limit (RECEIPT_MAX_BYTES). */
export const RECEIPT_MAX_BYTES = 10 * 1024 * 1024
/** Photos the reader can look at directly (the server's RECEIPT_AI_IMAGE_MAX_BYTES). */
export const RECEIPT_READABLE_BYTES = Math.floor(3.7 * 1024 * 1024)

export const RECEIPT_NOT_READ_SUMMARY = "Saved. We couldn't read it, so check it on the website."
export const RECEIPT_TOO_BIG = "This photo is bigger than 10 MB. Please try another."
export const RECEIPT_CONNECTION_DROPPED = "The upload stopped because the internet connection dropped. Please try again."

const RECEIPT_IMAGE_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
}

/** The fields of a receipt the app uses; the server sends more, which are ignored. */
export interface MobileReceipt {
  id?: string | null
  fileName?: string | null
  folderMonth?: string | null
  supplier?: string | null
  totalMinor?: number | null
  currency?: string | null
  readStatus?: string | null
  readSource?: string | null
  needsCheck?: boolean | null
  checkReasons?: string[] | null
}

export interface MobileReceiptUploadLink {
  signedUploadUrl: string
  path: string
  mimeType?: string | null
}

export interface ReceiptPhoto {
  uri: string
  fileName: string
  mimeType: string
  size: number
}

/** The photo's type: what the picker said, else its extension, else JPEG (the camera's format). */
export function receiptPhotoMimeType(mimeType: string | null | undefined, fileName: string | null | undefined) {
  const given = String(mimeType || "").split(";")[0].trim().toLowerCase()
  if (given === "image/jpg") return "image/jpeg"
  if (Object.values(RECEIPT_IMAGE_TYPES).includes(given)) return given
  const extension = String(fileName || "").split(".").pop()?.toLowerCase() || ""
  return RECEIPT_IMAGE_TYPES[extension] || "image/jpeg"
}

/** A file name for the upload: the picker's, else "receipt.jpg" (the server renames it once read). */
export function receiptPhotoFileName(fileName: string | null | undefined, mimeType: string) {
  const name = String(fileName || "").trim()
  if (name) return name.slice(0, 200)
  const extension = Object.entries(RECEIPT_IMAGE_TYPES).find(([, type]) => type === mimeType)?.[0] || "jpg"
  return `receipt.${extension}`
}

/** Plain words for a photo we won't send, or null when it's fine. */
export function receiptPhotoProblem(size: number) {
  if (!Number.isFinite(size) || size <= 0) return "We couldn't open that photo. Please try another."
  if (size > RECEIPT_MAX_BYTES) return RECEIPT_TOO_BIG
  return null
}

/** "2026-11" -> "November 2026". */
export function receiptMonthLabel(month: string) {
  const match = /^(\d{4})-(\d{2})$/.exec(month)
  const names = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
  if (!match) return month
  const name = names[Number(match[2]) - 1]
  return name ? `${name} ${match[1]}` : month
}

/** "€23.40" from 2340 cents; whole amounts for currencies without cents. */
export function formatReceiptMoney(minor: number, currency: string) {
  const code = currency.trim().toUpperCase()
  try {
    const format = new Intl.NumberFormat("en-IE", { style: "currency", currency: code })
    const digits = format.resolvedOptions().maximumFractionDigits ?? 2
    return format.format(minor / 10 ** digits)
  } catch {
    return `${code} ${(minor / 100).toFixed(2)}`
  }
}

/** Nothing was read off the receipt: reading failed, or no date, shop or total came back. */
export function isUnreadReceipt(receipt: MobileReceipt) {
  if (receipt.readStatus === "FAILED" || receipt.readStatus === "PENDING") return true
  return receipt.readSource === "upload" && !receipt.supplier && (receipt.totalMinor === null || receipt.totalMinor === undefined)
}

/**
 * What the owner sees once the receipt is filed, built only from what the server sent back:
 *   summary   "Filed under November 2026: Tesco, €23.40"
 *   checkNote what to look at on the website, or null.
 */
export function receiptResultLines(receipt: MobileReceipt) {
  if (isUnreadReceipt(receipt)) return { summary: RECEIPT_NOT_READ_SUMMARY, checkNote: null }
  const supplier = receipt.supplier?.trim() || null
  const amount =
    typeof receipt.totalMinor === "number" && receipt.currency ? formatReceiptMoney(receipt.totalMinor, receipt.currency) : null
  const details = [supplier, amount].filter((part): part is string => Boolean(part))
  const filed = typeof receipt.folderMonth === "string" && receipt.folderMonth ? `Filed under ${receiptMonthLabel(receipt.folderMonth)}` : "Filed in Accounting"
  const summary = details.length ? `${filed}: ${details.join(", ")}` : filed
  if (!receipt.needsCheck) return { summary, checkNote: null }
  const reasons = (receipt.checkReasons || []).filter((reason) => typeof reason === "string" && reason.trim())
  const checkNote = reasons.length ? `${reasons.join(" ")} You can change it on the website.` : "Please check the details on the website."
  return { summary, checkNote }
}

/** The PUT to storage, as the website sends it (no overwrite). */
export function receiptStorageHeaders(mimeType: string) {
  return { "content-type": mimeType, "cache-control": "max-age=3600", "x-upsert": "false" }
}

export type ReceiptUploadStage = "uploading" | "reading"

export interface ReceiptUploadSteps {
  startUpload: (body: { fileName: string; contentType: string; size: number }) => Promise<MobileReceiptUploadLink>
  /** PUT the photo to the signed link; resolves with the HTTP status (0 when the connection dropped). */
  putFile: (url: string, photo: ReceiptPhoto) => Promise<number>
  register: (body: { path: string; originalFileName: string }) => Promise<{ receipt: MobileReceipt }>
  wait?: (ms: number) => Promise<void>
}

const defaultWait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** Put the photo in storage, retrying a dropped connection or a storage hiccup like the website. */
async function putWithRetries(steps: ReceiptUploadSteps, url: string, photo: ReceiptPhoto) {
  const wait = steps.wait || defaultWait
  let lastStatus = 0
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    let status = 0
    try {
      status = await steps.putFile(url, photo)
    } catch {
      status = 0
    }
    if (status >= 200 && status < 300) return
    // A retry after a dropped connection can find the first try already landed: the server checks the file next.
    if (attempt > 1 && (status === 400 || status === 409)) return
    lastStatus = status
    if (status >= 400 && status < 500) break
    if (attempt < 3) await wait(1000 * attempt)
  }
  throw new Error(lastStatus ? `The upload failed (storage error ${lastStatus}). Please try again.` : RECEIPT_CONNECTION_DROPPED)
}

/**
 * Upload one photo and file it. `uploadedPath` skips the upload when a retry follows a failed
 * reading step (the server gives back the same receipt for the same path, never a second one).
 */
export async function uploadReceiptPhoto(
  photo: ReceiptPhoto,
  steps: ReceiptUploadSteps,
  options: { onStage?: (stage: ReceiptUploadStage) => void; onUploaded?: (path: string) => void; uploadedPath?: string | null } = {}
) {
  const problem = receiptPhotoProblem(photo.size)
  if (problem) throw new Error(problem)
  let path = options.uploadedPath || null
  if (!path) {
    options.onStage?.("uploading")
    const link = await steps.startUpload({ fileName: photo.fileName, contentType: photo.mimeType, size: photo.size })
    await putWithRetries(steps, link.signedUploadUrl, { ...photo, mimeType: link.mimeType || photo.mimeType })
    path = link.path
    options.onUploaded?.(path)
  }
  options.onStage?.("reading")
  const body = { path, originalFileName: photo.fileName }
  let reply: { receipt: MobileReceipt }
  try {
    reply = await steps.register(body)
  } catch (error) {
    // Only a lost connection is tried again here; the server's own answers are shown as they are.
    if (!isConnectionError(error)) throw error
    await (steps.wait || defaultWait)(2000)
    reply = await steps.register(body)
  }
  if (!reply?.receipt || typeof reply.receipt !== "object") throw new Error("Something went wrong. Please try again.")
  return reply.receipt
}

/** fetch's "Network request failed" (no reply at all), not an error the server sent back. */
export function isConnectionError(error: unknown) {
  return error instanceof TypeError || (error instanceof Error && /network request failed/i.test(error.message))
}
