import assert from 'node:assert/strict'
import { resolveBookingRevenue } from '../../src/lib/reporting/revenue'

function run() {
  assert.equal(resolveBookingRevenue(25, 40, { status: "SUCCEEDED" }), 25)
  assert.equal(resolveBookingRevenue(25, 40, { status: "PARTIALLY_REFUNDED" }), 25)
  assert.equal(resolveBookingRevenue(25, 40, { status: "REFUNDED" }), 25)
  assert.equal(resolveBookingRevenue(25, 40, null), 0)
  assert.equal(resolveBookingRevenue(null, 40, { status: "SUCCEEDED" }), 0)
  assert.equal(resolveBookingRevenue(undefined, 40, { status: "SUCCEEDED" }), 0)
  assert.equal(resolveBookingRevenue(undefined, null, { status: "SUCCEEDED" }), 0)
  assert.equal(resolveBookingRevenue(0, 40, { status: "SUCCEEDED" }), 0)
  assert.equal(resolveBookingRevenue(40, 40, { status: "FAILED" }), 0)
  console.log('PASS reporting revenue logic')
}

run()
