import assert from "node:assert/strict"
import { PrismaClient } from "@prisma/client"
import { withReadOnlyTransactions } from "../../src/lib/read-only-prisma"

async function main() {
  const url = new URL(process.env.TEST_READ_ONLY_DATABASE_URL || "")
  if (url.hostname !== "127.0.0.1" || url.pathname !== "/current_readonly_fixture") {
    throw new Error("This test requires an isolated local PostgreSQL fixture")
  }
  const base = new PrismaClient({ datasources: { db: { url: url.toString() } } })
  const read = withReadOnlyTransactions(base, true)
  try {
    await base.$executeRaw`CREATE TABLE "ReadOnlyProbe" (id INTEGER PRIMARY KEY, value TEXT NOT NULL)`
    await base.$executeRaw`INSERT INTO "ReadOnlyProbe" VALUES (1, 'preserved')`
    const setting = await read.$queryRaw<Array<{mode: string}>>`SELECT current_setting('transaction_read_only') AS mode`
    assert.equal(setting[0].mode, "on")
    const attempts = [
      () => read.$executeRaw`INSERT INTO "ReadOnlyProbe" VALUES (2, 'new')`,
      () => read.$executeRaw`UPDATE "ReadOnlyProbe" SET value = 'changed' WHERE id = 1`,
      () => read.$executeRaw`DELETE FROM "ReadOnlyProbe" WHERE id = 1`,
      () => read.$executeRaw`DROP TABLE "ReadOnlyProbe"`,
      () => read.$queryRaw`WITH changed AS (DELETE FROM "ReadOnlyProbe" RETURNING id) SELECT * FROM changed`,
      () => read.$transaction(tx => tx.$executeRaw`UPDATE "ReadOnlyProbe" SET value = 'nested' WHERE id = 1`),
    ]
    for (const attempt of attempts) await assert.rejects(attempt, /read-only transaction/)
    const rows = await read.$transaction(tx => tx.$queryRaw<Array<{id: number, value: string}>>`SELECT * FROM "ReadOnlyProbe"`)
    assert.deepEqual(rows, [{id: 1, value: "preserved"}])
    assert.equal(withReadOnlyTransactions(base, false), base)
    console.log("Read-only PostgreSQL integration passed: reads work; six writes rejected; fixture unchanged")
  } finally {
    await base.$executeRaw`DROP TABLE IF EXISTS "ReadOnlyProbe"`
    await base.$disconnect()
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
