import { Client, DatabaseError, type QueryArrayConfig } from "pg"
import { db } from "@/lib/db"

// Breeze's free look through a studio's own data. The AI writes a SELECT; the DATABASE decides
// what it can see (prisma/sql/add_breeze_reader.sql):
//   - it runs as the breeze_reader login, which can only read the "breeze" views;
//   - the views show one studio, named by a one-time ticket that only this server can issue,
//     for the studio of the signed-in owner. Nothing the AI writes can name another studio;
//   - no view holds contact details, passwords, payment-provider details or pay.
// This file adds the practical limits: one statement, 10 seconds, 500 rows, its own connection.

const MAX_SQL_LENGTH = 6000
export const BREEZE_MAX_ROWS = 500
const STATEMENT_TIMEOUT_MS = 10_000

export type BreezeQueryResult =
  | { ok: true; columns: string[]; rows: unknown[][]; truncated: boolean }
  | { ok: false; problem: string }

let readerPassword: Promise<string | null> | null = null

async function loadReaderPassword() {
  try {
    const rows = await db.$queryRaw<Array<{ password: string }>>`SELECT "password" FROM breeze_private.reader_login LIMIT 1`
    return rows[0]?.password ?? null
  } catch {
    return null
  }
}

/** True once prisma/sql/add_breeze_reader.sql has been applied. Checked once per server start. */
export async function isBreezeDataReady() {
  readerPassword ??= loadReaderPassword()
  const password = await readerPassword
  if (!password) readerPassword = null
  return Boolean(password)
}

function readerConnectionString(password: string) {
  const source = process.env.DATABASE_URL || process.env.DIRECT_URL
  if (!source) return null
  const url = new URL(source)
  // Supabase's pooler names logins "<role>.<project>", a direct connection just "<role>".
  url.username = url.username.replace(/^[^.]+/, "breeze_reader")
  url.password = password
  url.search = ""
  return url.toString()
}

/** Cheap checks before the database is asked. The database's own rules are what keep studios apart. */
export function prepareBreezeSql(raw: string): { ok: true; sql: string } | { ok: false; problem: string } {
  const sql = raw.trim().replace(/;+\s*$/, "")
  if (!sql) return { ok: false, problem: "The query was empty." }
  if (sql.length > MAX_SQL_LENGTH) return { ok: false, problem: "The query is too long. Ask for less at once." }
  if (!/^(select|with)\b/i.test(sql)) return { ok: false, problem: "Only a single SELECT (or WITH ... SELECT) can be run." }
  if (sql.includes(";")) return { ok: false, problem: "Run one statement at a time, with no semicolons." }
  return { ok: true, sql }
}

function cell(value: unknown): unknown {
  if (value === null || value === undefined) return null
  if (value instanceof Date) return value.toISOString()
  if (typeof value === "bigint") return value.toString()
  if (typeof value === "number") return Number.isFinite(value) ? value : null
  if (typeof value === "boolean") return value
  if (typeof value === "string") {
    const cleaned = value.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email hidden]")
    return cleaned.length > 300 ? `${cleaned.slice(0, 300)}…` : cleaned
  }
  if (Buffer.isBuffer(value)) return "[data]"
  try {
    const json = JSON.stringify(value)
    return json.length > 300 ? `${json.slice(0, 300)}…` : json
  } catch {
    return null
  }
}

