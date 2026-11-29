"use client"

import { use, useEffect, useMemo, useState } from "react"
import { Loader2, ShieldCheck, FileSignature } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Switch } from "@/components/ui/switch"
import {
  buildEmptyAnswers,
  type ClientFormRequestRecord,
  type ClientFormSchema,
} from "@/components/clients/client-forms-shared"
import { buildShades, resolveStudioPrimaryColor } from "@/lib/brand-color"
import { formatLocalDateTime } from "@/lib/date-locale"

type FormRequestResponse = {
  request: ClientFormRequestRecord & {
    client: {
      firstName: string
      lastName: string
      email: string | null
    }
    template: {
      title: string
      description: string | null
      content: string | null
      contactName: string | null
      contactEmail: string | null
      contactPhone: string | null
      schema: ClientFormSchema
      isRequired: boolean
      profileVisible: boolean
      type: string
    }
    studio: {
      id: string
      name: string
      primaryColor: string | null
      logoUrl: string | null
      timezone?: string | null
      typographyConfig?: {
        displayFontFamily: string | null
        bodyFontFamily: string | null
      } | null
      appConfig: {
        supportEmail: string | null
      } | null
    }
    submission: {
      status: "PENDING" | "COMPLETED" | "REVOKED"
      answers: Record<string, string | boolean | null>
      signatureName: string | null
      submittedAt: string | null
      signedAt: string | null
    } | null
    evidence: {
      hash: string
      generatedAt: string | null
    } | null
  }
}

