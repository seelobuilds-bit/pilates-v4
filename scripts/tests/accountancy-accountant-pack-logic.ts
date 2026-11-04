import assert from "node:assert/strict"
import {
  ACCOUNTANT_PACK_MAX_BYTES,
  accountantPackDueMonth,
  accountantPackFileName,
  accountantPackLastMonth,
  accountantPackMonthChoices,
  accountantPackSubject,
  attachmentBytes,
  buildAccountantPackEmail,
  businessTitle,
  isSendableAccountantMonth,
  nextAccountantPackText,
  packBusinessFigures,
  plainAccountantPackError,
  planReceiptAttachments,
  safePackFileName,
  uniquePackFileNames,
} from "../../src/lib/accountancy/accountant-pack"
import {
  DEFAULT_ACCOUNTANT_SETTINGS,
  cleanAccountantEmails,
  isValidEmailAddress,
  ordinalDay,
  validateAccountantSettingsInput,
} from "../../src/lib/accountancy/accountant-settings"
import type { AccountancyBusinessMonth } from "../../src/lib/accountancy/month-summary"
import type { AccountantExportCurrencyTotals } from "../../src/lib/reporting/accountant-export"

// The accountant's monthly pack (Accountancy, Nov 2026): when it is due, what fits in the email,
// file names, and one block per business that never mixes euro and sterling.

const at = (iso: string) => new Date(iso)
const LONDON = "Europe/London"
const DUBLIN = "Europe/Dublin"

// ----------------------------------------------------------------------------- When it is due

{
  // 5 Nov, send day 5: October is due.
  assert.equal(accountantPackDueMonth({ now: at("2026-11-05T07:00:00Z"), timeZone: LONDON, sendDay: 5, lastSentMonth: null }), "2026-10")
  assert.equal(accountantPackDueMonth({ now: at("2026-11-05T07:00:00Z"), timeZone: DUBLIN, sendDay: 5, lastSentMonth: "2026-09" }), "2026-10")
  // 4 Nov: not yet.
  assert.equal(accountantPackDueMonth({ now: at("2026-11-04T07:00:00Z"), timeZone: LONDON, sendDay: 5, lastSentMonth: null }), null)
  // After the day (missed days, or switched on later): still due.
  assert.equal(accountantPackDueMonth({ now: at("2026-11-20T07:00:00Z"), timeZone: DUBLIN, sendDay: 5, lastSentMonth: "2026-09" }), "2026-10")
  // Already sent: never twice.
  assert.equal(accountantPackDueMonth({ now: at("2026-11-06T07:00:00Z"), timeZone: LONDON, sendDay: 5, lastSentMonth: "2026-10" }), null)
  assert.equal(accountantPackDueMonth({ now: at("2026-11-30T07:00:00Z"), timeZone: LONDON, sendDay: 1, lastSentMonth: "2026-10" }), null)
}

{
  // Year rollover: 1 Jan 2027 sends December 2026.
  assert.equal(accountantPackDueMonth({ now: at("2027-01-01T07:00:00Z"), timeZone: DUBLIN, sendDay: 1, lastSentMonth: "2026-11" }), "2026-12")
  assert.equal(accountantPackDueMonth({ now: at("2027-01-05T07:00:00Z"), timeZone: LONDON, sendDay: 5, lastSentMonth: "2026-12" }), null)
  // Month rollover by time zone: 23:30 UTC on 31 Oct is already 1 Nov... only in summer time. On
  // 31 Oct 2026 the clocks have gone back (25 Oct), so 23:30 UTC is still 31 Oct in London/Dublin.
  assert.equal(accountantPackDueMonth({ now: at("2026-10-31T23:30:00Z"), timeZone: LONDON, sendDay: 1, lastSentMonth: "2026-08" }), "2026-09")
  // 30 Apr 23:30 UTC is 1 May 00:30 in summer time: April becomes "last month".
  assert.equal(accountantPackDueMonth({ now: at("2026-04-30T23:30:00Z"), timeZone: DUBLIN, sendDay: 1, lastSentMonth: "2026-03" }), "2026-04")
  assert.equal(accountantPackDueMonth({ now: at("2026-04-30T23:30:00Z"), timeZone: "UTC", sendDay: 1, lastSentMonth: "2026-03" }), null)
  assert.equal(accountantPackLastMonth(at("2026-04-30T23:30:00Z"), DUBLIN), "2026-04")
  assert.equal(accountantPackLastMonth(at("2027-01-01T00:30:00Z"), LONDON), "2026-12")
}

