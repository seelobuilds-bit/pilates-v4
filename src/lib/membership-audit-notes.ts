import { db } from "@/lib/db"

// Who pressed a membership button, for the note left on the client's profile.
export type MembershipActionActor =
  | { kind: "staff"; userId: string; name: string; role: string }
  | { kind: "member"; clientId: string; name: string }

export function describeMembershipActor(actor: MembershipActionActor) {
  return actor.kind === "staff" ? actor.name : `${actor.name} (member)`
}

/**
 * Leaves a plain note on the client's profile. The action it records has
 * already happened, so a failed note is logged and never undoes it.
 */
export async function addMembershipAuditNote(input: {
  studioId: string
  clientId: string
  actor: MembershipActionActor
  content: string
}) {
  try {
    await db.clientNote.create({
      data: {
        studioId: input.studioId,
        clientId: input.clientId,
        content: input.content.slice(0, 4_000),
        authorUserId: input.actor.kind === "staff" ? input.actor.userId : `client:${input.actor.clientId}`,
        authorName: input.actor.kind === "staff" ? input.actor.name : input.actor.name || "Member",
        authorRole: input.actor.kind === "staff" ? input.actor.role : "MEMBER",
      },
    })
  } catch (error) {
    console.error("[MEMBERSHIP] Could not add the audit note", {
      studioId: input.studioId,
      clientId: input.clientId,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

export function formatMembershipNoteDate(value: Date, timeZone: string) {
  try {
    return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone }).format(value)
  } catch {
    return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(value)
  }
}

export function formatMembershipNoteMoney(amount: number | null | undefined, currency: string | null | undefined) {
  if (typeof amount !== "number" || !Number.isFinite(amount)) return "the membership price"
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency: (currency || "eur").toUpperCase() }).format(amount)
  } catch {
    return `${amount.toFixed(2)} ${(currency || "").toUpperCase()}`
  }
}
