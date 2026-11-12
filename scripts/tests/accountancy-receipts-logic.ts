import assert from "node:assert/strict"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import {
  buildReceiptFileName,
  chooseReceiptCurrency,
  decideReceipt,
  folderMonthOf,
  incomingReceiptPath,
  isAcceptableManualReceiptDate,
  isIncomingReceiptPath,
  isPlausibleReceiptDate,
  normalizeReceiptMimeType,
  parseAiReceiptReply,
  readExifPhotoDate,
  receiptStoragePath,
  RECEIPT_FILE_NAME_MAX,
  safeFileNamePart,
  sniffReceiptMimeType,
} from "../../src/lib/accountancy/receipt-logic"

// Receipts (Accountancy, Nov 2026): snap a photo, the date is read, the file is renamed
// "<date> <Type> - <Supplier>.<ext>" and filed in its month's folder.

const today = "2026-11-04"

// --- File names ----------------------------------------------------------------------------------
assert.equal(
  buildReceiptFileName({ date: "2026-11-03", category: "RENT", supplier: "Main Street Properties", extension: "jpg" }),
  "2026-11-03 Rent - Main Street Properties.jpg"
)
// Unknown type -> "Receipt"; unknown supplier -> left out.
assert.equal(buildReceiptFileName({ date: "2026-11-03", category: "OTHER", supplier: null, extension: "pdf" }), "2026-11-03 Receipt.pdf")
assert.equal(buildReceiptFileName({ date: "2026-11-03", category: "NOT_A_TYPE", supplier: "  ", extension: "PDF" }), "2026-11-03 Receipt.pdf")
// Odd characters: slashes, accents, emoji, quotes, colons are made safe.
assert.equal(
  buildReceiptFileName({ date: "2026-11-03", category: "SUPPLIES", supplier: 'Café Ní Bhriain / "Dún" Ltd: 🧾', extension: "jpg" }),
  "2026-11-03 Supplies - Cafe Ni Bhriain Dun Ltd.jpg"
)
assert.equal(safeFileNamePart("../../etc/passwd"), "etc passwd")
assert.equal(safeFileNamePart("M&S (Enniskillen)"), "M&S (Enniskillen)")
// Long supplier: trimmed so the whole name stays within the limit, extension kept.
const long = buildReceiptFileName({ date: "2026-11-03", category: "UTILITIES", supplier: "Electric Ireland ".repeat(20), extension: "png" })
assert.ok(long.length <= RECEIPT_FILE_NAME_MAX, `too long: ${long.length}`)
assert.ok(long.startsWith("2026-11-03 Utilities - Electric Ireland"))
assert.ok(long.endsWith(".png") && !long.endsWith(" .png"))

// --- Folders and paths ---------------------------------------------------------------------------
assert.equal(folderMonthOf("2026-11-03"), "2026-11")
assert.equal(folderMonthOf("2025-12-31"), "2025-12")
assert.equal(
  receiptStoragePath("studio1", "2026-11", "r1", "2026-11-03 Rent.jpg"),
  "accountancy/studio1/receipts/2026-11/r1/2026-11-03 Rent.jpg"
)
const incoming = incomingReceiptPath("studio1", "1730000000-abc123", "IMG_0042 (1).HEIC", "image/heic")
assert.equal(incoming, "accountancy/studio1/receipts/incoming/1730000000-abc123/IMG-0042-1-.heic")
assert.equal(isIncomingReceiptPath("studio1", incoming), true)
assert.equal(isIncomingReceiptPath("studio2", incoming), false, "another studio's upload")
assert.equal(isIncomingReceiptPath("studio1", "accountancy/studio1/receipts/incoming/../../x/a.jpg"), false)
assert.equal(isIncomingReceiptPath("studio1", "studio/studio1/misc/a.jpg"), false)

