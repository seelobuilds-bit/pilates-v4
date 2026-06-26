import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { PrismaClient } from "@prisma/client";

const APPLY = process.argv.includes("--apply");
const repoRoot = process.cwd();
const reportRoot = path.join(repoRoot, "imports/reformed/reports/final-2026-06-25-delta");
const sourceSet = "final-2026-06-25";

const accountMeta = {
  ie: { code: "IE", location: "Donegal Town", currency: "EUR", timezone: "Europe/Dublin" },
  ni: { code: "NI", location: "Enniskillen", currency: "GBP", timezone: "Europe/London" },
};

const sourceFiles = {
  ie: {
    payments: "imports/reformed/incoming/final-2026-06-25/ie/All Payments--2026-01-01--2026-06-25-2.csv",
    packages: "imports/reformed/incoming/final-2026-06-25/ie/All Packages--2026-06-25-2.csv",
    memberships: "imports/reformed/incoming/final-2026-06-25/ie/All Memberships--2026-06-25-2.csv",
    timetable: "imports/reformed/raw-dashboard/2026-06-25T20-14-51-307Z/ie/timetable-capture/timetable-windows.jsonl",
  },
  ni: {
    payments: "imports/reformed/incoming/final-2026-06-25/ni/All Payments--2026-01-01--2026-06-25.csv",
    packages: "imports/reformed/incoming/final-2026-06-25/ni/All Packages--2026-06-25.csv",
    memberships: "imports/reformed/incoming/final-2026-06-25/ni/All Memberships--2026-06-25.csv",
    timetable: "imports/reformed/raw-dashboard/2026-06-25T20-15-25-361Z/ni/timetable-capture/timetable-windows.jsonl",
  },
};

const prisma = new PrismaClient();

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    const next = text[i + 1];
    if (char === "\"") {
      if (inQuotes && next === "\"") {
        field += "\"";
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (char === "," && !inQuotes) {
      row.push(field);
      field = "";
      continue;
    }
    if ((char === "\n" || char === "\r") && !inQuotes) {
      if (char === "\r" && next === "\n") i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      continue;
    }
    field += char;
  }
  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }
  while (rows.length && rows.at(-1).every((cell) => !String(cell).trim())) rows.pop();
  const [rawHeaders = [], ...dataRows] = rows;
  const headers = rawHeaders.map((header) => String(header).replace(/^\uFEFF/, "").trim());
  return dataRows.map((cells, index) => ({
    __rowNumber: index + 2,
    ...Object.fromEntries(headers.map((header, columnIndex) => [header, cells[columnIndex] || ""])),
  }));
}

async function readCsv(file) {
  return parseCsv(await fs.readFile(path.join(repoRoot, file), "utf8"));
}

async function readJsonl(file) {
  const text = await fs.readFile(path.join(repoRoot, file), "utf8");
  return text.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
}

function csvEscape(value) {
  const text = value == null ? "" : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replaceAll("\"", "\"\"")}"` : text;
}

function toCsv(headers, rows) {
  return [headers.join(","), ...rows.map((row) => headers.map((header) => csvEscape(row[header])).join(","))].join("\n");
}

function normalizeName(value) {
  return String(value || "").trim().replace(/\s+/g, " ");
}

function normalizeEmail(value) {
  return String(value || "").trim().toLowerCase();
}

function splitName(value) {
  const parts = normalizeName(value).split(" ").filter(Boolean);
  return {
    firstName: parts.shift() || "Imported",
    lastName: parts.join(" ") || "Client",
  };
}

