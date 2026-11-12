// "Add a receipt" for studio owners: the same steps as the website's Accounting > Receipts.
//   1. POST /api/mobile/accountancy/receipts/upload { fileName, contentType, size }
//        -> { signedUploadUrl, path, ... }
//   2. PUT the photo straight to private storage with that signed link
//   3. POST /api/mobile/accountancy/receipts { path, originalFileName } -> 201 { receipt }
//      (the server reads it, renames it and files it by month). ONE request, 70 second timeout, never
//      resent: two posts for one upload while the first is still reading can leave a broken receipt.
// No React Native imports here, so scripts/tests/mobile-add-receipt-logic.ts can check it.

/** The website's limit (RECEIPT_MAX_BYTES). */
export const RECEIPT_MAX_BYTES = 10 * 1024 * 1024
/** Photos the reader can look at directly (the server's RECEIPT_AI_IMAGE_MAX_BYTES). */
export const RECEIPT_READABLE_BYTES = Math.floor(3.7 * 1024 * 1024)

export const RECEIPT_NOT_READ_SUMMARY = "Saved. We couldn't read it, so check it on the website."
export const RECEIPT_TOO_BIG = "This photo is bigger than 10 MB. Please try another."
export const RECEIPT_CONNECTION_DROPPED = "The upload stopped because the internet connection dropped. Please try again."
export const RECEIPT_UPLOAD_FAILED = "The upload failed. Please try again."
export const RECEIPT_TOO_BIG_TO_READ = "This photo is too big for us to read, even made smaller. Please take it again or choose another."
export const RECEIPT_READING_NOT_FINISHED =
  "We couldn't finish reading that receipt. Check Accounting on the website before trying again, in case it was saved."

/** The longest side of the photo the app sends, and its JPEG quality (small, readable, no location). */
export const RECEIPT_LONGEST_EDGE = 2400
export const RECEIPT_JPEG_QUALITY = 0.7
/** The register call's one and only request. */
export const RECEIPT_REGISTER_TIMEOUT_MS = 70_000

/** The reading step failed or timed out: it may have been saved, so it is never sent again. */
export class ReceiptReadingNotFinishedError extends Error {
  constructor() {
    super(RECEIPT_READING_NOT_FINISHED)
    this.name = "ReceiptReadingNotFinishedError"
  }
}

/** Storage refused a retry of the PUT: start again with a fresh upload link. */
class ReceiptUploadNeedsFreshLink extends Error {}

/** How to resize a photo so its longest side is at most 2400 px (null when it already is). */
export function receiptResizeTarget(width: number | null | undefined, height: number | null | undefined) {
  const w = Number(width) || 0
  const h = Number(height) || 0
  if (w <= 0 || h <= 0 || Math.max(w, h) <= RECEIPT_LONGEST_EDGE) return null
  return w >= h ? { width: RECEIPT_LONGEST_EDGE } : { height: RECEIPT_LONGEST_EDGE }
}

/** The resized file, checked by its real size before anything is uploaded. */
export function resizedReceiptProblem(size: number) {
  if (!Number.isFinite(size) || size <= 0) return "We couldn't open that photo. Please try another."
  if (size > RECEIPT_READABLE_BYTES) return RECEIPT_TOO_BIG_TO_READ
  return null
}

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

/**
 * Nothing was read off the receipt: reading failed, or no shop and no total came back from the
 * reader (a date from the photo or the upload day alone doesn't count as read).
 */
export function isUnreadReceipt(receipt: MobileReceipt) {
  if (receipt.readStatus === "FAILED" || receipt.readStatus === "PENDING") return true
  const noTotal = receipt.totalMinor === null || receipt.totalMinor === undefined
  return receipt.readSource !== "ai" && !receipt.supplier?.trim() && noTotal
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

/**
 * Put the photo in storage, retrying a dropped connection or a storage hiccup like the website.
 * A 400/409 on a retry is not taken as "already there": the whole upload starts again with a new link.
 */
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
    if (attempt > 1 && (status === 400 || status === 409)) throw new ReceiptUploadNeedsFreshLink()
    lastStatus = status
    if (status >= 400 && status < 500) break
    if (attempt < 3) await wait(1000 * attempt)
  }
  throw new Error(lastStatus ? `The upload failed (storage error ${lastStatus}). Please try again.` : RECEIPT_CONNECTION_DROPPED)
}

/**
 * Upload one photo with a fresh link and file it. A failure before reading means nothing was filed
 * (safe to try again). Any failure while reading throws ReceiptReadingNotFinishedError: the app never
 * posts the same upload twice, and the owner checks the website before starting again.
 */
export async function uploadReceiptPhoto(
  photo: ReceiptPhoto,
  steps: ReceiptUploadSteps,
  options: { onStage?: (stage: ReceiptUploadStage) => void } = {}
) {
  const problem = receiptPhotoProblem(photo.size)
  if (problem) throw new Error(problem)
  options.onStage?.("uploading")
  let path: string | null = null
  // At most two uploads: the second, with a fresh link, only after storage refused a retry.
  for (let flow = 1; flow <= 2 && !path; flow += 1) {
    const link = await steps.startUpload({ fileName: photo.fileName, contentType: photo.mimeType, size: photo.size })
    try {
      await putWithRetries(steps, link.signedUploadUrl, { ...photo, mimeType: link.mimeType || photo.mimeType })
      path = link.path
    } catch (error) {
      if (!(error instanceof ReceiptUploadNeedsFreshLink)) throw error
    }
  }
  if (!path) throw new Error(RECEIPT_UPLOAD_FAILED)
  options.onStage?.("reading")
  let reply: { receipt: MobileReceipt }
  try {
    reply = await steps.register({ path, originalFileName: photo.fileName })
  } catch {
    throw new ReceiptReadingNotFinishedError()
  }
  if (!reply?.receipt || typeof reply.receipt !== "object") throw new ReceiptReadingNotFinishedError()
  return reply.receipt
}
