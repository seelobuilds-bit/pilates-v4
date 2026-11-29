"use client"

import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import {
  buildEmptyAnswers,
  formatClientFormDeliveryChannelLabel,
  formatClientFormRequestStatusLabel,
  formatClientFormStatusLabel,
  formatClientFormSubmissionStatusLabel,
  formatClientFormTypeLabel,
  slugifyFieldId,
  type ClientFormRequestRecord,
  type ClientFormFieldSchema,
  type ClientFormFieldType,
  type ClientFormTemplateRecord,
} from "@/components/clients/client-forms-shared"
import {
  SIGNUP_WAIVER_DEFAULT_TITLE,
  buildSignupWaiverEditPayload,
  buildSignupWaiverPayload,
  pickSignupWaiverTemplate,
  unansweredSignupWaiverFields,
  type SignupWaiverMode,
} from "@/lib/signup-waiver"
import { cn } from "@/lib/utils"
import { ClipboardList, FilePenLine, FileSignature, Loader2, Plus, ShieldCheck, Trash2 } from "lucide-react"
import { friendlyErrorMessage } from "@/lib/plain-words"
import { dateLocaleFor } from "@/lib/date-locale"

type TemplateEditorState = {
  title: string
  description: string
  content: string
  contactName: string
  contactEmail: string
  contactPhone: string
  type: ClientFormTemplateRecord["type"]
  status: ClientFormTemplateRecord["status"]
  isRequired: boolean
  profileVisible: boolean
  fields: ClientFormFieldSchema[]
}

type AvailableTemplateOption = Pick<
  ClientFormTemplateRecord,
  "id" | "title" | "description" | "type" | "contactName" | "contactEmail" | "contactPhone"
>

const FIELD_TYPE_OPTIONS: Array<{ value: ClientFormFieldType; label: string }> = [
  { value: "text", label: "Short text" },
  { value: "textarea", label: "Long text" },
  { value: "email", label: "Email" },
  { value: "phone", label: "Phone" },
  { value: "checkbox", label: "Checkbox" },
  { value: "select", label: "Select" },
  { value: "date", label: "Date" },
  { value: "signature", label: "Signature" },
  { value: "signed_date", label: "Date signed (auto)" },
]

const TEMPLATE_TYPE_OPTIONS: Array<{ value: ClientFormTemplateRecord["type"]; label: string }> = [
  { value: "WAIVER", label: "Waiver" },
  { value: "HEALTH_AND_SAFETY", label: "Health & Safety" },
  { value: "ONBOARDING", label: "Onboarding" },
  { value: "COMPLIANCE", label: "Compliance" },
  { value: "CUSTOM", label: "Custom" },
]

const TEMPLATE_STATUS_OPTIONS: Array<{ value: ClientFormTemplateRecord["status"]; label: string }> = [
  { value: "DRAFT", label: "Draft" },
  { value: "PUBLISHED", label: "Published" },
  { value: "ARCHIVED", label: "Archived" },
]

const SUBMISSION_STATUS_OPTIONS = [
  { value: "PENDING", label: "Pending" },
  { value: "COMPLETED", label: "Completed" },
  { value: "REVOKED", label: "Revoked" },
] as const

function emptyTemplateState(): TemplateEditorState {
  return {
    title: "",
    description: "",
    content: "",
    contactName: "",
    contactEmail: "",
    contactPhone: "",
    type: "WAIVER",
    status: "PUBLISHED",
    isRequired: true,
    profileVisible: true,
    fields: [
      {
        id: "field-1",
        label: "Full legal name",
        type: "text",
        required: true,
        helpText: "",
        options: [],
      },
    ],
  }
}

function buildTemplateState(template: ClientFormTemplateRecord): TemplateEditorState {
  return {
    title: template.title,
    description: template.description || "",
    content: template.content || "",
    contactName: template.contactName || "",
    contactEmail: template.contactEmail || "",
    contactPhone: template.contactPhone || "",
    type: template.type,
    status: template.status,
    isRequired: template.isRequired,
    profileVisible: template.profileVisible,
    fields: template.schema.fields.map((field) => ({
      ...field,
      options: field.options || [],
    })),
  }
}

function formatDateTime(value: string | null) {
  if (!value) return "Not yet completed"
  return new Intl.DateTimeFormat(dateLocaleFor(), {
    dateStyle: "medium",
    timeStyle: "short",
    hour12: true,
  }).format(new Date(value))
}

function formatAnswer(value: string | boolean | null | undefined) {
  if (typeof value === "boolean") return value ? "Yes" : "No"
  if (typeof value === "string") return value.trim() || "-"
  return "-"
}

function getSubmissionBadgeClass(status: "PENDING" | "COMPLETED" | "REVOKED") {
  switch (status) {
    case "COMPLETED":
      return "bg-emerald-100 text-emerald-700"
    case "REVOKED":
      return "bg-rose-100 text-rose-700"
    case "PENDING":
    default:
      return "bg-amber-100 text-amber-700"
  }
}

const brandSolidStyle = {
  backgroundColor: "var(--studio-600, #e3120b)",
  borderColor: "var(--studio-600, #e3120b)",
  color: "#ffffff",
}

const brandSoftStyle = {
  backgroundColor: "var(--studio-100, #fce7e5)",
  color: "var(--studio-700, #991b1b)",
}

