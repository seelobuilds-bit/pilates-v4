"use client"

import { useState, useEffect } from "react"
import Link from "next/link"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Switch } from "@/components/ui/switch"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ensureBrandedEmailHtml, type EmailBranding } from "@/lib/email-layout"
import {
  ArrowLeft,
  Mail,
  X,
  Loader2,
  Save,
  Eye,
  Code,
  FileText,
  Calendar,
  CreditCard,
  Key,
  AlertTriangle,
  Info,
  RefreshCcw,
  Bell,
  CheckCircle,
  MessageSquare
} from "lucide-react"

interface EmailTemplate {
  id: string
  type: string
  name: string
  subject: string
  body: string
  htmlBody: string
  isEnabled: boolean
  variables: string[]
}

interface SmsTemplate {
  id: string
  type: string
  name: string
  body: string
  isEnabled: boolean
  variables: string[]
}

const smsTemplateIcons: Record<string, React.ReactNode> = {
  BOOKING_CONFIRMATION: <Calendar className="h-5 w-5" />,
  CLASS_CANCELLED: <X className="h-5 w-5" />,
  WAITLIST_NOTIFICATION: <Bell className="h-5 w-5" />
}

const smsTemplateColors: Record<string, string> = {
  BOOKING_CONFIRMATION: "bg-violet-100 text-violet-600",
  CLASS_CANCELLED: "bg-red-100 text-red-600",
  WAITLIST_NOTIFICATION: "bg-emerald-100 text-emerald-600"
}

const templateIcons: Record<string, React.ReactNode> = {
  BOOKING_CONFIRMATION: <Calendar className="h-5 w-5" />,
  CLASS_CANCELLED_BY_STUDIO: <X className="h-5 w-5" />,
  CLASS_CANCELLED_BY_CLIENT: <X className="h-5 w-5" />,
  WAITLIST_NOTIFICATION: <Bell className="h-5 w-5" />,
  WAITLIST_CONFIRMED: <CheckCircle className="h-5 w-5" />,
  PAYMENT_SUCCESS: <CreditCard className="h-5 w-5" />,
  PAYMENT_FAILED: <AlertTriangle className="h-5 w-5" />,
  PAYMENT_REFUND: <RefreshCcw className="h-5 w-5" />,
  PASSWORD_RESET: <Key className="h-5 w-5" />
}

const templateColors: Record<string, string> = {
  BOOKING_CONFIRMATION: "bg-violet-100 text-violet-600",
  CLASS_CANCELLED_BY_STUDIO: "bg-red-100 text-red-600",
  CLASS_CANCELLED_BY_CLIENT: "bg-gray-100 text-gray-600",
  WAITLIST_NOTIFICATION: "bg-emerald-100 text-emerald-600",
  WAITLIST_CONFIRMED: "bg-green-100 text-green-600",
  PAYMENT_SUCCESS: "bg-emerald-100 text-emerald-600",
  PAYMENT_FAILED: "bg-red-100 text-red-600",
  PAYMENT_REFUND: "bg-cyan-100 text-cyan-600",
  PASSWORD_RESET: "bg-blue-100 text-blue-600"
}

