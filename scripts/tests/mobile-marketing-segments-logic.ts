import assert from "node:assert/strict"
import {
  normalizeMarketingSegmentIds,
  resolveTargetAllForSegmentSelection,
} from "../../src/lib/marketing/segment-selection"

assert.deepEqual(
  normalizeMarketingSegmentIds({ segmentIds: [" a ", "", "b", "a", 42] }),
  ["a", "b"],
  "segmentIds are trimmed, filtered, and deduplicated"
)

assert.deepEqual(
  normalizeMarketingSegmentIds({ segmentId: " legacy-segment " }),
  ["legacy-segment"],
  "legacy segmentId remains supported"
)

assert.deepEqual(
  normalizeMarketingSegmentIds({ segmentIds: [], segmentId: "ignored-legacy" }),
  [],
  "segmentIds array is authoritative when provided"
)

assert.equal(
  resolveTargetAllForSegmentSelection({ segmentIds: ["a"], explicitTargetAll: true }),
  false,
  "specific segments turn off all-recipient targeting"
)

assert.equal(
  resolveTargetAllForSegmentSelection({ segmentIds: [], explicitTargetAll: false }),
  false,
  "explicit targetAll false is preserved without segments"
)

assert.equal(
  resolveTargetAllForSegmentSelection({ segmentIds: [] }),
  true,
  "mobile keeps the all-recipient default when no segments are provided"
)

console.log("Mobile marketing segment logic passed")
