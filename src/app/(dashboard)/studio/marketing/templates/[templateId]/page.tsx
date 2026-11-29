"use client"

import { useEffect, useState } from "react"
import { useParams, useRouter } from "next/navigation"
import Link from "next/link"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Badge } from "@/components/ui/badge"
import { MarketingMessageComposer } from "@/components/studio/marketing-message-composer"
import {
  buildMarketingEmailHtml,
  buildPlainTextFromMarketingEmailBuilder,
  parseMarketingEmailBuilderDocument,
  parseMarketingEmailGeneratedMetadata,
  type MarketingPreviewBranding,
} from "@/lib/marketing-message-preview"
import { ArrowLeft, FileText, Loader2, Save, Send, Trash2 } from "lucide-react"
import { friendlyErrorMessage } from "@/lib/plain-words"
import { dateLocaleFor } from "@/lib/date-locale"

type TemplateType = "EMAIL" | "SMS"

type MessageTemplate = {
  id: string
  name: string
  type: TemplateType
  subject: string | null
  body: string
  htmlBody: string | null
  variables: string[]
  usedCount: number
  createdAt: string
  updatedAt: string
}

type StudioSettingsResponse = {
  name?: string
  primaryColor?: string | null
  logoUrl?: string | null
  brandingFoundation?: {
    branding?: {
      primaryColor?: string
      canvasColor?: string
      surfaceColor?: string
      textPrimary?: string
      textMuted?: string
      logoUrl?: string | null
    }
    typography?: {
      displayFontFamily?: string
      bodyFontFamily?: string
    }
  }
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat(dateLocaleFor(), { dateStyle: "medium", timeStyle: "short", hour12: true }).format(new Date(value))
}

