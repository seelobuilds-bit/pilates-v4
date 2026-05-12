import assert from "node:assert/strict"
import { getMobileInvoicesFeatureBlock } from "../../src/lib/mobile-invoice-access"

assert.deepEqual(
  getMobileInvoicesFeatureBlock({ invoicesEnabled: false }),
  { status: 404, error: "Invoices are not available" },
  "disabled invoices return the mobile API not-found block"
)

assert.equal(
  getMobileInvoicesFeatureBlock({ invoicesEnabled: true }),
  null,
  "enabled invoices do not block mobile invoice APIs"
)

assert.equal(
  getMobileInvoicesFeatureBlock({}),
  null,
  "missing legacy module access defaults to enabled"
)

console.log("Mobile invoice gates logic passed")