{
  // Send day 28 in February (2027 is not a leap year).
  assert.equal(accountantPackDueMonth({ now: at("2027-02-27T07:00:00Z"), timeZone: LONDON, sendDay: 28, lastSentMonth: "2026-12" }), null)
  assert.equal(accountantPackDueMonth({ now: at("2027-02-28T07:00:00Z"), timeZone: LONDON, sendDay: 28, lastSentMonth: "2026-12" }), "2027-01")
  // Leap year 2028: 28 Feb still sends, 29 Feb too if missed.
  assert.equal(accountantPackDueMonth({ now: at("2028-02-29T07:00:00Z"), timeZone: DUBLIN, sendDay: 28, lastSentMonth: "2027-12" }), "2028-01")
}

{
  const base = { timeZone: DUBLIN, sendDay: 5, isEnabled: true, hasEmails: true }
  assert.equal(nextAccountantPackText({ ...base, now: at("2026-11-02T10:00:00Z"), lastSentMonth: "2026-09" }), "October's pack goes on 5 November.")
  assert.equal(nextAccountantPackText({ ...base, now: at("2026-11-06T10:00:00Z"), lastSentMonth: "2026-10" }), "November's pack goes on 5 December.")
  assert.equal(nextAccountantPackText({ ...base, now: at("2026-12-20T10:00:00Z"), lastSentMonth: "2026-11" }), "December's pack goes on 5 January.")
  // Due already: the daily run (07:00 UTC) sends it this morning or tomorrow morning.
  assert.equal(nextAccountantPackText({ ...base, now: at("2026-11-10T10:00:00Z"), lastSentMonth: "2026-09" }), "October's pack goes tomorrow morning.")
  assert.equal(nextAccountantPackText({ ...base, now: at("2026-11-10T05:00:00Z"), lastSentMonth: "2026-09" }), "October's pack goes this morning.")
  assert.match(nextAccountantPackText({ ...base, isEnabled: false, now: at("2026-11-10T10:00:00Z"), lastSentMonth: null }), /^Off\. Nothing goes/)
  assert.match(nextAccountantPackText({ ...base, isEnabled: false, hasEmails: false, now: at("2026-11-10T10:00:00Z"), lastSentMonth: null }), /^Off\. Add your accountant's email address/)
  assert.match(nextAccountantPackText({ ...base, hasEmails: false, now: at("2026-11-10T10:00:00Z"), lastSentMonth: null }), /email address/)
}

{
  // Sending by hand: only finished months, the last 12, in the studio's time zone.
  const now = at("2026-11-04T12:00:00Z")
  const months = accountantPackMonthChoices(now, DUBLIN)
  assert.equal(months.length, 12)
  assert.equal(months[0], "2026-10")
  assert.equal(months[11], "2025-11")
  assert.ok(isSendableAccountantMonth("2026-10", now, DUBLIN))
  assert.ok(isSendableAccountantMonth("2025-11", now, DUBLIN))
  assert.ok(!isSendableAccountantMonth("2026-11", now, DUBLIN), "this month has not finished")
  assert.ok(!isSendableAccountantMonth("2026-12", now, DUBLIN))
  assert.ok(!isSendableAccountantMonth("2025-10", now, DUBLIN), "more than 12 months ago")
  for (const bad of ["2026-13", "2026-1", "26-10", "", null, 202610, "2026-10'--"]) {
    assert.ok(!isSendableAccountantMonth(bad, now, DUBLIN), `${String(bad)} should be refused`)
  }
  // 23:30 UTC on 31 Dec is already 1 Jan in Dublin? No (winter, UTC+0); in Sydney it is.
  assert.equal(accountantPackMonthChoices(at("2026-12-31T23:30:00Z"), DUBLIN)[0], "2026-11")
  assert.equal(accountantPackMonthChoices(at("2026-12-31T23:30:00Z"), "Australia/Sydney")[0], "2026-12")
}

// ----------------------------------------------------------------------------- Files

{
  assert.equal(accountantPackFileName("2026-10", "Shapecrest - Donegal Town", "sales"), "2026-10 Shapecrest - Donegal Town sales.csv")
  assert.equal(accountantPackFileName("2026-10", "Reformed Enniskillen", "statement"), "2026-10 Reformed Enniskillen statement.html")
  assert.equal(accountantPackFileName("2026-10", "Reformed", "costs"), "2026-10 Reformed costs.csv")
  assert.equal(accountantPackFileName("2026-10", "Reformed", "wages"), "2026-10 Reformed wages.csv")
  assert.equal(accountantPackFileName("2026-10", "A/B: \"Pilates\"", "sales"), "2026-10 A-B- -Pilates- sales.csv")
  assert.equal(safePackFileName("..\\secret\u0000.pdf"), "-secret.pdf")
  assert.equal(safePackFileName("   "), "file")
  assert.deepEqual(uniquePackFileNames(["receipt.pdf", "Receipt.pdf", "receipt.pdf", "notes"]), [
    "receipt.pdf",
    "Receipt (2).pdf",
    "receipt (3).pdf",
    "notes",
  ])
}

// ----------------------------------------------------------------------------- What fits

{
  const MB = 1024 * 1024
  const receipts = [
    { id: "a", sizeBytes: 10 * MB },
    { id: "b", sizeBytes: 15 * MB },
    { id: "c", sizeBytes: 8 * MB },
    { id: "d", sizeBytes: 2 * MB },
  ]
  const plan = planReceiptAttachments(receipts, 28 * MB)
  // Oldest first: a and b fit (25 MB), c doesn't, d still does.
  assert.deepEqual(plan.attach.map((receipt) => receipt.id), ["a", "b", "d"])
  assert.deepEqual(plan.tooBig.map((receipt) => receipt.id), ["c"])
  assert.equal(plan.bytesLeft, 1 * MB)
  assert.deepEqual(planReceiptAttachments(receipts, 0).attach, [])
  assert.deepEqual(planReceiptAttachments(receipts, -5).tooBig.length, 4)
  assert.deepEqual(planReceiptAttachments([], 10).attach, [])
  // The provider allows 40 MB once encoded (a third bigger): the budget stays under it.
  assert.ok((ACCOUNTANT_PACK_MAX_BYTES * 4) / 3 < 40 * 1000 * 1000)
  assert.equal(attachmentBytes("€"), 3)
  assert.equal(attachmentBytes(Buffer.alloc(7)), 7)
}

// ----------------------------------------------------------------------------- One block per business

const gbpSales: AccountantExportCurrencyTotals = {
  currency: "gbp",
  sales: { count: 40, minor: 300000 },
  refunds: { count: 1, minor: 2000 },
  netMinor: 298000,
  inStudio: { count: 0, minor: 0 },
  vat: { ratePercent: 20, minor: 49667, exVatMinor: 248333 },
  paidInto: [],
}

const eurSummary: AccountancyBusinessMonth = {
  businessKey: "eur",
  currency: "eur",
  month: "2026-10",
  salesVatRatePercent: 13.5,
  income: { sources: [], salesMinor: 500000, refundsMinor: 5000, netMinor: 495000, vatMinor: 58899 },
  costs: { byCategory: [], grossMinor: 250000, vatMinor: 10000, wagesMinor: 150000 },
  profitMinor: 196101,
  vatToPayMinor: 48899,
}

{
  const eur = packBusinessFigures({
    business: { key: "eur", name: "Shapecrest - Donegal Town", currency: "eur" },
    month: "2026-10",
    salesTotals: null,
    summaryRow: eurSummary,
    receiptsAttached: 3,
  })
  assert.equal(eur.source, "summary")
  const eurText = eur.lines.map((line) => `${line.label}=${line.value}`).join("|")
  assert.match(eurText, /Sales=€5,000\.00/)
  assert.match(eurText, /Refunds=-€50\.00/)
  assert.match(eurText, /Net sales=€4,950\.00/)
  assert.match(eurText, /VAT on sales=€588\.99/)
  assert.match(eurText, /VAT on costs=€100\.00/)
  assert.match(eurText, /VAT to pay=€488\.99/)
  assert.match(eurText, /Costs \(incl\. VAT\)=€1,000\.00/)
  assert.match(eurText, /Wages=€1,500\.00/)
  assert.match(eurText, /Profit \(VAT taken out\)=€1,961\.01/)
  assert.match(eurText, /Receipts attached=3/)
  assert.doesNotMatch(eurText, /£/)

  // No profit figures for sterling yet: just the sales lines from the statement.
  const gbp = packBusinessFigures({
    business: { key: "gbp", name: "Reformed Enniskillen", currency: "gbp" },
    month: "2026-10",
    salesTotals: gbpSales,
    summaryRow: null,
    receiptsAttached: 0,
  })
  assert.equal(gbp.source, "sales")
  const gbpText = gbp.lines.map((line) => `${line.label}=${line.value}`).join("|")
  assert.match(gbpText, /Sales \(40\)=£3,000\.00/)
  assert.match(gbpText, /Refunds \(1\)=-£20\.00/)
  assert.match(gbpText, /Net sales=£2,980\.00/)
  assert.match(gbpText, /VAT on sales at 20%=£496\.67/)
  assert.doesNotMatch(gbpText, /€|Costs|Wages|Profit/)

  // A euro summary row or sales total is never shown under the sterling business.
  const crossed = packBusinessFigures({
    business: { key: "gbp", name: "Reformed Enniskillen", currency: "gbp" },
    month: "2026-10",
    salesTotals: { ...gbpSales, currency: "eur" },
    summaryRow: eurSummary,
    receiptsAttached: 0,
  })
  assert.equal(crossed.source, "none")
  assert.doesNotMatch(crossed.lines.map((line) => line.value).join(" "), /€/)
  // A summary row for another month is ignored.
  assert.equal(
    packBusinessFigures({ business: { key: "eur", name: "X", currency: "eur" }, month: "2026-09", summaryRow: eurSummary, receiptsAttached: 0 }).source,
    "none"
  )
  // No VAT rate set: no VAT line, plain "Profit".
  const noVat = packBusinessFigures({
    business: { key: "eur", name: "X", currency: "eur" },
    month: "2026-10",
    summaryRow: { ...eurSummary, income: { ...eurSummary.income, vatMinor: null } },
    receiptsAttached: 0,
  })
  assert.ok(!noVat.lines.some((line) => line.label.startsWith("VAT")))
  assert.ok(noVat.lines.some((line) => line.label === "Profit"))

  const email = buildAccountantPackEmail({
    studioName: "Reformed",
    month: "2026-10",
    accountantName: "Sinead",
    branding: { studioName: "Reformed", primaryColor: "#7c3aed" },
    businesses: [gbp, eur],
    attachmentNames: ["2026-10 Reformed Enniskillen sales.csv", "2026-10 Shapecrest - Donegal Town sales.csv"],
    receiptsTooBig: ["big scan.pdf"],
    receiptsUnreadable: [],
    receiptsWithoutBusiness: 0,
    receiptsUrl: "https://www.thecurrent.app/studio/reports/accountancy#receipts",
    includeReceipts: true,
    isTest: false,
  })
  assert.equal(email.subject, "Reformed: accounts for October 2026")
  assert.match(email.text, /Hi Sinead,/)
  assert.match(email.text, /trades as 2 businesses/)
  assert.match(email.text, /Reformed Enniskillen \(GBP\)/)
  assert.match(email.text, /Shapecrest - Donegal Town \(EUR\)/)
  assert.match(email.text, /Sent by CURRENT for Reformed\. Card fees are on the Stripe statement\./)
  assert.match(email.text, /big scan\.pdf/)
  assert.match(email.text, /Reformed can download it from the Receipts tab in CURRENT \(studio login needed\)/)
  assert.match(email.html, /studio\/reports\/accountancy#receipts/)
  assert.doesNotMatch(email.text, /TEST/)
  // Each block holds only its own currency.
  const gbpBlock = email.text.slice(email.text.indexOf("Reformed Enniskillen (GBP)"), email.text.indexOf("Shapecrest - Donegal Town (EUR)"))
  assert.match(gbpBlock, /£/)
  assert.doesNotMatch(gbpBlock, /€/)
  const eurBlock = email.text.slice(email.text.indexOf("Shapecrest - Donegal Town (EUR)"), email.text.indexOf("Attached:"))
  assert.match(eurBlock, /€/)
  assert.doesNotMatch(eurBlock, /£/)
  assert.match(email.text, /costs and wages for this business aren't in CURRENT yet/i)

  const test = buildAccountantPackEmail({
    studioName: "Riverflow <Studio>",
    month: "2026-10",
    accountantName: null,
    branding: {},
    businesses: [eur],
    attachmentNames: ["2026-10 X sales.csv"],
    receiptsTooBig: [],
    receiptsUnreadable: ["a.jpg"],
    receiptsWithoutBusiness: 1,
    includeReceipts: false,
    isTest: true,
  })
  assert.equal(test.subject, "TEST - Riverflow <Studio>: accounts for October 2026")
  assert.equal(accountantPackSubject({ studioName: "X", month: "2026-12", isTest: false }), "X: accounts for December 2026")
  assert.match(test.text, /TEST\. Only you got this email/)
  assert.match(test.text, /Hello,/)
  assert.match(test.text, /statements and spreadsheets are attached/)
  assert.match(test.text, /a\.jpg/)
  assert.match(test.text, /can download it from the Receipts tab/)
  assert.doesNotMatch(test.text, /studio login needed/)
  assert.doesNotMatch(test.html, /<Studio>/)
  assert.doesNotMatch(test.text, /trades as/)

  // No sales and no payment accounts: a plain line, not an empty email.
  const empty = buildAccountantPackEmail({
    studioName: "New Studio",
    month: "2026-10",
    accountantName: null,
    branding: {},
    businesses: [],
    attachmentNames: [],
    receiptsTooBig: [],
    receiptsUnreadable: [],
    receiptsWithoutBusiness: 0,
    includeReceipts: true,
    isTest: false,
  })
  assert.match(empty.text, /No sales were recorded in CURRENT for October 2026\./)
  assert.equal(businessTitle({ name: "Reformed Enniskillen", currency: "gbp" }), "Reformed Enniskillen (GBP)")
  assert.equal(businessTitle({ name: "New Studio (sterling)", currency: "gbp" }), "New Studio (sterling, GBP)")
  // Receipts switched on but none attached: the email doesn't claim there are some.
  const noReceipts = buildAccountantPackEmail({
    studioName: "X",
    month: "2026-10",
    accountantName: null,
    branding: {},
    businesses: [eur],
    attachmentNames: ["2026-10 X sales.csv"],
    receiptsTooBig: [],
    receiptsUnreadable: [],
    receiptsWithoutBusiness: 0,
    receiptsAttached: 0,
    includeReceipts: true,
    isTest: false,
  })
  assert.match(noReceipts.text, /The statements and spreadsheets are attached\./)
  assert.doesNotMatch(empty.text, /are attached/)
}

// ----------------------------------------------------------------------------- Errors in plain words

{
  assert.equal(plainAccountantPackError("Email provider is not configured"), "Email sending isn't set up yet.")
  assert.match(plainAccountantPackError(new Error("Attachment size limit exceeded")), /too big/)
  assert.match(plainAccountantPackError("Invalid `to` field"), /email address/)
  assert.match(plainAccountantPackError("Too many requests"), /busy/)
  assert.equal(plainAccountantPackError(new Error("ECONNRESET")), "The email could not be sent. Please try again later.")
  assert.equal(plainAccountantPackError("separate generated thing"), "The email could not be sent. Please try again later.")
}

// ----------------------------------------------------------------------------- Settings

{
  assert.ok(isValidEmailAddress("sinead@accounts.ie"))
  assert.ok(isValidEmailAddress("tom.o'neill+books@firm.co.uk"))
  assert.ok(!isValidEmailAddress("sinead.accounts.ie"))
  assert.ok(!isValidEmailAddress("sinead@accounts"))
  assert.ok(!isValidEmailAddress("a b@c.ie"))
  assert.ok(!isValidEmailAddress("a@b.ie,"))

  assert.deepEqual(cleanAccountantEmails([" Sinead@Accounts.ie ", "", "sinead@accounts.ie", "tom@firm.co.uk"]), {
    emails: ["sinead@accounts.ie", "tom@firm.co.uk"],
    error: null,
  })
  assert.match(cleanAccountantEmails(["a@b.ie", "c@d.ie", "e@f.ie", "g@h.ie"]).error ?? "", /up to 3/)
  assert.match(cleanAccountantEmails(["not an email"]).error ?? "", /doesn't look like an email address/)
  assert.match(cleanAccountantEmails("a@b.ie").error ?? "", /list/)

  const ok = validateAccountantSettingsInput({ accountantName: "  Sinead  Byrne ", accountantEmails: ["s@acc.ie"], sendDay: 5, isEnabled: true })
  assert.ok(ok.ok)
  if (ok.ok) {
    assert.equal(ok.value.accountantName, "Sinead Byrne")
    assert.equal(ok.value.includeReceipts, true)
    assert.equal(ok.value.copyOwner, true)
  }
  assert.ok(validateAccountantSettingsInput({ sendDay: "28" }).ok)
  for (const sendDay of [0, 29, 31, 5.5, "x", null]) {
    const result = validateAccountantSettingsInput({ sendDay })
    assert.ok(!result.ok, `sendDay ${String(sendDay)} should be refused`)
  }
  const noEmail = validateAccountantSettingsInput({ isEnabled: true })
  assert.ok(!noEmail.ok && /email address/.test(noEmail.error))
  // Off by default; emptying the list while on is refused with a plain way out.
  assert.equal(DEFAULT_ACCOUNTANT_SETTINGS.isEnabled, false)
  assert.deepEqual(DEFAULT_ACCOUNTANT_SETTINGS.accountantEmails, [])
  const emptied = validateAccountantSettingsInput({ accountantEmails: [] }, { ...DEFAULT_ACCOUNTANT_SETTINGS, accountantEmails: ["s@acc.ie"], isEnabled: true })
  assert.ok(!emptied.ok && /Switch the monthly email off/.test(emptied.error))
  // Switching off never needs an address.
  assert.ok(validateAccountantSettingsInput({ isEnabled: false }, { ...DEFAULT_ACCOUNTANT_SETTINGS, accountantEmails: ["s@acc.ie"], isEnabled: true }).ok)
  // Missing fields keep what is saved.
  const kept = validateAccountantSettingsInput({ copyOwner: false }, { ...DEFAULT_ACCOUNTANT_SETTINGS, accountantEmails: ["s@acc.ie"], sendDay: 12, isEnabled: true })
  assert.ok(kept.ok && kept.value.sendDay === 12 && kept.value.isEnabled && !kept.value.copyOwner)
  assert.ok(!validateAccountantSettingsInput({ includeReceipts: "yes" }).ok)
  assert.ok(!validateAccountantSettingsInput(null).ok)

  assert.deepEqual([1, 2, 3, 4, 5, 11, 12, 13, 21, 22, 23, 28].map(ordinalDay), ["1st", "2nd", "3rd", "4th", "5th", "11th", "12th", "13th", "21st", "22nd", "23rd", "28th"])
}

console.log("Accountant monthly pack logic: all checks passed")