export default function TemplateDetailPage() {
  // Read the id straight from the address: waiting on the params promise made the server stream the
  // loading placeholder first, and React then holds the real page back ~300 ms so it doesn't flash.
  const { templateId } = useParams<{ templateId: string }>()
  const router = useRouter()
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [branding, setBranding] = useState<MarketingPreviewBranding | null>(null)
  const [template, setTemplate] = useState<MessageTemplate | null>(null)
  const [emailMode, setEmailMode] = useState<"builder" | "plain" | "html">("plain")
  // The inbox preview line lives inside the saved email design, so read it back from there.
  const [preheader, setPreheader] = useState("")

  useEffect(() => {
    async function fetchTemplate() {
      setLoading(true)
      setError(null)
      try {
        const [templateRes, settingsRes] = await Promise.all([
          fetch(`/api/studio/message-templates/${templateId}`),
          fetch("/api/studio/settings"),
        ])

        const payload = await templateRes.json().catch(() => null)
        if (!templateRes.ok) {
          throw new Error(payload?.error || "Failed to load template")
        }
        const loaded = payload.template as MessageTemplate
        setTemplate(loaded)
        setPreheader(parseMarketingEmailGeneratedMetadata(loaded.htmlBody)?.preheader || "")
        setEmailMode(loaded.htmlBody ? (parseMarketingEmailBuilderDocument(loaded.htmlBody) ? "builder" : "html") : "plain")

        if (settingsRes.ok) {
          const settings = (await settingsRes.json()) as StudioSettingsResponse
          setBranding({
            studioName: settings.name,
            primaryColor: settings.brandingFoundation?.branding?.primaryColor || settings.primaryColor,
            canvasColor: settings.brandingFoundation?.branding?.canvasColor,
            surfaceColor: settings.brandingFoundation?.branding?.surfaceColor,
            textColor: settings.brandingFoundation?.branding?.textPrimary,
            mutedColor: settings.brandingFoundation?.branding?.textMuted,
            bodyFontFamily: settings.brandingFoundation?.typography?.bodyFontFamily,
            displayFontFamily: settings.brandingFoundation?.typography?.displayFontFamily,
            logoUrl: settings.brandingFoundation?.branding?.logoUrl || settings.logoUrl,
          })
        }
      } catch (err) {
        setError(friendlyErrorMessage(err, "Failed to load template"))
      } finally {
        setLoading(false)
      }
    }

    fetchTemplate()
  }, [templateId])

  const handleSave = async () => {
    if (!template) return
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(`/api/studio/message-templates/${template.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: template.name,
          type: template.type,
          subject: template.type === "EMAIL" ? template.subject : null,
          body: template.body,
          htmlBody:
            template.type === "EMAIL" && emailMode !== "plain"
              ? template.htmlBody || buildMarketingEmailHtml({ subject: template.subject, preheader, body: template.body, branding })
              : null,
        }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        throw new Error(data?.error || "Failed to save template")
      }
      setTemplate(data.template)
      setEmailMode(data.template.htmlBody ? (parseMarketingEmailBuilderDocument(data.template.htmlBody) ? "builder" : "html") : "plain")
    } catch (err) {
      setError(friendlyErrorMessage(err, "Failed to save template"))
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    if (!template || !window.confirm("Delete this template? Existing campaigns and automations keep their copied message content.")) {
      return
    }

    setDeleting(true)
    setError(null)
    try {
      const res = await fetch(`/api/studio/message-templates/${template.id}`, { method: "DELETE" })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        throw new Error(data?.error || "Failed to delete template")
      }
      router.push("/studio/marketing?tab=templates")
    } catch (err) {
      setError(friendlyErrorMessage(err, "Failed to delete template"))
    } finally {
      setDeleting(false)
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:p-8">
        <Loader2 className="h-8 w-8 animate-spin text-violet-600" />
      </div>
    )
  }

  if (!template) {
    return (
      <div className="min-h-screen bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:p-8">
        <div className="py-12 text-center">
          <FileText className="mx-auto mb-4 h-12 w-12 text-gray-300" />
          <p className="mb-4 text-gray-500">{error || "Template not found"}</p>
          <Link href="/studio/marketing?tab=templates">
            <Button variant="outline">Back to Templates</Button>
          </Link>
        </div>
      </div>
    )
  }

  const isValid = Boolean(
    template.name.trim() &&
      template.body.trim() &&
      (template.type === "SMS" || template.subject?.trim())
  )

  return (
    <div className="min-h-screen bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:p-8">
      <div className="mb-8">
        <Link href="/studio/marketing?tab=templates" className="mb-4 inline-flex items-center gap-2 text-sm text-gray-500 hover:text-gray-900">
          <ArrowLeft className="h-4 w-4" />
          Back to Templates
        </Link>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">{template.name}</h1>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Badge variant="secondary">{template.type === "EMAIL" ? "Email" : "SMS"}</Badge>
              <span className="text-sm text-gray-500">Used {template.usedCount} times</span>
            </div>
          </div>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <Link href={`/studio/marketing/campaigns/new?template=${template.id}`}>
              <Button variant="outline" className="w-full sm:w-auto">
                <Send className="mr-2 h-4 w-4" />
                Use in Campaign
              </Button>
            </Link>
            <Button
              variant="outline"
              className="w-full text-red-600 hover:text-red-700 sm:w-auto"
              onClick={handleDelete}
              disabled={deleting}
            >
              {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
            </Button>
          </div>
        </div>
      </div>

      <div className="max-w-[1600px] space-y-6">
        <Card className="border-0 shadow-sm">
          <CardContent className="p-5 sm:p-6">
            <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_220px]">
              <div className="space-y-2">
                <Label>Template Name</Label>
                <Input
                  value={template.name}
                  onChange={(event) => setTemplate((current) => (current ? { ...current, name: event.target.value } : current))}
                />
              </div>

              <div className="space-y-2">
                <Label>Channel</Label>
                <Select
                  value={template.type}
                  onValueChange={(value: TemplateType) =>
                    setTemplate((current) =>
                      current
                        ? {
                            ...current,
                            type: value,
                            subject: value === "SMS" ? null : current.subject,
                            htmlBody: value === "SMS" ? null : current.htmlBody,
                          }
                        : current
                    )
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="EMAIL">Email</SelectItem>
                    <SelectItem value="SMS">SMS</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border-0 shadow-sm">
          <CardContent className="p-5 sm:p-6">
            <MarketingMessageComposer
              channel={template.type}
              subject={template.subject || ""}
              preheader={preheader}
              onPreheaderChange={setPreheader}
              body={template.body}
              htmlBody={template.htmlBody || ""}
              emailMode={emailMode}
              branding={branding}
              onSubjectChange={(value) => setTemplate((current) => (current ? { ...current, subject: value } : current))}
              onBodyChange={(value) => setTemplate((current) => (current ? { ...current, body: value } : current))}
              onHtmlBodyChange={(value) => {
                // Keep the plain-text version in step with the builder, so the text part
                // of the email never lags behind the designed part.
                const builderDocument = parseMarketingEmailBuilderDocument(value)
                setTemplate((current) =>
                  current
                    ? {
                        ...current,
                        body: builderDocument ? buildPlainTextFromMarketingEmailBuilder(builderDocument) : current.body,
                        htmlBody: value,
                      }
                    : current
                )
              }}
              onEmailModeChange={setEmailMode}
            />
          </CardContent>
        </Card>

        <div className="text-sm text-gray-500">
          <p>Created: {formatDate(template.createdAt)}</p>
          <p>Last updated: {formatDate(template.updatedAt)}</p>
        </div>

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        )}

        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
          <Link href="/studio/marketing?tab=templates">
            <Button variant="outline" className="w-full sm:w-auto">Cancel</Button>
          </Link>
          <Button
            onClick={handleSave}
            disabled={!isValid || saving}
            className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto"
          >
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            {saving ? "Saving..." : "Save Changes"}
          </Button>
        </div>
      </div>
    </div>
  )
}