// --- File types ----------------------------------------------------------------------------------
assert.equal(normalizeReceiptMimeType("image/jpeg", "a.jpg"), "image/jpeg")
assert.equal(normalizeReceiptMimeType("", "IMG_1.HEIC"), "image/heic", "phones sometimes send no type")
assert.equal(normalizeReceiptMimeType("application/pdf", "bill.pdf"), "application/pdf")
assert.equal(normalizeReceiptMimeType("text/html", "evil.html"), null)
assert.equal(normalizeReceiptMimeType("text/html", "evil.jpg"), null, "a stated wrong type is not overruled by the name")
assert.equal(sniffReceiptMimeType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg")
assert.equal(sniffReceiptMimeType(new TextEncoder().encode("%PDF-1.7 ...")), "application/pdf")
assert.equal(sniffReceiptMimeType(new TextEncoder().encode("<html><script>")), null)
const heic = new Uint8Array(16)
heic.set(new TextEncoder().encode("ftypheic"), 4)
assert.equal(sniffReceiptMimeType(heic), "image/heic")

// --- Photo date (EXIF) ---------------------------------------------------------------------------
function tiffBlock(little: boolean, dateOriginal: string | null, plainDate: string | null) {
  // IFD0 at 8: [DateTime 0x0132?] [ExifIFD pointer 0x8769]; Exif IFD: [DateTimeOriginal 0x9003?]
  const bytes: number[] = []
  const u16 = (value: number) => (little ? [value & 0xff, value >> 8] : [value >> 8, value & 0xff])
  const u32 = (value: number) =>
    little
      ? [value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff, (value >>> 24) & 0xff]
      : [(value >>> 24) & 0xff, (value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff]
  const ifd0Count = plainDate ? 2 : 1
  const ifd0Size = 2 + ifd0Count * 12 + 4
  const exifOffset = 8 + ifd0Size
  const exifCount = dateOriginal ? 1 : 0
  const exifSize = 2 + exifCount * 12 + 4
  let dataOffset = exifOffset + exifSize
  const data: number[] = []
  const ascii = (value: string) => [...new TextEncoder().encode(value), 0]

  bytes.push(...(little ? [0x49, 0x49] : [0x4d, 0x4d]), ...u16(42), ...u32(8))
  bytes.push(...u16(ifd0Count))
  if (plainDate) {
    bytes.push(...u16(0x0132), ...u16(2), ...u32(20), ...u32(dataOffset))
    data.push(...ascii(plainDate))
    dataOffset += 20
  }
  bytes.push(...u16(0x8769), ...u16(4), ...u32(1), ...u32(exifOffset), ...u32(0))
  bytes.push(...u16(exifCount))
  if (dateOriginal) {
    bytes.push(...u16(0x9003), ...u16(2), ...u32(20), ...u32(dataOffset))
    data.push(...ascii(dateOriginal))
  }
  bytes.push(...u32(0), ...data)
  return bytes
}
function jpegWithExif(tiff: number[]) {
  const app1 = [...new TextEncoder().encode("Exif\0\0"), ...tiff]
  const length = app1.length + 2
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xe1, length >> 8, length & 0xff, ...app1, 0xff, 0xda, 0x00, 0x02, 0xff, 0xd9])
}
assert.equal(readExifPhotoDate(jpegWithExif(tiffBlock(true, "2026:11:03 09:41:07", null))), "2026-11-03", "iPhone (little-endian)")
assert.equal(readExifPhotoDate(jpegWithExif(tiffBlock(false, "2026:10:31 18:00:00", null))), "2026-10-31", "big-endian camera")
assert.equal(readExifPhotoDate(jpegWithExif(tiffBlock(true, null, "2026:09:15 12:00:00"))), "2026-09-15", "falls back to DateTime")
assert.equal(readExifPhotoDate(jpegWithExif(tiffBlock(true, "0000:00:00 00:00:00", null))), null, "blank camera clock")
assert.equal(readExifPhotoDate(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0x00, 0x02])), null, "no EXIF")
assert.equal(readExifPhotoDate(new TextEncoder().encode("%PDF-1.4")), null, "not a JPEG")
// Cut-off file: no crash.
const cut = jpegWithExif(tiffBlock(true, "2026:11:03 09:41:07", null))
assert.equal(readExifPhotoDate(cut.subarray(0, 40)), null)

// --- Plausible dates -----------------------------------------------------------------------------
assert.equal(isPlausibleReceiptDate("2026-11-04", today), true)
assert.equal(isPlausibleReceiptDate("2026-11-06", today), true, "2 days ahead is fine (time zones, post-dated)")
assert.equal(isPlausibleReceiptDate("2026-11-07", today), false, "3 days ahead is not")
assert.equal(isPlausibleReceiptDate("2024-11-05", today), true)
assert.equal(isPlausibleReceiptDate("2024-10-01", today), false, "older than 2 years")
assert.equal(isPlausibleReceiptDate("2026-02-30", today), false, "not a real day")
assert.equal(isPlausibleReceiptDate("03/11/2026", today), false)

