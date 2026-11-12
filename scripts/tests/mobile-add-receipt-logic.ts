import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  RECEIPT_CONNECTION_DROPPED,
  RECEIPT_MAX_BYTES,
  RECEIPT_NOT_READ_SUMMARY,
  RECEIPT_READABLE_BYTES,
  RECEIPT_TOO_BIG,
  RECEIPT_TOO_BIG_TO_READ,
  RECEIPT_UPLOAD_FAILED,
  ReceiptReadingNotFinishedError,
  type MobileReceipt,
  type ReceiptPhoto,
  type ReceiptUploadSteps,
  formatReceiptMoney,
  isUnreadReceipt,
  receiptMonthLabel,
  receiptPhotoFileName,
  receiptPhotoMimeType,
  receiptPhotoProblem,
  receiptResizeTarget,
  receiptResultLines,
  resizedReceiptProblem,
  receiptStorageHeaders,
  uploadReceiptPhoto,
} from "../../mobile/src/lib/receipt-upload"

// "Add a receipt" in the owners' Android app (mobile/src/lib/receipt-upload.ts): the same three
// steps as the website's Accounting > Receipts (signed link, PUT to storage, register), the same
// limits, retries that never file a receipt twice, and the one line shown afterwards.

const root = process.cwd()
const read = (path: string) => readFileSync(join(root, path), "utf8")

function receipt(overrides: Partial<MobileReceipt> = {}): MobileReceipt {
  return {
    id: "receipt-1",
    fileName: "2026-11-03 Studio supplies - Tesco.jpg",
    folderMonth: "2026-11",
    supplier: "Tesco",
    totalMinor: 2340,
    currency: "eur",
    readStatus: "READ",
    readSource: "ai",
    needsCheck: false,
    checkReasons: [],
    ...overrides,
  }
}

const photo: ReceiptPhoto = { uri: "file:///cache/receipt.jpg", fileName: "receipt.jpg", mimeType: "image/jpeg", size: 812_000 }

