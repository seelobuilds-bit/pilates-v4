import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { BookingStatus } from "@prisma/client"
import {
  getAutomationSegmentTargets,
  getReviewRequestMilestoneCount,
  isAutomationMessageTerminalSuccess,
  isRecentForReviewRequest,
  isReviewRequestMilestone,
  REVIEW_REQUEST_RECENT_CLASS_DAYS,
  shouldCancelPendingAutomationJobForBooking,
  shouldCancelPendingAutomationJobForReply,
} from "../../src/lib/automation-job-logic"
import { STOP_ON_REPLY_MARKER } from "../../src/lib/automation-metadata"

const completed = BookingStatus.COMPLETED
const confirmed = BookingStatus.CONFIRMED

function booking(
  id: string,
  status: BookingStatus,
  teacherId: string,
  endTime: string,
  locationId = "location-a"
) {
  return {
    id,
    status,
    createdAt: new Date(endTime),
    classSession: {
      endTime: new Date(endTime),
      teacherId,
      locationId,
    },
  }
}

const bookings = [
  booking("t1-1", completed, "teacher-1", "2026-03-01T10:00:00.000Z"),
  booking("t1-2", completed, "teacher-1", "2026-03-02T10:00:00.000Z"),
  booking("t2-1", completed, "teacher-2", "2026-03-03T10:00:00.000Z"),
  booking("t1-3", completed, "teacher-1", "2026-03-04T10:00:00.000Z"),
  booking("t1-4", completed, "teacher-1", "2026-03-05T10:00:00.000Z"),
  booking("future-active", confirmed, "teacher-1", "2026-03-06T10:00:00.000Z"),
  booking("t1-5", completed, "teacher-1", "2026-03-07T10:00:00.000Z"),
  booking("other-location", completed, "teacher-1", "2026-03-08T10:00:00.000Z", "location-b"),
]

assert.equal(
  getReviewRequestMilestoneCount({
    bookings,
    booking: bookings[5],
  }),
  0,
  "future active bookings must not be counted as completed review milestones"
)

// "Every 5 classes" counts every class the customer attended, with any teacher (29 Sep 2026: the
// builder always promised "after a client's 5th, 10th, 15th class"; per-teacher counting meant
// customers who rotate teachers were never asked). The request is about that class's teacher.
assert.equal(
  getReviewRequestMilestoneCount({
    bookings,
    booking: bookings[6],
  }),
  6,
  "milestones count every attended class, whatever the teacher"
)

assert.equal(
  isReviewRequestMilestone({
    bookings,
    booking: bookings[4],
    frequency: 5,
  }),
  true,
  "the fifth attended class (any teacher) is a review milestone"
)

assert.equal(
  isReviewRequestMilestone({
    bookings,
    booking: bookings[2],
    frequency: 3,
  }),
  true,
  "a class with another teacher counts towards the milestone too"
)

assert.equal(
  getReviewRequestMilestoneCount({
    bookings,
    booking: bookings[5],
  }),
  0,
  "a booked class that isn't marked attended is never a milestone"
)

// Only a class that ended in the last few days starts a request: switching the automation on
// never emails about old classes.
const now = new Date("2026-03-10T12:00:00.000Z")
assert.equal(REVIEW_REQUEST_RECENT_CLASS_DAYS, 3)
assert.equal(isRecentForReviewRequest(new Date("2026-03-09T10:00:00.000Z"), now), true)
assert.equal(isRecentForReviewRequest(new Date("2026-03-01T10:00:00.000Z"), now), false, "a class from last week is too old")
assert.equal(isRecentForReviewRequest(new Date("2026-03-11T10:00:00.000Z"), now), false, "a class that hasn't ended yet")

