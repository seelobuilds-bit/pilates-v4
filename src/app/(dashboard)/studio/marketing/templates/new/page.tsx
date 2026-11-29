"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { MarketingMessageComposer } from "@/components/studio/marketing-message-composer"
import {
  buildMarketingEmailHtml,
  buildPlainTextFromMarketingEmailBuilder,
  parseMarketingEmailBuilderDocument,
  type MarketingPreviewBranding,
} from "@/lib/marketing-message-preview"
import { ArrowLeft, FileText, Loader2, Save } from "lucide-react"
import { friendlyErrorMessage } from "@/lib/plain-words"

type TemplateType = "EMAIL" | "SMS"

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

export default function NewTemplatePage() {
  const router = useRouter()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [branding, setBranding] = useState<MarketingPreviewBranding | null>(null)
  const [template, setTemplate] = useState({
    name: "",
    type: "EMAIL" as TemplateType,
    subject: "",
    preheader: "",
    body: "",
    htmlBody: "",
    emailMode: "builder" as "builder" | "plain" | "html",
  })

  useEffect(() => {
    async function fetchBranding() {
      try {
        const res = await fetch("/api/studio/settings")
        if (!res.ok) return
        const data = (await res.json()) as StudioSettingsResponse
        setBranding({
          studioName: data.name,
          primaryColor: data.brandingFoundation?.branding?.primaryColor || data.primaryColor,
          canvasColor: data.brandingFoundation?.branding?.canvasColor,
          surfaceColor: data.brandingFoundation?.branding?.surfaceColor,
          textColor: data.brandingFoundation?.branding?.textPrimary,
          mutedColor: data.brandingFoundation?.branding?.textMuted,
          bodyFontFamily: data.brandingFoundation?.typography?.bodyFontFamily,
          displayFontFamily: data.brandingFoundation?.typography?.displayFontFamily,
          logoUrl: data.brandingFoundation?.branding?.logoUrl || data.logoUrl,
        })
      } catch (err) {
        console.error("Failed to load template branding", err)
      }
    }

    fetchBranding()
  }, [])

  const handleSave = async () => {
    setSaving(true)
    setError(null)
    try {
      const res = await fetch("/api/studio/message-templates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: template.name,
          type: template.type,
          subject: template.type === "EMAIL" ? template.subject : null,
          body: template.body,
          htmlBody:
            template.type === "EMAIL" && template.emailMode !== "plain"
              ? template.htmlBody || buildMarketingEmailHtml({ subject: template.subject, preheader: template.preheader, body: template.body, branding })
              : null,
        }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        throw new Error(data?.error || "Failed to save template")
      }
      router.push(`/studio/marketing/templates/${data.template.id}`)
    } catch (err) {
      setError(friendlyErrorMessage(err, "Failed to save template"))
    } finally {
      setSaving(false)
    }
  }

  const isValid = Boolean(
    template.name.trim() &&
      template.body.trim() &&
      (template.type === "SMS" || template.subject.trim())
  )

  return (
    <div className="min-h-screen bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:p-8">
      <div className="mb-8">
        <Link href="/studio/marketing?tab=templates" className="mb-4 inline-flex items-center gap-2 text-sm text-gray-500 hover:text-gray-900">
          <ArrowLeft className="h-4 w-4" />
          Back to Templates
        </Link>
        <h1 className="text-2xl font-bold text-gray-900">Create Template</h1>
        <p className="mt-1 text-gray-500">Save reusable content for campaigns and automations</p>
      </div>

      <div className="max-w-[1600px] space-y-6">
        <Card className="border-0 shadow-sm">
          <CardContent className="p-5 sm:p-6">
            <div className="mb-6 flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-violet-100">
                <FileText className="h-5 w-5 text-violet-600" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-gray-900">Template Details</h2>
                <p className="text-sm text-gray-500">Name the reusable message and choose the channel</p>
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_220px]">
              <div className="space-y-2">
                <Label>Template Name</Label>
                <Input
                  value={template.name}
                  onChange={(event) => setTemplate((current) => ({ ...current, name: event.target.value }))}
                  placeholder="e.g., Welcome Email, Class Reminder SMS"
                />
              </div>

              <div className="space-y-2">
                <Label>Channel</Label>
                <Select
                  value={template.type}
                  onValueChange={(value: TemplateType) =>
                    setTemplate((current) => ({
                      ...current,
                      type: value,
                      subject: value === "SMS" ? "" : current.subject,
                      htmlBody: value === "SMS" ? "" : current.htmlBody,
                      emailMode: value === "SMS" ? "plain" : current.emailMode,
                    }))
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
            {/* The composer reports body and htmlBody back-to-back, so every handler must
                update from the latest state or the second call wipes the first. */}
            <MarketingMessageComposer
              channel={template.type}
              subject={template.subject}
              preheader={template.preheader}
              onPreheaderChange={(value) => setTemplate((current) => ({ ...current, preheader: value }))}
              body={template.body}
              htmlBody={template.htmlBody}
              emailMode={template.emailMode}
              branding={branding}
              onSubjectChange={(value) => setTemplate((current) => ({ ...current, subject: value }))}
              onBodyChange={(value) => setTemplate((current) => ({ ...current, body: value }))}
              onHtmlBodyChange={(value) => {
                // Keep the plain-text version in step with the builder, so the text part
                // of the email never lags behind the designed part.
                const builderDocument = parseMarketingEmailBuilderDocument(value)
                setTemplate((current) => ({
                  ...current,
                  body: builderDocument ? buildPlainTextFromMarketingEmailBuilder(builderDocument) : current.body,
                  htmlBody: value,
                }))
              }}
              onEmailModeChange={(value) => setTemplate((current) => ({ ...current, emailMode: value }))}
            />
          </CardContent>
        </Card>

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        )}

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <Link href="/studio/marketing?tab=templates">
            <Button variant="outline" className="w-full sm:w-auto">Cancel</Button>
          </Link>
          <Button
            onClick={handleSave}
            disabled={!isValid || saving}
            className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto"
          >
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            {saving ? "Saving..." : "Save Template"}
          </Button>
        </div>
      </div>
    </div>
  )
}
