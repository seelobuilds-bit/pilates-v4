import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import vm from "node:vm"
import ts from "typescript"

const source = readFileSync(
  join(process.cwd(), "src/lib/client-booking-plans.ts"),
  "utf8"
)

function compileSourceFunction<T>(startMarker: string, endMarker: string, exportName: string) {
  const start = source.indexOf(startMarker)
  const end = source.indexOf(endMarker, start)
  assert.ok(start >= 0, `missing ${startMarker}`)
  assert.ok(end > start, `missing ${endMarker}`)
  const output = ts.transpileModule(
    `${source.slice(start, end)}\nmodule.exports = ${exportName}\n`,
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
      },
    }
  ).outputText
  const sandbox = { module: { exports: undefined as unknown }, exports: {} }
  vm.runInNewContext(output, sandbox)
  return sandbox.module.exports as T
}

type Candidate = { id: string; metadata: Record<string, unknown> | null; compatible: boolean }
type SelectCandidate = (input: {
  candidates: Candidate[]
  offerId?: string | null
  identityLabel: string
  isLegacyCompatible: (candidate: Candidate) => boolean
}) => Candidate | null

const selectCandidate = compileSourceFunction<SelectCandidate>(
  "type BookingPlanOfferIdentityCandidate",
  "function mergeBookingPlanOfferMetadata",
  "selectExistingClientBookingPlanByOfferIdentity"
)
const compatible = (candidate: Candidate) => candidate.compatible

const legacy = { id: "legacy", metadata: null, compatible: true }
const exact = { id: "exact", metadata: { offerId: "pack-5" }, compatible: true }
const distinct = { id: "distinct", metadata: { offerId: "pack-10" }, compatible: true }

assert.equal(
  selectCandidate({
    candidates: [legacy, distinct, exact],
    offerId: "pack-5",
    identityLabel: "pack",
    isLegacyCompatible: compatible,
  })?.id,
  "exact",
  "an exact tagged offer must win over a legacy fallback"
)
assert.equal(
  selectCandidate({
    candidates: [distinct],
    offerId: "pack-5",
    identityLabel: "pack",
    isLegacyCompatible: compatible,
  }),
  null,
  "a differently tagged offer must never be conflated"
)
assert.equal(
  selectCandidate({
    candidates: [legacy, distinct],
    offerId: "pack-5",
    identityLabel: "pack",
    isLegacyCompatible: compatible,
  })?.id,
  "legacy",
  "one compatible untagged plan must be upgraded instead of duplicated"
)
assert.equal(
  selectCandidate({
    candidates: [{ ...legacy, compatible: false }],
    offerId: "pack-5",
    identityLabel: "pack",
    isLegacyCompatible: compatible,
  }),
  null,
  "an incompatible legacy plan must remain separate"
)
assert.equal(
  selectCandidate({
    candidates: [distinct],
    identityLabel: "pack",
    isLegacyCompatible: compatible,
  })?.id,
  "distinct",
  "an older caller may reuse one fingerprint-compatible tagged plan"
)
assert.throws(
  () =>
    selectCandidate({
      candidates: [legacy, { ...legacy, id: "legacy-2" }],
      offerId: "pack-5",
      identityLabel: "pack",
      isLegacyCompatible: compatible,
    }),
  /Multiple compatible active pack plans cannot be distinguished by offer ID/,
  "ambiguous legacy state must fail closed instead of creating or overwriting a plan"
)
assert.throws(
  () =>
    selectCandidate({
      candidates: [distinct, legacy],
      identityLabel: "pack",
      isLegacyCompatible: compatible,
    }),
  /cannot be distinguished by offer ID/,
  "a caller without an offer ID must fail closed when distinct compatible plans exist"
)

type MergeMetadata = (
  metadata: Record<string, unknown> | null | undefined,
  input: { offerId?: string | null; expiresAfterDays?: number | null }
) => Record<string, unknown> | undefined
const mergeMetadata = compileSourceFunction<MergeMetadata>(
  "function mergeBookingPlanOfferMetadata",
  "function bookingPlanTextMatches",
  "mergeBookingPlanOfferMetadata"
)

const updated = mergeMetadata(
  { expiresAfterDays: 30, importedFrom: "legacy", nested: { keep: true } },
  { offerId: "pack-5", expiresAfterDays: 60 }
)
assert.equal(updated?.offerId, "pack-5")
assert.equal(updated?.expiresAfterDays, 60)
assert.equal(updated?.importedFrom, "legacy")
assert.equal(JSON.stringify(updated?.nested), JSON.stringify({ keep: true }))

const preserved = mergeMetadata(
  { expiresAfterDays: 60, importedFrom: "legacy" },
  { offerId: "pack-5" }
)
assert.equal(preserved?.expiresAfterDays, 60)
assert.equal(preserved?.importedFrom, "legacy")
assert.equal(preserved?.offerId, "pack-5")

assert.match(
  source,
  /legacyPackPlanMatchesOffer[\s\S]*creditsPerRenewal[\s\S]*bookingPlanMoneyMatches/,
  "legacy pack fallback must require the stable offer fingerprint"
)
assert.match(
  source,
  /legacyRecurringPlanMatchesOffer[\s\S]*creditsPerInterval[\s\S]*billingInterval[\s\S]*bookingPlanMoneyMatches/,
  "legacy membership fallback must require the stable offer fingerprint"
)
assert.doesNotMatch(
  source,
  /metadata->>'offerId'/,
  "offer identity must not be a hard SQL filter that hides legacy plans"
)

console.log("client booking plan offer identity regression checks passed")
