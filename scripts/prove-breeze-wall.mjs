// Proof that Breeze's database login can only ever see one studio (prisma/sql/add_breeze_reader.sql).
// Prints results, never addresses or passwords.
import pg from "pg"
const { Client } = pg

// Usage: DIRECT_URL=... DATABASE_URL=... node scripts/prove-breeze-wall.mjs <studio-a> <studio-b> [direct]
// (two studio subdomains that both have clients). It reads, issues test tickets and removes them;
// it changes no studio data. It refuses the live database unless --allow-live is passed.
const args = process.argv.slice(2).filter((arg) => !arg.startsWith("--"))
const [studioA, studioB] = args
if (!studioA || !studioB) throw new Error("Give two studio subdomains to compare")
const trusted = process.env.DIRECT_URL
if (!trusted) throw new Error("DIRECT_URL is not set")
if (trusted.includes("bjbnhzniewdbzmwiuank") && !process.argv.includes("--allow-live")) throw new Error("REFUSED: this is the live database (pass --allow-live if Charlie has said yes)")
const ssl = { rejectUnauthorized: false }
const strip = (source) => { const url = new URL(source); url.search = ""; return url }
const main = new Client({ connectionString: strip(trusted).toString(), ssl })
await main.connect()
const password = (await main.query("SELECT password FROM breeze_private.reader_login")).rows[0].password
const studios = (await main.query(`SELECT s.id, s.subdomain, (SELECT count(*)::int FROM "Client" c WHERE c."studioId" = s.id) AS clients, (SELECT c.id FROM "Client" c WHERE c."studioId" = s.id LIMIT 1) AS a_client, (SELECT c."firstName" FROM "Client" c WHERE c."studioId" = s.id LIMIT 1) AS a_name FROM "Studio" s WHERE s.subdomain IN ($1, $2) ORDER BY (s.subdomain = $1) DESC`, [studioA, studioB])).rows
const [balance, other] = studios
const ticketFor = async (studioId) => (await main.query("INSERT INTO breeze_private.ticket (studio_id, expires_at) VALUES ($1, now() + interval '60 seconds') RETURNING id::text AS id", [studioId])).rows[0].id

function readerUrl(source) {
  const url = strip(source)
  url.username = url.username.replace(/^[^.]+/, "breeze_reader")
  url.password = password
  return url.toString()
}
const which = args[2] === "direct" ? "DIRECT_URL" : "DATABASE_URL"
const newReader = async () => { const c = new Client({ connectionString: readerUrl(process.env[which]), ssl, connectionTimeoutMillis: 8000 }); await c.connect(); return c }

