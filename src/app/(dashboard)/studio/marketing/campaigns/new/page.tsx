"use client"

import { useEffect, useMemo, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import Link from "next/link"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { MarketingMessageComposer } from "@/components/studio/marketing-message-composer"
import { useSpecialOfferLinks } from "@/components/studio/use-special-offer-links"
import { usePersonalReferralLinkAvailable } from "@/components/studio/use-personal-referral-link"
import {
  AbTestVersionB,
  emailVersionHtml,
  emailVersionIsComplete,
  type EmailVersionForm,
} from "@/components/studio/ab-test-version-b"
import {
  CampaignExclusionPicker,
  type CampaignExclusionOption,
} from "@/components/studio/campaign-exclusion-picker"
import {
  buildPlainTextFromMarketingEmailBuilder,
  buildMarketingEmailHtml,
  parseMarketingEmailBuilderDocument,
  type MarketingPreviewBranding,
} from "@/lib/marketing-message-preview"
import {
  CAMPAIGN_COMPOSER_PRESETS,
  CAMPAIGN_COMPOSER_URL_VARIABLES,
  CAMPAIGN_COMPOSER_VARIABLES,
} from "@/lib/marketing/campaign-template"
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
  MapPin,
  Loader2,
  Tag
} from "lucide-react"
import { friendlyErrorMessage } from "@/lib/plain-words"

interface Template {
  id: string
  name: string
  type: "EMAIL" | "SMS"
  subject?: string | null
  body: string
  htmlBody?: string | null
}

interface Location {
  id: string
  name: string
  clientCount?: number
}

interface SegmentOption {
  id: string
  name: string
  description?: string | null
  clientCount: number
}