export default function EmailTemplatesPage() {
  const [activeTab, setActiveTab] = useState<"email" | "sms">("email")
  const [templates, setTemplates] = useState<EmailTemplate[]>([])
  const [smsTemplates, setSmsTemplates] = useState<SmsTemplate[]>([])
  const [loading, setLoading] = useState(true)
  const [selectedTemplate, setSelectedTemplate] = useState<EmailTemplate | null>(null)
  const [selectedSmsTemplate, setSelectedSmsTemplate] = useState<SmsTemplate | null>(null)
  const [editMode, setEditMode] = useState<"visual" | "html">("visual")
  const [saving, setSaving] = useState(false)
  const [previewMode, setPreviewMode] = useState(false)

  // Edit state - Email
  const [editSubject, setEditSubject] = useState("")
  const [editBody, setEditBody] = useState("")
  const [editHtmlBody, setEditHtmlBody] = useState("")
  
  // Edit state - SMS
  const [editSmsBody, setEditSmsBody] = useState("")

  // The studio's own look, so previews match what is really sent
  const [branding, setBranding] = useState<EmailBranding | null>(null)

  useEffect(() => {
    fetchTemplates()
    fetchSmsTemplates()
    fetch("/api/studio/settings")
      .then((res) => (res.ok ? res.json() : null))
      .then((settings) => {
        if (!settings) return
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
      })
      .catch(() => {})
  }, [])

  async function fetchTemplates() {
    try {
      const res = await fetch("/api/studio/email-templates")
      if (res.ok) {
        const data = await res.json()
        setTemplates(data)
        if (data.length > 0 && !selectedTemplate) {
          selectTemplate(data[0])
        }
      }
    } catch (error) {
      console.error("Failed to fetch templates:", error)
    } finally {
      setLoading(false)
    }
  }

  async function fetchSmsTemplates() {
    try {
      const res = await fetch("/api/studio/sms-templates")
      if (res.ok) {
        const data = await res.json()
        setSmsTemplates(data)
        if (data.length > 0 && !selectedSmsTemplate) {
          selectSmsTemplate(data[0])
        }
      }
    } catch (error) {
      console.error("Failed to fetch SMS templates:", error)
    }
  }

  function selectTemplate(template: EmailTemplate) {
    setSelectedTemplate(template)
    setEditSubject(template.subject)
    setEditBody(template.body)
    setEditHtmlBody(template.htmlBody)
    setPreviewMode(false)
  }

  function selectSmsTemplate(template: SmsTemplate) {
    setSelectedSmsTemplate(template)
    setEditSmsBody(template.body)
  }

  async function handleSave() {
    if (!selectedTemplate) return
    setSaving(true)

    try {
      const res = await fetch(`/api/studio/email-templates/${selectedTemplate.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subject: editSubject,
          body: editBody,
          htmlBody: editHtmlBody
        })
      })

      if (res.ok) {
        const updated = await res.json()
        setTemplates(prev => prev.map(t => t.id === updated.id ? updated : t))
        setSelectedTemplate(updated)
      }
    } catch (error) {
      console.error("Failed to save template:", error)
    } finally {
      setSaving(false)
    }
  }

  async function toggleEnabled(template: EmailTemplate) {
    try {
      const res = await fetch(`/api/studio/email-templates/${template.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isEnabled: !template.isEnabled })
      })

      if (res.ok) {
        const updated = await res.json()
        setTemplates(prev => prev.map(t => t.id === updated.id ? updated : t))
        if (selectedTemplate?.id === updated.id) {
          setSelectedTemplate(updated)
        }
      }
    } catch (error) {
      console.error("Failed to toggle template:", error)
    }
  }

  async function handleSaveSms() {
    if (!selectedSmsTemplate) return
    setSaving(true)

    try {
      const res = await fetch(`/api/studio/sms-templates/${selectedSmsTemplate.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: editSmsBody })
      })

      if (res.ok) {
        const updated = await res.json()
        setSmsTemplates(prev => prev.map(t => t.id === updated.id ? updated : t))
        setSelectedSmsTemplate(updated)
      }
    } catch (error) {
      console.error("Failed to save SMS template:", error)
    } finally {
      setSaving(false)
    }
  }

  async function toggleSmsEnabled(template: SmsTemplate) {
    try {
      const res = await fetch(`/api/studio/sms-templates/${template.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isEnabled: !template.isEnabled })
      })

      if (res.ok) {
        const updated = await res.json()
        setSmsTemplates(prev => prev.map(t => t.id === updated.id ? updated : t))
        if (selectedSmsTemplate?.id === updated.id) {
          setSelectedSmsTemplate(updated)
        }
      }
    } catch (error) {
      console.error("Failed to toggle SMS template:", error)
    }
  }

  // Replace variables with example values for preview
  // Sample values for the preview. The studio's own name and colour are real.
  function fillPreviewVariables(value: string) {
    const samples: Record<string, string> = {
      firstName: "Sarah",
      lastName: "Johnson",
      className: "Reformer Flow",
      date: "Monday, December 18",
      time: "9:00 AM - 9:50 AM",
      locationName: "Main Studio",
      locationAddress: "1 Studio Street",
      teacherName: "Emily Davis",
      studioName: branding?.studioName || "Your studio",
      primaryColor: branding?.primaryColor || "#111827",
      amount: "\u20ac45.00",
      description: "Reformer class",
      originalDescription: "Drop-in class",
      refundReason: "Class cancelled by the studio",
      refundMessage: "One class credit has been added back to your account for a future booking.",
      failureReason: "Your card was declined",
      cancellationReason: "Your teacher is unwell.",
    }
    return value.replace(/\{\{([a-zA-Z][a-zA-Z0-9]*)\}\}/g, (_token, key: string) =>
      key in samples ? samples[key] : /url|link/i.test(key) ? "#" : ""
    )
  }

  // What the person will actually receive: content-only templates are shown
  // inside the studio's branded card, exactly as they are sent.
  function getPreviewHtml(html: string) {
    return ensureBrandedEmailHtml(fillPreviewVariables(html), branding)
  }

  const hasChanges = selectedTemplate && (
    editSubject !== selectedTemplate.subject ||
    editBody !== selectedTemplate.body ||
    editHtmlBody !== selectedTemplate.htmlBody
  )

  const hasSmsChanges = selectedSmsTemplate && editSmsBody !== selectedSmsTemplate.body

  return (
    <div className="px-3 py-4 sm:px-4 sm:py-5 lg:p-8 bg-gray-50/50 min-h-screen">
      {/* Header */}
      <div className="mb-8">
        <Link href="/studio/settings" className="inline-flex items-center gap-2 text-sm text-gray-500 hover:text-gray-900 mb-4">
          <ArrowLeft className="h-4 w-4" />
          Back to Settings
        </Link>
        <div>
          <div>
            <h1 className="text-2xl font-bold text-gray-900">Message Templates</h1>
            <p className="text-gray-500 mt-1">Customize your automated email and SMS notifications</p>
          </div>
        </div>
        
        {/* Email / SMS Tabs */}
        <div className="mt-6 flex flex-col gap-2 sm:flex-row">
          <Button
            variant={activeTab === "email" ? "default" : "outline"}
            onClick={() => setActiveTab("email")}
            className={`w-full sm:w-auto ${activeTab === "email" ? "bg-violet-600 hover:bg-violet-700" : ""}`}
          >
            <Mail className="h-4 w-4 mr-2" />
            Email Templates
          </Button>
          <Button
            variant={activeTab === "sms" ? "default" : "outline"}
            onClick={() => setActiveTab("sms")}
            className={`w-full sm:w-auto ${activeTab === "sms" ? "bg-violet-600 hover:bg-violet-700" : ""}`}
          >
            <MessageSquare className="h-4 w-4 mr-2" />
            SMS Templates
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-20">
          <Loader2 className="h-8 w-8 animate-spin text-violet-600" />
        </div>
      ) : activeTab === "email" ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Email Template List */}
          <div className="lg:col-span-4">
            <Card className="border-0 shadow-sm">
              <CardContent className="p-4">
                <h3 className="font-semibold text-gray-900 mb-4">Email Types</h3>
                <div className="space-y-2">
                  {templates.map(template => (
                    <button
                      key={template.id}
                      onClick={() => selectTemplate(template)}
                      className={`w-full flex items-center gap-3 p-3 rounded-lg text-left transition-colors ${
                        selectedTemplate?.id === template.id
                          ? "bg-violet-50 border border-violet-200"
                          : "hover:bg-gray-50 border border-transparent"
                      }`}
                    >
                      <div className={`w-10 h-10 rounded-lg flex items-center justify-center ${templateColors[template.type] || "bg-gray-100 text-gray-600"}`}>
                        {templateIcons[template.type] || <Mail className="h-5 w-5" />}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="font-medium text-gray-900 text-sm truncate">{template.name}</p>
                        <p className="text-xs text-gray-500 truncate">{template.subject}</p>
                      </div>
                      <Switch
                        checked={template.isEnabled}
                        onCheckedChange={() => toggleEnabled(template)}
                        onClick={(e) => e.stopPropagation()}
                      />
                    </button>
                  ))}
                </div>
              </CardContent>
            </Card>

            {/* Info Card */}
            <Card className="border-0 shadow-sm mt-4 bg-blue-50">
              <CardContent className="p-4">
                <div className="flex gap-3">
                  <Info className="h-5 w-5 text-blue-600 flex-shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-medium text-blue-900">Available Variables</p>
                    <p className="text-xs text-blue-700 mt-1">
                      Use {`{{variableName}}`} in your templates. Variables will be replaced with actual values when the email is sent.
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Template Editor */}
          <div className="lg:col-span-8">
            {selectedTemplate ? (
              <Card className="border-0 shadow-sm">
                <CardContent className="p-6">
                  {/* Template Header */}
                  <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className={`w-12 h-12 rounded-lg flex items-center justify-center ${templateColors[selectedTemplate.type]}`}>
                        {templateIcons[selectedTemplate.type]}
                      </div>
                      <div className="min-w-0">
                        <h2 className="text-lg font-semibold text-gray-900">{selectedTemplate.name}</h2>
                        <div className="flex items-center gap-2 mt-1">
                          <Badge variant={selectedTemplate.isEnabled ? "default" : "secondary"} className={selectedTemplate.isEnabled ? "bg-emerald-100 text-emerald-700" : ""}>
                            {selectedTemplate.isEnabled ? "Enabled" : "Disabled"}
                          </Badge>
                        </div>
                      </div>
                    </div>
                    <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setPreviewMode(!previewMode)}
                        className="w-full sm:w-auto"
                      >
                        <Eye className="h-4 w-4 mr-2" />
                        {previewMode ? "Edit" : "Preview"}
                      </Button>
                      <Button
                        onClick={handleSave}
                        disabled={saving || !hasChanges}
                        size="sm"
                        className="w-full sm:w-auto bg-violet-600 hover:bg-violet-700"
                      >
                        {saving ? (
                          <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                        ) : (
                          <Save className="h-4 w-4 mr-2" />
                        )}
                        Save Changes
                      </Button>
                    </div>
                  </div>

                  {previewMode ? (
                    /* Preview Mode */
                    <div>
                      <div className="mb-4 p-3 bg-gray-100 rounded-lg">
                        <p className="text-sm text-gray-600">
                          <strong>Subject:</strong> {fillPreviewVariables(editSubject)}
                        </p>
                      </div>
                      <div className="border rounded-lg overflow-hidden">
                        <div className="bg-gray-100 px-4 py-2 border-b">
                          <p className="text-xs text-gray-500">Email Preview</p>
                        </div>
                        <iframe
                          srcDoc={getPreviewHtml(editHtmlBody)}
                          className="w-full h-[500px] bg-white"
                          title="Email Preview"
                        />
                      </div>
                    </div>
                  ) : (
                    /* Edit Mode */
                    <div className="space-y-6">
                      {/* Subject */}
                      <div>
                        <Label>Subject Line</Label>
                        <Input
                          value={editSubject}
                          onChange={(e) => setEditSubject(e.target.value)}
                          className="mt-1.5"
                        />
                      </div>

                      {/* Variables */}
                      <div>
                        <Label>Available Variables</Label>
                        <div className="flex flex-wrap gap-2 mt-2">
                          {selectedTemplate.variables.map(v => (
                            <Badge
                              key={v}
                              variant="outline"
                              className="cursor-pointer hover:bg-violet-50"
                              onClick={() => {
                                navigator.clipboard.writeText(`{{${v}}}`)
                              }}
                            >
                              {`{{${v}}}`}
                            </Badge>
                          ))}
                        </div>
                        <p className="text-xs text-gray-500 mt-1">Click to copy</p>
                      </div>

                      {/* Content Tabs */}
                      <Tabs value={editMode} onValueChange={(v) => setEditMode(v as "visual" | "html")}>
                        <TabsList className="app-scrollbar mb-4 w-fit max-w-full justify-start overflow-x-auto">
                          <TabsTrigger value="visual" className="gap-2">
                            <FileText className="h-4 w-4" />
                            Plain Text
                          </TabsTrigger>
                          <TabsTrigger value="html" className="gap-2">
                            <Code className="h-4 w-4" />
                            HTML
                          </TabsTrigger>
                        </TabsList>

                        <TabsContent value="visual">
                          <div>
                            <Label>Plain Text Body</Label>
                            <Textarea
                              value={editBody}
                              onChange={(e) => setEditBody(e.target.value)}
                              className="mt-1.5 font-mono text-sm"
                              rows={15}
                            />
                            <p className="text-xs text-gray-500 mt-1">
                              This is used when HTML is not supported by the email client
                            </p>
                          </div>
                        </TabsContent>

                        <TabsContent value="html">
                          <div className="grid gap-4 xl:grid-cols-2">
                            <div>
                              <Label>HTML Body</Label>
                              <Textarea
                                value={editHtmlBody}
                                onChange={(e) => setEditHtmlBody(e.target.value)}
                                className="mt-1.5 min-h-[420px] font-mono text-sm"
                              />
                              <p className="text-xs text-gray-500 mt-1">
                                Edit the HTML markup for rich email formatting. The preview updates live.
                              </p>
                            </div>
                            <div>
                              <Label>Live Preview</Label>
                              <div className="mt-1.5 overflow-hidden rounded-lg border bg-white">
                                <div className="border-b bg-gray-50 px-3 py-2 text-xs font-medium text-gray-500">
                                  Rendered email
                                </div>
                                <iframe
                                  srcDoc={getPreviewHtml(editHtmlBody)}
                                  className="h-[420px] w-full bg-white"
                                  title="Live HTML email preview"
                                />
                              </div>
                            </div>
                          </div>
                        </TabsContent>
                      </Tabs>
                    </div>
                  )}
                </CardContent>
              </Card>
            ) : (
              <Card className="border-0 shadow-sm">
                <CardContent className="p-12 text-center">
                  <Mail className="h-12 w-12 text-gray-300 mx-auto mb-4" />
                  <p className="text-gray-500">Select an email template to edit</p>
                </CardContent>
              </Card>
            )}
          </div>
        </div>
      ) : (
        /* SMS Templates Tab */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* SMS Template List */}
          <div className="lg:col-span-4">
            <Card className="border-0 shadow-sm">
              <CardContent className="p-4">
                <h3 className="font-semibold text-gray-900 mb-4">SMS Types</h3>
                <div className="space-y-2">
                  {smsTemplates.map(template => (
                    <button
                      key={template.id}
                      onClick={() => selectSmsTemplate(template)}
                      className={`w-full flex items-center gap-3 p-3 rounded-lg text-left transition-colors ${
                        selectedSmsTemplate?.id === template.id
                          ? "bg-violet-50 border border-violet-200"
                          : "hover:bg-gray-50 border border-transparent"
                      }`}
                    >
                      <div className={`w-10 h-10 rounded-lg flex items-center justify-center ${smsTemplateColors[template.type] || "bg-gray-100 text-gray-600"}`}>
                        {smsTemplateIcons[template.type] || <MessageSquare className="h-5 w-5" />}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="font-medium text-gray-900 text-sm truncate">{template.name}</p>
                        <p className="text-xs text-gray-500 truncate">{template.body.substring(0, 40)}...</p>
                      </div>
                      <Switch
                        checked={template.isEnabled}
                        onCheckedChange={() => toggleSmsEnabled(template)}
                        onClick={(e) => e.stopPropagation()}
                      />
                    </button>
                  ))}
                </div>
              </CardContent>
            </Card>

            {/* Info Card */}
            <Card className="border-0 shadow-sm mt-4 bg-blue-50">
              <CardContent className="p-4">
                <div className="flex gap-3">
                  <Info className="h-5 w-5 text-blue-600 flex-shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-medium text-blue-900">SMS Best Practices</p>
                    <p className="text-xs text-blue-700 mt-1">
                      Keep messages under 160 characters for best deliverability. Use {`{{variableName}}`} for personalization.
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* SMS Template Editor */}
          <div className="lg:col-span-8">
            {selectedSmsTemplate ? (
              <Card className="border-0 shadow-sm">
                <CardContent className="p-6">
                  {/* Template Header */}
                  <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className={`w-12 h-12 rounded-lg flex items-center justify-center ${smsTemplateColors[selectedSmsTemplate.type] || "bg-gray-100 text-gray-600"}`}>
                        {smsTemplateIcons[selectedSmsTemplate.type] || <MessageSquare className="h-5 w-5" />}
                      </div>
                      <div>
                        <h2 className="text-lg font-semibold text-gray-900">{selectedSmsTemplate.name}</h2>
                        <div className="flex items-center gap-2 mt-1">
                          <Badge variant={selectedSmsTemplate.isEnabled ? "default" : "secondary"} className={selectedSmsTemplate.isEnabled ? "bg-emerald-100 text-emerald-700" : ""}>
                            {selectedSmsTemplate.isEnabled ? "Enabled" : "Disabled"}
                          </Badge>
                          <span className="text-xs text-gray-500">
                            {editSmsBody.length} / 160 characters
                          </span>
                        </div>
                      </div>
                    </div>
                    <div className="flex w-full sm:w-auto sm:justify-end">
                      <Button
                        onClick={handleSaveSms}
                        disabled={saving || !hasSmsChanges}
                        size="sm"
                        className="w-full sm:w-auto bg-violet-600 hover:bg-violet-700"
                      >
                        {saving ? (
                          <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                        ) : (
                          <Save className="h-4 w-4 mr-2" />
                        )}
                        Save Changes
                      </Button>
                    </div>
                  </div>

                  {/* SMS Edit */}
                  <div className="space-y-6">
                    {/* Variables */}
                    <div>
                      <Label>Available Variables</Label>
                      <div className="flex flex-wrap gap-2 mt-2">
                        {selectedSmsTemplate.variables.map(v => (
                          <Badge
                            key={v}
                            variant="outline"
                            className="cursor-pointer hover:bg-violet-50"
                            onClick={() => {
                              navigator.clipboard.writeText(`{{${v}}}`)
                            }}
                          >
                            {`{{${v}}}`}
                          </Badge>
                        ))}
                      </div>
                      <p className="text-xs text-gray-500 mt-1">Click to copy</p>
                    </div>

                    {/* Message Body */}
                    <div>
                      <Label>Message Body</Label>
                      <Textarea
                        value={editSmsBody}
                        onChange={(e) => setEditSmsBody(e.target.value)}
                        className="mt-1.5 font-mono text-sm"
                        rows={4}
                        maxLength={320}
                      />
                      <div className="flex justify-between mt-1">
                        <p className="text-xs text-gray-500">
                          Keep messages concise for best engagement
                        </p>
                        <p className={`text-xs ${editSmsBody.length > 160 ? "text-orange-500" : "text-gray-500"}`}>
                          {editSmsBody.length > 160 ? "May be split into multiple messages" : ""}
                        </p>
                      </div>
                    </div>

                    {/* Preview */}
                    <div>
                      <Label>Preview</Label>
                      <div className="mt-2 bg-gray-100 rounded-lg p-4">
                        <div className="max-w-xs mx-auto bg-white rounded-2xl shadow-sm p-4">
                          <div className="flex items-center gap-2 mb-2">
                            <div className="w-8 h-8 rounded-full bg-violet-100 flex items-center justify-center">
                              <MessageSquare className="h-4 w-4 text-violet-600" />
                            </div>
                            <span className="text-sm font-medium text-gray-700">Studio SMS</span>
                          </div>
                          <p className="text-sm text-gray-800 whitespace-pre-wrap">
                            {editSmsBody
                              .replace(/\{\{firstName\}\}/g, "Sarah")
                              .replace(/\{\{lastName\}\}/g, "Johnson")
                              .replace(/\{\{className\}\}/g, "Reformer Pilates")
                              .replace(/\{\{date\}\}/g, "Dec 18")
                              .replace(/\{\{time\}\}/g, "9:00 AM")
                              .replace(/\{\{locationName\}\}/g, "Downtown")
                              .replace(/\{\{teacherName\}\}/g, "Emily")
                              .replace(/\{\{studioName\}\}/g, "Zenith")
                              .replace(/\{\{claimUrl\}\}/g, "link.co/abc")
                            }
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ) : (
              <Card className="border-0 shadow-sm">
                <CardContent className="p-12 text-center">
                  <MessageSquare className="h-12 w-12 text-gray-300 mx-auto mb-4" />
                  <p className="text-gray-500">Select an SMS template to edit</p>
                </CardContent>
              </Card>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

























