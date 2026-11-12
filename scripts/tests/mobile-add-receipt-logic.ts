import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  RECEIPT_CONNECTION_DROPPED,
  RECEIPT_MAX_BYTES,
  RECEIPT_NOT_READ_SUMMARY,
  RECEIPT_TOO_BIG,
  type MobileReceipt,
  type ReceiptPhoto,
  type ReceiptUploadSteps,
  formatReceiptMoney,
  isUnreadReceipt,
  receiptMonthLabel,
  receiptPhotoFileName,
  receiptPhotoMimeType,
  receiptPhotoProblem,
  receiptResultLines,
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
  // Fields the app doesn't know yet, or missing optional ones, don't matter.
  assert.equal(receiptResultLines({ id: "r", folderMonth: "2026-11", extra: true } as MobileReceipt).summary, "Filed under November 2026")
  assert.equal(receiptResultLines({ supplier: "Tesco" }).summary, "Filed in Accounting: Tesco")

  // --- The three steps -------------------------------------------------------------------------
  const calls: string[] = []
  let putStatuses: number[] = []
  let registerErrors: unknown[] = []
  const steps: ReceiptUploadSteps = {
    startUpload: async (body) => {
      calls.push(`start:${JSON.stringify(body)}`)
      return { signedUploadUrl: "https://storage.test/upload?token=t", path: "accountancy/s/receipts/incoming/1-receipt.jpg", mimeType: "image/jpeg" }
    },
    putFile: async (url, file) => {
      calls.push(`put:${url}:${file.mimeType}`)
      const status = putStatuses.shift() ?? 200
      if (status === -1) throw new TypeError("Network request failed")
      return status
    },
    register: async (body) => {
      calls.push(`register:${JSON.stringify(body)}`)
      const error = registerErrors.shift()
      if (error) throw error
      return { receipt: receipt() }
    },
    wait: async () => undefined,
  }
  const reset = () => {
    calls.length = 0
    putStatuses = []
    registerErrors = []
  }

  reset()
  const stages: string[] = []
  let uploaded: string | null = null
  const filed = await uploadReceiptPhoto(photo, steps, { onStage: (stage) => stages.push(stage), onUploaded: (path) => (uploaded = path) })
  assert.equal(filed.id, "receipt-1")
  assert.deepEqual(stages, ["uploading", "reading"])
  assert.equal(uploaded, "accountancy/s/receipts/incoming/1-receipt.jpg")
  assert.deepEqual(calls, [
    `start:${JSON.stringify({ fileName: "receipt.jpg", contentType: "image/jpeg", size: 812_000 })}`,
    "put:https://storage.test/upload?token=t:image/jpeg",
    `register:${JSON.stringify({ path: "accountancy/s/receipts/incoming/1-receipt.jpg", originalFileName: "receipt.jpg" })}`,
  ])

  // Too big: nothing is asked of the server.
  reset()
  await assert.rejects(uploadReceiptPhoto({ ...photo, size: RECEIPT_MAX_BYTES + 1 }, steps), { message: RECEIPT_TOO_BIG })
  assert.equal(calls.length, 0)

  // Storage: a dropped connection is tried again; a retry that finds the file already there is fine.
  reset()
  putStatuses = [-1, 409]
  await uploadReceiptPhoto(photo, steps)
  assert.equal(calls.filter((call) => call.startsWith("put:")).length, 2)
  assert.equal(calls.filter((call) => call.startsWith("register:")).length, 1)
  reset()
  putStatuses = [-1, -1, -1]
  await assert.rejects(uploadReceiptPhoto(photo, steps), { message: RECEIPT_CONNECTION_DROPPED })
  assert.equal(calls.filter((call) => call.startsWith("register:")).length, 0, "nothing is filed when the upload never landed")
  reset()
  putStatuses = [403]
  await assert.rejects(uploadReceiptPhoto(photo, steps), { message: "The upload failed (storage error 403). Please try again." })
  assert.equal(calls.filter((call) => call.startsWith("put:")).length, 1, "a refusal isn't tried again")

  // Reading: a lost connection is asked once more (the server never files the same upload twice);
  // the server's own words are shown as they are.
  reset()
  registerErrors = [new TypeError("Network request failed")]
  await uploadReceiptPhoto(photo, steps)
  assert.equal(calls.filter((call) => call.startsWith("register:")).length, 2)
  reset()
  registerErrors = [new Error("Accounting is not switched on for this studio.")]
  await assert.rejects(uploadReceiptPhoto(photo, steps), { message: "Accounting is not switched on for this studio." })
  assert.equal(calls.filter((call) => call.startsWith("register:")).length, 1)

  // Try again after a failed reading: no second upload, the same path again.
  reset()
  await uploadReceiptPhoto(photo, steps, { uploadedPath: "accountancy/s/receipts/incoming/1-receipt.jpg" })
  assert.deepEqual(calls, [`register:${JSON.stringify({ path: "accountancy/s/receipts/incoming/1-receipt.jpg", originalFileName: "receipt.jpg" })}`])

  // A reply without a receipt is not shown as filed.
  reset()
  await assert.rejects(uploadReceiptPhoto(photo, { ...steps, register: async () => ({}) as { receipt: MobileReceipt } }), {
    message: "Something went wrong. Please try again.",
  })

  // --- Wiring ------------------------------------------------------------------------------------
  const api = read("mobile/src/lib/api.ts")
  assert.ok(api.includes('"/api/mobile/accountancy/status"'), "the entry asks the status route")
  assert.ok(api.includes('"/api/mobile/accountancy/receipts/upload"'))
  assert.ok(api.includes('"/api/mobile/accountancy/receipts", {\n      method: "POST", token, body: JSON.stringify(body), timeoutMs: 60_000'), "reading gets a minute, not 15 seconds")
  const screen = read("mobile/src/components/add-receipt.tsx")
  assert.ok(screen.includes('response?.enabled === true'), "hidden unless the server says enabled")
  assert.ok(screen.includes('user?.role === "OWNER" && !viewingAs'), "owners only, never a View as login")
  assert.ok(screen.includes("Take a photo") && screen.includes("Choose a photo") && screen.includes("Add another"))
  assert.ok(screen.includes("Uploading…") && screen.includes("Reading your receipt…") && screen.includes("This can take up to 20 seconds."))
  const config = read("mobile/app.config.ts")
  assert.ok(/"expo-image-picker",\s*\{[^}]*microphonePermission: false/.test(config), "photos only: no microphone permission")

  console.log("mobile add a receipt logic: ok")
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
