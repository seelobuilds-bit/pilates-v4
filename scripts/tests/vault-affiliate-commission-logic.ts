import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  buildVaultAffiliateSale,
  resolveVaultAffiliateCommissionRate,
} from "../../src/lib/vault-affiliate-commission"

// --- which rate applies (same rule as the Affiliate report's estimate) -------------

assert.equal(resolveVaultAffiliateCommissionRate({ customCommission: null, courseCommissionPercent: 20 }), 20, "course rate when the link has none")
assert.equal(resolveVaultAffiliateCommissionRate({ customCommission: 30, courseCommissionPercent: 20 }), 30, "link's own rate wins")
assert.equal(resolveVaultAffiliateCommissionRate({ customCommission: 0, courseCommissionPercent: 20 }), 0, "a 0% link rate is kept")
assert.equal(resolveVaultAffiliateCommissionRate({ customCommission: Number.NaN, courseCommissionPercent: 15 }), 15)
assert.equal(resolveVaultAffiliateCommissionRate({ customCommission: 250, courseCommissionPercent: 20 }), 100, "never above 100%")
assert.equal(resolveVaultAffiliateCommissionRate({ customCommission: -5, courseCommissionPercent: 20 }), 0, "never below 0%")
assert.equal(resolveVaultAffiliateCommissionRate({ customCommission: undefined, courseCommissionPercent: null }), 0)

// --- the sale record ----------------------------------------------------------------

assert.deepEqual(
  buildVaultAffiliateSale({ saleAmountMinor: 4999, currency: "EUR", customCommission: null, courseCommissionPercent: 20 }),
  { saleAmount: 49.99, commissionRate: 20, commissionAmount: 10, status: "pending" },
  "20% of €49.99 rounds to the nearest cent"
)
assert.deepEqual(
  buildVaultAffiliateSale({ saleAmountMinor: 12000, currency: "gbp", customCommission: 12.5, courseCommissionPercent: 20 }),
  { saleAmount: 120, commissionRate: 12.5, commissionAmount: 15, status: "pending" }
)
assert.equal(
  buildVaultAffiliateSale({ saleAmountMinor: 3333, currency: "EUR", customCommission: 33, courseCommissionPercent: 20 }).commissionAmount,
  11,
  "33% of €33.33 = €10.9989 -> €11.00"
)

// --- recorded once, with the paid course enrollment ------------------------------------

const source = readFileSync(join(__dirname, "../../src/lib/payments/provider-vault-checkout.ts"), "utf8")
const courseBranch = source.slice(source.indexOf('if (plan.kind === "provider_vault_course")'), source.indexOf("await verifyAndPersistCustomerSavedMethod"))
assert.ok(courseBranch.length > 0)
const enrollmentCreate = courseBranch.indexOf("tx.vaultEnrollment.create(")
const saleCreate = courseBranch.indexOf("tx.vaultAffiliateSale.create(")
const replayReturn = courseBranch.indexOf("replay: true")
assert.ok(enrollmentCreate > 0 && saleCreate > enrollmentCreate, "sale is written after the enrollment, inside the same transaction")
assert.ok(replayReturn > 0 && replayReturn < saleCreate, "a replayed confirmation returns before any sale is written")
assert.match(courseBranch, /FOR UPDATE/)
assert.match(courseBranch, /conversions: \{ increment: 1 \}/)
assert.match(courseBranch, /totalEarnings: \{ increment: sale\.commissionAmount \}/)
assert.match(courseBranch, /affiliateEnabled: true/)
assert.match(courseBranch, /enrollmentId: enrollment\.id/)

console.log("vault affiliate commission checks passed")
