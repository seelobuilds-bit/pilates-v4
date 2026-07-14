import { createHash } from "node:crypto"

export function validateManualChargeRequestId(value: string) {
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(value)) {
    throw new Error("A stable requestId is required for a safe saved-card charge")
  }
  return value
}

/**
 * One client-visible request always maps to one local Payment reservation.
 * This closes the gap where an HTTP timeout could otherwise cause a second
 * off-session provider charge on a UI retry.
 */
export function buildProviderManualChargePaymentId(input: {
  studioId: string
  clientId: string
  requestId: string
  purpose?: string
}) {
  const requestId = validateManualChargeRequestId(input.requestId)
  const purpose = (input.purpose || "manual-charge").trim()
  if (!/^[A-Za-z0-9_-]{3,80}$/.test(purpose)) {
    throw new Error("A safe payment purpose is required")
  }
  const digest = createHash("sha256")
    .update(`${purpose}\0${input.studioId}\0${input.clientId}\0${requestId}`)
    .digest("hex")
  return `provider_manual_${digest.slice(0, 40)}`
}