function parseDate(value) {
  const text = String(value || "").trim();
  if (!text || text === "-") return null;
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function parseMoney(value) {
  const text = String(value || "").trim();
  if (!text || text === "-") return 0;
  const negative = /^\(.*\)$/.test(text) || text.startsWith("-");
  const parsed = Number.parseFloat(text.replace(/[^\d.]/g, ""));
  if (!Number.isFinite(parsed)) return 0;
  return negative ? -parsed : parsed;
}

function toMinor(value) {
  return Math.round(parseMoney(value) * 100);
}

function parseInteger(value) {
  const parsed = Number.parseInt(String(value || "").replace(/[^\d-]/g, ""), 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

function idFor(prefix, value) {
  return `${prefix}_${createHash("sha256").update(String(value)).digest("hex").slice(0, 22)}`;
}

function normalizeClassName(value) {
  const name = normalizeName(value).replace(/\s+beginners$/i, " Beginner").replace(/\s+intermediates$/i, " Intermediate");
  if (/men/i.test(name)) return "Men's Reformer";
  if (/athletic/i.test(name)) return "Athletic Reformer";
  if (/intermediate/i.test(name)) return "Reformer Intermediate";
  if (/beginner/i.test(name)) return "Reformer Beginner";
  if (/reformer/i.test(name)) return "Reformer";
  return name || "Imported Class";
}

function sessionKey(locationCode, title, startTime) {
  return `${locationCode}:${normalizeClassName(title).toLowerCase()}:${startTime.toISOString()}`;
}

function paymentStatus(row) {
  const status = String(row.Status || "");
  if (/refund/i.test(status)) return "REFUNDED";
  if (/fail|declin/i.test(status)) return "FAILED";
  if (/paid|success/i.test(status)) return "SUCCEEDED";
  return "PENDING";
}

function planStatus(value) {
  const status = String(value || "");
  if (/active/i.test(status)) return "active";
  if (/pending/i.test(status)) return "pending_payment";
  if (/ending/i.test(status)) return "ending";
  if (/cancel/i.test(status)) return "cancelled";
  return "expired";
}

function creditGrantStatus(row) {
  if (/active/i.test(String(row.Status || "")) && parseInteger(row["Remaining Sessions"]) > 0) return "ACTIVE";
  if (/refund/i.test(String(row.Status || ""))) return "REFUNDED";
  return "EXPIRED";
}

function membershipCreditLimit(title) {
  const match = String(title || "").match(/\b(4|8|10|20)\b/);
  return match ? Number.parseInt(match[1], 10) : null;
}

function subtractWeeks(date, weeks) {
  return new Date(date.getTime() - weeks * 7 * 24 * 60 * 60 * 1000);
}

function isSourceActiveBooking(booking) {
  return !/cancel/i.test(String(booking?.status || ""));
}

function bookingStatusFromDashboard(booking, startTime) {
  if (/cancel/i.test(String(booking?.status || ""))) return "CANCELLED";
  if (startTime.getTime() < Date.now() && booking?.attendance === true) return "COMPLETED";
  return "CONFIRMED";
}

function sourceClientName(row) {
  return normalizeName(row["Client Name"] || `${row["Client First Name"] || ""} ${row["Client Last Name"] || ""}`);
}

async function main() {
  await fs.mkdir(reportRoot, { recursive: true });

  const studio = await prisma.studio.findUnique({
    where: { subdomain: "reformed" },
    select: { id: true, name: true, subdomain: true, stripeAccounts: { select: { stripeAccountId: true, currency: true, location: { select: { name: true } } } } },
  });
  if (!studio) throw new Error("Reformed studio not found");

  const rebillingEnabled = String(process.env.INTERNAL_REBILLING_ENABLED || "").toLowerCase() === "true";
  const disabledStudios = String(process.env.INTERNAL_REBILLING_DISABLED_STUDIOS || "").split(",").map((value) => value.trim().toLowerCase());
  if (rebillingEnabled && !disabledStudios.includes("reformed")) {
    throw new Error("Refusing delta apply while internal rebilling is enabled for Reformed.");
  }

  const locationRows = await prisma.location.findMany({ where: { studioId: studio.id }, select: { id: true, name: true } });
  const locationIdByName = new Map(locationRows.map((location) => [location.name, location.id]));
  const stripeByLocation = new Map(
    studio.stripeAccounts
      .filter((account) => account.location?.name)
      .map((account) => [account.location.name, account.stripeAccountId]),
  );

  const sourceEventsById = new Map();
  for (const [account, files] of Object.entries(sourceFiles)) {
    const windows = await readJsonl(files.timetable);
    for (const window of windows) {
      for (const event of window?.events?.body?.data?.events || []) {
        if (!event?._id) continue;
        const enriched = {
          ...event,
          sourceAccount: account,
          locationCode: accountMeta[account].code,
          locationName: accountMeta[account].location,
          timezone: accountMeta[account].timezone,
        };
        const existing = sourceEventsById.get(event._id);
        if (!existing || (event.bookings?.length || 0) > (existing.bookings?.length || 0)) {
          sourceEventsById.set(event._id, enriched);
        }
      }
    }
  }
  const sourceEvents = [...sourceEventsById.values()].sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime());

  const allClients = await prisma.client.findMany({ where: { studioId: studio.id }, select: { id: true, email: true, firstName: true, lastName: true } });
  const clientByEmail = new Map(allClients.map((client) => [normalizeEmail(client.email), client]));
  if (clientByEmail.has("annettemcpike2@gmail.com")) {
    clientByEmail.set("annettemcpike@yahoo.ie", clientByEmail.get("annettemcpike2@gmail.com"));
  }

  const clientSeeds = new Map();
  const addClientSeed = (email, name) => {
    const normalizedEmail = normalizeEmail(email);
    if (!normalizedEmail || clientByEmail.has(normalizedEmail)) return;
    const split = splitName(name);
    clientSeeds.set(normalizedEmail, { email: normalizedEmail, firstName: split.firstName, lastName: split.lastName });
  };
  for (const event of sourceEvents) {
    for (const booking of event.bookings || []) {
      addClientSeed(booking.client?.email, `${booking.client?.firstName || ""} ${booking.client?.lastName || ""}`);
    }
  }
  for (const files of Object.values(sourceFiles)) {
    for (const type of ["payments", "packages", "memberships"]) {
      for (const row of await readCsv(files[type])) addClientSeed(row["Client Email"], sourceClientName(row));
    }
  }

  let clientsCreated = 0;
  for (const seed of clientSeeds.values()) {
    if (!APPLY) {
      clientByEmail.set(seed.email, {
        id: idFor("client", `reformed:${seed.email}`),
        email: seed.email,
        firstName: seed.firstName,
        lastName: seed.lastName,
      });
      clientsCreated += 1;
      continue;
    }
    const created = await prisma.client.upsert({
      where: { email_studioId: { email: seed.email, studioId: studio.id } },
      update: { isActive: true },
      create: {
        id: idFor("client", `reformed:${seed.email}`),
        email: seed.email,
        password: null,
        firstName: seed.firstName,
        lastName: seed.lastName,
        studioId: studio.id,
        isActive: true,
        marketingEmailOptIn: false,
        marketingSmsOptIn: false,
      },
      select: { id: true, email: true, firstName: true, lastName: true },
    });
    clientByEmail.set(normalizeEmail(created.email), created);
    clientsCreated += 1;
  }

  const teacherNames = new Set();
  for (const event of sourceEvents) {
    const teacher = event.staff?.[0] || event.owner;
    const name = normalizeName(`${teacher?.firstName || ""} ${teacher?.lastName || ""}`);
    if (name) teacherNames.add(name);
  }
  if (!teacherNames.size) teacherNames.add("Tommy McCaffery");

  const teacherIdByName = new Map();
  let teachersTouched = 0;
  for (const name of teacherNames) {
    const split = splitName(name);
    const emailSlug = name.toLowerCase().replace(/[^a-z0-9]+/g, ".").replace(/^\.+|\.+$/g, "");
    const teacherEmail = `${emailSlug}@reformed.studio.local`;
    const teacherId = idFor("teacher", `reformed:teacher:${teacherEmail}`);
    if (APPLY) {
      const user = await prisma.user.upsert({
        where: { email: teacherEmail },
        update: { firstName: split.firstName, lastName: split.lastName, role: "TEACHER" },
        create: {
          email: teacherEmail,
          password: idFor("disabled-password", teacherEmail),
          firstName: split.firstName,
          lastName: split.lastName,
          role: "TEACHER",
        },
      });
      const existingTeacher = await prisma.teacher.findUnique({ where: { userId: user.id }, select: { id: true } });
      const resolvedTeacherId = existingTeacher?.id || teacherId;
      await prisma.teacher.upsert({
        where: { id: resolvedTeacherId },
        update: { userId: user.id, studioId: studio.id, isActive: true },
        create: { id: resolvedTeacherId, userId: user.id, studioId: studio.id, isActive: true, specialties: [] },
      });
      teacherIdByName.set(name.toLowerCase(), resolvedTeacherId);
    } else {
      teacherIdByName.set(name.toLowerCase(), teacherId);
    }
    teachersTouched += 1;
  }
  const defaultTeacherId = teacherIdByName.values().next().value;

  const classNames = new Set(sourceEvents.map((event) => normalizeClassName(event.title)));
  const classTypeIdByName = new Map();
  let classTypesTouched = 0;
  for (const name of classNames) {
    const id = idFor("class", `reformed:${name}`);
    classTypeIdByName.set(name, id);
    if (APPLY) {
      await prisma.classType.upsert({
        where: { id },
        update: { name, duration: 50, capacity: 10, price: name.includes("Reformer") ? 17 : 0, studioId: studio.id, isActive: true },
        create: { id, name, description: "Imported from LegitFit.", duration: 50, capacity: 10, price: name.includes("Reformer") ? 17 : 0, studioId: studio.id, isActive: true },
      });
    }
    classTypesTouched += 1;
  }

  let sessionsCreated = 0;
  let sessionsUpdated = 0;
  let bookingsCreatedOrRestored = 0;
  let bookingsCancelled = 0;
  let duplicateSourceSlots = 0;
  const touchedClientLocationKeys = new Set();

  for (const event of sourceEvents) {
    const startTime = parseDate(event.start);
    if (!startTime) continue;
    const endTime = parseDate(event.end) || new Date(startTime.getTime() + 50 * 60 * 1000);
    const locationId = locationIdByName.get(event.locationName);
    if (!locationId) continue;
    const normalizedClass = normalizeClassName(event.title);
    const sessionId = idFor("session", `reformed:${sessionKey(event.locationCode, event.title, startTime)}`);
    const teacher = event.staff?.[0] || event.owner;
    const teacherName = normalizeName(`${teacher?.firstName || ""} ${teacher?.lastName || ""}`);
    const teacherId = teacherIdByName.get(teacherName.toLowerCase()) || defaultTeacherId;
    const existingSession = await prisma.classSession.findUnique({ where: { id: sessionId }, select: { id: true } });
    if (APPLY) {
      await prisma.classSession.upsert({
        where: { id: sessionId },
        update: {
          startTime,
          endTime,
          timezone: event.timezone,
          capacity: event.size || 10,
          studioId: studio.id,
          classTypeId: classTypeIdByName.get(normalizedClass),
          teacherId,
          locationId,
        },
        create: {
          id: sessionId,
          startTime,
          endTime,
          timezone: event.timezone,
          capacity: event.size || 10,
          notes: `Imported from LegitFit timetable (${event.sourceAccount}).`,
          studioId: studio.id,
          classTypeId: classTypeIdByName.get(normalizedClass),
          teacherId,
          locationId,
        },
      });
    }
    if (existingSession) sessionsUpdated += 1;
    else sessionsCreated += 1;

    const activeEmails = new Map();
    for (const booking of event.bookings || []) {
      const bookingEmail = normalizeEmail(booking.client?.email);
      if (!bookingEmail || !isSourceActiveBooking(booking)) continue;
      activeEmails.set(bookingEmail, (activeEmails.get(bookingEmail) || 0) + 1);
    }
    duplicateSourceSlots += [...activeEmails.values()].filter((count) => count > 1).length;

    for (const [bookingEmail] of activeEmails) {
      const client = clientByEmail.get(bookingEmail);
      if (!client) continue;
      const status = bookingStatusFromDashboard((event.bookings || []).find((booking) => normalizeEmail(booking.client?.email) === bookingEmail), startTime);
      const existingBooking = await prisma.booking.findUnique({
        where: { clientId_classSessionId: { clientId: client.id, classSessionId: sessionId } },
        select: { id: true, status: true },
      });
      if (!existingBooking || existingBooking.status === "CANCELLED") {
        if (APPLY) {
          await prisma.booking.upsert({
            where: { clientId_classSessionId: { clientId: client.id, classSessionId: sessionId } },
            update: { status, cancelledAt: null, cancellationReason: null },
            create: {
              id: idFor("booking", `reformed:delta:${event.sourceAccount}:${event._id}:${bookingEmail}`),
              studioId: studio.id,
              clientId: client.id,
              classSessionId: sessionId,
              status,
              paidAmount: null,
              notes: `Imported from LegitFit final delta (${sourceSet}).`,
              createdAt: startTime,
            },
          });
        }
        bookingsCreatedOrRestored += 1;
      }
    }

    for (const booking of event.bookings || []) {
      const bookingEmail = normalizeEmail(booking.client?.email);
      if (!bookingEmail || activeEmails.has(bookingEmail) || !/cancel/i.test(String(booking.status || ""))) continue;
      const client = clientByEmail.get(bookingEmail);
      if (!client) continue;
      const existingBooking = await prisma.booking.findUnique({
        where: { clientId_classSessionId: { clientId: client.id, classSessionId: sessionId } },
        select: { id: true, status: true },
      });
      if (existingBooking && ["CONFIRMED", "COMPLETED"].includes(existingBooking.status)) {
        if (APPLY) {
          await prisma.booking.update({
            where: { id: existingBooking.id },
            data: {
              status: "CANCELLED",
              cancelledAt: new Date(),
              cancellationReason: "LegitFit final delta cancellation",
            },
          });
        }
        bookingsCancelled += 1;
      }
    }
  }

  let paymentsCreated = 0;
  let paymentsSkippedExisting = 0;
  const paymentRowsCreated = [];
  for (const [account, files] of Object.entries(sourceFiles)) {
    const meta = accountMeta[account];
    for (const row of await readCsv(files.payments)) {
      const paymentDate = parseDate(row["Payment Date"]);
      if (!paymentDate || paymentDate < new Date("2026-06-24T00:00:00.000Z")) continue;
      const paymentEmail = normalizeEmail(row["Client Email"]);
      if (!paymentEmail) continue;
      const client = clientByEmail.get(paymentEmail);
      if (!client) continue;
      const amount = toMinor(row.Charged);
      const existing = await prisma.payment.findFirst({
        where: {
          studioId: studio.id,
          clientId: client.id,
          amount,
          currency: meta.currency.toLowerCase(),
          createdAt: {
            gte: new Date(paymentDate.getTime() - 5 * 60 * 1000),
            lte: new Date(paymentDate.getTime() + 5 * 60 * 1000),
          },
        },
        select: { id: true },
      });
      if (existing) {
        paymentsSkippedExisting += 1;
        continue;
      }
      const paymentId = idFor("payment", `reformed:delta:${account}:${paymentDate.toISOString()}:${paymentEmail}:${row.Type}:${row.Product}:${row.Charged}:${row.Status}`);
      if (APPLY) {
        await prisma.payment.upsert({
          where: { id: paymentId },
          update: {},
          create: {
            id: paymentId,
            amount,
            netAmount: toMinor(row.Received),
            currency: meta.currency.toLowerCase(),
            status: paymentStatus(row),
            description: `LegitFit ${row.Type || "Payment"} final delta: ${row.Product || "Unknown product"} (${meta.location})`,
            refundedAmount: paymentStatus(row) === "REFUNDED" ? amount : null,
            refundedAt: paymentStatus(row) === "REFUNDED" ? paymentDate : null,
            stripeConnectedAccountId: stripeByLocation.get(meta.location) || null,
            studioId: studio.id,
            clientId: client.id,
            createdAt: paymentDate,
            updatedAt: paymentDate,
          },
        });
      }
      paymentRowsCreated.push({ account, email: paymentEmail, product: row.Product || "", status: paymentStatus(row), amount });
      paymentsCreated += 1;
    }
  }

  const grantByKey = new Map();
  const refreshGrantIndex = async () => {
    grantByKey.clear();
    const grants = await prisma.clientCreditGrant.findMany({
      where: { studioId: studio.id },
      select: { id: true, clientId: true, locationId: true, kind: true, title: true, startsAt: true, status: true, remainingCredits: true, totalCredits: true, source: true, sourceFile: true },
    });
    for (const grant of grants) {
      const key = `${grant.clientId}|${grant.locationId || ""}|${grant.kind}|${normalizeName(grant.title).toLowerCase()}|${grant.startsAt.toISOString().slice(0, 16)}`;
      if (!grantByKey.has(key)) grantByKey.set(key, []);
      grantByKey.get(key).push(grant);
    }
  };
  await refreshGrantIndex();

  const planByKey = new Map();
  const refreshPlanIndex = async () => {
    planByKey.clear();
    const plans = await prisma.clientBookingPlan.findMany({
      where: { studioId: studio.id },
      select: { id: true, clientId: true, locationId: true, kind: true, title: true, startDate: true, status: true, nextChargeAt: true },
    });
    for (const plan of plans) {
      const key = `${plan.clientId}|${plan.locationId || ""}|${String(plan.kind).toUpperCase()}|${normalizeName(plan.title).toLowerCase()}|${plan.startDate ? plan.startDate.toISOString().slice(0, 16) : ""}`;
      if (!planByKey.has(key)) planByKey.set(key, []);
      planByKey.get(key).push(plan);
    }
  };
  await refreshPlanIndex();

  const grantAdjustments = [];
  let packageGrantsCreated = 0;
  let packageGrantsUpdated = 0;
  let packageGrantsExpired = 0;

  async function addLedgerAdjustment({ grantId, clientId, locationId, delta, reason, title }) {
    if (!delta || !APPLY) return;
    const balanceAfter = await prisma.clientCreditGrant.aggregate({
      where: { clientId, locationId, status: "ACTIVE" },
      _sum: { remainingCredits: true },
    });
    await prisma.clientCreditLedger.upsert({
      where: { id: idFor("ledger", `reformed:${sourceSet}:${grantId}:${reason}`) },
      update: {
        delta,
        balanceAfter: balanceAfter._sum.remainingCredits || 0,
        reason,
        source: "legitfit_final_delta",
        metadata: { sourceSet, title },
      },
      create: {
        id: idFor("ledger", `reformed:${sourceSet}:${grantId}:${reason}`),
        studioId: studio.id,
        clientId,
        locationId,
        delta,
        balanceAfter: balanceAfter._sum.remainingCredits || 0,
        reason,
        source: "legitfit_final_delta",
        clientCreditGrantId: grantId,
        metadata: { sourceSet, title },
      },
    });
  }

  for (const [account, files] of Object.entries(sourceFiles)) {
    const meta = accountMeta[account];
    const locationId = locationIdByName.get(meta.location);
    for (const row of await readCsv(files.packages)) {
      const packageEmail = normalizeEmail(row["Client Email"]);
      const client = clientByEmail.get(packageEmail);
      if (!client || !locationId) continue;
      const title = normalizeName(row["Package Name"] || "Imported class pack");
      const startsAt = parseDate(row["Package Start"]) || new Date();
      const expiresAt = parseDate(row["Package End"]);
      const remaining = parseInteger(row["Remaining Sessions"]);
      const isActive = /^active$/i.test(String(row.Status || "")) && remaining > 0;
      const key = `${client.id}|${locationId}|PACK|${title.toLowerCase()}|${startsAt.toISOString().slice(0, 16)}`;
      const existing = (grantByKey.get(key) || [])[0];
      const planId = idFor("plan", `reformed:delta:${account}:package:${packageEmail}:${title}:${startsAt.toISOString()}`);

      if (APPLY) {
        await prisma.clientBookingPlan.upsert({
          where: { id: planId },
          update: {
            kind: "PACK",
            status: planStatus(row.Status),
            title,
            creditsPerRenewal: isActive ? remaining : null,
            pricePerCycle: parseMoney(row["Amount Paid"]) || null,
            currency: meta.currency.toLowerCase(),
            startDate: startsAt,
            endDate: expiresAt,
            locationId,
            locationName: meta.location,
            source: "legitfit_final_delta",
            sourceFile: files.packages,
            sourceRow: row.__rowNumber,
            metadata: { sourceSet, status: row.Status || null },
          },
          create: {
            id: planId,
            studioId: studio.id,
            clientId: client.id,
            kind: "PACK",
            status: planStatus(row.Status),
            title,
            description: "Imported from LegitFit final delta.",
            autoRenew: false,
            creditsPerRenewal: isActive ? remaining : null,
            pricePerCycle: parseMoney(row["Amount Paid"]) || null,
            currency: meta.currency.toLowerCase(),
            startDate: startsAt,
            endDate: expiresAt,
            locationId,
            locationName: meta.location,
            source: "legitfit_final_delta",
            sourceFile: files.packages,
            sourceRow: row.__rowNumber,
            metadata: { sourceSet, status: row.Status || null },
          },
        });
      }

      if (isActive) {
        if (existing) {
          const delta = remaining - existing.remainingCredits;
          if (APPLY) {
            await prisma.clientCreditGrant.update({
              where: { id: existing.id },
              data: {
                status: "ACTIVE",
                totalCredits: Math.max(existing.totalCredits, remaining),
                remainingCredits: remaining,
                expiresAt,
                clientBookingPlanId: planId,
                source: existing.source || "legitfit_final_delta",
                metadata: { sourceSet, status: row.Status || null, amountPaid: row["Amount Paid"] || null },
              },
            });
            await addLedgerAdjustment({ grantId: existing.id, clientId: client.id, locationId, delta, reason: "final_delta_package_adjustment", title });
          }
          if (delta !== 0 || existing.status !== "ACTIVE") packageGrantsUpdated += 1;
          grantAdjustments.push({ email: packageEmail, location: meta.location, title, action: "update_pack", from: existing.remainingCredits, to: remaining });
        } else {
          const grantId = idFor("grant", `reformed:delta:${account}:package:${packageEmail}:${title}:${startsAt.toISOString()}`);
          if (APPLY) {
            await prisma.clientCreditGrant.create({
              data: {
                id: grantId,
                studioId: studio.id,
                clientId: client.id,
                locationId,
                clientBookingPlanId: planId,
                kind: "PACK",
                status: "ACTIVE",
                title,
                totalCredits: remaining,
                remainingCredits: remaining,
                startsAt,
                expiresAt,
                grantedAt: startsAt,
                amountPaid: parseMoney(row["Amount Paid"]),
                currency: meta.currency.toLowerCase(),
                source: "legitfit_final_delta",
                sourceFile: files.packages,
                sourceRow: row.__rowNumber,
                metadata: { sourceSet, status: row.Status || null, zeroPaymentCredit: parseMoney(row["Amount Paid"]) <= 0 },
              },
            });
            await addLedgerAdjustment({ grantId, clientId: client.id, locationId, delta: remaining, reason: "final_delta_package_import", title });
          }
          packageGrantsCreated += 1;
          grantAdjustments.push({ email: packageEmail, location: meta.location, title, action: "create_pack", from: 0, to: remaining });
        }
      } else if (existing && existing.status === "ACTIVE") {
        if (APPLY) {
          await prisma.clientCreditGrant.update({
            where: { id: existing.id },
            data: {
              status: creditGrantStatus(row),
              remainingCredits: 0,
              expiresAt: expiresAt || existing.startsAt,
              metadata: { sourceSet, status: row.Status || null, finalDeltaExpiredFromRemaining: existing.remainingCredits },
            },
          });
          await addLedgerAdjustment({ grantId: existing.id, clientId: client.id, locationId, delta: -existing.remainingCredits, reason: "final_delta_package_expiry", title });
        }
        packageGrantsExpired += 1;
        grantAdjustments.push({ email: packageEmail, location: meta.location, title, action: "expire_pack", from: existing.remainingCredits, to: 0 });
      }
    }
  }

  await refreshGrantIndex();
  await refreshPlanIndex();

  const activeSourceBookingsByMembership = new Map();
  for (const event of sourceEvents) {
    const startTime = parseDate(event.start);
    if (!startTime) continue;
    for (const booking of event.bookings || []) {
      if (!isSourceActiveBooking(booking)) continue;
      const key = `${event.locationName}:${normalizeEmail(booking.client?.email)}`;
      const rows = activeSourceBookingsByMembership.get(key) || [];
      rows.push({ startTime, eventId: event._id });
      activeSourceBookingsByMembership.set(key, rows);
    }
  }

  let membershipPlansUpdated = 0;
  let membershipGrantsCreated = 0;
  let membershipGrantsUpdated = 0;
  const membershipAdjustments = [];
  for (const [account, files] of Object.entries(sourceFiles)) {
    const meta = accountMeta[account];
    const locationId = locationIdByName.get(meta.location);
    for (const row of await readCsv(files.memberships)) {
      const membershipEmail = normalizeEmail(row["Client Email"]);
      const client = clientByEmail.get(membershipEmail);
      if (!client || !locationId) continue;
      const title = normalizeName(row["Membership Name"] || "Imported membership");
      const startDate = parseDate(row["Membership Start"]);
      const nextBilling = parseDate(row["Next Billing"]);
      const intervalEnd = nextBilling || parseDate(row["Membership End"]);
      const creditLimit = membershipCreditLimit(title);
      const intervalStart = intervalEnd ? subtractWeeks(intervalEnd, 4) : startDate;
      const key = `${client.id}|${locationId}|MEMBERSHIP|${title.toLowerCase()}|${startDate ? startDate.toISOString().slice(0, 16) : ""}`;
      const planId = (planByKey.get(key) || [])[0]?.id || idFor("plan", `reformed:delta:${account}:membership:${membershipEmail}:${title}:${startDate?.toISOString() || ""}`);
      const isActive = /^active$/i.test(String(row.Status || ""));
      const status = planStatus(row.Status);
      const existingPlan = (planByKey.get(key) || [])[0];
      const sourceNext = nextBilling?.toISOString() || "";
      const currentNext = existingPlan?.nextChargeAt?.toISOString() || "";
      const currentStatus = String(existingPlan?.status || "").toLowerCase();
      const shouldTouchPlan = !existingPlan || sourceNext !== currentNext || currentStatus !== status;

      if (!shouldTouchPlan) continue;

      const sourceBookingsInInterval = isActive && creditLimit && intervalStart && intervalEnd
        ? (activeSourceBookingsByMembership.get(`${meta.location}:${membershipEmail}`) || []).filter((booking) => booking.startTime >= intervalStart && booking.startTime < intervalEnd).length
        : 0;
      const inferredRemaining = isActive && creditLimit ? Math.max(0, creditLimit - sourceBookingsInInterval) : 0;

      if (APPLY) {
        await prisma.clientBookingPlan.upsert({
          where: { id: planId },
          update: {
            kind: "MEMBERSHIP",
            status,
            title,
            autoRenew: isActive,
            creditsPerRenewal: creditLimit,
            creditsPerInterval: creditLimit,
            creditsUsedInInterval: creditLimit ? creditLimit - inferredRemaining : 0,
            pricePerCycle: creditLimit === 8 ? (meta.currency === "GBP" ? 110 : 130) : creditLimit === 4 ? (meta.currency === "GBP" ? 55 : 70) : null,
            currency: meta.currency.toLowerCase(),
            billingInterval: "week",
            billingIntervalCount: 4,
            startDate,
            currentIntervalStart: intervalStart,
            currentIntervalEnd: intervalEnd,
            nextChargeAt: nextBilling,
            stripeConnectedAccountId: stripeByLocation.get(meta.location) || null,
            locationId,
            locationName: meta.location,
            source: "legitfit_final_delta",
            sourceFile: files.memberships,
            sourceRow: row.__rowNumber,
            metadata: { sourceSet, status: row.Status || null, inferredRemaining, sourceBookingsInInterval },
          },
          create: {
            id: planId,
            studioId: studio.id,
            clientId: client.id,
            kind: "MEMBERSHIP",
            status,
            title,
            description: "Imported from LegitFit final delta.",
            autoRenew: isActive,
            creditsPerRenewal: creditLimit,
            creditsPerInterval: creditLimit,
            creditsUsedInInterval: creditLimit ? creditLimit - inferredRemaining : 0,
            pricePerCycle: creditLimit === 8 ? (meta.currency === "GBP" ? 110 : 130) : creditLimit === 4 ? (meta.currency === "GBP" ? 55 : 70) : null,
            currency: meta.currency.toLowerCase(),
            billingInterval: "week",
            billingIntervalCount: 4,
            startDate,
            currentIntervalStart: intervalStart,
            currentIntervalEnd: intervalEnd,
            nextChargeAt: nextBilling,
            stripeConnectedAccountId: stripeByLocation.get(meta.location) || null,
            locationId,
            locationName: meta.location,
            source: "legitfit_final_delta",
            sourceFile: files.memberships,
            sourceRow: row.__rowNumber,
            metadata: { sourceSet, status: row.Status || null, inferredRemaining, sourceBookingsInInterval },
          },
        });
      }
      membershipPlansUpdated += 1;

      if (!isActive || !creditLimit || !intervalStart || !intervalEnd) continue;
      const grantKey = `${client.id}|${locationId}|MEMBERSHIP|${title.toLowerCase()}|${intervalStart.toISOString().slice(0, 16)}`;
      const existingGrant = (grantByKey.get(grantKey) || [])[0];
      if (existingGrant) {
        const delta = inferredRemaining - existingGrant.remainingCredits;
        if (APPLY) {
          await prisma.clientCreditGrant.update({
            where: { id: existingGrant.id },
            data: {
              status: inferredRemaining > 0 ? "ACTIVE" : "USED",
              totalCredits: creditLimit,
              remainingCredits: inferredRemaining,
              startsAt: intervalStart,
              expiresAt: intervalEnd,
              clientBookingPlanId: planId,
              source: existingGrant.source || "legitfit_final_delta",
              metadata: { sourceSet, inferredRemaining, sourceBookingsInInterval, sourceStatus: row.Status || null },
            },
          });
          await addLedgerAdjustment({ grantId: existingGrant.id, clientId: client.id, locationId, delta, reason: "final_delta_membership_adjustment", title });
        }
        if (delta !== 0) membershipGrantsUpdated += 1;
        membershipAdjustments.push({ email: membershipEmail, location: meta.location, title, action: "update_membership", from: existingGrant.remainingCredits, to: inferredRemaining, sourceBookingsInInterval });
      } else {
        const grantId = idFor("grant", `reformed:delta:${account}:membership:${membershipEmail}:${title}:${intervalStart.toISOString()}:${intervalEnd.toISOString()}`);
        if (APPLY) {
          await prisma.clientCreditGrant.create({
            data: {
              id: grantId,
              studioId: studio.id,
              clientId: client.id,
              locationId,
              clientBookingPlanId: planId,
              kind: "MEMBERSHIP",
              status: inferredRemaining > 0 ? "ACTIVE" : "USED",
              title,
              totalCredits: creditLimit,
              remainingCredits: inferredRemaining,
              startsAt: intervalStart,
              expiresAt: intervalEnd,
              grantedAt: intervalStart,
              amountPaid: null,
              currency: meta.currency.toLowerCase(),
              source: "legitfit_final_delta",
              sourceFile: files.memberships,
              sourceRow: row.__rowNumber,
              metadata: { sourceSet, inferredRemaining, sourceBookingsInInterval, sourceStatus: row.Status || null },
            },
          });
          await addLedgerAdjustment({ grantId, clientId: client.id, locationId, delta: inferredRemaining, reason: "final_delta_membership_import", title });
        }
        membershipGrantsCreated += 1;
        membershipAdjustments.push({ email: membershipEmail, location: meta.location, title, action: "create_membership", from: 0, to: inferredRemaining, sourceBookingsInInterval });
      }
    }
  }

  await refreshGrantIndex();
  const touchedPairs = new Set();
  for (const adjustment of [...grantAdjustments, ...membershipAdjustments]) {
    const client = clientByEmail.get(normalizeEmail(adjustment.email));
    const locationId = locationIdByName.get(adjustment.location);
    if (client && locationId) touchedPairs.add(`${client.id}|${locationId}`);
  }
  let balancesUpdated = 0;
  for (const pair of touchedPairs) {
    const [clientId, locationId] = pair.split("|");
    const aggregate = await prisma.clientCreditGrant.aggregate({
      where: { studioId: studio.id, clientId, locationId, status: "ACTIVE" },
      _sum: { remainingCredits: true },
    });
    const credits = aggregate._sum.remainingCredits || 0;
    if (APPLY) {
      await prisma.clientLocationCreditBalance.upsert({
        where: { clientId_locationId: { clientId, locationId } },
        update: { credits },
        create: { studioId: studio.id, clientId, locationId, credits },
      });
    }
    balancesUpdated += 1;
  }

  const summary = {
    mode: APPLY ? "APPLY" : "DRY_RUN",
    generatedAt: new Date().toISOString(),
    sourceSet,
    backupExpected: process.env.REFORMED_PROD_BACKUP_FILE || null,
    clientsCreated,
    teachersTouched,
    classTypesTouched,
    sessionsCreated,
    sessionsUpdated,
    bookingsCreatedOrRestored,
    bookingsCancelled,
    duplicateSourceSlots,
    paymentsCreated,
    paymentsSkippedExisting,
    packageGrantsCreated,
    packageGrantsUpdated,
    packageGrantsExpired,
    membershipPlansUpdated,
    membershipGrantsCreated,
    membershipGrantsUpdated,
    balancesUpdated,
    notes: [
      "No emails, SMS, Stripe charges, or subscription billing are triggered by this direct Prisma delta.",
      "CURRENT-native bookings/payments are preserved because absence from LegitFit is not treated as deletion.",
      "Package credits use fresh package CSV remaining-session values.",
      "Membership credits use title-based credit limit minus active source bookings in the current interval.",
    ],
  };

  const summaryPath = path.join(reportRoot, APPLY ? "prod-final-delta-apply-summary.json" : "prod-final-delta-dry-run-summary.json");
  await fs.writeFile(summaryPath, JSON.stringify(summary, null, 2));
  await fs.writeFile(
    path.join(reportRoot, APPLY ? "prod-final-delta-credit-adjustments.csv" : "prod-final-delta-credit-adjustments-dry-run.csv"),
    toCsv(["email", "location", "title", "action", "from", "to", "sourceBookingsInInterval"], [...grantAdjustments, ...membershipAdjustments]),
  );
  await fs.writeFile(
    path.join(reportRoot, APPLY ? "prod-final-delta-payments-created.csv" : "prod-final-delta-payments-created-dry-run.csv"),
    toCsv(["account", "email", "product", "status", "amount"], paymentRowsCreated),
  );

  console.log(JSON.stringify({ summaryPath, summary }, null, 2));
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
