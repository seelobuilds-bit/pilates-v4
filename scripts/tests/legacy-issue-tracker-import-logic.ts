import assert from "node:assert/strict"
import { parseLegacyIssueTracker } from "../../src/lib/legacy-issue-tracker-import"

const fixture = `
## Master tracker
| ID | Priority | Area | Objective | Status | Next action |
|---|---|---|---|---|---|
| RRF-001 | P0 | Riverflow operations | Reconcile Riverflow payouts | Not started | Build a dated report |
| RRF-003 | P1 | Shared product | Make booking clearer | Code available | Run mobile QA |

### Where to go by type of work

## Customer case register
| Case | Customer | Studio | Issue | Type | Linked | Evidence | Next action |
|---|---|---|---|---|---|---|---|
| RF-CQ-001 | Example Customer · 12 Aug | Riverflow | Paid but received no credits | Bug | RRF-001 | Screenshot supplied; open and P0 | Reconcile payment and grant |

### Customer case handling guide
| Case | Why this matters | Where to check | Who acts | Done when |
|---|---|---|---|---|
| RF-CQ-001 | Money and credits disagree | Payment and credit activity | CURRENT operations | Correct credits exist once |

## 30-day customer and issue audit
`

const items = parseLegacyIssueTracker(fixture)
assert.equal(items.length, 4)
assert.deepEqual(items.map((item) => `${item.studioKey}:${item.reference}`), [
  "riverflow:RRF-001",
  "riverflow:RRF-003",
  "reformed:RRF-003",
  "riverflow:RF-CQ-001",
])
assert.equal(items[0].priority, "URGENT")
assert.equal(items[0].status, "OPEN")
assert.equal(items[1].status, "IN_PROGRESS")
assert.match(items[3].message, /Where to check\nPayment and credit activity/)
assert.match(items[3].message, /Finished when\nCorrect credits exist once/)

console.log("Legacy issue tracker import logic passed")
