import type { MobileRegistrationRequest } from "../types/mobile"

export function validateRegistration(request: MobileRegistrationRequest, confirmation: string): string | null {
  if (!request.firstName.trim() || !request.lastName.trim()) return "Enter your first and last name."
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(request.email.trim())) return "Enter a valid email address."
  if (request.password.length < 8) return "Use at least 8 characters for your password."
  if (request.password !== confirmation) return "The passwords do not match."
  if (request.marketingSmsOptIn && !request.phone.trim()) return "Enter a phone number to receive texts."
  return null
}
