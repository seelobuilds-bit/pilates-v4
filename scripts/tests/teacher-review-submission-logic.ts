import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import { TeacherReviewStatus } from "@prisma/client"
import {
  buildTeacherReviewSubmitWhere,
  getTeacherReviewSubmissionBlock,
  resolveTeacherReviewStatus,
} from "../../src/lib/teacher-reviews"

assert.equal(
  getTeacherReviewSubmissionBlock(TeacherReviewStatus.REQUESTED),
  null,
  "requested review tokens can be submitted once"
)

assert.equal(
  getTeacherReviewSubmissionBlock(TeacherReviewStatus.SUBMITTED),
  "This review has already been submitted and is waiting for moderation",
  "moderation-pending reviews cannot be overwritten by token reuse"
)

assert.equal(
  getTeacherReviewSubmissionBlock(TeacherReviewStatus.APPROVED),
  "This review has already been handled",
  "approved reviews cannot be resubmitted"
)

assert.equal(
  getTeacherReviewSubmissionBlock(TeacherReviewStatus.REJECTED),
  "This review has already been handled",
  "rejected reviews cannot be resubmitted"
)

assert.equal(
  resolveTeacherReviewStatus({ rating: 5, autoPublishThreshold: 5 }),
  TeacherReviewStatus.APPROVED,
  "ratings meeting the auto-publish threshold are approved"
)

assert.equal(
  resolveTeacherReviewStatus({ rating: 4, autoPublishThreshold: 5 }),
  TeacherReviewStatus.SUBMITTED,
  "ratings below the auto-publish threshold wait for moderation"
)

assert.deepEqual(
  buildTeacherReviewSubmitWhere("review_1"),
  { id: "review_1", status: TeacherReviewStatus.REQUESTED },
  "review token submissions update only rows that are still requested"
)

const repoRoot = process.cwd()
const teacherReviewModerationRoute = readFileSync(
  path.join(repoRoot, "src/app/api/studio/teachers/[teacherId]/reviews/route.ts"),
  "utf8"
)
assert.match(
  teacherReviewModerationRoute,
  /existing\.status !== TeacherReviewStatus\.SUBMITTED/,
  "studio review moderation should only publish or reject submitted reviews"
)
assert.match(
  teacherReviewModerationRoute,
  /approvedByUserId: auth\.userId/,
  "studio review moderation should record the owner who approved or rejected the review"
)

const studioSettingsPage = readFileSync(
  path.join(repoRoot, "src/app/(dashboard)/studio/settings/page.tsx"),
  "utf8"
)
assert.match(
  studioSettingsPage,
  /reviewAutoPublishMinRating/,
  "studio settings should expose the review auto-publish threshold"
)

console.log("Teacher review submission logic passed")
