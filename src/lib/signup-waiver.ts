// The studio's sign-up waiver: the one waiver new customers agree to with a single tick box on the
// booking page. Pure helpers only (no database imports) so the Forms & Waivers page can share them.
// The server picks the same template in getActiveStudioWaiver (src/lib/studio-waiver.ts).

import type { ClientFormFieldSchema, ClientFormTemplateRecord } from "@/components/clients/client-forms-shared"

export const SIGNUP_WAIVER_DEFAULT_TITLE = "Terms & Conditions and Waiver"

// The tick box fills these in by itself: the account name as the signature, and the date.
export const SIGNUP_WAIVER_FIELDS: ClientFormFieldSchema[] = [
  { id: "signature", label: "Signature", type: "signature", required: true, helpText: "", options: [] },
  { id: "date-signed", label: "Date signed", type: "signed_date", required: true, helpText: "", options: [] },
]

// Field types the sign-up tick box answers on its own (see buildWaiverAgreementAnswers).
const AUTO_ANSWERED_FIELD_TYPES = new Set<ClientFormFieldSchema["type"]>(["checkbox", "signature", "signed_date"])

type SignupWaiverCandidate = Pick<ClientFormTemplateRecord, "id" | "type" | "status" | "isRequired" | "createdAt">

/** The waiver used at sign-up: the most recently created published, required waiver. */
export function pickSignupWaiverTemplate<T extends SignupWaiverCandidate>(templates: readonly T[]): T | null {
  const candidates = templates.filter(
    (template) => template.type === "WAIVER" && template.status === "PUBLISHED" && template.isRequired
  )
  candidates.sort((first, second) => {
    const byCreated = new Date(second.createdAt).getTime() - new Date(first.createdAt).getTime()
    if (byCreated !== 0) return byCreated
    return first.id < second.id ? 1 : first.id > second.id ? -1 : 0
  })
  return candidates[0] ?? null
}

/** Questions on a waiver that the sign-up tick box cannot answer (they stay blank on the client). */
export function unansweredSignupWaiverFields(template: { schema: { fields: ClientFormFieldSchema[] } }) {
  return template.schema.fields.filter((field) => !AUTO_ANSWERED_FIELD_TYPES.has(field.type))
}

const signupWaiverSchema = () => ({
  version: 1,
  fields: SIGNUP_WAIVER_FIELDS.map((field) => ({ ...field, options: [...(field.options || [])] })),
})

export type SignupWaiverMode = "off" | "signup" | "firstBooking"

/** New sign-up waiver: a published, required waiver whose questions the tick box fills in. */
export function buildSignupWaiverPayload({ title, content }: { title: string; content: string }) {
  return {
    title: title.trim(),
    description: "",
    content: content.trim(),
    contactName: "",
    contactEmail: "",
    contactPhone: "",
    type: "WAIVER" as const,
    status: "PUBLISHED" as const,
    isRequired: true,
    profileVisible: true,
    schema: signupWaiverSchema(),
  }
}

/**
 * Editing the sign-up waiver sends only what the simple form changes (the edit route keeps every
 * field it isn't sent), so it can't overwrite settings changed elsewhere. Its questions are
 * replaced only when the owner chose the automatic signature and date.
 */
export function buildSignupWaiverEditPayload({
  title,
  content,
  replaceFields,
}: {
  title: string
  content: string
  replaceFields: boolean
}) {
  return {
    title: title.trim(),
    content: content.trim(),
    ...(replaceFields ? { schema: signupWaiverSchema() } : {}),
  }
}
