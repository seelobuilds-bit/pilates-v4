"use client"

import { useState, useEffect } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import Link from "next/link"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { 
  ArrowLeft, 
  Mail, 
  MessageSquare, 
  Send, 
  Users, 
  Calendar,
  Clock,
  Eye,
  Sparkles,
  FileText,
  Check,
  MapPin
} from "lucide-react"

interface Template {
  id: string
  name: string
  type: "email" | "sms"
  category: string
  subject?: string
  body: string
}

interface Location {
  id: string
  name: string
  clientCount?: number
}

interface ClientOption {
  id: string
  isActive?: boolean
}

interface SegmentOption {
  id: string
  name: string
  description?: string | null
  clientCount: number
}

const availableTemplates: Template[] = [
  {
    id: "welcome-email",
    name: "Welcome Email",
    type: "email",
    category: "Onboarding",
    subject: "Welcome to {studioName}!",
    body: "Hi {firstName},\n\nWelcome to {studioName}! We're so excited to have you join our community.\n\nHere's what you need to know:\n• Arrive 10 minutes early for your first class\n• Wear comfortable clothing\n• We provide all equipment\n• Water bottles are welcome\n\nReady to book your first class? Click below to get started.\n\nSee you on the mat!\n{studioName}"
  },
  {
    id: "promo-discount",
    name: "Promotion Discount",
    type: "email",
    category: "Promotions",
    subject: "Special offer just for you!",
    body: "Hi {firstName},\n\nWe have an exclusive offer you won't want to miss!\n\nFor a limited time, enjoy [DISCOUNT]% off your next class pack.\n\nUse code: [CODE]\n\nBook now before this offer expires!\n\n{studioName}"
  },
  {
    id: "birthday-wish",
    name: "Birthday Wishes",
    type: "email",
    category: "Special Events",
    subject: "🎂 Happy Birthday, {firstName}!",
    body: "Happy Birthday, {firstName}! 🎉\n\nWe hope your special day is filled with joy and celebration!\n\nAs a birthday gift from us, enjoy a FREE class on us. Just mention this email when you book.\n\nHave a wonderful birthday!\n\nCheers,\n{studioName}"
  },
  {
    id: "class-reminder-sms",
    name: "Class Reminder SMS",
    type: "sms",
    category: "Reminders",
    body: "Hi {firstName}! Reminder: {className} tomorrow at {time}. See you at {location}! - {studioName}"
  },
  {
    id: "promo-sms",
    name: "Promo SMS",
    type: "sms",
    category: "Promotions",
    body: "Hi {firstName}! Special offer: Get 20% off your next class. Book now: {bookingLink} - {studioName}"
  }
]

