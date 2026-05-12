import assert from "node:assert/strict"
import { isSocialTrainingModuleAtCapacity } from "../../src/lib/social/training-registration-logic"

assert.equal(
  isSocialTrainingModuleAtCapacity({ maxAttendees: null, registrationCount: 500 }),
  false,
  "events without a max attendee count do not close"
)

assert.equal(
  isSocialTrainingModuleAtCapacity({ maxAttendees: 0, registrationCount: 0 }),
  true,
  "zero-capacity events are closed"
)

assert.equal(
  isSocialTrainingModuleAtCapacity({ maxAttendees: 10, registrationCount: 9 }),
  false,
  "events remain open while below capacity"
)

assert.equal(
  isSocialTrainingModuleAtCapacity({ maxAttendees: 10, registrationCount: 10 }),
  true,
  "events close exactly at capacity"
)

assert.equal(
  isSocialTrainingModuleAtCapacity({ maxAttendees: 10, registrationCount: 11 }),
  true,
  "events stay closed above capacity"
)

console.log("Growth Academy registration logic passed")
