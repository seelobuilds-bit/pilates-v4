import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

const root = process.cwd()
const sqlDir = join(root, "prisma/sql")
const verifier = readFileSync(join(root, "scripts/verify-sql-rls-readiness.ts"), "utf8")
const checklist = readFileSync(join(root, "docs/sql-rollout-checklist.md"), "utf8")
const platformAudit = readFileSync(join(root, "docs/platform-completion-audit.md"), "utf8")

const addSqlFiles = readdirSync(sqlDir)
  .filter((fileName) => fileName.startsWith("add_") && fileName.endsWith(".sql"))
  .sort()

assert.ok(addSqlFiles.length > 0, "expected standalone add_*.sql rollout files")

for (const fileName of addSqlFiles) {
  const sqlPath = `prisma/sql/${fileName}`
  assert.match(verifier, new RegExp(sqlPath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), `${sqlPath} should be probed by the SQL/RLS verifier`)
  assert.match(checklist, new RegExp(fileName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), `${fileName} should be documented in the SQL rollout checklist`)
}

const criticalFormEvidenceMarkers = [
  "ClientFormSubmission_requestId_key",
  "ClientFormSubmission_requestId_fkey",
  "ClientFormRequest_signedEvidenceHash_idx",
  "signedEvidenceJson",
  "signedCopyGeneratedAt",
]

for (const marker of criticalFormEvidenceMarkers) {
  assert.match(verifier, new RegExp(marker), `SQL verifier should probe form evidence marker ${marker}`)
}

assert.match(
  platformAudit,
  /SQL\/RLS verifier/,
  "platform audit should keep SQL/RLS verifier coverage visible",
)

console.log("SQL rollout coverage logic passed")
