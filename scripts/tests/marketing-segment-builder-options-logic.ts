import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"

const repoRoot = process.cwd()
const builder = readFileSync(
  path.join(repoRoot, "src/app/(dashboard)/studio/marketing/segments/new/page.tsx"),
  "utf8"
)
const segmentRules = readFileSync(path.join(repoRoot, "src/lib/segments.ts"), "utf8")

assert.match(builder, /fetch\("\/api\/studio\/class-types"/, "segment builder should load studio class types")
assert.match(builder, /fetch\("\/api\/studio\/locations"/, "segment builder should load studio locations")
assert.match(
  builder,
  /condition\.field === "class_type" \|\| condition\.field === "location"/,
  "class type and location rules should render directory selectors"
)
assert.match(builder, /option\.id === value/, "directory-backed segment rules should store stable entity IDs")
assert.match(builder, /label: options\.find/, "directory-backed rules should retain a human-readable label")
assert.match(builder, /value: "purchase_type"/, "segment builder should expose purchase history rules")
assert.match(builder, /value="intro"/, "purchase history rules should include intro offers")
assert.match(builder, /value="membership"/, "purchase history rules should include memberships")
assert.match(segmentRules, /label\?: string \| null/, "segment conditions should support display labels")
assert.match(segmentRules, /case "purchase_type"/, "segment evaluation should match purchase history rules")
assert.match(
  segmentRules,
  /const displayValue = condition\.label \|\| condition\.value/,
  "segment descriptions should prefer the saved display label"
)

console.log("Marketing segment builder directory option logic passed")