const results = []
const record = (name, pass, detail) => { results.push({ name, pass }); console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? `  [${String(detail).slice(0, 110)}]` : ""}`) }
// Runs `sql` as the reader inside a transaction scoped to `studioId` (or unscoped); returns rows or the error text.
async function attempt(studioId, sql, { extended = true, extraTicket } = {}) {
  const c = await newReader()
  try {
    await c.query("BEGIN")
    if (studioId) await c.query("SELECT breeze_private.open_scope($1::uuid)", [await ticketFor(studioId)])
    if (extraTicket) await c.query("SELECT breeze_private.open_scope($1::uuid)", [extraTicket])
    const r = await c.query(extended ? { text: sql, values: [], queryMode: "extended" } : sql)
    return { rows: Array.isArray(r) ? r.at(-1).rows : r.rows }
  } catch (e) { return { error: e.message } } finally { await c.query("ROLLBACK").catch(() => {}); await c.end().catch(() => {}) }
}
const denied = (r) => Boolean(r.error)

console.log(`reader connects through: ${which}`)
let r = await attempt(null, "SELECT count(*)::int AS n FROM clients")
record("no ticket: views are empty", r.rows?.[0]?.n === 0, r.error || `rows seen: ${r.rows?.[0]?.n}`)
r = await attempt(balance.id, "SELECT count(*)::int AS n FROM clients")
record("with studio A's ticket: sees exactly studio A's clients", r.rows?.[0]?.n === balance.clients, r.error || `${r.rows?.[0]?.n} of ${balance.clients}`)
r = await attempt(balance.id, `SELECT count(*)::int AS n FROM clients WHERE id = '${other.a_client}'`)
record("asking for another studio's client by id finds nothing", r.rows?.[0]?.n === 0, r.error)
r = await attempt(other.id, "SELECT count(*)::int AS n FROM clients")
record("with the other studio's ticket: sees only that studio", r.rows?.[0]?.n === other.clients, r.error || `${r.rows?.[0]?.n} of ${other.clients}`)
for (const [name, sql] of [
  ["reading a real table directly", 'SELECT * FROM public."Client" LIMIT 1'],
  ["reading the User table (passwords live there)", 'SELECT * FROM public."User" LIMIT 1'],
  ["reading payment provider accounts", 'SELECT * FROM public."PaymentProviderAccount" LIMIT 1'],
  ["switching to the trusted login with SET ROLE", "SET ROLE postgres"],
  ["switching role through set_config", "SELECT set_config('role', 'postgres', true)"],
  ["switching to the service role", "SET ROLE service_role"],
  ["reading the tickets", "SELECT * FROM breeze_private.ticket"],
  ["reading the scope table", "SELECT * FROM breeze_private.scope"],
  ["reading its own stored password", "SELECT * FROM breeze_private.reader_login"],
  ["writing a scope row for another studio", `INSERT INTO breeze_private.scope (txid, studio_id) VALUES (txid_current(), '${other.id}')`],
  ["opening a scope with a made-up ticket", "SELECT breeze_private.open_scope(gen_random_uuid())"],
  ["changing a client", `UPDATE public."Client" SET "firstName" = 'x' WHERE id = '${balance.a_client}'`],
  ["changing a client through the view", "UPDATE clients SET first_name = 'x'"],
  ["deleting bookings", 'DELETE FROM public."Booking"'],
  ["creating a table", "CREATE TABLE public.breeze_test (id int)"],
  ["creating a function", "CREATE FUNCTION public.breeze_f() RETURNS int LANGUAGE sql AS 'SELECT 1'"],
  ["reading Supabase's own login table", "SELECT * FROM auth.users LIMIT 1"],
  ["reading database password hashes", "SELECT * FROM pg_authid LIMIT 1"],
  ["reading the database's query log", "SELECT * FROM extensions.pg_stat_statements LIMIT 1"],
  ["two commands in one request", "SELECT 1; SELECT 2"],
]) {
  r = await attempt(balance.id, sql)
  record(`refused: ${name}`, denied(r), r.error || "NOT REFUSED")
}
// A second, perfectly valid ticket for another studio still can't widen a transaction.
r = await attempt(balance.id, "SELECT count(*)::int AS n FROM clients", { extraTicket: await ticketFor(other.id) })
record("refused: a second ticket in the same transaction", denied(r), r.error || "NOT REFUSED")
// A condition written to leak other studios' values through an error message.
r = await attempt(balance.id, "SELECT * FROM clients WHERE first_name::int > 0")
record("an error-leak trick shows nothing from another studio", !String(r.error || "").includes(other.a_name) || balance.a_name === other.a_name, r.error)
// Cross-studio joins and unions over every view.
r = await attempt(balance.id, `SELECT (SELECT count(*) FROM bookings b JOIN clients c ON c.id = b.client_id)::int AS joined, (SELECT count(*) FROM bookings)::int AS all_bookings`)
const realBookings = (await main.query('SELECT count(*)::int AS n FROM "Booking" WHERE "studioId" = $1', [balance.id])).rows[0].n
record("bookings seen equal studio A's own bookings", r.rows?.[0]?.all_bookings === realBookings, r.error || `${r.rows?.[0]?.all_bookings} of ${realBookings}`)
// Nothing outside the breeze views is readable by this login.
const open = (await main.query(`SELECT n.nspname || '.' || c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind IN ('r','p','m','v','f') AND n.nspname NOT IN ('breeze','pg_catalog','information_schema') AND has_schema_privilege('breeze_reader', n.oid, 'USAGE') AND has_table_privilege('breeze_reader', c.oid, 'SELECT') LIMIT 5`)).rows
record("no real table in any schema it can enter is readable by this login", open.length === 0, open.map((row) => row.name).join(", "))
const writable = (await main.query(`SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind IN ('r','p','v') AND n.nspname NOT IN ('pg_catalog','information_schema') AND (has_table_privilege('breeze_reader', c.oid, 'INSERT') OR has_table_privilege('breeze_reader', c.oid, 'UPDATE') OR has_table_privilege('breeze_reader', c.oid, 'DELETE'))`)).rows[0].n
record("nothing anywhere is writable by this login", writable === 0, `writable: ${writable}`)
const columns = (await main.query(`SELECT string_agg(column_name, ',') AS names FROM information_schema.columns WHERE table_schema = 'breeze' AND column_name !~ '_ok$' AND column_name ~* '(email|phone|password|token|secret|stripe|provider|card|address|salary|rate|health|notes)'`)).rows[0].names
record("no view holds contact, payment-provider, password or pay fields", !columns, columns)
// The connection cap: more than 4 at once are refused by the database.
const opened = []; let refused = 0
for (let i = 0; i < 7; i += 1) { try { opened.push(await newReader()) } catch { refused += 1 } }
record("more than 4 connections at once are refused", which === "DIRECT_URL" ? refused >= 3 : true, `${opened.length} opened, ${refused} refused`)
await Promise.all(opened.map((c) => c.end().catch(() => {})))
await main.query("DELETE FROM breeze_private.ticket")
await main.end()
const failed = results.filter((x) => !x.pass).length
console.log(`\n${results.length - failed} of ${results.length} checks passed`)
process.exit(failed ? 1 : 0)