// A booking never stops a review request, a reminder or a follow-up; review-resync cancellations come back.
const jobsSource = readFileSync(join(process.cwd(), "src/lib/automation-jobs.ts"), "utf8")
assert.match(jobsSource, /stopOnBooking: true,\s*trigger: \{ in: STOP_ON_BOOKING_TRIGGERS \}/, "only stop-on-booking triggers are cancelled by a booking")
assert.doesNotMatch(jobsSource.match(/const STOP_ON_BOOKING_TRIGGERS[\s\S]*?\]/)?.[0] || "", /REVIEW_REQUEST|CLASS_FOLLOWUP|CLASS_REMINDER|CREDITS_LOW/)
assert.match(jobsSource, /REVIVABLE_CANCEL_REASONS = \[[\s\S]*?"Review jobs resynced"/, "attendance corrections bring the request back")
assert.match(jobsSource, /addReviewLink: job\.trigger === "REVIEW_REQUEST"/, "review requests always carry their link")

assert.equal(
  getReviewRequestMilestoneCount({
    bookings,
    booking: bookings[7],
    locationId: "location-b",
  }),
  1,
  "location-scoped automations count only completed classes in the target location"
)

assert.deepEqual(
  getAutomationSegmentTargets({
    targetSegments: [
      { segment: { id: "segment-a", studioId: "studio", rules: "{}" } },
      { segment: { id: "segment-b", studioId: "studio", rules: "{}" } },
    ],
    segment: { id: "legacy", studioId: "studio", rules: "{}" },
  }).map((segment) => segment.id),
  ["segment-a", "segment-b"],
  "multi-segment automation targets take precedence over the legacy segment"
)

assert.deepEqual(
  getAutomationSegmentTargets({
    targetSegments: [],
    segment: { id: "legacy", studioId: "studio", rules: "{}" },
  }).map((segment) => segment.id),
  ["legacy"],
  "legacy segment remains the fallback for older automation records"
)

assert.equal(isAutomationMessageTerminalSuccess("SENT"), true, "sent messages are idempotent terminal successes")
assert.equal(isAutomationMessageTerminalSuccess("DELIVERED"), true, "delivered messages are idempotent terminal successes")
assert.equal(isAutomationMessageTerminalSuccess("QUEUED"), false, "queued messages from a failed attempt must not suppress retry sends")
assert.equal(isAutomationMessageTerminalSuccess("FAILED"), false, "failed messages must not suppress retry sends")

const bookingCreatedAt = new Date("2026-05-12T09:10:00.000Z")
const bookingStopJob = {
  status: "PENDING",
  studioId: "studio-1",
  clientId: "client-1",
  triggeredAt: new Date("2026-05-12T09:00:00.000Z"),
  stopOnBooking: true,
}

assert.equal(
  shouldCancelPendingAutomationJobForBooking({
    candidate: bookingStopJob,
    booking: {
      studioId: "studio-1",
      clientId: "client-1",
      createdAt: bookingCreatedAt,
    },
  }),
  true,
  "stop-on-booking pending jobs are cancelled when the matching client books after the automation trigger"
)

assert.equal(
  shouldCancelPendingAutomationJobForBooking({
    candidate: {
      ...bookingStopJob,
      stopOnBooking: false,
    },
    booking: {
      studioId: "studio-1",
      clientId: "client-1",
      createdAt: bookingCreatedAt,
    },
  }),
  false,
  "ordinary pending jobs are not cancelled just because a client booked"
)

assert.equal(
  shouldCancelPendingAutomationJobForBooking({
    candidate: {
      ...bookingStopJob,
      status: "SENT",
    },
    booking: {
      studioId: "studio-1",
      clientId: "client-1",
      createdAt: bookingCreatedAt,
    },
  }),
  false,
  "already sent stop-on-booking jobs are not rewritten"
)

assert.equal(
  shouldCancelPendingAutomationJobForBooking({
    candidate: {
      ...bookingStopJob,
      clientId: "client-2",
    },
    booking: {
      studioId: "studio-1",
      clientId: "client-1",
      createdAt: bookingCreatedAt,
    },
  }),
  false,
  "stop-on-booking cancellation stays scoped to the booking client"
)

assert.equal(
  shouldCancelPendingAutomationJobForBooking({
    candidate: {
      ...bookingStopJob,
      triggeredAt: new Date("2026-05-12T09:30:00.000Z"),
    },
    booking: {
      studioId: "studio-1",
      clientId: "client-1",
      createdAt: bookingCreatedAt,
    },
  }),
  false,
  "booking events do not cancel jobs triggered after the booking was created"
)

const repliedAutomationJob = {
  id: "job-1",
  status: "SENT",
  automationId: "automation-1",
  studioId: "studio-1",
  clientId: "client-1",
  triggeredAt: new Date("2026-05-12T09:00:00.000Z"),
  runAt: new Date("2026-05-12T09:05:00.000Z"),
  stepOrder: 1,
  sentAt: new Date("2026-05-12T09:05:30.000Z"),
  automation: {
    body: `${STOP_ON_REPLY_MARKER}\nHi {{firstName}}`,
  },
}

assert.equal(
  shouldCancelPendingAutomationJobForReply({
    repliedJob: repliedAutomationJob,
    candidate: {
      ...repliedAutomationJob,
      id: "job-2",
      status: "PENDING",
      runAt: new Date("2026-05-12T09:20:00.000Z"),
      stepOrder: 2,
      sentAt: null,
    },
  }),
  true,
  "a client reply cancels later pending jobs in the same stop-on-reply automation run"
)

assert.equal(
  shouldCancelPendingAutomationJobForReply({
    repliedJob: repliedAutomationJob,
    candidate: {
      ...repliedAutomationJob,
      id: "job-previous",
      status: "PENDING",
      runAt: new Date("2026-05-12T09:00:00.000Z"),
      stepOrder: 0,
      sentAt: null,
    },
  }),
  false,
  "a client reply does not cancel earlier jobs"
)

assert.equal(
  shouldCancelPendingAutomationJobForReply({
    repliedJob: repliedAutomationJob,
    candidate: {
      ...repliedAutomationJob,
      id: "job-other-trigger",
      status: "PENDING",
      triggeredAt: new Date("2026-05-12T10:00:00.000Z"),
      runAt: new Date("2026-05-12T10:20:00.000Z"),
      stepOrder: 2,
      sentAt: null,
    },
  }),
  false,
  "a client reply does not cancel a different automation run"
)

assert.equal(
  shouldCancelPendingAutomationJobForReply({
    repliedJob: {
      ...repliedAutomationJob,
      automation: {
        body: "Hi {{firstName}}",
      },
    },
    candidate: {
      ...repliedAutomationJob,
      id: "job-unmarked",
      status: "PENDING",
      runAt: new Date("2026-05-12T09:20:00.000Z"),
      stepOrder: 2,
      sentAt: null,
    },
  }),
  false,
  "only explicitly marked stop-on-reply automations cancel follow-up jobs"
)

const automationJobsSource = readFileSync(join(process.cwd(), "src/lib/automation-jobs.ts"), "utf8")
const createTeacherReviewBlock = automationJobsSource.slice(
  automationJobsSource.indexOf("async function createTeacherReviewForBooking"),
  automationJobsSource.indexOf("async function automationMatchesClientSegment")
)

assert.match(
  createTeacherReviewBlock,
  /Prisma\.PrismaClientKnownRequestError[\s\S]*error\.code === "P2002"/,
  "teacher review creation should recover from unique bookingId races instead of failing concurrent review cron runs"
)

assert.match(
  createTeacherReviewBlock,
  /findUnique\(\{ where: \{ bookingId: booking\.id \} \}\)/,
  "teacher review creation should reuse the existing review request when another worker already created it"
)

console.log("Automation review logic passed")
