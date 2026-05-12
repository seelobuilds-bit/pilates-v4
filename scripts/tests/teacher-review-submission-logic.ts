import assert from "node:assert/strict"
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

console.log("Teacher review submission logic passed")
