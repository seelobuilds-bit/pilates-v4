import type { PublicAvailabilityDisplay } from "./booking-flow-config"

export function formatPublicAvailability(input: {
  isFull?: boolean
  spotsLeft: number
  capacity?: number
  display: PublicAvailabilityDisplay
  lowAvailabilityThreshold: number
  fullLabel?: string
}) {
  if (input.isFull || input.spotsLeft <= 0) return input.fullLabel || "Class full"

  if (input.display === "hidden") return "Available"

  if (input.display === "low_only") {
    if (input.spotsLeft > input.lowAvailabilityThreshold) return "Available"
    return `${input.spotsLeft} spot${input.spotsLeft === 1 ? "" : "s"} remaining`
  }

  return input.capacity
    ? `${input.spotsLeft}/${input.capacity} spots left`
    : `${input.spotsLeft} spot${input.spotsLeft === 1 ? "" : "s"} left`
}