async function main() {
  // --- The photo -------------------------------------------------------------------------------
  assert.equal(receiptPhotoMimeType("image/jpeg", "a.jpg"), "image/jpeg")
  assert.equal(receiptPhotoMimeType("image/jpg", null), "image/jpeg")
  assert.equal(receiptPhotoMimeType(null, "IMG_1.PNG"), "image/png")
  assert.equal(receiptPhotoMimeType("", "IMG_1.heic"), "image/heic")
  assert.equal(receiptPhotoMimeType(undefined, undefined), "image/jpeg", "the camera's photos are JPEG")
  assert.equal(receiptPhotoFileName("  IMG_2001.jpg ", "image/jpeg"), "IMG_2001.jpg")
  assert.equal(receiptPhotoFileName(null, "image/jpeg"), "receipt.jpg")
  assert.equal(receiptPhotoFileName("", "image/png"), "receipt.png")
  assert.equal(receiptPhotoProblem(812_000), null)
  assert.equal(receiptPhotoProblem(RECEIPT_MAX_BYTES), null, "10 MB exactly is fine, like the website")
  assert.equal(receiptPhotoProblem(RECEIPT_MAX_BYTES + 1), RECEIPT_TOO_BIG)
  assert.equal(receiptPhotoProblem(0), "We couldn't open that photo. Please try another.")
  assert.deepEqual(receiptStorageHeaders("image/jpeg"), { "content-type": "image/jpeg", "cache-control": "max-age=3600", "x-upsert": "false" })

  // --- The result line -------------------------------------------------------------------------
  assert.equal(receiptMonthLabel("2026-11"), "November 2026")
  assert.equal(receiptMonthLabel("2027-01"), "January 2027")
  assert.equal(receiptMonthLabel("2026-13"), "2026-13")
  assert.equal(receiptMonthLabel("soon"), "soon")
  assert.equal(formatReceiptMoney(2340, "eur"), "€23.40")
  assert.equal(formatReceiptMoney(1599, "GBP"), "£15.99")
  assert.match(formatReceiptMoney(1500, "jpy"), /¥1,500$/, "currencies without cents")

  assert.deepEqual(receiptResultLines(receipt()), { summary: "Filed under November 2026: Tesco, €23.40", checkNote: null })
  assert.equal(receiptResultLines(receipt({ supplier: null })).summary, "Filed under November 2026: €23.40")
  assert.equal(receiptResultLines(receipt({ totalMinor: null })).summary, "Filed under November 2026: Tesco")
  assert.equal(receiptResultLines(receipt({ currency: null })).summary, "Filed under November 2026: Tesco", "no business picked: no amount in a made-up currency")
  assert.deepEqual(
    receiptResultLines(
      receipt({
        folderMonth: "2026-10",
        readSource: "photo",
        readStatus: "NEEDS_CHECK",
        needsCheck: true,
        checkReasons: ["We couldn't read the date, so we used the day the photo was taken. Check the date."],
      })
    ),
    {
      summary: "Filed under October 2026: Tesco, €23.40",
      checkNote: "We couldn't read the date, so we used the day the photo was taken. Check the date. You can change it on the website.",
    }
  )
  assert.equal(receiptResultLines(receipt({ needsCheck: true, checkReasons: null })).checkNote, "Please check the details on the website.")

  // Nothing read off it: the plain line, still saved.
  const failed = receipt({ readStatus: "FAILED", readSource: "upload", supplier: null, totalMinor: null, needsCheck: true, checkReasons: ["We couldn't read this receipt."] })
  assert.ok(isUnreadReceipt(failed))
  assert.deepEqual(receiptResultLines(failed), { summary: RECEIPT_NOT_READ_SUMMARY, checkNote: null })
  assert.equal(RECEIPT_NOT_READ_SUMMARY, "Saved. We couldn't read it, so check it on the website.")
  const blank = receipt({ readStatus: "NEEDS_CHECK", readSource: "upload", supplier: null, totalMinor: null, needsCheck: true })
  assert.equal(receiptResultLines(blank).summary, RECEIPT_NOT_READ_SUMMARY)
  assert.equal(isUnreadReceipt(receipt({ readSource: "upload" })), false, "a shop and total were read even without a date")
  // Only a date from the photo: nothing was read off the receipt itself, so no "Filed" line.
  const photoDateOnly = receipt({
    readStatus: "NEEDS_CHECK",
    readSource: "photo",
    supplier: null,
    totalMinor: null,
    needsCheck: true,
    checkReasons: ["We couldn't read the date, so we used the day the photo was taken. Check the date."],
  })
  assert.ok(isUnreadReceipt(photoDateOnly))
  assert.deepEqual(receiptResultLines(photoDateOnly), { summary: RECEIPT_NOT_READ_SUMMARY, checkNote: null })
  assert.equal(isUnreadReceipt(receipt({ readSource: "ai", supplier: null, totalMinor: null, readStatus: "NEEDS_CHECK" })), false, "the reader answered (a date)")
  assert.ok(isUnreadReceipt({ folderMonth: "2026-11" }), "nothing at all came back")
  // Fields the app doesn't know yet, or missing optional ones, don't matter.
  assert.equal(receiptResultLines({ id: "r", folderMonth: "2026-11", readSource: "ai", extra: true } as MobileReceipt).summary, "Filed under November 2026")
  assert.equal(receiptResultLines({ supplier: "Tesco" }).summary, "Filed in Accounting: Tesco")

  // --- Resizing before upload ------------------------------------------------------------------
  assert.deepEqual(receiptResizeTarget(4000, 3000), { width: 2400 })
  assert.deepEqual(receiptResizeTarget(3000, 4000), { height: 2400 })
  assert.equal(receiptResizeTarget(2400, 1800), null, "already small enough")
  assert.equal(receiptResizeTarget(undefined, 4000), null, "unknown size: re-encoded only, then checked")
  assert.equal(resizedReceiptProblem(900_000), null)
  assert.equal(resizedReceiptProblem(RECEIPT_READABLE_BYTES), null)
  assert.equal(resizedReceiptProblem(RECEIPT_READABLE_BYTES + 1), RECEIPT_TOO_BIG_TO_READ, "said before uploading")
  assert.equal(resizedReceiptProblem(0), "We couldn't open that photo. Please try another.")

  // --- The three steps -------------------------------------------------------------------------
  const calls: string[] = []
  let putStatuses: number[] = []
  let registerError: unknown = null
  let registerReply: unknown = { receipt: receipt() }
  let links = 0
  const steps: ReceiptUploadSteps = {
    startUpload: async (body) => {
      links += 1
      calls.push(`start:${JSON.stringify(body)}`)
      return { signedUploadUrl: `https://storage.test/upload/${links}?token=t`, path: `accountancy/s/receipts/incoming/${links}-receipt.jpg`, mimeType: "image/jpeg" }
    },
    putFile: async (url, file) => {
      calls.push(`put:${url}:${file.mimeType}`)
      const status = putStatuses.shift() ?? 200
      if (status === -1) throw new TypeError("Network request failed")
      return status
    },
    register: async (body) => {
      calls.push(`register:${JSON.stringify(body)}`)
      if (registerError) throw registerError
      return registerReply as { receipt: MobileReceipt }
    },
    wait: async () => undefined,
  }
  const reset = () => {
    calls.length = 0
    putStatuses = []
    registerError = null
    registerReply = { receipt: receipt() }
    links = 0
  }
  const count = (prefix: string) => calls.filter((call) => call.startsWith(prefix)).length

  reset()
  const stages: string[] = []
  const filed = await uploadReceiptPhoto(photo, steps, { onStage: (stage) => stages.push(stage) })
  assert.equal(filed.id, "receipt-1")
  assert.deepEqual(stages, ["uploading", "reading"])
  assert.deepEqual(calls, [
    `start:${JSON.stringify({ fileName: "receipt.jpg", contentType: "image/jpeg", size: 812_000 })}`,
    "put:https://storage.test/upload/1?token=t:image/jpeg",
    `register:${JSON.stringify({ path: "accountancy/s/receipts/incoming/1-receipt.jpg", originalFileName: "receipt.jpg" })}`,
  ])

  // Too big: nothing is asked of the server.
  reset()
  await assert.rejects(uploadReceiptPhoto({ ...photo, size: RECEIPT_MAX_BYTES + 1 }, steps), { message: RECEIPT_TOO_BIG })
  assert.equal(calls.length, 0)

  // Storage: a dropped connection is tried again. A 400/409 on a retry is NOT taken as landed:
  // the whole upload starts again with a fresh link, and that upload is the one filed.
  reset()
  putStatuses = [-1, 409]
  await uploadReceiptPhoto(photo, steps)
  assert.equal(count("start:"), 2, "a fresh upload link")
  assert.equal(count("put:"), 3)
  assert.deepEqual(calls.filter((call) => call.startsWith("register:")), [
    `register:${JSON.stringify({ path: "accountancy/s/receipts/incoming/2-receipt.jpg", originalFileName: "receipt.jpg" })}`,
  ])
  reset()
  putStatuses = [-1, 409, -1, 400]
  await assert.rejects(uploadReceiptPhoto(photo, steps), { message: RECEIPT_UPLOAD_FAILED })
  assert.equal(count("start:"), 2, "no endless loop")
  assert.equal(count("register:"), 0, "nothing is filed")
  reset()
  putStatuses = [-1, -1, -1]
  await assert.rejects(uploadReceiptPhoto(photo, steps), { message: RECEIPT_CONNECTION_DROPPED })
  assert.equal(count("register:"), 0, "nothing is filed when the upload never landed")
  reset()
  putStatuses = [403]
  await assert.rejects(uploadReceiptPhoto(photo, steps), { message: "The upload failed (storage error 403). Please try again." })
  assert.equal(count("put:"), 1, "a refusal isn't tried again")

  // Reading: ONE request, never resent, whatever went wrong; the owner checks the website first.
  const notFinished = "We couldn't finish reading that receipt. Check Accounting on the website before trying again, in case it was saved."
  for (const failure of [new TypeError("Network request failed"), new Error("Request timed out. Check connection and retry."), new Error("Something went wrong. Please try again.")]) {
    reset()
    registerError = failure
    await assert.rejects(uploadReceiptPhoto(photo, steps), (error: unknown) => error instanceof ReceiptReadingNotFinishedError && error.message === notFinished)
    assert.equal(count("register:"), 1, `${failure.message}: not resent`)
  }
  reset()
  registerReply = {}
  await assert.rejects(uploadReceiptPhoto(photo, steps), ReceiptReadingNotFinishedError, "a reply without a receipt is not shown as filed")
  assert.equal(count("register:"), 1)

  // Before reading, the server's own words are shown and trying again is safe.
  reset()
  await assert.rejects(
    uploadReceiptPhoto(photo, { ...steps, startUpload: async () => Promise.reject(new Error("Only photos and PDFs can be added as receipts")) }),
    (error: unknown) => !(error instanceof ReceiptReadingNotFinishedError) && (error as Error).message === "Only photos and PDFs can be added as receipts"
  )

  // --- Wiring ------------------------------------------------------------------------------------
  const api = read("mobile/src/lib/api.ts")
  assert.ok(api.includes('"/api/mobile/accountancy/status"'), "the entry asks the status route")
  assert.ok(api.includes('"/api/mobile/accountancy/receipts/upload"'))
  assert.ok(
    api.includes('"/api/mobile/accountancy/receipts", {\n      method: "POST", token, body: JSON.stringify(body), timeoutMs: RECEIPT_REGISTER_TIMEOUT_MS'),
    "reading gets its own timeout, not 15 seconds"
  )
  assert.ok(read("mobile/src/lib/receipt-upload.ts").includes("export const RECEIPT_REGISTER_TIMEOUT_MS = 70_000"), "one request, 70 seconds")
  const screen = read("mobile/src/components/add-receipt.tsx")
  assert.ok(screen.includes('response?.enabled === true'), "hidden unless the server says enabled")
  assert.ok(screen.includes('user?.role === "OWNER" && !viewingAs'), "owners only, never a View as login")
  assert.ok(screen.includes("Take a photo") && screen.includes("Choose a photo") && screen.includes("Add another"))
  assert.ok(screen.includes("Uploading…") && screen.includes("Reading your receipt…") && screen.includes("This can take up to 20 seconds."))
  assert.ok(screen.includes("ImageManipulator.manipulate(") && screen.includes("SaveFormat.JPEG"), "photos are resized and re-encoded (no location)")
  assert.ok(screen.includes("resizedReceiptProblem(resized.size)"), "the real resized size is checked before uploading")
  assert.ok(screen.includes("Start again with a photo") && screen.includes("instanceof ReceiptReadingNotFinishedError"), "no one-tap resend after a failed reading")
  const config = read("mobile/app.config.ts")
  assert.ok(/"expo-image-picker",\s*\{[^}]*microphonePermission: false/.test(config), "photos only: no microphone permission")

  console.log("mobile add a receipt logic: ok")
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
