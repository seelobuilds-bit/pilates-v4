import assert from "node:assert/strict"
import {
  GROWTH_ACADEMY_SUPPORT_CATEGORY,
  isGrowthAcademySupportCategory,
  normalizeSupportCategory,
  normalizeSupportText,
  resolveGrowthAcademySupportAccess,
  shouldGateGrowthAcademySupportConversation,
} from "../../src/lib/support-conversation-logic"

assert.equal(normalizeSupportText("  Hello Current  ", 20), "Hello Current")
assert.equal(normalizeSupportText("abcdef", 3), "abc")
assert.equal(normalizeSupportText(null, 20), "")

assert.equal(normalizeSupportCategory(" Growth Academy "), "growth_academy")
assert.equal(normalizeSupportCategory("billing question"), "billing_question")
assert.equal(normalizeSupportCategory(""), null)
assert.equal(isGrowthAcademySupportCategory(GROWTH_ACADEMY_SUPPORT_CATEGORY), true)
assert.equal(isGrowthAcademySupportCategory("billing"), false)
assert.equal(shouldGateGrowthAcademySupportConversation("growth_academy"), true)
assert.equal(shouldGateGrowthAcademySupportConversation(" Growth Academy "), true)
assert.equal(shouldGateGrowthAcademySupportConversation("billing"), false)

assert.deepEqual(
  resolveGrowthAcademySupportAccess({ role: "OWNER", studioId: "studio_1" }),
  { allowed: true, message: null }
)
assert.deepEqual(
  resolveGrowthAcademySupportAccess({ role: "TEACHER", studioId: "studio_1", teacherId: "teacher_1" }),
  { allowed: true, message: null }
)
assert.equal(
  resolveGrowthAcademySupportAccess({ role: "CLIENT", studioId: "studio_1" }).allowed,
  false
)
assert.equal(
  resolveGrowthAcademySupportAccess({ role: "OWNER" }).allowed,
  false
)
assert.equal(
  resolveGrowthAcademySupportAccess({ role: "TEACHER", studioId: "studio_1" }).allowed,
  false
)

console.log("Support conversation logic passed")
