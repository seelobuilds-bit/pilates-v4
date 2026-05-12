export function isSocialTrainingModuleAtCapacity(input: {
  maxAttendees: number | null
  registrationCount: number
}) {
  if (input.maxAttendees === null) return false
  return input.registrationCount >= Math.max(0, input.maxAttendees)
}

export class SocialTrainingEventFullError extends Error {
  constructor() {
    super("This event is currently full")
    this.name = "SocialTrainingEventFullError"
  }
}