export function ClientFormsPanel({
  endpointBase,
  mode,
  scope = "client",
  className,
}: {
  endpointBase: string
  mode: "owner" | "teacher"
  scope?: "client" | "studio"
  className?: string
}) {
  const isStudioScope = scope === "studio"
  const canManage = mode === "owner"
  const canManageTemplates = canManage && isStudioScope
  const canManageClientRequests = canManage && !isStudioScope
  const [templates, setTemplates] = useState<ClientFormTemplateRecord[]>([])
  const [availableTemplates, setAvailableTemplates] = useState<AvailableTemplateOption[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [templateDialogOpen, setTemplateDialogOpen] = useState(false)
  const [submissionDialogOpen, setSubmissionDialogOpen] = useState(false)
  const [requestDialogOpen, setRequestDialogOpen] = useState(false)
  const [editingTemplateId, setEditingTemplateId] = useState<string | null>(null)
  const [activeSubmissionTemplateId, setActiveSubmissionTemplateId] = useState<string | null>(null)
  const [activeRequestTemplateId, setActiveRequestTemplateId] = useState<string | null>(null)
  const [templateDraft, setTemplateDraft] = useState<TemplateEditorState>(emptyTemplateState)
  const [submissionDraft, setSubmissionDraft] = useState<Record<string, string | boolean>>({})
  const [requestDraft, setRequestDraft] = useState({
    deliveryChannel: "MANUAL" as ClientFormRequestRecord["deliveryChannel"],
    subject: "",
    message: "",
    expiresInDays: "",
  })
  const [submissionStatus, setSubmissionStatus] =
    useState<(typeof SUBMISSION_STATUS_OPTIONS)[number]["value"]>("COMPLETED")
  const [signatureName, setSignatureName] = useState("")
  const [savingTemplate, setSavingTemplate] = useState(false)
  const [savingSubmission, setSavingSubmission] = useState(false)
  const [savingRequest, setSavingRequest] = useState(false)
  const [copiedRequestId, setCopiedRequestId] = useState<string | null>(null)
  const [signupDialogOpen, setSignupDialogOpen] = useState(false)
  const [signupDraft, setSignupDraft] = useState({ title: "", content: "", replaceFields: true })
  const [savingSignup, setSavingSignup] = useState(false)
  const [signupError, setSignupError] = useState<string | null>(null)
  // The sign-up waiver section only shows after a successful load, so a failed load can never
  // offer "Add sign-up waiver" (a second waiver would silently replace the one in use).
  const [templatesLoaded, setTemplatesLoaded] = useState(false)
  const [signupWaiverMode, setSignupWaiverMode] = useState<SignupWaiverMode | null>(null)

  const [dialogBrandVariables, setDialogBrandVariables] = useState<CSSProperties | undefined>(undefined)

  // The one waiver new customers agree to with the booking page's tick box (studio settings only).
  const signupWaiver = useMemo(
    () => (isStudioScope ? pickSignupWaiverTemplate(templates) : null),
    [isStudioScope, templates]
  )
  const signupWaiverUnanswered = useMemo(
    () => (signupWaiver ? unansweredSignupWaiverFields(signupWaiver) : []),
    [signupWaiver]
  )

  const activeSubmissionTemplate = useMemo(
    () => templates.find((template) => template.id === activeSubmissionTemplateId) || null,
    [activeSubmissionTemplateId, templates]
  )
  const activeSubmissionHasSignatureField = useMemo(
    () => Boolean(activeSubmissionTemplate?.schema.fields.some((field) => field.type === "signature")),
    [activeSubmissionTemplate]
  )
  const activeRequestTemplate = useMemo(
    () =>
      templates.find((template) => template.id === activeRequestTemplateId) ||
      availableTemplates.find((template) => template.id === activeRequestTemplateId) ||
      null,
    [activeRequestTemplateId, availableTemplates, templates]
  )
  const requestRequiresEmail = activeRequestTemplate?.type === "WAIVER"

  const loadTemplates = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const response = await fetch(`${endpointBase}/forms`)
      if (!response.ok) {
        throw new Error("Failed to load forms")
      }

      const data = await response.json()
      setTemplates(Array.isArray(data.templates) ? data.templates : [])
      setAvailableTemplates(Array.isArray(data.availableTemplates) ? data.availableTemplates : [])
      setSignupWaiverMode(
        data.signupWaiverMode === "signup" || data.signupWaiverMode === "firstBooking" || data.signupWaiverMode === "off"
          ? data.signupWaiverMode
          : null
      )
      setTemplatesLoaded(true)
    } catch (fetchError) {
      setTemplatesLoaded(false)
      console.error("Failed to load client forms:", fetchError)
      setError("We couldn't load forms for this client right now.")
    } finally {
      setLoading(false)
    }
  }, [endpointBase])

  useEffect(() => {
    void loadTemplates()
  }, [loadTemplates])

  useEffect(() => {
    const scope = document.querySelector(".studio-brand-scope")
    if (!scope) return
    const computed = window.getComputedStyle(scope)
    const next: Record<string, string> = {}
    ;["--studio-50","--studio-100","--studio-200","--studio-300","--studio-400","--studio-500","--studio-600","--studio-700","--studio-800","--studio-900","--primary","--accent","--accent-foreground","--secondary","--secondary-foreground","--muted","--muted-foreground","--ring"].forEach((key) => {
      const value = computed.getPropertyValue(key).trim()
      if (value) next[key] = value
    })
    setDialogBrandVariables(Object.keys(next).length > 0 ? (next as CSSProperties) : undefined)
  }, [])

  function updateTemplateDraft(updater: (current: TemplateEditorState) => TemplateEditorState) {
    setTemplateDraft((current) => updater(current))
    if (error) {
      setError(null)
    }
  }

  function openCreateDialog() {
    setError(null)
    setEditingTemplateId(null)
    setTemplateDraft(emptyTemplateState())
    setTemplateDialogOpen(true)
  }

  function openEditDialog(template: ClientFormTemplateRecord) {
    setError(null)
    setEditingTemplateId(template.id)
    setTemplateDraft(buildTemplateState(template))
    setTemplateDialogOpen(true)
  }

  function openSignupWaiverDialog() {
    setSignupError(null)
    setSignupDraft({
      title: signupWaiver?.title || SIGNUP_WAIVER_DEFAULT_TITLE,
      content: signupWaiver?.content || "",
      replaceFields: true,
    })
    setSignupDialogOpen(true)
  }

  async function handleSaveSignupWaiver() {
    if (!signupDraft.title.trim() || !signupDraft.content.trim()) {
      setSignupError("Add a title and the wording customers agree to.")
      return
    }
    // Editing keeps the waiver's own questions unless it has ones the tick box can't answer
    // and the owner chose to replace them with the automatic signature and date.
    const payload = signupWaiver
      ? buildSignupWaiverEditPayload({
          title: signupDraft.title,
          content: signupDraft.content,
          replaceFields: signupWaiverUnanswered.length > 0 && signupDraft.replaceFields,
        })
      : buildSignupWaiverPayload({ title: signupDraft.title, content: signupDraft.content })

    setSavingSignup(true)
    setSignupError(null)
    try {
      const response = await fetch(
        signupWaiver ? `${endpointBase}/forms/${signupWaiver.id}` : `${endpointBase}/forms`,
        {
          method: signupWaiver ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      )
      if (!response.ok) {
        const data = await response.json().catch(() => null)
        throw new Error(data?.error || "Failed to save the sign-up waiver")
      }
      const saved = (await response.json()) as ClientFormTemplateRecord
      setTemplates((current) =>
        current.some((template) => template.id === saved.id)
          ? current.map((template) => (template.id === saved.id ? saved : template))
          : [saved, ...current]
      )
      setSignupDialogOpen(false)
    } catch (saveError) {
      console.error("Failed to save sign-up waiver:", saveError)
      setSignupError(friendlyErrorMessage(saveError, "Failed to save the sign-up waiver"))
    } finally {
      setSavingSignup(false)
    }
  }

  function openSubmissionDialog(template: ClientFormTemplateRecord) {
    setActiveSubmissionTemplateId(template.id)
    setSubmissionDraft(buildEmptyAnswers(template.schema, template.submission?.answers || null))
    setSubmissionStatus(template.submission?.status || "COMPLETED")
    setSignatureName(template.submission?.signatureName || "")
    setSubmissionDialogOpen(true)
  }

  function openRequestDialog(template?: ClientFormTemplateRecord | AvailableTemplateOption | null) {
    const fallbackTemplate = template || templates[0] || availableTemplates[0] || null
    setActiveRequestTemplateId(fallbackTemplate?.id || null)
    setRequestDraft({
      deliveryChannel: fallbackTemplate?.type === "WAIVER" ? "EMAIL" : "MANUAL",
      subject: `Complete ${fallbackTemplate?.title || "form"}`,
      message: `Please complete ${fallbackTemplate?.title || "this form"} for this client.`,
      expiresInDays: "7",
    })
    setRequestDialogOpen(true)
  }

  async function handleSaveTemplate() {
    const payload = {
      title: templateDraft.title.trim(),
      description: templateDraft.description.trim(),
      content: templateDraft.content.trim(),
      contactName: templateDraft.contactName.trim(),
      contactEmail: templateDraft.contactEmail.trim(),
      contactPhone: templateDraft.contactPhone.trim(),
      type: templateDraft.type,
      status: templateDraft.status,
      isRequired: templateDraft.isRequired,
      profileVisible: templateDraft.profileVisible,
      schema: {
        version: 1,
        fields: templateDraft.fields.map((field, index) => ({
          id: slugifyFieldId(field.id || field.label, `field-${index + 1}`),
          label: field.label.trim(),
          type: field.type,
          required: Boolean(field.required),
          helpText: field.helpText?.trim() || "",
          options:
            field.type === "select"
              ? (field.options || []).map((option) => option.trim()).filter(Boolean)
              : [],
        })),
      },
    }

    if (!payload.title || payload.schema.fields.some((field) => !field.label)) {
      setError("Give the form a title and label every field before saving.")
      return
    }

    setSavingTemplate(true)
    setError(null)
    try {
      const response = await fetch(
        editingTemplateId ? `${endpointBase}/forms/${editingTemplateId}` : `${endpointBase}/forms`,
        {
          method: editingTemplateId ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      )

      if (!response.ok) {
        const data = await response.json().catch(() => null)
        throw new Error(data?.error || "Failed to save form")
      }

      const saved = (await response.json()) as ClientFormTemplateRecord
      setTemplates((current) =>
        editingTemplateId
          ? current.map((template) => (template.id === saved.id ? saved : template))
          : [saved, ...current]
      )
      setTemplateDialogOpen(false)
    } catch (saveError) {
      console.error("Failed to save form template:", saveError)
      setError(friendlyErrorMessage(saveError, "Failed to save form"))
    } finally {
      setSavingTemplate(false)
    }
  }

  async function handleSaveSubmission() {
    if (!activeSubmissionTemplate) return

    const signatureField = activeSubmissionTemplate.schema.fields.find((field) => field.type === "signature")
    const resolvedSignatureName =
      signatureName.trim() ||
      (signatureField && typeof submissionDraft[signatureField.id] === "string"
        ? String(submissionDraft[signatureField.id]).trim()
        : "")
    const signedDateValue = new Date().toISOString().slice(0, 10)
    const normalizedAnswers = Object.fromEntries(
      activeSubmissionTemplate.schema.fields.map((field) => {
        if (field.type === "signature") {
          return [field.id, resolvedSignatureName]
        }
        if (field.type === "signed_date") {
          return [field.id, signedDateValue]
        }
        return [field.id, submissionDraft[field.id] ?? (field.type === "checkbox" ? false : "")]
      })
    )

    setSavingSubmission(true)
    setError(null)
    try {
      const response = await fetch(`${endpointBase}/forms/${activeSubmissionTemplate.id}/submission`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: submissionStatus,
          signatureName: resolvedSignatureName,
          answers: normalizedAnswers,
        }),
      })

      if (!response.ok) {
        const data = await response.json().catch(() => null)
        throw new Error(data?.error || "Failed to save submission")
      }

      const saved = (await response.json()) as ClientFormTemplateRecord
      setTemplates((current) => current.map((template) => (template.id === saved.id ? saved : template)))
      setSubmissionDialogOpen(false)
    } catch (saveError) {
      console.error("Failed to save form submission:", saveError)
      setError(friendlyErrorMessage(saveError, "Failed to save submission"))
    } finally {
      setSavingSubmission(false)
    }
  }

  async function handleSendRequest() {
    if (!activeRequestTemplate) return

    setSavingRequest(true)
    setError(null)
    try {
      const response = await fetch(`${endpointBase}/forms/${activeRequestTemplate.id}/request`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestDraft),
      })

      if (!response.ok) {
        const data = await response.json().catch(() => null)
        throw new Error(data?.error || "Failed to send form request")
      }

      await response.json()
      await loadTemplates()
      setRequestDialogOpen(false)
    } catch (sendError) {
      console.error("Failed to send form request:", sendError)
      setError(sendError instanceof Error ? sendError.message : "Failed to send form request")
    } finally {
      setSavingRequest(false)
    }
  }

  async function handleResendSignedCopy(templateId: string) {
    setError(null)
    try {
      const response = await fetch(`${endpointBase}/forms/${templateId}/resend-copy`, {
        method: "POST",
      })
      if (!response.ok) {
        const data = await response.json().catch(() => null)
        throw new Error(data?.error || "Failed to resend signed copy")
      }
    } catch (sendError) {
      console.error("Failed to resend signed copy:", sendError)
      setError(sendError instanceof Error ? sendError.message : "Failed to resend signed copy")
    }
  }

  async function handleDeleteTemplate(templateId: string) {
    const confirmed = window.confirm("Delete this form template? Sent and signed copies will stay on client profiles, but this template will disappear from studio settings.")
    if (!confirmed) return

    setError(null)
    try {
      const response = await fetch(`${endpointBase}/forms/${templateId}`, { method: "DELETE" })
      if (!response.ok) {
        const data = await response.json().catch(() => null)
        throw new Error(data?.error || "Failed to delete form")
      }

      setTemplates((current) => current.filter((template) => template.id !== templateId))
    } catch (deleteError) {
      console.error("Failed to delete form template:", deleteError)
      setError(deleteError instanceof Error ? deleteError.message : "Failed to delete form")
    }
  }

  async function handleCopyRequestLink(request: ClientFormRequestRecord) {
    const href = request.publicUrl
      ? request.publicUrl.startsWith("http")
        ? request.publicUrl
        : `${window.location.origin}${request.publicUrl}`
      : `${window.location.origin}/forms/${request.token}`
    await navigator.clipboard.writeText(href)
    setCopiedRequestId(request.id)
    window.setTimeout(() => {
      setCopiedRequestId((current) => (current === request.id ? null : current))
    }, 2000)
  }

  return (
    <Card className={cn("border-0 shadow-sm", className)}>
      <CardHeader className="pb-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-sm">
              <ShieldCheck className="h-4 w-4" />
              {isStudioScope ? "Forms & Waivers" : "Forms & Compliance"}
            </CardTitle>
            <p className="mt-1 text-sm text-gray-500">
              {isStudioScope
                ? "Create reusable waiver, onboarding, and compliance templates for the whole studio."
                : canManage
                  ? "Create waivers, onboarding, and compliance forms, send them to this client, and capture the signed response on their profile."
                  : "View the forms this client has on file, including waivers and onboarding details shared with teachers."}
            </p>
          </div>
          {canManageTemplates ? (
            <Button
              type="button"
              size="sm"
              className="hover:opacity-95"
              style={brandSolidStyle}
              onClick={openCreateDialog}
            >
              <Plus className="mr-2 h-4 w-4" />
              New Form Template
            </Button>
          ) : null}
          {canManageClientRequests && availableTemplates.length > 0 ? (
            <Button type="button" size="sm" className="hover:opacity-95" style={brandSolidStyle} onClick={() => openRequestDialog()}>
              <FileSignature className="mr-2 h-4 w-4" />
              Send Form / Waiver
            </Button>
          ) : null}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {error ? (
          <p className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</p>
        ) : null}

        {canManageTemplates && templatesLoaded ? (
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4" data-testid="signup-waiver-section">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-gray-900">Sign-up waiver</p>
                {signupWaiver ? (
                  <p className="mt-1 text-sm text-slate-600">
                    New customers tick &ldquo;I agree to the Terms &amp; Conditions and Waiver&rdquo;. Tapping the words shows{" "}
                    <span className="font-medium text-slate-900">{signupWaiver.title}</span>.
                  </p>
                ) : (
                  <p className="mt-1 text-sm text-slate-600">
                    Add your terms and waiver wording. New customers tick one box to agree to it when they sign up, and
                    their name and the date are saved as their signature.
                  </p>
                )}
                <p className="mt-1 text-xs text-slate-500">
                  {signupWaiverMode === "signup"
                    ? "Switched on: new customers are asked when they create an account."
                    : signupWaiverMode === "firstBooking"
                      ? "Switched on: new customers are asked before their first booking."
                      : "Not switched on yet. CURRENT switches it on for your studio."}
                </p>
                {signupWaiverUnanswered.length > 0 ? (
                  <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
                    This waiver also asks {signupWaiverUnanswered.map((field) => `“${field.label}”`).join(", ")}, which the
                    tick box can&apos;t answer, so it&apos;s left blank for every customer. Use Edit wording to replace it with
                    the automatic signature and date.
                  </p>
                ) : null}
              </div>
              {signupWaiver ? (
                <Button type="button" size="sm" variant="outline" onClick={openSignupWaiverDialog}>
                  <FilePenLine className="mr-2 h-4 w-4" />
                  Edit wording
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  className="hover:opacity-95"
                  style={brandSolidStyle}
                  onClick={openSignupWaiverDialog}
                >
                  <Plus className="mr-2 h-4 w-4" />
                  Add sign-up waiver
                </Button>
              )}
            </div>
          </div>
        ) : null}

        {loading ? (
          <div className="flex items-center gap-2 text-sm text-gray-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading forms...
          </div>
        ) : templates.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 px-4 py-5 text-sm text-slate-600">
            {canManage
              ? isStudioScope
                ? "No forms exist for this studio yet. Create a waiver, health and safety form, onboarding checklist, or custom form to start tracking them on client profiles."
                : availableTemplates.length > 0
                  ? "No forms or waivers have been sent to this client yet. Send one from your studio templates when you're ready."
                  : "No forms or waivers have been sent to this client yet. Create a template in studio settings first."
              : "No visible forms have been added for this client yet."}
          </div>
        ) : (
          <div className="space-y-4">
            {templates.map((template) => (
              <div key={template.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold text-gray-900">{template.title}</h3>
                      <Badge variant="secondary" className="bg-slate-100 text-slate-700">
                        {formatClientFormTypeLabel(template.type)}
                      </Badge>
                      {isStudioScope ? (
                        <>
                          <Badge variant="secondary" style={brandSoftStyle}>
                            {formatClientFormStatusLabel(template.status)}
                          </Badge>
                          {signupWaiver?.id === template.id ? (
                            <Badge variant="secondary" className="bg-emerald-100 text-emerald-700">
                              {signupWaiverMode === "firstBooking" ? "Used before first booking" : "Used at sign-up"}
                            </Badge>
                          ) : null}
                        </>
                      ) : (
                        <Badge
                          variant="secondary"
                          className={getSubmissionBadgeClass(template.submission?.status || "PENDING")}
                        >
                          {formatClientFormSubmissionStatusLabel(template.submission?.status || "PENDING")}
                        </Badge>
                      )}
                    </div>
                    {template.description ? (
                      <p className="mt-2 text-sm text-gray-600">{template.description}</p>
                    ) : null}
                    {template.content ? (
                      <p className="mt-2 line-clamp-4 whitespace-pre-wrap text-sm text-slate-500">{template.content}</p>
                    ) : null}
                    {template.contactName || template.contactEmail || template.contactPhone ? (
                      <div className="mt-2 text-xs text-slate-500">
                        Contact:{" "}
                        {[template.contactName, template.contactEmail, template.contactPhone].filter(Boolean).join(" • ")}
                      </div>
                    ) : null}
                    <div className="mt-3 flex flex-wrap gap-2 text-xs text-gray-500">
                      <span>{template.schema.fields.length} field{template.schema.fields.length === 1 ? "" : "s"}</span>
                      <span>&bull;</span>
                      <span>{template.isRequired ? "Required" : "Optional"}</span>
                      <span>&bull;</span>
                      <span>{template.profileVisible ? "Visible on teacher profile" : "Hidden from teacher profile"}</span>
                      {!isStudioScope && template.submission?.submittedAt ? (
                        <>
                          <span>&bull;</span>
                          <span>Submitted {formatDateTime(template.submission.submittedAt)}</span>
                        </>
                      ) : null}
                    </div>
                  </div>
                  {canManage ? (
                    <div className="flex flex-wrap gap-2 lg:justify-end">
                      {canManageTemplates ? (
                        <Button type="button" variant="outline" size="sm" onClick={() => openEditDialog(template)}>
                          <FilePenLine className="mr-2 h-4 w-4" />
                          Edit Template
                        </Button>
                      ) : null}
                      {canManageTemplates ? (
                        <Button type="button" variant="ghost" size="sm" onClick={() => void handleDeleteTemplate(template.id)}>
                          <Trash2 className="mr-2 h-4 w-4" />
                          Delete
                        </Button>
                      ) : null}
                      {canManageClientRequests ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => openRequestDialog(template)}
                        >
                          <FileSignature className="mr-2 h-4 w-4" />
                          Send Request
                        </Button>
                      ) : null}
                      {canManageClientRequests ? (
                        <Button
                          type="button"
                          size="sm"
                          className="hover:opacity-95"
                          style={brandSolidStyle}
                          onClick={() => openSubmissionDialog(template)}
                          disabled={template.submission?.status === "COMPLETED" && Boolean(template.submission?.signedAt)}
                        >
                          <FileSignature className="mr-2 h-4 w-4" />
                          {template.submission?.status === "COMPLETED" && template.submission?.signedAt
                            ? "Signed Response Locked"
                            : template.submission
                              ? "Update Response"
                              : "Record Response"}
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                <div className="mt-4 grid gap-3 lg:grid-cols-2">
                  <div className="rounded-xl bg-slate-50 p-4">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Template fields</p>
                    <ul className="mt-3 space-y-2">
                      {template.schema.fields.map((field) => (
                        <li key={field.id} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700">
                          <div className="flex items-center justify-between gap-3">
                            <span className="font-medium text-slate-900">{field.label}</span>
                            <span className="text-xs uppercase tracking-wide text-slate-400">{field.type}</span>
                          </div>
                          {field.helpText ? <p className="mt-1 text-xs text-slate-500">{field.helpText}</p> : null}
                        </li>
                      ))}
                    </ul>
                  </div>

                  {!isStudioScope ? (
                    <div className="rounded-xl bg-slate-50 p-4">
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Client record</p>
                      {template.submission ? (
                        <div className="mt-3 space-y-2">
                          {template.schema.fields.map((field) => (
                            <div key={field.id} className="rounded-lg border border-slate-200 bg-white px-3 py-2">
                              <p className="text-xs text-slate-500">{field.label}</p>
                              <p className="mt-1 whitespace-pre-wrap text-sm text-slate-900">
                                {formatAnswer(template.submission?.answers?.[field.id] as string | boolean | null | undefined)}
                              </p>
                            </div>
                          ))}
                          {template.submission.signatureName ? (
                            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
                              Signed by {template.submission.signatureName}
                              {template.submission.signedAt ? ` • ${formatDateTime(template.submission.signedAt)}` : ""}
                            </div>
                          ) : null}
                          {template.submission.status === "COMPLETED" && template.submission.signedAt ? (
                            <p className="text-xs text-slate-500">
                              This signed response is locked and will stay exactly as the client completed it.
                            </p>
                          ) : null}
                        </div>
                      ) : (
                        <div className="mt-3 rounded-lg border border-dashed border-slate-300 bg-white px-3 py-4 text-sm text-slate-500">
                          No response stored for this client yet.
                        </div>
                      )}
                    </div>
                  ) : null}
                  {!isStudioScope && template.requests && template.requests.length > 0 ? (
                    <div className="rounded-xl bg-slate-50 p-4 lg:col-span-2">
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Recent requests</p>
                      <div className="mt-3 space-y-2">
                        {template.requests.map((request) => (
                          <div key={request.id} className="rounded-lg border border-slate-200 bg-white px-3 py-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-medium text-slate-900">
                                {formatClientFormRequestStatusLabel(request.status)}
                              </span>
                              <Badge variant="secondary" className="bg-slate-100 text-slate-700">
                                {formatClientFormDeliveryChannelLabel(request.deliveryChannel)}
                              </Badge>
                              {request.sentAt ? (
                                <span className="text-xs text-slate-500">Sent {formatDateTime(request.sentAt)}</span>
                              ) : null}
                            </div>
                            {request.subject ? <p className="mt-1 text-sm text-slate-600">{request.subject}</p> : null}
                            <div className="mt-2 flex flex-wrap gap-2">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => void handleCopyRequestLink(request)}
                              >
                                {copiedRequestId === request.id ? "Copied link" : "Copy signing link"}
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                asChild
                              >
                                <a
                                  href={request.publicUrl || `/forms/${request.token}`}
                                  target="_blank"
                                  rel="noreferrer"
                                >
                                  Open form
                                </a>
                              </Button>
                              {request.status === "COMPLETED" ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => void handleResendSignedCopy(template.id)}
                                >
                                  Resend signed copy
                                </Button>
                              ) : null}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>

      <Dialog open={templateDialogOpen} onOpenChange={setTemplateDialogOpen}>
        <DialogContent className="max-h-[90dvh] max-w-3xl overflow-y-auto" style={dialogBrandVariables}>
          <DialogHeader>
            <DialogTitle>{editingTemplateId ? "Edit form template" : "Create form template"}</DialogTitle>
            <DialogDescription>
              Build a simple form template for waivers, onboarding, compliance, or custom client paperwork.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-6">
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2 md:col-span-2">
                <Label htmlFor="client-form-title">Title</Label>
                <Input
                  id="client-form-title"
                  value={templateDraft.title}
                  onChange={(event) => updateTemplateDraft((current) => ({ ...current, title: event.target.value }))}
                  placeholder="New client waiver"
                />
              </div>
              <div className="space-y-2 md:col-span-2">
                <Label htmlFor="client-form-description">Description</Label>
                <Textarea
                  id="client-form-description"
                  value={templateDraft.description}
                  onChange={(event) => updateTemplateDraft((current) => ({ ...current, description: event.target.value }))}
                  placeholder="What this form covers and when the studio expects it to be completed."
                  rows={3}
                />
              </div>
              <div className="space-y-2 md:col-span-2">
                <Label htmlFor="client-form-content">Waiver / contract content</Label>
                <Textarea
                  id="client-form-content"
                  value={templateDraft.content}
                  onChange={(event) => updateTemplateDraft((current) => ({ ...current, content: event.target.value }))}
                  placeholder="Paste or write the actual waiver, agreement, or policy text the client is signing."
                  rows={10}
                />
                <p className="text-xs text-slate-500">This is the actual document content the client will read and sign.</p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="client-form-contact-name">Contact name</Label>
                <Input
                  id="client-form-contact-name"
                  value={templateDraft.contactName}
                  onChange={(event) => updateTemplateDraft((current) => ({ ...current, contactName: event.target.value }))}
                  placeholder="Studio manager or compliance contact"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="client-form-contact-email">Contact email</Label>
                <Input
                  id="client-form-contact-email"
                  value={templateDraft.contactEmail}
                  onChange={(event) => updateTemplateDraft((current) => ({ ...current, contactEmail: event.target.value }))}
                  placeholder="hello@studio.com"
                />
              </div>
              <div className="space-y-2 md:col-span-2">
                <Label htmlFor="client-form-contact-phone">Contact phone</Label>
                <Input
                  id="client-form-contact-phone"
                  value={templateDraft.contactPhone}
                  onChange={(event) => updateTemplateDraft((current) => ({ ...current, contactPhone: event.target.value }))}
                  placeholder="+44 ..."
                />
              </div>
              <div className="space-y-2">
                <Label>Form type</Label>
                <Select
                  value={templateDraft.type}
                  onValueChange={(value) =>
                    updateTemplateDraft((current) => ({ ...current, type: value as ClientFormTemplateRecord["type"] }))
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TEMPLATE_TYPE_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Status</Label>
                <Select
                  value={templateDraft.status}
                  onValueChange={(value) =>
                    updateTemplateDraft((current) => ({ ...current, status: value as ClientFormTemplateRecord["status"] }))
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TEMPLATE_STATUS_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex items-center justify-between rounded-xl border border-slate-200 px-4 py-3">
                <div>
                  <p className="text-sm font-medium text-slate-900">Required for clients</p>
                  <p className="text-xs text-slate-500">Marks the form as a must-complete item on the profile.</p>
                </div>
                <Switch
                  checked={templateDraft.isRequired}
                  onCheckedChange={(checked) => updateTemplateDraft((current) => ({ ...current, isRequired: checked }))}
                />
              </div>
              <div className="flex items-center justify-between rounded-xl border border-slate-200 px-4 py-3">
                <div>
                  <p className="text-sm font-medium text-slate-900">Visible to teachers</p>
                  <p className="text-xs text-slate-500">Shows the form and submitted answers on the teacher client profile.</p>
                </div>
                <Switch
                  checked={templateDraft.profileVisible}
                  onCheckedChange={(checked) =>
                    updateTemplateDraft((current) => ({ ...current, profileVisible: checked }))
                  }
                />
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-sm font-semibold text-slate-900">Form fields</h4>
                  <p className="text-sm text-slate-500">
                    Keep it simple: add the questions you want stored on the client profile.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    updateTemplateDraft((current) => ({
                      ...current,
                      fields: [
                        ...current.fields,
                        {
                          id: `field-${current.fields.length + 1}`,
                          label: "",
                          type: "text",
                          required: false,
                          helpText: "",
                          options: [],
                        },
                      ],
                    }))
                  }
                >
                  <Plus className="mr-2 h-4 w-4" />
                  Add Field
                </Button>
              </div>

              <div className="space-y-3">
                {templateDraft.fields.map((field, index) => (
                  <div key={field.id || `field-${index}`} className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
                    <div className="grid gap-4 md:grid-cols-2">
                      <div className="space-y-2 md:col-span-2">
                        <Label>Field label</Label>
                        <Input
                          value={field.label}
                          onChange={(event) => {
                            const nextLabel = event.target.value
                            updateTemplateDraft((current) => ({
                              ...current,
                              fields: current.fields.map((item, itemIndex) =>
                                itemIndex === index
                                  ? {
                                      ...item,
                                      label: nextLabel,
                                    }
                                  : item
                              ),
                            }))
                          }}
                          placeholder="Question label"
                        />
                      </div>
                      <div className="space-y-2">
                        <Label>Field type</Label>
                        <Select
                          value={field.type}
                          onValueChange={(value) =>
                            updateTemplateDraft((current) => ({
                              ...current,
                              fields: current.fields.map((item, itemIndex) =>
                                itemIndex === index
                                  ? {
                                      ...item,
                                      type: value as ClientFormFieldType,
                                      options: value === "select" ? item.options || ["Option 1"] : [],
                                    }
                                  : item
                              ),
                            }))
                          }
                        >
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {FIELD_TYPE_OPTIONS.map((option) => (
                              <SelectItem key={option.value} value={option.value}>
                                {option.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-3">
                        <div>
                          <p className="text-sm font-medium text-slate-900">Required field</p>
                          <p className="text-xs text-slate-500">Client must answer this question.</p>
                        </div>
                        <Switch
                          checked={Boolean(field.required)}
                          onCheckedChange={(checked) =>
                            updateTemplateDraft((current) => ({
                              ...current,
                              fields: current.fields.map((item, itemIndex) =>
                                itemIndex === index
                                  ? {
                                      ...item,
                                      required: checked,
                                    }
                                  : item
                              ),
                            }))
                          }
                        />
                      </div>
                      <div className="space-y-2 md:col-span-2">
                        <Label>Help text</Label>
                        <Input
                          value={field.helpText || ""}
                          onChange={(event) =>
                            updateTemplateDraft((current) => ({
                              ...current,
                              fields: current.fields.map((item, itemIndex) =>
                                itemIndex === index
                                  ? {
                                      ...item,
                                      helpText: event.target.value,
                                    }
                                  : item
                              ),
                            }))
                          }
                          placeholder="Optional supporting copy"
                        />
                      </div>
                      {field.type === "select" ? (
                        <div className="space-y-2 md:col-span-2">
                          <Label>Options</Label>
                          <Input
                            value={(field.options || []).join(", ")}
                            onChange={(event) =>
                              updateTemplateDraft((current) => ({
                                ...current,
                                fields: current.fields.map((item, itemIndex) =>
                                  itemIndex === index
                                    ? {
                                        ...item,
                                        options: event.target.value
                                          .split(",")
                                          .map((option) => option.trim())
                                          .filter(Boolean),
                                      }
                                    : item
                                ),
                              }))
                            }
                            placeholder="Option 1, Option 2, Option 3"
                          />
                        </div>
                      ) : null}
                    </div>
                    <div className="mt-3 flex justify-end">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={templateDraft.fields.length === 1}
                        onClick={() =>
                          updateTemplateDraft((current) => ({
                            ...current,
                            fields: current.fields.filter((_, itemIndex) => itemIndex !== index),
                          }))
                        }
                      >
                        Remove field
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setTemplateDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              className="hover:opacity-95"
              style={brandSolidStyle}
              disabled={savingTemplate}
              onClick={() => void handleSaveTemplate()}
            >
              {savingTemplate ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <ClipboardList className="mr-2 h-4 w-4" />
              )}
              {editingTemplateId ? "Save Live Template" : "Create Template"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={signupDialogOpen} onOpenChange={setSignupDialogOpen}>
        <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto" style={dialogBrandVariables}>
          <DialogHeader>
            <DialogTitle>{signupWaiver ? "Edit sign-up waiver" : "Add sign-up waiver"}</DialogTitle>
            <DialogDescription>
              New customers tick one box, &ldquo;I agree to the Terms &amp; Conditions and Waiver&rdquo;. Tapping the words
              shows this wording. Their account name and the date are saved as their signature.
              {signupWaiver
                ? " Saving a change counts as a new version: people who already agreed show as having agreed to an earlier version."
                : null}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            {signupError ? (
              <p className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{signupError}</p>
            ) : null}
            <div className="space-y-2">
              <Label htmlFor="signup-waiver-title">Title</Label>
              <Input
                id="signup-waiver-title"
                value={signupDraft.title}
                onChange={(event) => setSignupDraft((current) => ({ ...current, title: event.target.value }))}
                placeholder={SIGNUP_WAIVER_DEFAULT_TITLE}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="signup-waiver-content">Wording customers agree to</Label>
              <Textarea
                id="signup-waiver-content"
                value={signupDraft.content}
                onChange={(event) => setSignupDraft((current) => ({ ...current, content: event.target.value }))}
                placeholder="Paste your terms and conditions and waiver here."
                rows={14}
              />
            </div>
            {signupWaiver?.description ? (
              <p className="rounded-xl bg-slate-50 px-4 py-3 text-xs text-slate-600">
                Customers also see this short description under the title: &ldquo;{signupWaiver.description}&rdquo;. You
                can change it with Edit Template.
              </p>
            ) : null}
            {signupWaiver && signupWaiverUnanswered.length > 0 ? (
              <div className="flex items-start justify-between gap-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
                <div>
                  <p className="text-sm font-medium text-amber-900">Use the automatic signature and date</p>
                  <p className="text-xs text-amber-800">
                    Replaces {signupWaiverUnanswered.map((field) => `“${field.label}”`).join(", ")}, which the tick box
                    can&apos;t answer. Recommended.
                  </p>
                </div>
                <Switch
                  aria-label="Use the automatic signature and date"
                  checked={signupDraft.replaceFields}
                  onCheckedChange={(checked) => setSignupDraft((current) => ({ ...current, replaceFields: checked }))}
                />
              </div>
            ) : null}
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setSignupDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              className="hover:opacity-95"
              style={brandSolidStyle}
              disabled={savingSignup}
              onClick={() => void handleSaveSignupWaiver()}
            >
              {savingSignup ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <FileSignature className="mr-2 h-4 w-4" />
              )}
              Save sign-up waiver
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={submissionDialogOpen} onOpenChange={setSubmissionDialogOpen}>
        <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto" style={dialogBrandVariables}>
          <DialogHeader>
            <DialogTitle>{activeSubmissionTemplate?.title || "Record form response"}</DialogTitle>
            <DialogDescription>
              Save the completed answers for this client so the response appears on their profile immediately.
            </DialogDescription>
          </DialogHeader>

          {activeSubmissionTemplate ? (
            <div className="space-y-5">
              {activeSubmissionTemplate.submission?.status === "COMPLETED" && activeSubmissionTemplate.submission?.signedAt ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                  This client has already signed the form. Their signed response is locked and cannot be changed from the admin side.
                </div>
              ) : null}
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label>Submission status</Label>
                  <Select
                    value={submissionStatus}
                    onValueChange={(value) =>
                      setSubmissionStatus(value as (typeof SUBMISSION_STATUS_OPTIONS)[number]["value"])
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {SUBMISSION_STATUS_OPTIONS.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                {!activeSubmissionHasSignatureField ? (
                  <div className="space-y-2">
                    <Label htmlFor="client-form-signature">Signature name</Label>
                    <Input
                      id="client-form-signature"
                      value={signatureName}
                      onChange={(event) => setSignatureName(event.target.value)}
                      placeholder="Client signature / full name"
                    />
                  </div>
                ) : null}
              </div>

              <div className="space-y-4">
                {activeSubmissionTemplate.schema.fields.map((field) => (
                  <div key={field.id} className="space-y-2">
                    <Label htmlFor={`submission-${field.id}`}>
                      {field.label}
                      {field.required ? " *" : ""}
                    </Label>
                    {field.type === "textarea" ? (
                      <Textarea
                        id={`submission-${field.id}`}
                        value={String(submissionDraft[field.id] ?? "")}
                        onChange={(event) =>
                          setSubmissionDraft((current) => ({ ...current, [field.id]: event.target.value }))
                        }
                        rows={4}
                      />
                    ) : field.type === "checkbox" ? (
                      <div className="flex items-center justify-between rounded-xl border border-slate-200 px-4 py-3">
                        <div>
                          <p className="text-sm font-medium text-slate-900">Mark as accepted / yes</p>
                          {field.helpText ? <p className="text-xs text-slate-500">{field.helpText}</p> : null}
                        </div>
                        <Switch
                          checked={Boolean(submissionDraft[field.id])}
                          onCheckedChange={(checked) =>
                            setSubmissionDraft((current) => ({ ...current, [field.id]: checked }))
                          }
                        />
                      </div>
                    ) : field.type === "select" ? (
                      <Select
                        value={String(submissionDraft[field.id] ?? "")}
                        onValueChange={(value) =>
                          setSubmissionDraft((current) => ({ ...current, [field.id]: value }))
                        }
                      >
                        <SelectTrigger id={`submission-${field.id}`}>
                          <SelectValue placeholder="Select an option" />
                        </SelectTrigger>
                        <SelectContent>
                          {(field.options || []).map((option) => (
                            <SelectItem key={option} value={option}>
                              {option}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : field.type === "signed_date" ? (
                      <Input
                        id={`submission-${field.id}`}
                        value={String(submissionDraft[field.id] ?? new Date().toISOString().slice(0, 10))}
                        disabled
                      />
                    ) : field.type === "signature" ? (
                      <Input
                        id={`submission-${field.id}`}
                        type="text"
                        value={signatureName || String(submissionDraft[field.id] ?? "")}
                        onChange={(event) => {
                          const next = event.target.value
                          setSignatureName(next)
                          setSubmissionDraft((current) => ({ ...current, [field.id]: next }))
                        }}
                      />
                    ) : (
                      <Input
                        id={`submission-${field.id}`}
                        type={field.type === "date" ? "date" : field.type === "email" ? "email" : field.type === "phone" ? "tel" : "text"}
                        value={String(submissionDraft[field.id] ?? "")}
                        onChange={(event) =>
                          setSubmissionDraft((current) => ({ ...current, [field.id]: event.target.value }))
                        }
                      />
                    )}
                    {field.helpText && field.type !== "checkbox" ? (
                      <p className="text-xs text-slate-500">{field.helpText}</p>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setSubmissionDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              className="hover:opacity-95"
              style={brandSolidStyle}
              disabled={savingSubmission || (activeSubmissionTemplate?.submission?.status === "COMPLETED" && Boolean(activeSubmissionTemplate?.submission?.signedAt))}
              onClick={() => void handleSaveSubmission()}
            >
              {savingSubmission ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <FileSignature className="mr-2 h-4 w-4" />
              )}
              Save Response
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={requestDialogOpen} onOpenChange={setRequestDialogOpen}>
        <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto" style={dialogBrandVariables}>
          <DialogHeader>
            <DialogTitle>{activeRequestTemplate?.title || "Send form request"}</DialogTitle>
            <DialogDescription>
              Create a request that the client can open, sign, and submit back to their profile.
            </DialogDescription>
          </DialogHeader>

          {activeRequestTemplate ? (
            <div className="space-y-5">
              {!isStudioScope && availableTemplates.length > 0 ? (
                <div className="space-y-2">
                  <Label>Form template</Label>
                  <Select
                    value={activeRequestTemplate.id}
                    onValueChange={(value) => {
                      setActiveRequestTemplateId(value)
                      const template = availableTemplates.find((item) => item.id === value)
                      if (template) {
                        setRequestDraft((current) => ({
                          ...current,
                          deliveryChannel: template.type === "WAIVER" ? "EMAIL" : current.deliveryChannel,
                          subject: `Complete ${template.title}`,
                          message: `Please complete ${template.title} for this client.`,
                        }))
                      }
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {availableTemplates.map((template) => (
                        <SelectItem key={template.id} value={template.id}>
                          {template.title}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ) : null}

              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label>Delivery channel</Label>
                  <Select
                    value={requestRequiresEmail ? "EMAIL" : requestDraft.deliveryChannel}
                    onValueChange={(value) =>
                      setRequestDraft((current) => ({
                        ...current,
                        deliveryChannel: value as ClientFormRequestRecord["deliveryChannel"],
                      }))
                    }
                    disabled={requestRequiresEmail}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="EMAIL">{formatClientFormDeliveryChannelLabel("EMAIL")}</SelectItem>
                      {!requestRequiresEmail ? (
                        <SelectItem value="MANUAL">{formatClientFormDeliveryChannelLabel("MANUAL")}</SelectItem>
                      ) : null}
                      <SelectItem value="SMS">{formatClientFormDeliveryChannelLabel("SMS")}</SelectItem>
                    </SelectContent>
                  </Select>
                  {requestRequiresEmail ? (
                    <p className="text-xs text-slate-500">Waivers are sent by email only so the delivery trail can be recorded.</p>
                  ) : null}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="request-expiry">Expires in (days)</Label>
                  <Input
                    id="request-expiry"
                    type="number"
                    min="1"
                    value={requestDraft.expiresInDays}
                    onChange={(event) =>
                      setRequestDraft((current) => ({ ...current, expiresInDays: event.target.value }))
                    }
                    placeholder="7"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="request-subject">Subject</Label>
                <Input
                  id="request-subject"
                  value={requestDraft.subject}
                  onChange={(event) => setRequestDraft((current) => ({ ...current, subject: event.target.value }))}
                  placeholder="Complete your waiver"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="request-message">Message</Label>
                <Textarea
                  id="request-message"
                  value={requestDraft.message}
                  onChange={(event) => setRequestDraft((current) => ({ ...current, message: event.target.value }))}
                  rows={4}
                  placeholder="Please complete this form so it can be attached to your profile."
                />
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
                The version sent to the client is snapshotted at send time, so signed records stay unchanged even if the live template is later edited or deleted.
              </div>
            </div>
          ) : null}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setRequestDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              className="hover:opacity-95"
              style={brandSolidStyle}
              disabled={savingRequest}
              onClick={() => void handleSendRequest()}
            >
              {savingRequest ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileSignature className="mr-2 h-4 w-4" />}
              Send Request
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  )
}
