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

type SignupWaiverPayloadInput = {
  title: string
  content: string
  // Editing keeps everything else about the existing waiver unless its questions are replaced.
  existing?: Pick<
    ClientFormTemplateRecord,
    "description" | "contactName" | "contactEmail" | "contactPhone" | "profileVisible" | "schema"
  > | null
  replaceFields?: boolean
}

/** The form-template payload for a sign-up waiver: a published, required waiver with auto-filled questions. */
export function buildSignupWaiverPayload({ title, content, existing, replaceFields = true }: SignupWaiverPayloadInput) {
  const keepExistingFields = Boolean(existing && !replaceFields && existing.schema.fields.length > 0)
  return {
    title: title.trim(),
    description: existing?.description?.trim() || "",
    content: content.trim(),
    contactName: existing?.contactName?.trim() || "",
    contactEmail: existing?.contactEmail?.trim() || "",
    contactPhone: existing?.contactPhone?.trim() || "",
    type: "WAIVER" as const,
    status: "PUBLISHED" as const,
    isRequired: true,
    profileVisible: existing?.profileVisible ?? true,
    schema: {
      version: 1,
      fields: (keepExistingFields ? existing!.schema.fields : SIGNUP_WAIVER_FIELDS).map((field) => ({
        id: field.id,
        label: field.label,
        type: field.type,
        required: Boolean(field.required),
        helpText: field.helpText || "",
        options: field.options || [],
      })),
    },
  }
}