export default function NewCampaignPage() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const preselectedSegment = searchParams.get("segment")
  const preselectedTemplate = searchParams.get("template")
  
  const [step, setStep] = useState(1)
  const [saving, setSaving] = useState(false)
  const [selectedEmailTemplate, setSelectedEmailTemplate] = useState<string | null>(preselectedTemplate)
  const [selectedSmsTemplate, setSelectedSmsTemplate] = useState<string | null>(null)
  const [locations, setLocations] = useState<Location[]>([])
  const [segments, setSegments] = useState<SegmentOption[]>([])
  const [allClientCount, setAllClientCount] = useState(0)
  
  const [campaign, setCampaign] = useState({
    name: "",
    type: "" as "" | "email" | "sms" | "both",
    targetAudienceIds: preselectedSegment ? [preselectedSegment] : ([] as string[]),
    targetLocation: "all",
    emailSubject: "",
    emailPreheader: "",
    emailBody: "",
    smsBody: "",
    scheduleType: "now" as "now" | "scheduled",
    scheduledDate: "",
    scheduledTime: ""
  })

  useEffect(() => {
    async function fetchDependencies() {
      try {
        const [locationsRes, segmentsRes, clientsRes] = await Promise.all([
          fetch("/api/studio/locations"),
          fetch("/api/studio/segments"),
          fetch("/api/studio/clients"),
        ])

        if (locationsRes.ok) {
          const data = await locationsRes.json()
          const locations = Array.isArray(data) ? data : []
          const allLocations = [
            { id: "all", name: "All Locations" },
            ...locations.map((loc: Location) => ({ ...loc, clientCount: loc.clientCount ?? 0 }))
          ]
          setLocations(allLocations)
        }

        if (clientsRes.ok) {
          const data = await clientsRes.json()
          const clients = Array.isArray(data) ? data : []
          setAllClientCount(clients.filter((client: ClientOption) => client.isActive !== false).length)
        }

        if (segmentsRes.ok) {
          const data = await segmentsRes.json()
          setSegments(data.segments || [])
        }
      } catch (error) {
        console.error("Failed to fetch campaign dependencies:", error)
      }
    }
    fetchDependencies()
  }, [])

  const applyEmailTemplate = (templateId: string) => {
    const template = availableTemplates.find(t => t.id === templateId && t.type === "email")
    if (template) {
      setCampaign({
        ...campaign,
        emailSubject: template.subject || "",
        emailBody: template.body
      })
      setSelectedEmailTemplate(templateId)
    }
  }

  const applySmsTemplate = (templateId: string) => {
    const template = availableTemplates.find(t => t.id === templateId && t.type === "sms")
    if (template) {
      setCampaign({
        ...campaign,
        smsBody: template.body
      })
      setSelectedSmsTemplate(templateId)
    }
  }

  const handleSubmit = async () => {
    setSaving(true)
    try {
      const scheduledAt =
        campaign.scheduleType === "scheduled" && campaign.scheduledDate && campaign.scheduledTime
          ? new Date(`${campaign.scheduledDate}T${campaign.scheduledTime}:00`).toISOString()
          : null

      const createCampaign = async (channel: "EMAIL" | "SMS", payload: { subject?: string; body: string }) => {
        const res = await fetch("/api/studio/campaigns", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name:
              campaign.type === "both"
                ? `${campaign.name} (${channel === "EMAIL" ? "Email" : "SMS"})`
                : campaign.name,
            channel,
            subject: payload.subject || null,
            body: payload.body,
            htmlBody: null,
            targetAll: campaign.targetAudienceIds.length === 0,
            segmentIds: campaign.targetAudienceIds,
            locationId: campaign.targetLocation === "all" ? null : campaign.targetLocation,
            scheduledAt,
          }),
        })

        const data = await res.json().catch(() => null)
        if (!res.ok) {
          throw new Error(data?.error || "Failed to create campaign")
        }

        return data.campaign
      }

      if (campaign.type === "both") {
        await createCampaign("EMAIL", { subject: campaign.emailSubject, body: campaign.emailBody })
        await createCampaign("SMS", { body: campaign.smsBody })
        router.push("/studio/marketing?tab=campaigns")
        return
      }

      const created = await createCampaign(
        campaign.type === "sms" ? "SMS" : "EMAIL",
        campaign.type === "sms"
          ? { body: campaign.smsBody }
          : { subject: campaign.emailSubject, body: campaign.emailBody }
      )

      router.push(`/studio/marketing/campaigns/${created.id}`)
    } catch (error) {
      console.error("Failed to create campaign:", error)
      alert(error instanceof Error ? error.message : "Failed to create campaign")
    } finally {
      setSaving(false)
    }
  }

  const canProceed = () => {
    switch (step) {
      case 1:
        return campaign.name && campaign.type
      case 2:
        return true
      case 3:
        if (campaign.type === "email" || campaign.type === "both") {
          if (!campaign.emailSubject || !campaign.emailBody) return false
        }
        if (campaign.type === "sms" || campaign.type === "both") {
          if (!campaign.smsBody) return false
        }
        return true
      case 4:
        if (campaign.scheduleType === "scheduled") {
          return campaign.scheduledDate && campaign.scheduledTime
        }
        return true
      default:
        return false
    }
  }

  const emailTemplates = availableTemplates.filter(t => t.type === "email")
  const smsTemplates = availableTemplates.filter(t => t.type === "sms")

  // Get recipient count based on selected location
  const selectedLocation = locations.find(l => l.id === campaign.targetLocation)
  const baseRecipientCount =
    campaign.targetLocation === "all"
      ? allClientCount
      : selectedLocation?.clientCount ?? 0

  // Audience options with dynamic counts based on location
  const audienceOptions = [
    ...segments.map((segment) => ({
      value: segment.id,
      label: segment.name,
      desc: segment.description || "Dynamic audience segment",
      count: segment.clientCount,
    })),
  ]

  const audienceEstimate =
    campaign.targetAudienceIds.length === 0
      ? baseRecipientCount
      : audienceOptions
          .filter((audience) => campaign.targetAudienceIds.includes(audience.value))
          .reduce((total, audience) => total + audience.count, 0)

  const handleToggleAudience = (audienceId: string) => {
    setCampaign((current) => ({
      ...current,
      targetAudienceIds: current.targetAudienceIds.includes(audienceId)
        ? current.targetAudienceIds.filter((id) => id !== audienceId)
        : [...current.targetAudienceIds, audienceId],
    }))
  }

  return (
    <div className="px-3 py-4 sm:px-4 sm:py-5 lg:p-8 bg-gray-50/50 min-h-screen">
      {/* Header */}
      <div className="mb-8">
        <Link href="/studio/marketing?tab=campaigns" className="inline-flex items-center gap-2 text-sm text-gray-500 hover:text-gray-900 mb-4">
          <ArrowLeft className="h-4 w-4" />
          Back to Marketing
        </Link>
        <h1 className="text-2xl font-bold text-gray-900">Create Campaign</h1>
        <p className="text-gray-500 mt-1">Send a one-time message to your clients</p>
      </div>

      {/* Progress Steps */}
      <div className="mb-8">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            { num: 1, label: "Basics" },
            { num: 2, label: "Audience" },
            { num: 3, label: "Content" },
            { num: 4, label: "Schedule" }
          ].map((s) => (
            <div key={s.num} className="flex items-center gap-2 rounded-xl border bg-white p-2">
              <div className={`flex h-8 w-8 items-center justify-center rounded-full text-sm font-medium ${
                step >= s.num 
                  ? "bg-violet-600 text-white" 
                  : "bg-gray-200 text-gray-500"
              }`}>
                {s.num}
              </div>
              <span className={`text-xs sm:text-sm font-medium ${
                step >= s.num ? "text-gray-900" : "text-gray-400"
              }`}>
                {s.label}
              </span>
            </div>
          ))}
        </div>
      </div>

      <div className="mx-auto max-w-3xl">
        {/* Step 1: Basics */}
        {step === 1 && (
          <Card className="border-0 shadow-sm">
            <CardContent className="p-5 sm:p-6 lg:p-8">
              <div className="flex items-center gap-3 mb-6">
                <div className="w-10 h-10 rounded-lg bg-violet-100 flex items-center justify-center">
                  <Sparkles className="h-5 w-5 text-violet-600" />
                </div>
                <div>
                  <h2 className="text-lg font-semibold text-gray-900">Campaign Basics</h2>
                  <p className="text-sm text-gray-500">Name your campaign and choose the type</p>
                </div>
              </div>

              <div className="space-y-6">
                <div className="space-y-2">
                  <Label>Campaign Name</Label>
                  <Input
                    value={campaign.name}
                    onChange={(e) => setCampaign({ ...campaign, name: e.target.value })}
                    placeholder="e.g., Summer Sale, New Class Announcement, Holiday Special"
                    className="text-lg"
                  />
                </div>

                <div className="space-y-3">
                  <Label>Campaign Type</Label>
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                    {[
                      { value: "email", label: "Email Only", icon: Mail, color: "violet", desc: "Send via email" },
                      { value: "sms", label: "SMS Only", icon: MessageSquare, color: "blue", desc: "Send via text" },
                      { value: "both", label: "Email + SMS", icon: Send, color: "teal", desc: "Send both" }
                    ].map((type) => (
                      <button
                        key={type.value}
                        type="button"
                        onClick={() => setCampaign({ ...campaign, type: type.value as typeof campaign.type })}
                        className={`p-6 border-2 rounded-xl text-center transition-all ${
                          campaign.type === type.value 
                            ? `border-${type.color}-500 bg-${type.color}-50` 
                            : "border-gray-200 hover:border-gray-300 hover:bg-gray-50"
                        }`}
                      >
                        <type.icon className={`h-8 w-8 mx-auto mb-3 ${
                          campaign.type === type.value ? `text-${type.color}-600` : "text-gray-400"
                        }`} />
                        <p className="font-medium text-gray-900">{type.label}</p>
                        <p className="text-xs text-gray-500 mt-1">{type.desc}</p>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Step 2: Audience */}
        {step === 2 && (
          <Card className="border-0 shadow-sm">
            <CardContent className="p-5 sm:p-6 lg:p-8">
              <div className="flex items-center gap-3 mb-6">
                <div className="w-10 h-10 rounded-lg bg-blue-100 flex items-center justify-center">
                  <Users className="h-5 w-5 text-blue-600" />
                </div>
                <div>
                  <h2 className="text-lg font-semibold text-gray-900">Target Audience</h2>
                  <p className="text-sm text-gray-500">Choose who will receive this campaign</p>
                </div>
              </div>

              {/* Location Filter */}
              {locations.length > 2 && (
                <div className="mb-6 p-4 bg-gray-50 rounded-xl">
                  <div className="flex items-center gap-2 mb-3">
                    <MapPin className="h-4 w-4 text-gray-500" />
                    <p className="text-sm font-medium text-gray-700">Filter by Location</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {locations.map((location) => (
                      <button
                        key={location.id}
                        type="button"
                        onClick={() => setCampaign({ ...campaign, targetLocation: location.id })}
                        className={`px-4 py-2 rounded-lg text-sm transition-all flex items-center gap-2 ${
                          campaign.targetLocation === location.id
                            ? "bg-violet-600 text-white"
                            : "bg-white border border-gray-200 text-gray-700 hover:border-violet-300 hover:bg-violet-50"
                        }`}
                      >
                        {campaign.targetLocation === location.id && <Check className="h-3 w-3" />}
                        <span>{location.name}</span>
                        <Badge variant="secondary" className={`text-xs ${
                          campaign.targetLocation === location.id ? "bg-violet-500 text-white" : ""
                        }`}>
                          {location.clientCount}
                        </Badge>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-4">
                <button
                  type="button"
                  onClick={() => setCampaign({ ...campaign, targetAudienceIds: [] })}
                  className={`w-full p-4 border-2 rounded-xl text-left transition-all flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between ${
                    campaign.targetAudienceIds.length === 0
                      ? "border-violet-500 bg-violet-50"
                      : "border-gray-200 hover:border-gray-300 hover:bg-gray-50"
                  }`}
                >
                  <div>
                    <p className="font-medium text-gray-900">All Subscribers</p>
                    <p className="text-sm text-gray-500">Everyone who has opted in to marketing at the selected location scope</p>
                  </div>
                  <div className="text-right">
                    <p className="text-2xl font-bold text-gray-900">{baseRecipientCount}</p>
                    <p className="text-xs text-gray-500">recipients</p>
                  </div>
                </button>

                {audienceOptions.map((audience) => (
                  <button
                    key={audience.value}
                    type="button"
                    onClick={() => handleToggleAudience(audience.value)}
                    className={`w-full p-4 border-2 rounded-xl text-left transition-all flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between ${
                      campaign.targetAudienceIds.includes(audience.value)
                        ? "border-violet-500 bg-violet-50" 
                        : "border-gray-200 hover:border-gray-300 hover:bg-gray-50"
                    }`}
                  >
                    <div>
                      <p className="font-medium text-gray-900">{audience.label}</p>
                      <p className="text-sm text-gray-500">{audience.desc}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-2xl font-bold text-gray-900">{audience.count}</p>
                      <p className="text-xs text-gray-500">recipients</p>
                    </div>
                  </button>
                ))}
              </div>
            </CardContent>
          </Card>
        )}

        {/* Step 3: Content */}
        {step === 3 && (
          <div className="space-y-6">
            {/* Email Content */}
            {(campaign.type === "email" || campaign.type === "both") && (
              <Card className="border-0 shadow-sm">
                <CardContent className="p-5 sm:p-6 lg:p-8">
                  <div className="flex items-center gap-3 mb-6">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-lg bg-violet-100 flex items-center justify-center">
                        <Mail className="h-5 w-5 text-violet-600" />
                      </div>
                      <div>
                        <h2 className="text-lg font-semibold text-gray-900">Email Content</h2>
                        <p className="text-sm text-gray-500">Compose your email message</p>
                      </div>
                    </div>
                  </div>

                  {/* Template Selection */}
                  <div className="mb-6 p-4 bg-gray-50 rounded-xl">
                    <div className="flex items-center gap-2 mb-3">
                      <FileText className="h-4 w-4 text-gray-500" />
                      <p className="text-sm font-medium text-gray-700">Start from a template (optional)</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {emailTemplates.map((template) => (
                        <button
                          key={template.id}
                          type="button"
                          onClick={() => applyEmailTemplate(template.id)}
                          className={`px-3 py-1.5 rounded-lg text-sm transition-all flex items-center gap-2 ${
                            selectedEmailTemplate === template.id
                              ? "bg-violet-600 text-white"
                              : "bg-white border border-gray-200 text-gray-700 hover:border-violet-300 hover:bg-violet-50"
                          }`}
                        >
                          {selectedEmailTemplate === template.id && <Check className="h-3 w-3" />}
                          {template.name}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-4">
                    <div className="space-y-2">
                      <Label>Subject Line</Label>
                      <Input
                        value={campaign.emailSubject}
                        onChange={(e) => {
                          setCampaign({ ...campaign, emailSubject: e.target.value })
                          setSelectedEmailTemplate(null)
                        }}
                        placeholder="Enter a compelling subject line"
                      />
                    </div>

                    <div className="space-y-2">
                      <Label>Preview Text (optional)</Label>
                      <Input
                        value={campaign.emailPreheader}
                        onChange={(e) => setCampaign({ ...campaign, emailPreheader: e.target.value })}
                        placeholder="Text that appears after the subject in inbox"
                      />
                    </div>

                    <div className="space-y-2">
                      <Label>Email Body</Label>
                      <Textarea
                        value={campaign.emailBody}
                        onChange={(e) => {
                          setCampaign({ ...campaign, emailBody: e.target.value })
                          setSelectedEmailTemplate(null)
                        }}
                        placeholder="Write your email message here..."
                        rows={10}
                        className="font-mono text-sm"
                      />
                    </div>

                    <div className="p-3 bg-gray-100 rounded-lg">
                      <p className="text-xs font-medium text-gray-600 mb-2">Available Variables:</p>
                      <div className="flex flex-wrap gap-2">
                        {["{firstName}", "{lastName}", "{studioName}", "{bookingLink}"].map((v) => (
                          <code 
                            key={v} 
                            className="text-xs bg-white px-2 py-1 rounded border border-gray-200 cursor-pointer hover:bg-violet-50"
                            onClick={() => setCampaign({ ...campaign, emailBody: campaign.emailBody + v })}
                          >
                            {v}
                          </code>
                        ))}
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            )}

            {/* SMS Content */}
            {(campaign.type === "sms" || campaign.type === "both") && (
              <Card className="border-0 shadow-sm">
                <CardContent className="p-5 sm:p-6 lg:p-8">
                  <div className="flex items-center gap-3 mb-6">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-lg bg-blue-100 flex items-center justify-center">
                        <MessageSquare className="h-5 w-5 text-blue-600" />
                      </div>
                      <div>
                        <h2 className="text-lg font-semibold text-gray-900">SMS Content</h2>
                        <p className="text-sm text-gray-500">Compose your text message</p>
                      </div>
                    </div>
                  </div>

                  {/* Template Selection */}
                  <div className="mb-6 p-4 bg-gray-50 rounded-xl">
                    <div className="flex items-center gap-2 mb-3">
                      <FileText className="h-4 w-4 text-gray-500" />
                      <p className="text-sm font-medium text-gray-700">Start from a template (optional)</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {smsTemplates.map((template) => (
                        <button
                          key={template.id}
                          type="button"
                          onClick={() => applySmsTemplate(template.id)}
                          className={`px-3 py-1.5 rounded-lg text-sm transition-all flex items-center gap-2 ${
                            selectedSmsTemplate === template.id
                              ? "bg-blue-600 text-white"
                              : "bg-white border border-gray-200 text-gray-700 hover:border-blue-300 hover:bg-blue-50"
                          }`}
                        >
                          {selectedSmsTemplate === template.id && <Check className="h-3 w-3" />}
                          {template.name}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-4">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <Label>Message</Label>
                        <span className={`text-xs ${
                          campaign.smsBody.length > 160 ? "text-red-500" : "text-gray-500"
                        }`}>
                          {campaign.smsBody.length}/160 characters
                        </span>
                      </div>
                      <Textarea
                        value={campaign.smsBody}
                        onChange={(e) => {
                          setCampaign({ ...campaign, smsBody: e.target.value })
                          setSelectedSmsTemplate(null)
                        }}
                        placeholder="Write your SMS message here..."
                        rows={4}
                        maxLength={320}
                      />
                      {campaign.smsBody.length > 160 && (
                        <p className="text-xs text-amber-600">
                          Messages over 160 characters will be sent as multiple texts
                        </p>
                      )}
                    </div>

                    {/* SMS Preview */}
                    <div className="p-4 bg-gray-900 rounded-xl">
                      <p className="text-xs text-gray-400 mb-2">Preview</p>
                      <div className="bg-blue-500 text-white p-3 rounded-2xl rounded-bl-none max-w-xs text-sm">
                        {campaign.smsBody || "Your message will appear here..."}
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            )}
          </div>
        )}

        {/* Step 4: Schedule */}
        {step === 4 && (
          <Card className="border-0 shadow-sm">
            <CardContent className="p-5 sm:p-6 lg:p-8">
              <div className="flex items-center gap-3 mb-6">
                <div className="w-10 h-10 rounded-lg bg-teal-100 flex items-center justify-center">
                  <Calendar className="h-5 w-5 text-teal-600" />
                </div>
                <div>
                  <h2 className="text-lg font-semibold text-gray-900">Schedule & Send</h2>
                  <p className="text-sm text-gray-500">Choose when to send your campaign</p>
                </div>
              </div>

              <div className="space-y-6">
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => setCampaign({ ...campaign, scheduleType: "now" })}
                    className={`p-6 border-2 rounded-xl text-center transition-all ${
                      campaign.scheduleType === "now"
                        ? "border-violet-500 bg-violet-50"
                        : "border-gray-200 hover:border-gray-300"
                    }`}
                  >
                    <Send className={`h-8 w-8 mx-auto mb-3 ${
                      campaign.scheduleType === "now" ? "text-violet-600" : "text-gray-400"
                    }`} />
                    <p className="font-medium text-gray-900">Send Now</p>
                    <p className="text-sm text-gray-500 mt-1">Send immediately</p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setCampaign({ ...campaign, scheduleType: "scheduled" })}
                    className={`p-6 border-2 rounded-xl text-center transition-all ${
                      campaign.scheduleType === "scheduled"
                        ? "border-violet-500 bg-violet-50"
                        : "border-gray-200 hover:border-gray-300"
                    }`}
                  >
                    <Clock className={`h-8 w-8 mx-auto mb-3 ${
                      campaign.scheduleType === "scheduled" ? "text-violet-600" : "text-gray-400"
                    }`} />
                    <p className="font-medium text-gray-900">Schedule</p>
                    <p className="text-sm text-gray-500 mt-1">Send later</p>
                  </button>
                </div>

                {campaign.scheduleType === "scheduled" && (
                  <div className="grid grid-cols-1 gap-4 p-4 bg-gray-50 rounded-xl md:grid-cols-2">
                    <div className="space-y-2">
                      <Label>Date</Label>
                      <Input
                        type="date"
                        value={campaign.scheduledDate}
                        onChange={(e) => setCampaign({ ...campaign, scheduledDate: e.target.value })}
                        min={new Date().toISOString().split('T')[0]}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Time</Label>
                      <Input
                        type="time"
                        value={campaign.scheduledTime}
                        onChange={(e) => setCampaign({ ...campaign, scheduledTime: e.target.value })}
                      />
                    </div>
                  </div>
                )}

                {/* Summary */}
                <div className="p-4 bg-violet-50 rounded-xl border border-violet-200">
                  <h3 className="font-medium text-violet-900 mb-3">Campaign Summary</h3>
                  <div className="grid grid-cols-1 gap-4 text-sm md:grid-cols-2">
                    <div>
                      <p className="text-violet-600">Name</p>
                      <p className="font-medium text-violet-900">{campaign.name || "-"}</p>
                    </div>
                    <div>
                      <p className="text-violet-600">Type</p>
                      <p className="font-medium text-violet-900 capitalize">{campaign.type || "-"}</p>
                    </div>
                    <div>
                      <p className="text-violet-600">Location</p>
                      <p className="font-medium text-violet-900">{selectedLocation?.name || "All Locations"}</p>
                    </div>
                    <div>
                      <p className="text-violet-600">Audience</p>
                      <p className="font-medium text-violet-900">
                        {campaign.targetAudienceIds.length === 0
                          ? "All Subscribers"
                          : `${campaign.targetAudienceIds.length} segment${campaign.targetAudienceIds.length === 1 ? "" : "s"} selected`}
                      </p>
                    </div>
                    <div>
                      <p className="text-violet-600">Recipients</p>
                      <p className="font-medium text-violet-900">{audienceEstimate}</p>
                    </div>
                    <div>
                      <p className="text-violet-600">Delivery</p>
                      <p className="font-medium text-violet-900">
                        {campaign.scheduleType === "now" ? "Send immediately" : 
                          campaign.scheduledDate && campaign.scheduledTime 
                            ? `${campaign.scheduledDate} at ${campaign.scheduledTime}`
                            : "-"
                        }
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Navigation */}
        <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <Button
            variant="outline"
            onClick={() => step > 1 ? setStep(step - 1) : router.push("/studio/marketing?tab=campaigns")}
          >
            <ArrowLeft className="h-4 w-4 mr-2" />
            {step === 1 ? "Cancel" : "Back"}
          </Button>

          <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row sm:items-center">
            {step === 4 && (
              <Button variant="outline" className="w-full sm:w-auto">
                <Eye className="h-4 w-4 mr-2" />
                Preview
              </Button>
            )}
            
            {step < 4 ? (
              <Button
                onClick={() => setStep(step + 1)}
                disabled={!canProceed()}
                className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto"
              >
                Continue
              </Button>
            ) : (
              <Button
                onClick={handleSubmit}
                disabled={!canProceed() || saving}
                className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto"
              >
                {saving ? "Sending..." : campaign.scheduleType === "now" ? "Send Campaign" : "Schedule Campaign"}
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