// Dates typed by the owner.
assert.equal(isAcceptableManualReceiptDate("2026-11-03", today), true)
assert.equal(isAcceptableManualReceiptDate("2019-04-30", today), true, "old receipts can be filed by hand")
assert.equal(isAcceptableManualReceiptDate("0202-11-03", today), false, "typo year")
assert.equal(isAcceptableManualReceiptDate("2027-11-04", today), true, "a year ahead")
assert.equal(isAcceptableManualReceiptDate("2027-11-05", today), false)
assert.equal(isAcceptableManualReceiptDate("2026-02-29", today), false)

// --- AI replies ----------------------------------------------------------------------------------
const good = parseAiReceiptReply(
  '{"date":"2026-11-03","supplier":"  Main Street   Properties ","total":1250,"vat":0,"currency":"EUR","category":"RENT"}',
  today
)
assert.deepEqual(good, {
  date: "2026-11-03",
  supplier: "Main Street Properties",
  totalMinor: 125000,
  vatMinor: 0,
  currency: "eur",
  category: "RENT",
  ignored: [],
})
// Text around the JSON is tolerated.
assert.equal(parseAiReceiptReply('Here it is: {"date":"2026-11-01","supplier":null,"total":12.5,"vat":2.34,"currency":"GBP","category":"SUPPLIES"}', today)?.vatMinor, 234)
// Malformed.
assert.equal(parseAiReceiptReply("I can't read this receipt", today), null)
assert.equal(parseAiReceiptReply('{"date": "2026-11-01",', today), null)
assert.equal(parseAiReceiptReply("[1,2,3]", today), null)
// Implausible dates are thrown away.
assert.equal(parseAiReceiptReply('{"date":"2031-01-01","category":"RENT"}', today)?.date, null)
assert.equal(parseAiReceiptReply('{"date":"2019-05-01","category":"RENT"}', today)?.date, null)
assert.equal(parseAiReceiptReply('{"date":"03/11/2026","category":"RENT"}', today)?.date, null)
assert.deepEqual(parseAiReceiptReply('{"date":"2031-01-01","category":"RENT"}', today)?.ignored, ["date:2031-01-01"])
// Wrong currency, silly numbers, unknown category.
const odd = parseAiReceiptReply('{"date":null,"supplier":"X","total":-4,"vat":9,"currency":"USD","category":"PIZZA"}', today)
assert.equal(odd?.currency, null)
assert.equal(odd?.totalMinor, null)
assert.equal(odd?.vatMinor, null, "VAT without a total, or more than the total, is dropped")
assert.equal(odd?.category, "OTHER")
assert.equal(odd?.supplier, null, "one-letter supplier")
assert.equal(parseAiReceiptReply('{"total":10,"vat":12,"category":"RENT"}', today)?.vatMinor, null)

// --- Deciding --------------------------------------------------------------------------------------
const both = ["gbp", "eur"]
assert.deepEqual(chooseReceiptCurrency("eur", both), { currency: "eur", mismatch: false })
assert.deepEqual(chooseReceiptCurrency(null, both), { currency: null, mismatch: false })
assert.deepEqual(chooseReceiptCurrency(null, ["eur"]), { currency: "eur", mismatch: false })
assert.deepEqual(chooseReceiptCurrency("gbp", ["eur"]), { currency: "eur", mismatch: true })

