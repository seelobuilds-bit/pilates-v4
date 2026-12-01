// A "Breeze has finished" notification was tapped: open Breeze on that chat. The tap can arrive
// before the owner's screens (and Breeze) are ready, so the request waits here until Breeze picks it up.

type Listener = (conversationId: string) => void

let pending: string | null = null
const listeners = new Set<Listener>()

export const BREEZE_FINISHED_PUSH_TYPE = "breeze_finished"

/** The chat a tapped notification is about, or null if it isn't a Breeze one. */
export function breezeConversationFromPush(data: unknown): string | null {
  if (!data || typeof data !== "object") return null
  const record = data as { type?: unknown; conversationId?: unknown }
  if (String(record.type || "").trim().toLowerCase() !== BREEZE_FINISHED_PUSH_TYPE) return null
  const id = typeof record.conversationId === "string" ? record.conversationId : ""
  return /^[A-Za-z0-9_-]{8,64}$/.test(id) ? id : null
}

export function requestBreezeOpen(conversationId: string) {
  pending = conversationId
  listeners.forEach((listener) => listener(conversationId))
}

/** Takes the waiting request (once). */
export function takeBreezeOpenRequest() {
  const id = pending
  pending = null
  return id
}

export function onBreezeOpenRequest(listener: Listener) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