export async function runBreezeQuery(studioId: string, rawSql: string): Promise<BreezeQueryResult> {
  const prepared = prepareBreezeSql(rawSql)
  if (!prepared.ok) return prepared
  if (!(await isBreezeDataReady())) return { ok: false, problem: "The data look-up isn't set up on this site yet." }
  const connectionString = readerConnectionString((await readerPassword) as string)
  if (!connectionString) return { ok: false, problem: "The data look-up isn't set up on this site yet." }

  // The ticket: issued by the trusted login, for the signed-in owner's studio, good for one minute.
  const tickets = await db.$queryRaw<Array<{ id: string }>>`
    WITH cleared AS (DELETE FROM breeze_private.ticket WHERE "expires_at" < now() - interval '10 minutes')
    INSERT INTO breeze_private.ticket ("studio_id", "expires_at") VALUES (${studioId}, now() + interval '60 seconds')
    RETURNING "id"::text AS id`
  const ticket = tickets[0]?.id
  if (!ticket) return { ok: false, problem: "The data look-up couldn't start. Try again." }

  // Its own short-lived connection (the reader login allows 4 at most), never the website's pool.
  const client = new Client({
    connectionString,
    ssl: { rejectUnauthorized: false },
    connectionTimeoutMillis: 6000,
    query_timeout: STATEMENT_TIMEOUT_MS + 3000,
    statement_timeout: STATEMENT_TIMEOUT_MS,
    application_name: "breeze",
  })
  try {
    await client.connect()
    await client.query("BEGIN")
    await client.query({ text: "SELECT breeze_private.open_scope($1::uuid)", values: [ticket] })
    // Wrapped as a sub-select and sent as one prepared statement: the database itself refuses
    // anything that isn't a single read, and stops at the row limit.
    const query = {
      text: `SELECT * FROM (\n${prepared.sql}\n) AS breeze_rows LIMIT ${BREEZE_MAX_ROWS + 1}`,
      values: [],
      rowMode: "array",
      // One prepared statement: Postgres refuses more than one command in it.
      queryMode: "extended",
    } as QueryArrayConfig<unknown[]>
    const result = await client.query<unknown[]>(query)
    const rows = (result.rows as unknown[][]).slice(0, BREEZE_MAX_ROWS).map((row) => row.map(cell))
    return { ok: true, columns: result.fields.map((field) => field.name), rows, truncated: result.rows.length > BREEZE_MAX_ROWS }
  } catch (error) {
    if (error instanceof DatabaseError) {
      const hint = error.hint ? ` Hint: ${error.hint}` : ""
      return { ok: false, problem: `The database refused that query: ${error.message}.${hint}`.slice(0, 600) }
    }
    console.warn(`[assistant] data look-up failed (${error instanceof Error ? `${error.name}: ${error.message}` : "unknown"})`)
    return { ok: false, problem: "The data look-up didn't answer in time. Try a simpler question or a shorter period." }
  } finally {
    // Awaited: the connection is closed (and its transaction thrown away) before the answer goes on.
    await client.query("ROLLBACK").catch(() => undefined)
    await client.end().catch(() => undefined)
  }
}

/** What the views hold, for the tool's description. Keep in step with add_breeze_reader.sql. */
export const BREEZE_DATA_GUIDE = `Views you can read (Postgres; this studio's rows only; write plain names, no quotes or schema needed):
- clients(id, first_name, last_name, joined_at, is_active, credits, is_guest, email_marketing_ok, sms_marketing_ok)
- classes(id, class_type_id, instructor_id, location_id, starts_at, ends_at, capacity): one row per scheduled class
- class_types(id, name, duration_minutes, capacity, price, is_active)
- instructors(id, first_name, last_name, is_active, joined_at)
- locations(id, name, city, timezone, is_active)
- bookings(id, client_id, class_id, status, paid_amount, booked_at, cancelled_at, cancellation_reason): status is PENDING, CONFIRMED (booked, not yet attended), COMPLETED (attended), NO_SHOW or CANCELLED
- payments(id, client_id, amount, currency, status, paid_for, how_paid, description, refunded_amount, refunded_at, location_id, paid_at): status SUCCEEDED, REFUNDED, PARTIALLY_REFUNDED, PENDING, PROCESSING or FAILED; paid_for is BOOKING, MEMBERSHIP, CREDIT_PURCHASE, GIFT, STORE, VAULT, TAP_TO_PAY, INSTRUCTOR_CHARGE, IN_APP_PURCHASE or MANUAL
- memberships(id, client_id, kind, status, title, auto_renew, credits_per_interval, price_per_cycle, currency, billing_interval, start_date, end_date, next_charge_at, cancelled_at, location_id, created_at)
- email_campaigns(id, name, channel, status, subject, sent_at, recipients, sent, delivered, opened, clicked, created_at)
- waitlist(id, client_id, class_id, status, position, joined_at)
Times are stored in UTC: use AT TIME ZONE with the studio's time zone (given to you) when grouping by day, weekday or hour. Attendance for a class is bookings with status COMPLETED (plus CONFIRMED for classes still to come); fill = attended / capacity. There are no emails, phone numbers or card details anywhere.`
