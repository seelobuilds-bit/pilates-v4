export function isSocialTrainingModuleAtCapacity(input: {
  maxAttendees: number | null
  registrationCount: number
}) {
  return Boolean(input.maxAttendees && input.registrationCount >= input.maxAttendees)
}

export class SocialTrainingEventFullError extends Error {
  constructor() {
    super("This event is currently full")
    this.name = "SocialTrainingEventFullError"
  }
}