const base = { aiFailed: false, photoDate: null, uploadDate: today, today, businessCurrencies: both }
// AI found everything: READ, dated by the AI.
const byAi = decideReceipt({ ...base, ai: good })
assert.equal(byAi.readStatus, "READ")
assert.equal(byAi.readSource, "ai")
assert.equal(byAi.folderMonth, "2026-11")
assert.equal(byAi.currency, "eur")
// No AI, photo date, one business: dated by the photo, but the owner is asked to check the date.
const byPhoto = decideReceipt({ ...base, ai: null, photoDate: "2026-10-30", businessCurrencies: ["eur"] })
assert.equal(byPhoto.readStatus, "NEEDS_CHECK")
assert.equal(byPhoto.readSource, "photo")
assert.equal(byPhoto.folderMonth, "2026-10")
assert.deepEqual(byPhoto.problems, ["photo_date"])
// Photo date but two businesses and no currency: needs a look (which business?).
const twoBusinesses = decideReceipt({ ...base, ai: null, photoDate: "2026-10-30" })
assert.equal(twoBusinesses.readStatus, "NEEDS_CHECK")
assert.ok(twoBusinesses.problems.includes("no_business"))
// Nothing found: upload date, NEEDS_CHECK.
const nothing = decideReceipt({ ...base, ai: null, businessCurrencies: ["eur"] })
assert.equal(nothing.receiptDate, today)
assert.equal(nothing.readSource, "upload")
assert.equal(nothing.readStatus, "NEEDS_CHECK")
assert.deepEqual(nothing.problems, ["no_date"])
// AI failed and no photo date: FAILED (still filed under the upload date).
const failed = decideReceipt({ ...base, ai: null, aiFailed: true, businessCurrencies: ["eur"] })
assert.equal(failed.readStatus, "FAILED")
assert.equal(failed.folderMonth, "2026-11")
// AI read but no date: photo date is used.
const aiNoDate = decideReceipt({ ...base, ai: { ...good!, date: null }, photoDate: "2026-11-01" })
assert.equal(aiNoDate.receiptDate, "2026-11-01")
assert.equal(aiNoDate.supplier, "Main Street Properties")
// A wrong camera clock is ignored.
const badClock = decideReceipt({ ...base, ai: null, photoDate: "2015-01-01", businessCurrencies: ["eur"] })
assert.equal(badClock.readSource, "upload")
// Pounds on a euro-only studio: filed under the only business, but flagged.
const mismatch = decideReceipt({ ...base, ai: { ...good!, currency: "gbp" }, businessCurrencies: ["eur"] })
assert.equal(mismatch.currency, "eur")
assert.equal(mismatch.readStatus, "NEEDS_CHECK")
assert.ok(mismatch.problems.includes("currency_mismatch"))

// --- Delete and remove ask "are you sure?" on the page, never with the browser's own pop-up ------
// Some in-app browsers never show window.confirm and answer "no" for it, so the button did nothing
// (12 Nov 2026: a receipt could not be deleted). Accounting uses useConfirm() instead.
{
  const files: string[] = []
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) walk(path)
      else if (path.endsWith(".tsx")) files.push(path)
    }
  }
  walk("src/components/accountancy")
  assert.ok(files.length > 10, "found the Accounting screens")
  for (const file of files) {
    const code = readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => !line.trim().startsWith("//"))
      .join("\n")
    assert.doesNotMatch(code, /window\.(confirm|alert|prompt)\(/, `${file} must not use a browser pop-up`)
  }
  for (const file of ["receipts-section.tsx", "costs-section.tsx", "wages-section.tsx"]) {
    const code = readFileSync(join("src/components/accountancy", file), "utf8")
    assert.match(code, /const \{ confirm, confirmDialog \} = useConfirm\(\)/, `${file} asks on the page`)
    assert.match(code, /\{confirmDialog\}/, `${file} shows the question`)
    assert.match(code, /await confirm\(/, `${file} waits for the answer before deleting`)
  }
  const dialog = readFileSync("src/components/accountancy/confirm-dialog.tsx", "utf8")
  assert.match(dialog, /onOpenChange=\{\(next\) => !next && answer\(false\)\}/, "closing the box any other way means no")
  assert.equal((dialog.match(/answer\(true\)/g) ?? []).length, 1, "only one thing means yes: the red button")
  assert.ok(dialog.indexOf("Cancel\n") > 0 && dialog.indexOf("Cancel\n") < dialog.indexOf("bg-red-600"), "Cancel comes first, so it has the focus when the box opens")
  assert.match(dialog, /if \(Date\.now\(\) - openedAt\.current < CONFIRM_ARMING_MS\) return\s*answer\(true\)/, "a double-tap cannot land on the red button as the box opens")
  assert.match(dialog, /export const CONFIRM_ARMING_MS = 400/)
}

console.log("accountancy receipts logic: all checks passed")
