import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SpreadsheetFile, Workbook } from "@oai/artifact-tool";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../..");
const reportDir = path.join(repoRoot, "imports/reformed/reports/final-2026-06-29-readonly");
const membershipDir = path.join(reportDir, "membership-audit");
const reviewDir = path.join(reportDir, "review-documents");
const outputDir = __dirname;

const readJson = async (filePath) => JSON.parse(await fs.readFile(filePath, "utf8"));

const formatDate = (value) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toISOString().replace("T", " ").slice(0, 16);
};

const csvEscape = (value) => {
  const text = value == null ? "" : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

const writeCsv = async (filePath, rows) => {
  const csv = rows.map((row) => row.map(csvEscape).join(",")).join("\n") + "\n";
  await fs.writeFile(filePath, csv, "utf8");
};

const makeWorkbook = async ({ title, note, rows, fileName, previewName }) => {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add("Memberships");
  sheet.showGridLines = false;

  const colCount = rows[0].length;
  const endCol = String.fromCharCode("A".charCodeAt(0) + colCount - 1);
  sheet.getRange(`A1:${endCol}1`).merge();
  sheet.getRange("A1").values = [[title]];
  sheet.getRange("A1").format.font = { bold: true, size: 16, color: "#111827" };
  sheet.getRange("A1").format.fill = { color: "#F3F4F6" };

  sheet.getRange(`A2:${endCol}2`).merge();
  sheet.getRange("A2").values = [[note]];
  sheet.getRange("A2").format.font = { italic: true, color: "#374151" };
  sheet.getRange("A2").format.wrapText = true;

  const range = sheet.getRangeByIndexes(3, 0, rows.length, colCount);
  range.values = rows;
  const header = sheet.getRangeByIndexes(3, 0, 1, colCount);
  header.format.fill = { color: "#E5E7EB" };
  header.format.font = { bold: true, color: "#111827" };
  header.format.wrapText = true;
  header.format.rowHeight = 28;
  header.format.borders = { preset: "outside", style: "thin", color: "#9CA3AF" };

  const body = sheet.getRangeByIndexes(4, 0, Math.max(rows.length - 1, 1), colCount);
  body.format.wrapText = true;
  body.format.borders = { preset: "inside", style: "thin", color: "#E5E7EB" };

  sheet.freezePanes.freezeRows(4);
  range.format.autofitColumns();
  sheet.getRange("A:A").format.columnWidth = 24;
  sheet.getRange("B:B").format.columnWidth = 30;
  sheet.getRange("C:C").format.columnWidth = 18;
  sheet.getRange("D:D").format.columnWidth = 34;
  sheet.getRange("E:E").format.columnWidth = 14;
  sheet.getRange("F:H").format.columnWidth = 20;
  sheet.getRange("I:J").format.columnWidth = 18;
  sheet.getRange("K:K").format.columnWidth = 12;
  sheet.getRange("L:N").format.columnWidth = 24;

  const preview = await workbook.render({ sheetName: "Memberships", range: `A1:${endCol}${Math.min(rows.length + 5, 26)}`, scale: 1, format: "png" });
  await fs.writeFile(path.join(outputDir, previewName), new Uint8Array(await preview.arrayBuffer()));

  const errors = await workbook.inspect({
    kind: "match",
    searchTerm: "#REF!|#DIV/0!|#VALUE!|#NAME\\?|#N/A",
    options: { useRegex: true, maxResults: 100 },
    summary: "formula error scan",
  });

  const output = await SpreadsheetFile.exportXlsx(workbook);
  const outputPath = path.join(outputDir, fileName);
  await output.save(outputPath);
  return { outputPath, formulaErrorScan: errors.ndjson };
};

const legitfitHeaders = [
  "Client Name",
  "Email",
  "Location",
  "Membership",
  "Status",
  "Start Date",
  "End Date",
  "Next Billing Date",
  "Billing Frequency",
  "Usage Frequency",
  "Currency",
  "LegitFit Client ID",
  "Purchased Membership ID",
  "Pulled At",
];

const currentHeaders = [
  "Client Name",
  "Email",
  "Location",
  "Membership",
  "Status",
  "Start Date",
  "Current Interval Start",
  "Current Interval End",
  "Next Billing Date",
  "Billing Frequency",
  "Currency",
  "Credits Per Interval",
  "Credits Used",
  "Credits Remaining",
  "Price Per Cycle",
  "Auto Renew",
  "Has Stripe Payment Method",
  "Stripe Customer ID",
  "Connected Stripe Account",
  "Current Plan ID",
  "Source",
];

const legitfitRowsFor = (rows, account) => [
  legitfitHeaders,
  ...rows
    .filter((row) => row.account === account)
    .sort((a, b) => `${a.lastName || ""}${a.firstName || ""}`.localeCompare(`${b.lastName || ""}${b.firstName || ""}`))
    .map((row) => [
      `${row.firstName || ""} ${row.lastName || ""}`.trim(),
      row.email || "",
      row.location || "",
      row.membershipName || "",
      row.status || "",
      formatDate(row.startDate),
      formatDate(row.endDate),
      formatDate(row.nextRebillDate),
      row.billingInterval || "",
      row.usageInterval || "",
      row.currency || "",
      row.clientId || "",
      row.purchasedMembershipId || "",
      formatDate(row.pulledAt),
    ]),
];

const currentRowsFor = (rows) => [
  currentHeaders,
  ...rows
    .sort((a, b) => `${a.location || ""}${a.lastName || ""}${a.firstName || ""}`.localeCompare(`${b.location || ""}${b.lastName || ""}${b.firstName || ""}`))
    .map((row) => [
      `${row.firstName || ""} ${row.lastName || ""}`.trim(),
      row.email || "",
      row.location || "",
      row.membershipName || "",
      row.status || "",
      formatDate(row.startDate),
      formatDate(row.currentIntervalStart),
      formatDate(row.currentIntervalEnd),
      formatDate(row.nextRebillDate),
      row.billingInterval || "",
      row.currency || "",
      row.creditsPerInterval ?? "",
      row.creditsUsedInInterval ?? "",
      row.creditsRemainingInInterval ?? "",
      row.pricePerCycle ?? "",
      row.autoRenew === true ? "Yes" : row.autoRenew === false ? "No" : "",
      row.hasStripePaymentMethod === true ? "Yes" : row.hasStripePaymentMethod === false ? "No" : "",
      row.stripeCustomerId || "",
      row.stripeConnectedAccountId || "",
      row.currentPlanId || "",
      row.source || "",
    ]),
];

const recommendationForNoSafeCredit = (row) => {
  const email = (row.email || "").toLowerCase();
  if (row.liveActivePackageRemaining > 0 && row.currentLocationCredits === 0) {
    return "Clear CURRENT repair needed: LegitFit shows an active package balance, but CURRENT has no usable location credits.";
  }
  if (row.liveActiveMembershipCount > 0 && row.currentActiveGrantCredits === 0) {
    return "Membership/future-cycle review: LegitFit shows an active membership, but CURRENT had no safe current credit to debit for this booking.";
  }
  if (email === "eoghandoonan1@gmail.com") {
    return "Payment evidence exists in CURRENT for two £17 one-class passes. Confirm these payments are meant to cover the two restored future bookings, then attach/record as paid bookings rather than creating blind credits.";
  }
  return "Manual source review needed: no active pass/membership/credit evidence was found in the automated check.";
};

const buildPlainEnglishDoc = async () => {
  const delta = await readJson(path.join(reportDir, "post-safe-apply-live-delta-v2/live-timetable-vs-current-delta.json"));
  const applySummary = await readJson(path.join(reportDir, "safe-live-delta-apply-summary.json"));
  const noSafe = await readJson(path.join(reviewDir, "no-safe-credit-investigation.json"));

  const rowsByAction = delta.rows.reduce((acc, row) => {
    (acc[row.action] ||= []).push(row);
    return acc;
  }, {});

  const lines = [];
  lines.push("# Reformed Live Delta Review - Plain English Errors");
  lines.push("");
  lines.push(`Generated: ${new Date().toISOString()}`);
  lines.push("");
  lines.push("## What Has Already Been Safely Applied");
  lines.push("");
  lines.push("- This document is based on the read-only live LegitFit vs CURRENT comparison, plus the safe apply summary.");
  lines.push(`- Missing live LegitFit payment rows created in CURRENT: ${applySummary.safeMissingPaymentsCreated}.`);
  lines.push(`- Missing safe LegitFit bookings created in CURRENT: ${applySummary.safeBookingCreatesApplied}.`);
  lines.push(`- Safe cancellation updates applied in CURRENT: ${applySummary.safeBookingCancelsApplied}.`);
  lines.push(`- Safe credit debits applied: ${applySummary.creditDebitsApplied}.`);
  lines.push(`- Credit debits skipped for manual review: ${applySummary.creditDebitsSkipped.length}.`);
  lines.push("- No Stripe charges, emails, SMS messages, or LegitFit writes were made by this reporting step.");
  lines.push("");

  lines.push("## Remaining Delicate Items");
  lines.push("");
  lines.push("These are the items I would not blindly auto-apply because they can affect class capacity, customer credits, or bookings made directly on CURRENT after launch.");
  lines.push("");

  const overCap = rowsByAction.create_booking_from_live_legitfit_OVER_CAPACITY_REVIEW || [];
  lines.push("### 1. LegitFit Bookings That Would Put CURRENT Over Capacity");
  lines.push("");
  lines.push("Plain English: LegitFit says these customers are booked, but adding them to CURRENT would make the CURRENT class show 7/6. They may still be real bookings and should probably be honoured, but Thomas needs to know these classes are over capacity.");
  lines.push("");
  for (const row of overCap) {
    lines.push(`- ${row.clientName} (${row.email}) - ${row.location}, ${row.className}, ${formatDate(row.classStartUtc)}. ${row.reviewReason}`);
  }
  lines.push("");

  const cancelConflicts = rowsByAction.review_current_native_booking_vs_legitfit_cancel || [];
  lines.push("### 2. CURRENT Bookings Where LegitFit Shows A Cancellation");
  lines.push("");
  lines.push("Plain English: LegitFit shows a cancellation for the same person and class, but CURRENT also has a newer/native booking. Because customers have been using CURRENT, these must not be auto-cancelled without checking whether the customer rebooked on CURRENT after cancelling in LegitFit.");
  lines.push("");
  for (const row of cancelConflicts) {
    lines.push(`- ${row.clientName} (${row.email}) - ${row.location}, ${row.className}, ${formatDate(row.classStartUtc)}. CURRENT status: ${row.currentBookingStatus}.`);
  }
  lines.push("");

  const guestArtifacts = rowsByAction.current_only_active_booking_review || [];
  lines.push("### 3. Old Guest-Seat Artifacts");
  lines.push("");
  lines.push("Plain English: these look like old imported extra-seat/guest records rather than normal customer accounts. They should be cleaned only after confirming they are not needed for attendance or revenue records.");
  lines.push("");
  for (const row of guestArtifacts) {
    lines.push(`- ${row.clientName} - ${row.location}, ${row.className}, ${formatDate(row.classStartUtc)}. CURRENT status: ${row.currentBookingStatus}.`);
  }
  lines.push("");

  lines.push("### 4. Restored Bookings With No Safe Credit To Debit");
  lines.push("");
  lines.push("Plain English: these bookings were restored or matched from LegitFit, but the script could not safely subtract a credit in CURRENT. That does not automatically mean the booking is wrong. It means the payment/pass/membership evidence needs a human-safe decision before changing credits.");
  lines.push("");
  for (const row of noSafe) {
    lines.push(`#### ${row.clientName} - ${row.email}`);
    lines.push("");
    lines.push(`- Class: ${row.location}, ${row.className}, ${formatDate(row.classStartUtc)}.`);
    lines.push(`- CURRENT booking status: ${row.currentBookingStatus || "not found"}.`);
    lines.push(`- Live LegitFit active package remaining: ${row.liveActivePackageRemaining}.`);
    lines.push(`- Live LegitFit active membership count: ${row.liveActiveMembershipCount}.`);
    lines.push(`- CURRENT location credits: ${row.currentLocationCredits}.`);
    lines.push(`- CURRENT active grant credits: ${row.currentActiveGrantCredits}.`);
    lines.push(`- CURRENT recent payments: ${row.currentRecentPayments || "none found"}.`);
    lines.push(`- What this means: ${row.plainEnglish}`);
    lines.push(`- Recommended action: ${recommendationForNoSafeCredit(row)}`);
    lines.push("");
  }

  lines.push("## Quick Decision List");
  lines.push("");
  lines.push("- Clear likely CURRENT credit repair: Janice Smyth. LegitFit shows 9 remaining on a 10-class package, while CURRENT has no usable credit balance.");
  lines.push("- Future-cycle membership review: Kerry McCabe and Debra Latimer. LegitFit has active memberships, but CURRENT had no safe current-cycle credits to debit for the future bookings.");
  lines.push("- Payment-to-booking review: Eoghan Doonan. CURRENT has two £17 payment rows, but no usable credits; likely these should be tied to the restored bookings rather than treated as missing customer credits.");
  lines.push("- Manual confirmation needed: Eleonora Lombardini, Alana Love, and Bernie Timoney. The automated read found no active source pass/membership or CURRENT credit to explain the bookings.");
  lines.push("- Capacity confirmation needed: Leanne Short, Shauna Cullen, and Edel Trinder would push CURRENT classes above 6/6 if added.");
  lines.push("");

  const docPath = path.join(reviewDir, "reformed-live-delta-plain-english-errors.md");
  await fs.writeFile(docPath, lines.join("\n"), "utf8");
  return docPath;
};

await fs.mkdir(outputDir, { recursive: true });
await fs.mkdir(reviewDir, { recursive: true });

const legitfit = await readJson(path.join(membershipDir, "legitfit-active-memberships.json"));
const current = await readJson(path.join(membershipDir, "current-active-memberships.json"));

const donegalRows = legitfitRowsFor(legitfit, "ie");
const enniskillenRows = legitfitRowsFor(legitfit, "ni");
const currentRows = currentRowsFor(current);

await writeCsv(path.join(outputDir, "donegal-legitfit-active-memberships.csv"), donegalRows);
await writeCsv(path.join(outputDir, "enniskillen-legitfit-active-memberships.csv"), enniskillenRows);
await writeCsv(path.join(outputDir, "current-active-memberships.csv"), currentRows);

const outputs = [];
outputs.push(await makeWorkbook({
  title: "Donegal LegitFit Active Memberships",
  note: `One active LegitFit membership per row. Rows: ${donegalRows.length - 1}. Source account: Donegal / IE. Pulled from read-only LegitFit membership dashboard audit.`,
  rows: donegalRows,
  fileName: "donegal-legitfit-active-memberships.xlsx",
  previewName: "donegal-legitfit-active-memberships-preview.png",
}));
outputs.push(await makeWorkbook({
  title: "Enniskillen LegitFit Active Memberships",
  note: `One active LegitFit membership per row. Rows: ${enniskillenRows.length - 1}. Source account: Enniskillen / NI. Pulled from read-only LegitFit membership dashboard audit.`,
  rows: enniskillenRows,
  fileName: "enniskillen-legitfit-active-memberships.xlsx",
  previewName: "enniskillen-legitfit-active-memberships-preview.png",
}));
outputs.push(await makeWorkbook({
  title: "CURRENT Active Memberships",
  note: `One active CURRENT membership plan per row. Rows: ${currentRows.length - 1}. Source: CURRENT production database read-only audit.`,
  rows: currentRows,
  fileName: "current-active-memberships.xlsx",
  previewName: "current-active-memberships-preview.png",
}));

const plainEnglishDoc = await buildPlainEnglishDoc();

const manifest = {
  generatedAt: new Date().toISOString(),
  counts: {
    donegalLegitFitActiveMemberships: donegalRows.length - 1,
    enniskillenLegitFitActiveMemberships: enniskillenRows.length - 1,
    currentActiveMemberships: currentRows.length - 1,
  },
  plainEnglishDoc,
  workbooks: outputs.map((entry) => entry.outputPath),
  csvs: [
    path.join(outputDir, "donegal-legitfit-active-memberships.csv"),
    path.join(outputDir, "enniskillen-legitfit-active-memberships.csv"),
    path.join(outputDir, "current-active-memberships.csv"),
  ],
  formulaErrorScans: outputs.map((entry) => entry.formulaErrorScan),
};

await fs.writeFile(path.join(outputDir, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");
console.log(JSON.stringify(manifest, null, 2));