interface PromotionOption {
  id: string
  name: string
  code: string
  active: boolean
  discountType: "PERCENT_OFF" | "AMOUNT_OFF"
  percentOff?: number | null
  amountOffMinor?: number | null
  currency?: string | null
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

export default function NewCampaignPage() {
  const offerLinks = useSpecialOfferLinks()
  const personalReferralLink = usePersonalReferralLinkAvailable()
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
  const [templates, setTemplates] = useState<Template[]>([])
  const [promotions, setPromotions] = useState<PromotionOption[]>([])
  const [previousCampaigns, setPreviousCampaigns] = useState<CampaignExclusionOption[]>([])
  const [allClientCount, setAllClientCount] = useState(0)
  const [studioBranding, setStudioBranding] = useState<MarketingPreviewBranding | null>(null)
  const [testRecipient, setTestRecipient] = useState("")
  const [testSending, setTestSending] = useState<"EMAIL" | "SMS" | null>(null)
  const [testSendStatus, setTestSendStatus] = useState<string | null>(null)
  // A/B test (email only): version B is sent to half the recipients.
  const [abTestEnabled, setAbTestEnabled] = useState(false)
  const [versionB, setVersionB] = useState<EmailVersionForm | null>(null)
  
  const [campaign, setCampaign] = useState({
    name: "",
    type: "" as "" | "email" | "sms" | "both",
    targetAudienceIds: preselectedSegment ? [preselectedSegment] : ([] as string[]),
    excludedCampaignIds: [] as string[],
    targetLocation: "all",
    promotionId: "",
    emailSubject: "",
    emailPreheader: "",
    emailBody: "",
    emailHtmlBody: "",
    emailMode: "builder" as "builder" | "plain" | "html",
    smsBody: "",
    scheduleType: "now" as "now" | "scheduled",
    scheduledDate: "",
    scheduledTime: ""
  })
  const abTestOn = abTestEnabled && (campaign.type === "email" || campaign.type === "both")

  useEffect(() => {
    async function fetchDependencies() {
      try {
        const [locationsRes, segmentsRes, clientsRes, settingsRes, templatesRes, promotionsRes, campaignsRes] = await Promise.all([
          fetch("/api/studio/locations"),
          // Group counts and the client count are always read fresh (never from the dashboard cache).
          fetch("/api/studio/segments", { cache: "no-store" }),
          fetch("/api/studio/clients/counts", { cache: "no-store" }),
          fetch("/api/studio/settings"),
          fetch("/api/studio/message-templates"),
          fetch("/api/studio/promotions", { cache: "no-store" }),
          fetch("/api/studio/campaigns"),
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
          const counts = (await clientsRes.json()) as { active?: number }
          setAllClientCount(counts.active ?? 0)
        }

        if (segmentsRes.ok) {
          const data = await segmentsRes.json()
          setSegments(data.segments || [])
        }

        if (settingsRes.ok) {
          const data = (await settingsRes.json()) as StudioSettingsResponse
          setStudioBranding({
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
        }

        if (templatesRes.ok) {
          const data = await templatesRes.json()
          setTemplates(data.templates || [])
        }
        if (promotionsRes.ok) {
          const data = await promotionsRes.json()
          setPromotions((data.promotions || []).filter((promotion: PromotionOption) => promotion.active))
        }
        if (campaignsRes.ok) {
          const data = await campaignsRes.json()
          setPreviousCampaigns(data.campaigns || [])
        }
      } catch (error) {
        console.error("Failed to fetch campaign dependencies:", error)
      }
    }
    fetchDependencies()
  }, [])

  useEffect(() => {
    if (!preselectedTemplate || templates.length === 0) return
    const template = templates.find((item) => item.id === preselectedTemplate)
    if (!template) return
    if (template.type === "EMAIL") {
      setCampaign((current) => ({
        ...current,
        type: current.type || "email",
        name: current.name || template.name,
        emailSubject: template.subject || "",
        emailBody: template.body,
        emailHtmlBody: template.htmlBody || "",
        emailMode: template.htmlBody ? (parseMarketingEmailBuilderDocument(template.htmlBody) ? "builder" : "html") : "plain",
      }))
      setSelectedEmailTemplate(template.id)
    } else {
      setCampaign((current) => ({
        ...current,
        type: current.type || "sms",
        name: current.name || template.name,
        smsBody: template.body,
      }))
      setSelectedSmsTemplate(template.id)
    }
  }, [preselectedTemplate, templates])

  const applyEmailTemplate = (templateId: string) => {
    const template = templates.find(t => t.id === templateId && t.type === "EMAIL")
    if (template) {
      setCampaign({
        ...campaign,
        emailSubject: template.subject || "",
        emailBody: template.body,
        emailHtmlBody: template.htmlBody || "",
        emailMode: template.htmlBody ? (parseMarketingEmailBuilderDocument(template.htmlBody) ? "builder" : "html") : "plain",
      })
      setSelectedEmailTemplate(templateId)
    }
  }

  const applySmsTemplate = (templateId: string) => {
    const template = templates.find(t => t.id === templateId && t.type === "SMS")
    if (template) {
      setCampaign({
        ...campaign,
        smsBody: template.body
      })
      setSelectedSmsTemplate(templateId)
    }
  }

  const handleSubmit = async () => {
    if (campaign.scheduleType === "now") {
      const channelLabel =
        campaign.type === "both" ? "the email and SMS campaigns" : `the ${campaign.type} campaign`
      const confirmed = window.confirm(
        `Send ${channelLabel} to up to approximately ${audienceEstimate} active client${audienceEstimate === 1 ? "" : "s"}? Only clients who are still opted in with a valid contact address will be queued.`
      )
      if (!confirmed) return
    }

    setSaving(true)
    const createdCampaigns: Array<{ id: string; channel: "EMAIL" | "SMS" }> = []
    try {
      const scheduledAt =
        campaign.scheduleType === "scheduled" && campaign.scheduledDate && campaign.scheduledTime
          ? new Date(`${campaign.scheduledDate}T${campaign.scheduledTime}:00`).toISOString()
          : null

      const createCampaign = async (channel: "EMAIL" | "SMS", payload: { subject?: string; body: string; templateId?: string | null }) => {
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
            htmlBody:
              channel === "EMAIL"
                ? campaign.emailMode === "html"
                  ? campaign.emailHtmlBody
                  : campaign.emailMode === "builder" && campaign.emailHtmlBody
                    ? campaign.emailHtmlBody
                    : buildMarketingEmailHtml({
                      subject: campaign.emailSubject,
                      preheader: campaign.emailPreheader,
                      body: campaign.emailBody,
                      branding: studioBranding,
                      renderMode: "template",
                    })
                : null,
            targetAll: campaign.targetAudienceIds.length === 0,
            segmentIds: campaign.targetAudienceIds,
            excludedCampaignIds: campaign.excludedCampaignIds.filter((excludedCampaignId) => (
              previousCampaigns.some((previousCampaign) => (
                previousCampaign.id === excludedCampaignId && previousCampaign.channel === channel
              ))
            )),
            locationId: campaign.targetLocation === "all" ? null : campaign.targetLocation,
            templateId: payload.templateId || null,
            promotionId: campaign.promotionId || null,
            scheduledAt,
            ...(channel === "EMAIL"
              ? {
                  abTestEnabled: abTestOn,
                  variantBSubject: abTestOn ? versionB?.subject.trim() || null : null,
                  variantBBody: abTestOn ? versionB?.body || null : null,
                  variantBHtmlBody: abTestOn && versionB ? emailVersionHtml(versionB, studioBranding, "template") : null,
                }
              : {}),
          }),
        })

        const data = await res.json().catch(() => null)
        if (!res.ok) {
          throw new Error(data?.error || "Failed to create campaign")
        }

        const createdCampaign = data.campaign as { id: string; channel: "EMAIL" | "SMS" }
        createdCampaigns.push(createdCampaign)
        return createdCampaign
      }

      const launchCampaign = async (campaignId: string) => {
        const res = await fetch(`/api/studio/campaigns/${campaignId}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
        })
        const data = await res.json().catch(() => null)
        if (!res.ok) {
          throw new Error(data?.error || "Failed to queue campaign delivery")
        }
        return data
      }

      if (campaign.type === "both") {
        const emailCampaign = await createCampaign("EMAIL", { subject: campaign.emailSubject, body: campaign.emailBody, templateId: selectedEmailTemplate })
        const smsCampaign = await createCampaign("SMS", { body: campaign.smsBody, templateId: selectedSmsTemplate })
        await Promise.all([launchCampaign(emailCampaign.id), launchCampaign(smsCampaign.id)])
        router.push("/studio/marketing?tab=campaigns")
        return
      }

      const created = await createCampaign(
        campaign.type === "sms" ? "SMS" : "EMAIL",
        campaign.type === "sms"
          ? { body: campaign.smsBody, templateId: selectedSmsTemplate }
          : { subject: campaign.emailSubject, body: campaign.emailBody, templateId: selectedEmailTemplate }
      )

      await launchCampaign(created.id)

      router.push(`/studio/marketing/campaigns/${created.id}`)
    } catch (error) {
      console.error("Failed to create campaign:", error)
      const savedMessage =
        createdCampaigns.length > 0
          ? " The campaign was saved, but delivery did not fully queue. Open Campaigns to check its status before trying again."
          : ""
      alert(`${friendlyErrorMessage(error, "Failed to create campaign")}${savedMessage}`)
    } finally {
      setSaving(false)
    }
  }

  const handleTestSend = async (channel: "EMAIL" | "SMS", version: "A" | "B" = "A") => {
    const recipient = testRecipient.trim()
    if (!recipient) {
      setTestSendStatus(channel === "EMAIL" ? "Enter an email address for the test send." : "Enter a phone number for the test send.")
      return
    }

    const payload =
      channel === "EMAIL" && version === "B" && versionB
        ? {
            channel,
            to: recipient,
            subject: versionB.subject,
            body: versionB.body,
            htmlBody: emailVersionHtml(versionB, studioBranding),
            promotionId: campaign.promotionId || null,
          }
        : channel === "EMAIL"
        ? {
            channel,
            to: recipient,
            subject: campaign.emailSubject,
            body: campaign.emailBody,
            htmlBody:
              campaign.emailMode === "html"
                ? campaign.emailHtmlBody
                : campaign.emailHtmlBody || buildMarketingEmailHtml({
                    subject: campaign.emailSubject,
                    preheader: campaign.emailPreheader,
                    body: campaign.emailBody,
                    branding: studioBranding,
                  }),
            promotionId: campaign.promotionId || null,
          }
        : {
            channel,
            to: recipient,
            body: campaign.smsBody,
            promotionId: campaign.promotionId || null,
          }

    setTestSending(channel)
    setTestSendStatus(null)
    try {
      const res = await fetch("/api/studio/campaigns/test-send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        throw new Error(data?.error || "Failed to send test")
      }
      setTestSendStatus(`${channel === "EMAIL" ? (version === "B" ? "Version B email" : "Email") : "SMS"} test sent to ${recipient}.`)
    } catch (error) {
      setTestSendStatus(friendlyErrorMessage(error, "Failed to send test"))
    } finally {
      setTestSending(null)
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
          if (abTestOn && !emailVersionIsComplete(versionB)) return false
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

  const emailTemplates = templates.filter(t => t.type === "EMAIL")
  const smsTemplates = templates.filter(t => t.type === "SMS")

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

  const exclusionOptions = useMemo(() => {
    const channels = campaign.type === "both"
      ? ["EMAIL", "SMS"]
      : campaign.type === "email"
        ? ["EMAIL"]
        : campaign.type === "sms"
          ? ["SMS"]
          : []

    return previousCampaigns.filter((previousCampaign) => (
      channels.includes(previousCampaign.channel) &&
      previousCampaign.status !== "DRAFT" &&
      previousCampaign.totalRecipients > 0
    ))
  }, [campaign.type, previousCampaigns])

  const audienceEstimate =
    campaign.targetAudienceIds.length === 0
      ? baseRecipientCount
      : audienceOptions
          .filter((audience) => campaign.targetAudienceIds.includes(audience.value))
          .reduce((total, audience) => total + audience.count, 0)

  const campaignComposerVariables =
    campaign.targetLocation === "all"
      ? CAMPAIGN_COMPOSER_VARIABLES.filter(
          (variable) => variable !== "{locationName}" && variable !== "{locationAddress}"
        )
      : CAMPAIGN_COMPOSER_VARIABLES
  const visibleCampaignComposerVariables = campaign.promotionId
    ? campaignComposerVariables
    : campaignComposerVariables.filter(
        (variable) => variable !== "{promoCode}" && variable !== "{promoBookingLink}"
      )
  const campaignComposerUrlVariables = campaign.promotionId
    ? CAMPAIGN_COMPOSER_URL_VARIABLES
    : CAMPAIGN_COMPOSER_URL_VARIABLES.filter((variable) => variable !== "{promoBookingLink}")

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

      <div className={step === 3 ? "mx-auto max-w-[1600px]" : "mx-auto max-w-3xl"}>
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
                        onClick={() => setCampaign({
                          ...campaign,
                          type: type.value as typeof campaign.type,
                          excludedCampaignIds: [],
                        })}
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

              <CampaignExclusionPicker
                options={exclusionOptions}
                selectedIds={campaign.excludedCampaignIds}
                onChange={(excludedCampaignIds) => setCampaign({ ...campaign, excludedCampaignIds })}
                className="mt-6"
              />
            </CardContent>
          </Card>
        )}

        {/* Step 3: Content */}
        {step === 3 && (
          <div className="space-y-6">
            <Card className="border-0 shadow-sm">
              <CardContent className="p-5 sm:p-6">
                <div className="mb-3 flex items-center gap-2"><Tag className="h-5 w-5 text-violet-600" /><h2 className="font-semibold text-gray-900">Campaign promotion</h2></div>
                <p className="mb-3 text-sm text-gray-500">Optional. Selecting a code enables <code>{"{promoCode}"}</code> and <code>{"{promoBookingLink}"}</code> in email and SMS.</p>
                <select className="h-10 w-full rounded-md border border-gray-200 bg-white px-3 text-sm md:max-w-lg" value={campaign.promotionId} onChange={(event) => setCampaign({ ...campaign, promotionId: event.target.value })}>
                  <option value="">No discount code</option>
                  {promotions.map((promotion) => <option key={promotion.id} value={promotion.id}>{promotion.code} — {promotion.name}</option>)}
                </select>
              </CardContent>
            </Card>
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

                  <MarketingMessageComposer
                    channel="EMAIL"
                    availableVariables={visibleCampaignComposerVariables}
                    offerLinks={offerLinks}
                    personalReferralLink={personalReferralLink}
                    availableUrlVariables={campaignComposerUrlVariables}
                    availablePresets={CAMPAIGN_COMPOSER_PRESETS}
                    subject={campaign.emailSubject}
                    preheader={campaign.emailPreheader}
                    body={campaign.emailBody}
                    htmlBody={campaign.emailHtmlBody}
                    emailMode={campaign.emailMode}
                    branding={studioBranding}
                    onSubjectChange={(value) => {
                      setCampaign((current) => ({ ...current, emailSubject: value }))
                      setSelectedEmailTemplate(null)
                    }}
                    onPreheaderChange={(value) => setCampaign((current) => ({ ...current, emailPreheader: value }))}
                    onBodyChange={(value) => {
                      setCampaign((current) => ({ ...current, emailBody: value }))
                      setSelectedEmailTemplate(null)
                    }}
                    onHtmlBodyChange={(value) => {
                      const builderDocument = parseMarketingEmailBuilderDocument(value)
                      setCampaign((current) => ({
                        ...current,
                        emailBody: builderDocument
                          ? buildPlainTextFromMarketingEmailBuilder(builderDocument)
                          : current.emailBody,
                        emailHtmlBody: value,
                      }))
                      setSelectedEmailTemplate(null)
                    }}
                    onEmailModeChange={(value) => setCampaign((current) => ({ ...current, emailMode: value }))}
                  />
                  <AbTestVersionB
                    idPrefix="campaign"
                    enabled={abTestEnabled}
                    version={versionB}
                    onEnabledChange={(enabled) => {
                      setAbTestEnabled(enabled)
                      // Version B starts as a copy of version A, ready to change.
                      if (enabled && !versionB) {
                        setVersionB({
                          subject: campaign.emailSubject,
                          preheader: campaign.emailPreheader,
                          body: campaign.emailBody,
                          htmlBody: campaign.emailHtmlBody,
                          emailMode: campaign.emailMode,
                        })
                      }
                    }}
                    onChange={setVersionB}
                    branding={studioBranding}
                    availableVariables={visibleCampaignComposerVariables}
                    availableUrlVariables={campaignComposerUrlVariables}
                    availablePresets={CAMPAIGN_COMPOSER_PRESETS}
                    offerLinks={offerLinks}
                    personalReferralLink={personalReferralLink}
                  />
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

                  <MarketingMessageComposer
                    channel="SMS"
                    availableVariables={visibleCampaignComposerVariables}
                    offerLinks={offerLinks}
                    personalReferralLink={personalReferralLink}
                    body={campaign.smsBody}
                    onBodyChange={(value) => {
                      setCampaign((current) => ({ ...current, smsBody: value }))
                      setSelectedSmsTemplate(null)
                    }}
                  />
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

                <div className="rounded-xl border border-gray-200 bg-white p-4">
                  <div className="mb-3 flex flex-col gap-1">
                    <h3 className="font-medium text-gray-900">Test Send</h3>
                    <p className="text-sm text-gray-500">Send this draft to one inbox or phone before scheduling it.</p>
                  </div>
                  <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto]">
                    <Input
                      value={testRecipient}
                      onChange={(event) => setTestRecipient(event.target.value)}
                      placeholder={campaign.type === "sms" ? "+15551234567" : "owner@example.com"}
                    />
                    <div className="flex flex-col gap-2 sm:flex-row">
                      {(campaign.type === "email" || campaign.type === "both") && (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => handleTestSend("EMAIL")}
                          disabled={testSending !== null || !campaign.emailSubject || !campaign.emailBody}
                        >
                          {testSending === "EMAIL" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Mail className="mr-2 h-4 w-4" />}
                          {abTestOn ? "Version A test" : "Email test"}
                        </Button>
                      )}
                      {abTestOn ? (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => handleTestSend("EMAIL", "B")}
                          disabled={testSending !== null || !emailVersionIsComplete(versionB)}
                        >
                          <Mail className="mr-2 h-4 w-4" />
                          Version B test
                        </Button>
                      ) : null}
                      {(campaign.type === "sms" || campaign.type === "both") && (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => handleTestSend("SMS")}
                          disabled={testSending !== null || !campaign.smsBody}
                        >
                          {testSending === "SMS" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <MessageSquare className="mr-2 h-4 w-4" />}
                          SMS test
                        </Button>
                      )}
                    </div>
                  </div>
                  {testSendStatus ? <p className="mt-3 text-sm text-gray-600">{testSendStatus}</p> : null}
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
                {saving
                  ? campaign.scheduleType === "now"
                    ? "Queuing..."
                    : "Scheduling..."
                  : campaign.scheduleType === "now"
                    ? "Send Campaign"
                    : "Schedule Campaign"}
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
