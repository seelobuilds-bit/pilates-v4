import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { STUDIO_FEATURES, STUDIO_FEATURE_AREAS, getStudioFeatureDefinition, validateStudioFeatureRegistry } from "../../src/lib/studio-features/registry"
import { StudioFeatureInputError, coerceStudioFeatureValue, defaultStudioFeatureValues, parseStudioFeatureChanges, resolveStudioFeatureValues } from "../../src/lib/studio-features/values"
import type { StudioFeatureDefinition } from "../../src/lib/studio-features/types"

// Every registered switch is well formed, named after its area and has a usable default.
validateStudioFeatureRegistry()
assert.ok(STUDIO_FEATURES.length > 0)
for (const feature of STUDIO_FEATURES) assert.ok(STUDIO_FEATURE_AREAS.some((area) => area.id === feature.area), feature.key)
assert.throws(() => validateStudioFeatureRegistry([...STUDIO_FEATURES, STUDIO_FEATURES[0]]), /defined twice/)
assert.throws(() => validateStudioFeatureRegistry([{ key: "booking.x", area: "offers", type: "boolean", default: false, label: "X", description: "X" }]), /must be named "offers\.<name>"/)
assert.throws(() => validateStudioFeatureRegistry([{ key: "booking.x", area: "booking", type: "choice", default: "c", options: [{ value: "a", label: "A" }, { value: "b", label: "B" }], label: "X", description: "X" }]), /not one of its options/)
assert.throws(() => validateStudioFeatureRegistry([{ key: "booking.x", area: "booking", type: "number", default: 40, min: 0, max: 30, label: "X", description: "X" }]), /outside its range/)
assert.throws(() => validateStudioFeatureRegistry([{ key: "booking.x", area: "booking", type: "boolean", default: false, label: " ", description: "X" }]), /label and a description/)

const flag: StudioFeatureDefinition = { key: "booking.flag", area: "booking", type: "boolean", default: false, label: "Flag", description: "Test flag" }
const choice: StudioFeatureDefinition = { key: "booking.choice", area: "booking", type: "choice", default: "off", options: [{ value: "off", label: "Off" }, { value: "signup", label: "Sign-up" }], label: "Choice", description: "Test choice" }
const count: StudioFeatureDefinition = { key: "booking.count", area: "booking", type: "number", default: 4, min: 0, max: 26, unit: "weeks", label: "Count", description: "Test count" }
const words: StudioFeatureDefinition = { key: "booking.words", area: "booking", type: "text", default: "", maxLength: 11, label: "Words", description: "Test text" }
const planned: StudioFeatureDefinition = { ...flag, key: "booking.soon", label: "Soon", planned: true }
const testFeatures = [flag, choice, count, words, planned]
const lookup = (key: string) => testFeatures.find((feature) => feature.key === key)

// Values must match the switch's type and limits exactly.
assert.equal(coerceStudioFeatureValue(flag, true), true)
assert.equal(coerceStudioFeatureValue(flag, "true"), undefined)
assert.equal(coerceStudioFeatureValue(choice, "signup"), "signup")
assert.equal(coerceStudioFeatureValue(choice, "always"), undefined)
assert.equal(coerceStudioFeatureValue(count, 26), 26)
assert.equal(coerceStudioFeatureValue(count, 27), undefined)
assert.equal(coerceStudioFeatureValue(count, 2.5), undefined)
assert.equal(coerceStudioFeatureValue(count, Number.NaN), undefined)
assert.equal(coerceStudioFeatureValue(words, "  Reformed  "), "Reformed")
assert.equal(coerceStudioFeatureValue(words, "Reformed Pilates"), undefined)

// A missing, unknown or no-longer-valid stored value always falls back to the default.
assert.deepEqual(resolveStudioFeatureValues([], testFeatures), { "booking.flag": false, "booking.choice": "off", "booking.count": 4, "booking.words": "", "booking.soon": false })
const resolved = resolveStudioFeatureValues([
  { key: "booking.flag", value: true },
  { key: "booking.choice", value: "retired-option" },
  { key: "booking.count", value: 99 },
  { key: "booking.gone", value: true },
], testFeatures)
assert.equal(resolved["booking.flag"], true)
assert.equal(resolved["booking.choice"], "off")
assert.equal(resolved["booking.count"], 4)
assert.ok(!("booking.gone" in resolved))
assert.deepEqual(defaultStudioFeatureValues(testFeatures), resolveStudioFeatureValues([], testFeatures))

// Changes from CURRENT admin are all checked before anything is saved.
assert.deepEqual(parseStudioFeatureChanges({ "booking.flag": true, "booking.count": 8 }, lookup), [{ key: "booking.flag", value: true }, { key: "booking.count", value: 8 }])
assert.throws(() => parseStudioFeatureChanges(undefined, lookup), StudioFeatureInputError)
assert.throws(() => parseStudioFeatureChanges([], lookup), /Send the settings/)
assert.throws(() => parseStudioFeatureChanges({}, lookup), /Nothing to save/)
assert.throws(() => parseStudioFeatureChanges({ "booking.unknown": true }, lookup), /Unknown setting/)
assert.throws(() => parseStudioFeatureChanges({ "booking.soon": true }, lookup), /still being built/)
assert.throws(() => parseStudioFeatureChanges({ "booking.flag": "yes" }, lookup), /must be on or off/)
assert.throws(() => parseStudioFeatureChanges({ "booking.count": 40 }, lookup), /whole number from 0 to 26/)
assert.throws(() => parseStudioFeatureChanges({ "booking.choice": "x" }, lookup), /one of: Off, Sign-up/)
assert.equal(getStudioFeatureDefinition("not.registered"), undefined)

// The switches the 25 September sprint builds on are registered under their areas.
// "Intro offer after a drop-in" became the studio's own Welcome offer setting (never a switch).
assert.equal(getStudioFeatureDefinition("offers.introAfterDropIn"), undefined)
for (const key of ["booking.locationFirst", "booking.chooseCredits", "booking.addPersonLater", "booking.waiver", "offers.offerLinks", "texts.enabled", "memberships.memberEndsPauseEarly", "timetable.instructorOwnClassesFirst"]) {
  assert.ok(getStudioFeatureDefinition(key), `${key} is registered`)
}

// Only CURRENT can read or change a studio's switches, and changes must come from the admin site itself.
const route = readFileSync("src/app/api/hq/studios/[studioId]/features/route.ts", "utf8")
assert.equal((route.match(/session\.user\.role !== "HQ_ADMIN"/g) ?? []).length, 2)
assert.match(route, /if \(!sameOrigin\(request\)\)/)
// The admin studio list never sends password hashes or reset tokens to the browser.
const studiosRoute = readFileSync("src/app/api/hq/studios/route.ts", "utf8")
assert.doesNotMatch(studiosRoute, /owner: true/)
// The database script is safe to run twice and locks the table down like every other.
const sql = readFileSync("prisma/sql/add_studio_feature_settings.sql", "utf8")
assert.match(sql, /CREATE TABLE IF NOT EXISTS "StudioFeatureSetting"/)
assert.match(sql, /ENABLE ROW LEVEL SECURITY/)
assert.match(sql, /REVOKE ALL PRIVILEGES ON TABLE public\."StudioFeatureSetting" FROM anon, authenticated/)

console.log(`PASS: ${STUDIO_FEATURES.length} studio feature switches valid; values checked, defaults kept, admin-only changes and locked-down table`)
