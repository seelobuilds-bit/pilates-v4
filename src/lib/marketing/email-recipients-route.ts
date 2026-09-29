// Shared by the campaign and automation "People" routes: filter, search, page or CSV.

import { NextRequest, NextResponse } from "next/server"
import {
  EMAIL_RECIPIENT_DEFAULT_BOOKED_DAYS,
  countEmailRecipientsByFilter,
  emailRecipientsToCsv,
  matchesEmailRecipientFilter,
  parseEmailRecipientFilter,
  parseEmailVariant,
  summarizeEmailVariants,
  type EmailRecipientRow,
} from "./email-recipients-logic"

const PAGE_SIZE = 100

function iso(value: Date | null) {
  return value ? value.toISOString() : null
}

function csvFileName(name: string, filter: string) {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "email"
  return `${base}-${filter.replace(/_/g, "-")}.csv`
}

export function respondWithEmailRecipients(request: NextRequest, input: { name: string; rows: EmailRecipientRow[] }) {
  const params = request.nextUrl.searchParams
  const filter = parseEmailRecipientFilter(params.get("filter"))
  const variant = parseEmailVariant(params.get("variant"))
  const search = (params.get("q") || "").trim().toLowerCase()
  const hasVariants = input.rows.some((row) => row.variant)

  const inVersion = variant ? input.rows.filter((row) => row.variant === variant) : input.rows
  const counts = countEmailRecipientsByFilter(inVersion)
  const matching = inVersion.filter(
    (row) =>
      matchesEmailRecipientFilter(row, filter) &&
      (!search || row.name.toLowerCase().includes(search) || row.email.toLowerCase().includes(search))
  )

  if (params.get("format") === "csv") {
    return new NextResponse(emailRecipientsToCsv(matching, { showVariant: hasVariants }), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${csvFileName(input.name, filter)}"`,
        "Cache-Control": "no-store",
      },
    })
  }

  const offset = Math.max(0, Math.floor(Number(params.get("offset")) || 0))
  return NextResponse.json({
    filter,
    variant,
    counts,
    total: matching.length,
    offset,
    pageSize: PAGE_SIZE,
    bookedDays: EMAIL_RECIPIENT_DEFAULT_BOOKED_DAYS,
    variants: hasVariants ? summarizeEmailVariants(input.rows) : null,
    rows: matching.slice(offset, offset + PAGE_SIZE).map((row) => ({
      clientId: row.clientId,
      name: row.name,
      email: row.email,
      lastSentAt: iso(row.lastSentAt),
      emails: row.emails,
      openedAt: iso(row.openedAt),
      clickedAt: iso(row.clickedAt),
      bookedAt: iso(row.bookedAt),
      bouncedAt: iso(row.bouncedAt),
      variant: row.variant,
    })),
  })
}
