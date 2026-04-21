export type ClientFormFieldType =
  | "text"
  | "textarea"
  | "checkbox"
  | "select"
  | "date"
  | "email"
  | "phone"
  | "signature"
  | "signed_date"

export type ClientFormFieldSchema = {
  id: string
  label: string
  type: ClientFormFieldType
  required?: boolean
  helpText?: string
  options?: string[]
}

export type ClientFormSchema = {
  version: number
  fields: ClientFormFieldSchema[]
}

export type ClientFormTemplateRecord = {
  id: string
  title: string
  description: string | null
  content: string | null
  contactName?: string | null
  contactEmail?: string | null
  contactPhone?: string | null
  type: "WAIVER" | "HEALTH_AND_SAFETY" | "ONBOARDING" | "COMPLIANCE" | "CUSTOM"
  status: "DRAFT" | "PUBLISHED" | "ARCHIVED"
  isRequired: boolean
  profileVisible: boolean
  createdAt: string
  updatedAt: string
  schema: ClientFormSchema
  submission: ClientFormSubmissionRecord | null
  requests?: ClientFormRequestRecord[]
}

export type ClientFormSubmissionRecord = {
  id: string
  status: "PENDING" | "COMPLETED" | "REVOKED"
  answers: Record<string, string | boolean | null>
  submittedAt: string | null
  signatureName: string | null
  signedAt: string | null
  createdAt: string
  updatedAt: string
}

export type ClientFormRequestRecord = {
  id: string
  status: "DRAFT" | "SENT" | "OPENED" | "COMPLETED" | "CANCELLED"
  deliveryChannel: "EMAIL" | "SMS" | "MANUAL"
  token: string
  subject: string | null
  message: string | null
  sentAt: string | null
  openedAt: string | null
  completedAt: string | null
  cancelledAt: string | null
  expiresAt: string | null
  createdAt: string
  updatedAt: string
  publicUrl?: string | null
}

const DEFAULT_FIELD: ClientFormFieldSchema = {
  id: "field-1",
  label: "Question",
  type: "text",
  required: false,
  helpText: "",
  options: [],
}

function sanitizeFieldType(value: unknown): ClientFormFieldType {
  return value === "textarea" ||
    value === "checkbox" ||
    value === "select" ||
    value === "date" ||
    value === "email" ||
    value === "phone" ||
    value === "signature" ||
    value === "signed_date"
    ? value
    : "text"
}

export function slugifyFieldId(value: string, fallback = "field") {
  const trimmed = value.trim().toLowerCase()
  const slug = trimmed
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)

  return slug || fallback
}

export function normalizeFormSchema(input: unknown): ClientFormSchema {
  const fieldsSource =
    typeof input === "object" && input !== null && Array.isArray((input as { fields?: unknown[] }).fields)
      ? (input as { fields: unknown[] }).fields
      : Array.isArray(input)
        ? input
        : []

  const fields: ClientFormFieldSchema[] = []

  fieldsSource.forEach((raw, index) => {
      if (typeof raw !== "object" || raw === null) return null
      const candidate = raw as Record<string, unknown>
      const label = typeof candidate.label === "string" ? candidate.label.trim() : ""
      if (!label) return
      const fallbackId = `field-${index + 1}`
      const id =
        typeof candidate.id === "string" && candidate.id.trim()
          ? slugifyFieldId(candidate.id, fallbackId)
          : slugifyFieldId(label, fallbackId)
      const helpText = typeof candidate.helpText === "string" ? candidate.helpText.trim() : ""
      const options = Array.isArray(candidate.options)
        ? candidate.options
            .map((option) => (typeof option === "string" ? option.trim() : ""))
            .filter(Boolean)
        : []

      fields.push({
        id,
        label,
        type: sanitizeFieldType(candidate.type),
        required: Boolean(candidate.required),
        helpText,
        options,
    })
  })

  return {
    version: 1,
    fields: fields.length > 0 ? fields : [DEFAULT_FIELD],
  }
}

export function buildEmptyAnswers(schema: ClientFormSchema, current?: Record<string, unknown> | null) {
  return Object.fromEntries(
    schema.fields.map((field) => {
      const existing = current?.[field.id]
      if (field.type === "checkbox") {
        return [field.id, Boolean(existing)]
      }
      if (field.type === "signed_date") {
        return [field.id, typeof existing === "string" ? existing : ""]
      }
      if (typeof existing === "string") {
        return [field.id, existing]
      }
      return [field.id, ""]
    })
  ) as Record<string, string | boolean>
}

export function formatClientFormTypeLabel(value: ClientFormTemplateRecord["type"]) {
  switch (value) {
    case "WAIVER":
      return "Waiver"
    case "HEALTH_AND_SAFETY":
      return "Health & Safety"
    case "ONBOARDING":
      return "Onboarding"
    case "COMPLIANCE":
      return "Compliance"
    case "CUSTOM":
    default:
      return "Custom"
  }
}

export function formatClientFormStatusLabel(value: ClientFormTemplateRecord["status"]) {
  return value.charAt(0) + value.slice(1).toLowerCase()
}

export function formatClientFormSubmissionStatusLabel(value: ClientFormSubmissionRecord["status"]) {
  switch (value) {
    case "COMPLETED":
      return "Completed"
    case "REVOKED":
      return "Revoked"
    case "PENDING":
    default:
      return "Awaiting signature"
  }
}

export function formatClientFormRequestStatusLabel(value: ClientFormRequestRecord["status"]) {
  switch (value) {
    case "SENT":
      return "Sent"
    case "OPENED":
      return "Opened"
    case "COMPLETED":
      return "Completed"
    case "CANCELLED":
      return "Cancelled"
    case "DRAFT":
    default:
      return "Draft"
  }
}

export function formatClientFormDeliveryChannelLabel(value: ClientFormRequestRecord["deliveryChannel"]) {
  switch (value) {
    case "SMS":
      return "SMS"
    case "MANUAL":
      return "Manual link"
    case "EMAIL":
    default:
      return "Email"
  }
}