export default function PublicFormPage({
  params,
}: {
  params: Promise<{ token: string }>
}) {
  function formatSignedDate(date: Date, timezone?: string | null) {
    try {
      return new Intl.DateTimeFormat("en-CA", {
        timeZone: timezone || "UTC",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(date)
    } catch {
      return new Intl.DateTimeFormat("en-CA", {
        timeZone: "UTC",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(date)
    }
  }

  const resolvedParams = use(params)
  const token = resolvedParams.token
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [request, setRequest] = useState<FormRequestResponse["request"] | null>(null)
  const [answers, setAnswers] = useState<Record<string, string | boolean>>({})
  const [signatureName, setSignatureName] = useState("")
  const [opened, setOpened] = useState(false)

  useEffect(() => {
    async function loadRequest() {
      setLoading(true)
      setError(null)
      try {
        const response = await fetch(`/api/forms/${token}`)
        if (!response.ok) {
          const payload = await response.json().catch(() => null)
          throw new Error(payload?.error || "Failed to load form")
        }

        const data = (await response.json()) as FormRequestResponse
        setRequest(data.request)
        setAnswers(buildEmptyAnswers(data.request.template.schema, data.request.submission?.answers || null))
        setSignatureName(data.request.submission?.signatureName || "")
      } catch (fetchError) {
        setError(fetchError instanceof Error ? fetchError.message : "Failed to load form")
      } finally {
        setLoading(false)
      }
    }

    void loadRequest()
  }, [token])

  useEffect(() => {
    if (!request || opened) return
    setOpened(true)
    void fetch(`/api/forms/${token}/open`, { method: "POST" }).catch(() => null)
  }, [request, token, opened])

  const title = request?.template.title || "Client form"
  const subtitle = request?.template.description || "Complete the form below and sign to submit it back to the studio."
  const brandColor = resolveStudioPrimaryColor(request?.studio.primaryColor)
  const brandShades = buildShades(brandColor)
  const contactName = request?.template.contactName || request?.studio.name || "Studio team"
  const contactEmail = request?.template.contactEmail || request?.studio.appConfig?.supportEmail || null
  const contactPhone = request?.template.contactPhone || null

  const fields = useMemo(() => request?.template.schema.fields || [], [request])
  const documentContent = request?.template.content?.trim() || ""
  const displayFontFamily = request?.studio.typographyConfig?.displayFontFamily?.trim() || "Instrument Serif, serif"
  const bodyFontFamily = request?.studio.typographyConfig?.bodyFontFamily?.trim() || "Inter, sans-serif"
  const signatureFieldId = useMemo(
    () => fields.find((field) => field.type === "signature")?.id || null,
    [fields]
  )
  const hasDedicatedSignatureField = Boolean(signatureFieldId)
  const signedDateValue =
    (request?.submission?.signedAt
      ? formatSignedDate(new Date(request.submission.signedAt), request.studio.timezone)
      : request?.submission?.submittedAt
        ? formatSignedDate(new Date(request.submission.submittedAt), request.studio.timezone)
        : formatSignedDate(new Date(), request?.studio.timezone))

  async function submitForm() {
    if (!request) return
    setSaving(true)
    setError(null)
    try {
      const response = await fetch(`/api/forms/${token}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          answers,
          signatureName,
        }),
      })
      if (!response.ok) {
        const payload = await response.json().catch(() => null)
        throw new Error(payload?.error || "Failed to submit form")
      }
      const data = (await response.json()) as FormRequestResponse
      setRequest(data.request)
      setSignatureName(data.request.submission?.signatureName || "")
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Failed to submit form")
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 px-4 py-12">
        <div className="mx-auto flex max-w-2xl items-center justify-center rounded-3xl border border-slate-200 bg-white p-12 shadow-sm">
          <Loader2 className="h-6 w-6 animate-spin" style={{ color: brandShades[600] }} />
        </div>
      </div>
    )
  }

  if (!request) {
    return (
      <div className="min-h-screen bg-slate-50 px-4 py-12">
        <div className="mx-auto max-w-2xl rounded-3xl border border-rose-200 bg-white p-8 shadow-sm">
          <h1 className="text-2xl font-semibold text-slate-900">Form not available</h1>
          <p className="mt-2 text-sm text-slate-600">{error || "This form request could not be found."}</p>
        </div>
      </div>
    )
  }

  const completed = request.submission?.status === "COMPLETED"

  return (
    <div
      className="min-h-screen px-4 py-10 text-slate-900"
      style={{
        fontFamily: bodyFontFamily,
        background: `linear-gradient(180deg, ${brandShades[50]} 0%, #ffffff 18%, #ffffff 100%)`,
      }}
    >
      <div className="mx-auto max-w-3xl">
        <Card className="overflow-hidden border-slate-200 bg-white shadow-[0_24px_60px_rgba(15,23,42,0.08)]">
          <div
            className="border-b px-6 py-6"
            style={{
              borderColor: brandShades[100],
              background: `linear-gradient(180deg, ${brandShades[50]} 0%, #ffffff 100%)`,
            }}
          >
            <div className="flex items-center gap-3">
              {request.studio.logoUrl ? (
                <img
                  src={request.studio.logoUrl}
                  alt={`${request.studio.name} logo`}
                  className="h-11 w-11 rounded-2xl object-cover"
                />
              ) : (
                <div
                  className="flex h-11 w-11 items-center justify-center rounded-2xl"
                  style={{ backgroundColor: brandShades[100], color: brandShades[700] }}
                >
                  <ShieldCheck className="h-5 w-5" />
                </div>
              )}
              <div>
                <p className="text-sm font-medium uppercase tracking-[0.18em] text-slate-400">{request.studio.name}</p>
                <h1 className="text-2xl text-slate-900" style={{ fontFamily: displayFontFamily }}>{title}</h1>
              </div>
            </div>
            <p className="mt-3 max-w-2xl text-sm text-slate-600">{subtitle}</p>
          </div>

          <CardContent className="space-y-6 p-6">
            {error ? (
              <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>
            ) : null}

            {completed ? (
              <div
                className="rounded-2xl border px-4 py-4 text-sm"
                style={{ borderColor: brandShades[200], backgroundColor: brandShades[50], color: brandShades[800] }}
              >
                <p className="font-medium">This form has already been submitted and attached to the client profile.</p>
                <div className="mt-2 space-y-1 text-xs" style={{ color: brandShades[700] }}>
                  {request.submission?.signedAt ? (
                    <p>Signed: {formatLocalDateTime(new Date(request.submission.signedAt))}</p>
                  ) : null}
                  {request.evidence?.hash ? (
                    <p className="break-all">Evidence ID: {request.evidence.hash}</p>
                  ) : null}
                </div>
              </div>
            ) : null}

            <div
              className="rounded-2xl border px-4 py-4"
              style={{ borderColor: brandShades[100], backgroundColor: brandShades[50] }}
            >
              <p className="text-sm font-medium text-slate-900">
                {request.client.firstName} {request.client.lastName}
              </p>
              {request.client.email ? <p className="text-sm text-slate-500">{request.client.email}</p> : null}
            </div>

            <div className="rounded-2xl border bg-white px-4 py-4" style={{ borderColor: brandShades[100] }}>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-400">Form contact</p>
              <div className="mt-2 space-y-1 text-sm text-slate-600">
                <p className="font-medium text-slate-900">{contactName}</p>
                {contactEmail ? <p>{contactEmail}</p> : null}
                {contactPhone ? <p>{contactPhone}</p> : null}
              </div>
            </div>

            {documentContent ? (
              <div className="rounded-2xl border bg-white px-5 py-5" style={{ borderColor: brandShades[100] }}>
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-400">Document</p>
                <div className="mt-3 whitespace-pre-wrap text-sm leading-7 text-slate-700">{documentContent}</div>
              </div>
            ) : null}

            <div className="space-y-4">
              {fields.map((field) => (
                <div key={field.id} className="space-y-2">
                  <Label htmlFor={`form-${field.id}`}>
                    {field.label}
                    {field.required ? " *" : ""}
                  </Label>
                  {field.type === "textarea" ? (
                    <Textarea
                      id={`form-${field.id}`}
                      value={String(answers[field.id] ?? "")}
                      onChange={(event) => setAnswers((current) => ({ ...current, [field.id]: event.target.value }))}
                      rows={4}
                      disabled={completed}
                    />
                  ) : field.type === "checkbox" ? (
                    <div className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white px-4 py-3">
                      <div>
                        <p className="text-sm font-medium text-slate-900">Yes / accepted</p>
                        {field.helpText ? <p className="text-xs text-slate-500">{field.helpText}</p> : null}
                      </div>
                      <Switch
                        checked={Boolean(answers[field.id])}
                        onCheckedChange={(checked) =>
                          setAnswers((current) => ({ ...current, [field.id]: checked }))
                        }
                        disabled={completed}
                      />
                    </div>
                  ) : field.type === "select" ? (
                    <select
                      id={`form-${field.id}`}
                      className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm outline-none ring-0"
                      style={{ borderColor: brandShades[200] }}
                      value={String(answers[field.id] ?? "")}
                      onChange={(event) => setAnswers((current) => ({ ...current, [field.id]: event.target.value }))}
                      disabled={completed}
                    >
                      <option value="">Select an option</option>
                      {(field.options || []).map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </select>
                  ) : field.type === "signed_date" ? (
                    <Input
                      id={`form-${field.id}`}
                      type="date"
                      value={String(answers[field.id] || signedDateValue)}
                      disabled
                    />
                  ) : field.type === "signature" ? (
                    <Input
                      id={`form-${field.id}`}
                      type="text"
                      value={signatureName}
                      onChange={(event) => {
                        const next = event.target.value
                        setSignatureName(next)
                        setAnswers((current) => ({ ...current, [field.id]: next }))
                      }}
                      placeholder="Type your full name as your signature"
                      className="h-14 rounded-none border-x-0 border-t-0 border-b-2 px-0 text-2xl italic shadow-none focus-visible:ring-0"
                      style={{
                        borderColor: brandShades[300],
                        fontFamily: `"Snell Roundhand", "Brush Script MT", "Apple Chancery", cursive`,
                      }}
                      disabled={completed}
                    />
                  ) : (
                    <Input
                      id={`form-${field.id}`}
                      type={field.type === "date" ? "date" : field.type === "email" ? "email" : field.type === "phone" ? "tel" : "text"}
                      value={String(answers[field.id] ?? "")}
                      onChange={(event) => setAnswers((current) => ({ ...current, [field.id]: event.target.value }))}
                      disabled={completed}
                    />
                  )}
                  {field.helpText ? <p className="text-xs text-slate-500">{field.helpText}</p> : null}
                </div>
              ))}
            </div>

            {!hasDedicatedSignatureField ? (
              <div className="space-y-2">
                <Label htmlFor="signature-name">Signature name</Label>
                <Input
                  id="signature-name"
                  value={signatureName}
                  onChange={(event) => setSignatureName(event.target.value)}
                  placeholder="Type your full name as your signature"
                  className="h-14 rounded-none border-x-0 border-t-0 border-b-2 px-0 text-2xl italic shadow-none focus-visible:ring-0"
                  style={{
                    borderColor: brandShades[300],
                    fontFamily: `"Snell Roundhand", "Brush Script MT", "Apple Chancery", cursive`,
                  }}
                  disabled={completed}
                />
                <p className="text-xs text-slate-500">
                  By signing, you confirm the information above is accurate and belongs to this client profile.
                </p>
              </div>
            ) : null}

            <div className="flex flex-col gap-3 sm:flex-row sm:justify-end">
              {completed ? (
                <Button type="button" variant="outline" onClick={() => window.print()}>
                  Print / save copy
                </Button>
              ) : null}
              <Button
                type="button"
                onClick={() => void submitForm()}
                disabled={saving || completed}
                className="hover:opacity-95"
                style={{ backgroundColor: brandShades[600], color: "#ffffff" }}
              >
                {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileSignature className="mr-2 h-4 w-4" />}
                {completed ? "Submitted" : "Sign and submit"}
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
