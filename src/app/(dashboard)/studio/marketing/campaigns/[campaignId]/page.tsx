"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useParams } from "next/navigation"
import {
  ArrowLeft,
  Calendar,
  Clock,
  Eye,
  Loader2,
  Mail,
  MessageSquare,
  MousePointer,
  Pencil,
  RefreshCw,
  Save,
  Send,
  Users,
  X,
} from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { EmailLinkClicksCard } from "@/components/studio/email-performance"
import type { EmailLinkClickSummaryRow } from "@/lib/marketing/email-link-clicks-logic"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { SegmentTargetPicker, type SegmentTargetOption } from "@/components/studio/segment-target-picker"
import {
  CampaignExclusionPicker,
  type CampaignExclusionOption,
} from "@/components/studio/campaign-exclusion-picker"
import { MarketingMessageComposer } from "@/components/studio/marketing-message-composer"
import { EmailSalesCard } from "@/components/studio/email-sales-card"
import { EmailRecipientsCard } from "@/components/studio/email-recipients-card"
import {
  AbTestVersionB,
  emailVersionFromSaved,
  emailVersionHtml,
  emailVersionIsComplete,
  type EmailVersionForm,
} from "@/components/studio/ab-test-version-b"
import { useSpecialOfferLinks } from "@/components/studio/use-special-offer-links"
import { usePersonalReferralLinkAvailable } from "@/components/studio/use-personal-referral-link"
import {
  buildMarketingEmailHtml,
  parseMarketingEmailBuilderDocument,
  marketingPreviewOverridesForBranding,
  parseMarketingEmailGeneratedMetadata,
  renderMarketingPreviewVariables,
  type MarketingPreviewBranding,
} from "@/lib/marketing-message-preview"
import {
  CAMPAIGN_COMPOSER_PRESETS,
  CAMPAIGN_COMPOSER_URL_VARIABLES,
  CAMPAIGN_COMPOSER_VARIABLES,
} from "@/lib/marketing/campaign-template"
import {
  readCachedCampaignAudiencePreview,
  removeCachedCampaignAudiencePreview,
  writeCachedCampaignAudiencePreview,
} from "@/lib/marketing/campaign-audience-cache"
import { friendlyErrorMessage } from "@/lib/plain-words"
import { formatLocalDateTime } from "@/lib/date-locale"

type CampaignDetail = {
  id: string
  studioId: string
  name: string
  channel: "EMAIL" | "SMS"
  status: "DRAFT" | "SCHEDULED" | "SENDING" | "SENT" | "PAUSED" | "CANCELLED"
  totalRecipients: number
  sentCount: number
  deliveredCount: number
  openedCount: number
  clickedCount: number
  failedCount: number
  skippedCount: number
  conversion?: { recipients: number; booked: number; windowDays: number } | null
  linkClicks?: EmailLinkClickSummaryRow[]
  subject: string | null
  body: string
  htmlBody: string | null
  abTestEnabled?: boolean
  variantBSubject?: string | null
  variantBBody?: string | null
  variantBHtmlBody?: string | null
  scheduledAt: string | null
  sentAt: string | null
  updatedAt: string
  targetAll?: boolean
  location?: { id: string; name: string } | null
  segments?: Array<{ id: string; name: string }>
  promotion?: { id: string; name: string; code: string; active: boolean } | null
  excludedCampaigns?: CampaignExclusionOption[]
}

type LocationOption = {
  id: string
  name: string
  clientCount?: number
}

type PromotionOption = { id: string; name: string; code: string; active: boolean }

type CampaignFormState = {
  name: string
  locationId: string
  promotionId: string
  segmentIds: string[]
  excludedCampaignIds: string[]
  scheduleType: "now" | "scheduled"
  scheduledAt: string
  subject: string
  // The grey line shown next to the subject in the inbox. Saved inside the email design.
  preheader: string
  body: string
  htmlBody: string
  emailMode: "builder" | "plain" | "html"
  // A/B test (email only): version B goes to half the recipients.
  abEnabled: boolean
  versionB: EmailVersionForm | null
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

type CancelFeedback = {
  stopped: number
  inFlight: number
}

type CampaignAudiencePreview = {
  campaignId: string
  eligibleRecipients: number
  excludedRecipients: number
  matchedRecipients: number
  checkedAt: string
  campaignUpdatedAt: string
}

const CAMPAIGN_STATUS_LABELS: Record<CampaignDetail["status"], string> = {
  DRAFT: "Draft",
  SCHEDULED: "Scheduled",
  SENDING: "Sending",
  SENT: "Sent",
  PAUSED: "Paused",
  CANCELLED: "Stopped",
}

function campaignTimingLabel(campaign: CampaignDetail) {
  if (campaign.status === "SCHEDULED") {
    return campaign.scheduledAt
      ? `Scheduled for ${formatLocalDateTime(new Date(campaign.scheduledAt))}`
      : "Scheduled"
  }
  if (campaign.status === "SENDING") return "Sending to recipients now"
  if (campaign.status === "SENT") {
    return campaign.sentAt
      ? `Completed ${formatLocalDateTime(new Date(campaign.sentAt))}`
      : "Delivery complete"
  }
  if (campaign.status === "CANCELLED") return "Remaining sends stopped"
  if (campaign.status === "PAUSED") return "Campaign paused"
  return "Draft campaign"
}

function toDateTimeLocalValue(value: string | null) {
  if (!value) return ""

  const date = new Date(value)
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")
  const hours = String(date.getHours()).padStart(2, "0")
  const minutes = String(date.getMinutes()).padStart(2, "0")

  return `${year}-${month}-${day}T${hours}:${minutes}`
}

function buildFormState(campaign: CampaignDetail): CampaignFormState {
  return {
    name: campaign.name,
    locationId: campaign.location?.id ?? "all",
    promotionId: campaign.promotion?.id ?? "",
    segmentIds: campaign.segments?.map((segment) => segment.id) ?? [],
    excludedCampaignIds: campaign.excludedCampaigns?.map((excludedCampaign) => excludedCampaign.id) ?? [],
    scheduleType: campaign.scheduledAt ? "scheduled" : "now",
    scheduledAt: toDateTimeLocalValue(campaign.scheduledAt),
    subject: campaign.subject ?? "",
    preheader: parseMarketingEmailGeneratedMetadata(campaign.htmlBody)?.preheader || "",
    body: campaign.body,
    htmlBody: campaign.htmlBody ?? "",
    emailMode: campaign.htmlBody ? (parseMarketingEmailBuilderDocument(campaign.htmlBody) ? "builder" : "html") : "plain",
    abEnabled: Boolean(campaign.abTestEnabled),
    versionB: campaign.abTestEnabled
      ? emailVersionFromSaved({ subject: campaign.variantBSubject, body: campaign.variantBBody, htmlBody: campaign.variantBHtmlBody })
      : null,
  }
}

function readCampaignAudienceCache(campaign: CampaignDetail) {
  if (campaign.status !== "DRAFT") return null

  return readCachedCampaignAudiencePreview({
    studioId: campaign.studioId,
    campaignId: campaign.id,
    campaignUpdatedAt: campaign.updatedAt,
  })
}

export default function CampaignDetailPage() {
  const offerLinks = useSpecialOfferLinks()
  const personalReferralLink = usePersonalReferralLinkAvailable()
  // Read the id straight from the address: waiting on the params promise made the server stream the
  // loading placeholder first, and React then holds the real page back ~300 ms so it doesn't flash.
  const { campaignId } = useParams<{ campaignId: string }>()
  const [campaign, setCampaign] = useState<CampaignDetail | null>(null)
  const [locations, setLocations] = useState<LocationOption[]>([])
  const [segments, setSegments] = useState<SegmentTargetOption[]>([])
  const [promotions, setPromotions] = useState<PromotionOption[]>([])
  const [campaignOptions, setCampaignOptions] = useState<CampaignExclusionOption[]>([])
  const [form, setForm] = useState<CampaignFormState | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [studioBranding, setStudioBranding] = useState<MarketingPreviewBranding | null>(null)
  const [testRecipient, setTestRecipient] = useState("")
  const [testSending, setTestSending] = useState(false)
  const [testSendStatus, setTestSendStatus] = useState<string | null>(null)
  const [launching, setLaunching] = useState(false)
  const [launchUncertain, setLaunchUncertain] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [cancelFeedback, setCancelFeedback] = useState<CancelFeedback | null>(null)
  const [audiencePreview, setAudiencePreview] = useState<CampaignAudiencePreview | null>(null)
  const [audiencePreviewing, setAudiencePreviewing] = useState(false)
  const [audiencePreviewError, setAudiencePreviewError] = useState<string | null>(null)
  const audiencePreviewRequestRef = useRef(0)

  const canEdit = campaign?.status === "DRAFT"
  const canStopRemaining = campaign?.status === "SCHEDULED" || campaign?.status === "SENDING"
  // Promo variables only resolve when a discount code is attached, and location
  // variables only when one location is targeted. Offering them otherwise lets a
  // campaign be built that fails for every recipient at send time.
  const activePromotionId = (editing ? form?.promotionId : campaign?.promotion?.id) || ""
  const campaignComposerVariables = CAMPAIGN_COMPOSER_VARIABLES.filter((variable) => {
    if (form?.locationId === "all" && (variable === "{locationName}" || variable === "{locationAddress}")) return false
    if (!activePromotionId && (variable === "{promoCode}" || variable === "{promoBookingLink}")) return false
    return true
  })
  const campaignComposerUrlVariables = CAMPAIGN_COMPOSER_URL_VARIABLES.filter(
    (variable) => activePromotionId || variable !== "{promoBookingLink}"
  )

  const refreshAudience = useCallback(async (draft: CampaignDetail) => {
    if (draft.status !== "DRAFT") return

    const requestId = audiencePreviewRequestRef.current + 1
    audiencePreviewRequestRef.current = requestId
    setAudiencePreviewing(true)
    setAudiencePreviewError(null)

    try {
      const response = await fetch(`/api/studio/campaigns/${campaignId}/audience-preview`, {
        method: "GET",
        cache: "no-store",
        headers: { Accept: "application/json" },
      })
      const payload = await response.json().catch(() => null)

      if (!response.ok) {
        throw new Error(payload?.error || "Failed to check the campaign audience")
      }

      const preview = payload?.preview as Partial<CampaignAudiencePreview> | undefined
      if (
        !preview ||
        preview.campaignId !== draft.id ||
        typeof preview.eligibleRecipients !== "number" ||
        typeof preview.excludedRecipients !== "number" ||
        typeof preview.matchedRecipients !== "number" ||
        typeof preview.checkedAt !== "string" ||
        typeof preview.campaignUpdatedAt !== "string"
      ) {
        throw new Error("The audience preview response was incomplete")
      }

      if (requestId !== audiencePreviewRequestRef.current) return

      if (preview.campaignUpdatedAt !== draft.updatedAt) {
        setAudiencePreviewError("This draft changed while its audience was being checked. Refresh the page and try again.")
        return
      }

      const verifiedPreview = preview as CampaignAudiencePreview
      writeCachedCampaignAudiencePreview(draft.studioId, verifiedPreview)
      setAudiencePreview(verifiedPreview)
    } catch (previewError) {
      if (requestId !== audiencePreviewRequestRef.current) return

      setAudiencePreviewError(
        previewError instanceof Error ? previewError.message : "Failed to check the campaign audience"
      )
    } finally {
      if (requestId === audiencePreviewRequestRef.current) {
        setAudiencePreviewing(false)
      }
    }
  }, [campaignId])

  useEffect(() => {
    let cancelled = false
    // Every request starts at once, but only the campaign itself holds the page back: the pickers
    // (locations, groups, other campaigns, codes) and the branding for the preview fill in as they
    // arrive. The campaign and its group counts always come fresh, never from the dashboard cache.
    const loadInto = <T,>(url: string, init: RequestInit | undefined, apply: (data: T) => void) => {
      fetch(url, init)
        .then(async (res) => {
          if (!res.ok) return
          const data = (await res.json()) as T
          if (!cancelled) apply(data)
        })
        .catch((err) => console.error(`Failed to load ${url}`, err))
    }

    loadInto<unknown>("/api/studio/locations", undefined, (locationData) => {
      setLocations([{ id: "all", name: "All locations" }, ...(Array.isArray(locationData) ? locationData : [])])
    })
    loadInto<{ segments?: SegmentTargetOption[] }>("/api/studio/segments", { cache: "no-store" }, (segmentData) => {
      setSegments(segmentData.segments || [])
    })
    loadInto<{ campaigns?: CampaignExclusionOption[] }>("/api/studio/campaigns", undefined, (campaignsData) => {
      setCampaignOptions(campaignsData.campaigns || [])
    })
    loadInto<{ promotions?: PromotionOption[] }>("/api/studio/promotions", { cache: "no-store" }, (promotionsData) => {
      setPromotions((promotionsData.promotions || []).filter((promotion: PromotionOption) => promotion.active))
    })
    loadInto<StudioSettingsResponse>("/api/studio/settings", undefined, (settings) => {
      setStudioBranding({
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

    async function loadCampaign() {
      setLoading(true)
      try {
        const campaignRes = await fetch(`/api/studio/campaigns/${campaignId}`, { cache: "no-store" })
        const campaignData = await campaignRes.json().catch(() => null)
        if (cancelled) return
        if (!campaignRes.ok) {
          setError(campaignData?.error || "Campaign not found")
          return
        }

        const loadedCampaign = campaignData.campaign as CampaignDetail
        const cachedPreview = readCampaignAudienceCache(loadedCampaign)

        if (loadedCampaign.status !== "DRAFT") {
          removeCachedCampaignAudiencePreview(loadedCampaign.studioId, loadedCampaign.id)
        }

        setCampaign(loadedCampaign)
        setForm(buildFormState(loadedCampaign))
        setAudiencePreview(cachedPreview)
        setAudiencePreviewError(null)
      } catch (err) {
        console.error("Failed to load campaign", err)
        if (!cancelled) setError("Campaign not found")
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    loadCampaign()
    return () => {
      cancelled = true
    }
  }, [campaignId])

  useEffect(() => {
    if (!campaign || campaign.status !== "DRAFT" || editing) return

    void refreshAudience(campaign)
  }, [campaign, editing, refreshAudience])

  const stats = useMemo(() => {
    if (!campaign) return { openRate: 0, clickRate: 0 }
    const divisor = Math.max(campaign.deliveredCount, 1)
    return {
      openRate: Math.round((campaign.openedCount / divisor) * 100),
      clickRate: Math.round((campaign.clickedCount / divisor) * 100),
    }
  }, [campaign])

  const selectedSegments = useMemo(() => {
    if (!form) return []
    return segments.filter((segment) => form.segmentIds.includes(segment.id))
  }, [form, segments])

  const exclusionOptions = useMemo(() => {
    if (!campaign) return []
    return campaignOptions.filter((option) => (
      option.id !== campaign.id &&
      option.channel === campaign.channel &&
      option.status !== "DRAFT" &&
      option.totalRecipients > 0
    ))
  }, [campaign, campaignOptions])

  const selectedExclusions = useMemo(() => {
    if (!form) return []
    return exclusionOptions.filter((option) => form.excludedCampaignIds.includes(option.id))
  }, [exclusionOptions, form])

  const audienceSummary = selectedSegments.length
    ? selectedSegments.map((segment) => segment.name).join(", ")
    : "All subscribers"

  const handleSave = async () => {
    if (!campaign || !form) return
    if (!form.name.trim() || !form.body.trim() || (campaign.channel === "EMAIL" && !form.subject.trim())) {
      setError("Complete the campaign details before saving")
      return
    }
    if (campaign.channel === "EMAIL" && form.abEnabled && !emailVersionIsComplete(form.versionB)) {
      setError("Give version B a subject and a message, or switch the A/B test off")
      return
    }

    setSaving(true)
    setError(null)

    try {
      const res = await fetch(`/api/studio/campaigns/${campaignId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: form.name.trim(),
          channel: campaign.channel,
          subject: campaign.channel === "EMAIL" ? form.subject.trim() : null,
          body: form.body,
          htmlBody:
            campaign.channel === "EMAIL"
              ? form.emailMode === "html"
                ? form.htmlBody
                : form.emailMode === "builder" && form.htmlBody
                  ? form.htmlBody
                  : buildMarketingEmailHtml({
                    subject: form.subject,
                    preheader: form.preheader,
                    body: form.body,
                    branding: studioBranding,
                    renderMode: "template",
                  })
              : null,
          targetAll: form.segmentIds.length === 0,
          segmentIds: form.segmentIds,
          excludedCampaignIds: form.excludedCampaignIds,
          locationId: form.locationId === "all" ? null : form.locationId,
          promotionId: form.promotionId || null,
          scheduledAt:
            form.scheduleType === "scheduled" && form.scheduledAt
              ? new Date(form.scheduledAt).toISOString()
              : null,
          abTestEnabled: campaign.channel === "EMAIL" && form.abEnabled,
          variantBSubject: form.abEnabled ? form.versionB?.subject.trim() || null : null,
          variantBBody: form.abEnabled ? form.versionB?.body || null : null,
          variantBHtmlBody: form.abEnabled && form.versionB ? emailVersionHtml(form.versionB, studioBranding, "template") : null,
        }),
      })

      const data = await res.json().catch(() => null)
      if (!res.ok) {
        setError(data?.error || "Failed to save campaign")
        return
      }

      setCampaign(data.campaign)
      setForm(buildFormState(data.campaign))
      removeCachedCampaignAudiencePreview(campaign.studioId, campaign.id)
      setAudiencePreview(null)
      setAudiencePreviewError(null)
      setEditing(false)
    } catch (err) {
      console.error("Failed to save campaign", err)
      setError("Failed to save campaign")
    } finally {
      setSaving(false)
    }
  }

  const handleRefreshAudience = async () => {
    if (!campaign || campaign.status !== "DRAFT" || editing || launching || launchUncertain) return

    await refreshAudience(campaign)
  }

  const handleLaunch = async () => {
    if (!campaign || campaign.status !== "DRAFT" || launching || launchUncertain) return

    const actionLabel = campaign.scheduledAt
      ? `schedule this campaign for ${formatLocalDateTime(new Date(campaign.scheduledAt))}`
      : "send this campaign to the opted-in audience now"
    if (!window.confirm(`Are you sure you want to ${actionLabel}? Content and audience cannot be changed once delivery is queued.`)) {
      return
    }

    const recoverAfterFailedLaunch = async (allowDraftRecovery: boolean) => {
      removeCachedCampaignAudiencePreview(campaign.studioId, campaign.id)
      setAudiencePreview(null)
      setAudiencePreviewError(null)

      try {
        const latestResponse = await fetch(`/api/studio/campaigns/${campaignId}`, { cache: "no-store" })
        const latestPayload = await latestResponse.json().catch(() => null)
        if (latestResponse.ok && latestPayload?.campaign) {
          const latestCampaign = latestPayload.campaign as CampaignDetail
          if (allowDraftRecovery || latestCampaign.status !== "DRAFT") {
            setCampaign(latestCampaign)
            setForm(buildFormState(latestCampaign))
            setEditing(false)
          }
          return latestCampaign
        }
      } catch {
        // A response failure is handled below according to whether the launch
        // itself produced a definitive HTTP response.
      }

      if (allowDraftRecovery) {
        void refreshAudience(campaign)
      }
      return null
    }

    audiencePreviewRequestRef.current += 1
    setAudiencePreviewing(false)
    setLaunching(true)
    setLaunchUncertain(false)
    setError(null)
    let launchAccepted = false
    try {
      const response = await fetch(`/api/studio/campaigns/${campaignId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      })
      const payload = await response.json().catch(() => null)
      if (!response.ok) {
        const serverFailure = response.status >= 500
        const latestCampaign = await recoverAfterFailedLaunch(!serverFailure)

        if (serverFailure && latestCampaign?.status === "DRAFT") {
          setCampaign(latestCampaign)
          setForm(buildFormState(latestCampaign))
          setEditing(false)
        }

        if (serverFailure && !latestCampaign) {
          setLaunchUncertain(true)
          setError("The campaign launch status could not be confirmed. Reload this page before trying again.")
          return
        }

        setLaunchUncertain(false)
        setError(
          latestCampaign && latestCampaign.status !== "DRAFT"
            ? "Campaign delivery started. The latest campaign status is shown below."
            : payload?.error || "Failed to queue campaign delivery"
        )
        return
      }

      launchAccepted = true
      removeCachedCampaignAudiencePreview(campaign.studioId, campaign.id)
      setAudiencePreview(null)
      const refreshed = await fetch(`/api/studio/campaigns/${campaignId}`, { cache: "no-store" })
      const refreshedPayload = await refreshed.json().catch(() => null)
      if (refreshed.ok && refreshedPayload?.campaign) {
        setCampaign(refreshedPayload.campaign)
        setForm(buildFormState(refreshedPayload.campaign))
        setAudiencePreview(null)
        setAudiencePreviewError(null)
        setEditing(false)
        setLaunchUncertain(false)
      } else {
        setLaunchUncertain(true)
        setError("Campaign delivery started, but its latest status could not be refreshed. Reload this page before trying again.")
      }
    } catch (launchError) {
      console.error("Failed to queue campaign", launchError)
      const latestCampaign = await recoverAfterFailedLaunch(false)
      if (latestCampaign && latestCampaign.status !== "DRAFT") {
        setLaunchUncertain(false)
        setError("Campaign delivery started. The latest campaign status is shown below.")
      } else {
        setLaunchUncertain(true)
        setError(
          launchAccepted
            ? "Campaign delivery started, but its latest status could not be refreshed. Reload this page before trying again."
            : "The campaign launch status could not be confirmed. Reload this page before trying again."
        )
      }
    } finally {
      setLaunching(false)
    }
  }

  const handleCancelRemaining = async () => {
    if (!campaign || !canStopRemaining) return

    const confirmed = window.confirm(
      `Stop all remaining sends for “${campaign.name}”?\n\nMessages already sent or currently in flight cannot be recalled. This action cannot be undone.`
    )
    if (!confirmed) return

    setCancelling(true)
    setCancelFeedback(null)
    setError(null)

    try {
      const response = await fetch(`/api/studio/campaigns/${campaignId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "cancel" }),
      })
      const payload = await response.json().catch(() => null)

      if (!response.ok) {
        setError(payload?.error || "Failed to stop the remaining campaign sends")
      } else {
        const stopped = typeof payload?.deliveries === "number" ? payload.deliveries : 0
        const inFlight = typeof payload?.inFlight === "number" ? payload.inFlight : 0
        setCancelFeedback({ stopped, inFlight })
        setCampaign((current) => current ? { ...current, status: "CANCELLED" } : current)
        setEditing(false)
      }

      // Refresh after both success and a state-conflict response so the page
      // reflects any worker transition that happened during the request.
      const refreshed = await fetch(`/api/studio/campaigns/${campaignId}`, { cache: "no-store" })
      const refreshedPayload = await refreshed.json().catch(() => null)
      if (refreshed.ok && refreshedPayload?.campaign) {
        setCampaign(refreshedPayload.campaign)
        setForm(buildFormState(refreshedPayload.campaign))
      } else if (response.ok) {
        setError("Remaining sends were stopped, but the latest delivery totals could not be refreshed.")
      }
    } catch (cancelError) {
      console.error("Failed to stop campaign delivery", cancelError)
      setError("Failed to stop the remaining campaign sends")
    } finally {
      setCancelling(false)
    }
  }

  const handleTestSend = async () => {
    if (!campaign || !form) return

    const recipient = testRecipient.trim()
    if (!recipient) {
      setTestSendStatus(campaign.channel === "EMAIL" ? "Enter an email address for the test send." : "Enter a phone number for the test send.")
      return
    }

    const subject = editing ? form.subject : campaign.subject || ""
    const body = editing ? form.body : campaign.body
    const htmlBody =
      campaign.channel === "EMAIL"
        ? editing
          ? form.emailMode === "html"
            ? form.htmlBody
            : form.htmlBody || buildMarketingEmailHtml({ subject: form.subject, preheader: form.preheader, body: form.body, branding: studioBranding })
          : campaign.htmlBody || buildMarketingEmailHtml({ subject: campaign.subject, body: campaign.body, branding: studioBranding })
        : null

    setTestSending(true)
    setTestSendStatus(null)
    try {
      const res = await fetch("/api/studio/campaigns/test-send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channel: campaign.channel,
          to: recipient,
          subject,
          body,
          htmlBody,
          promotionId: activePromotionId || null,
        }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        throw new Error(data?.error || "Failed to send test")
      }
      setTestSendStatus(`${campaign.channel === "EMAIL" ? "Email" : "SMS"} test sent to ${recipient}.`)
    } catch (err) {
      setTestSendStatus(friendlyErrorMessage(err, "Failed to send test"))
    } finally {
      setTestSending(false)
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:p-8 flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-violet-600" />
      </div>
    )
  }

  if (!campaign || !form) {
    return (
      <div className="min-h-screen bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:p-8">
        <div className="py-16 text-center">
          <p className="text-gray-500">{error || "Campaign not found"}</p>
          <Link href="/studio/marketing?tab=campaigns" className="mt-4 inline-block text-violet-600 hover:text-violet-700">
            Back to Campaigns
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:p-8">
      <div className="mb-8">
        <Link href="/studio/marketing?tab=campaigns" className="mb-4 inline-flex items-center gap-2 text-sm text-gray-500 hover:text-gray-900">
          <ArrowLeft className="h-4 w-4" />
          Back to Campaigns
        </Link>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex items-start gap-4">
            <div className={`flex h-12 w-12 items-center justify-center rounded-xl ${campaign.channel === "EMAIL" ? "bg-violet-100" : "bg-blue-100"}`}>
              {campaign.channel === "EMAIL" ? (
                <Mail className="h-6 w-6 text-violet-600" />
              ) : (
                <MessageSquare className="h-6 w-6 text-blue-600" />
              )}
            </div>
            <div>
              <h1 className="text-2xl font-bold text-gray-900">{campaign.name}</h1>
              <div className="mt-1 flex flex-wrap items-center gap-3">
                <Badge variant="secondary">{CAMPAIGN_STATUS_LABELS[campaign.status]}</Badge>
                {campaign.location ? <Badge variant="secondary">{campaign.location.name}</Badge> : null}
                <Badge variant="secondary">
                  {campaign.segments?.length
                    ? campaign.segments.length === 1
                      ? campaign.segments[0].name
                      : `${campaign.segments.length} segments`
                    : "All subscribers"}
                </Badge>
                <span className="text-sm text-gray-500 flex items-center gap-1">
                  {campaign.status === "CANCELLED" ? (
                    <X className="h-4 w-4" />
                  ) : campaign.status === "SENT" ? (
                    <Calendar className="h-4 w-4" />
                  ) : (
                    <Clock className="h-4 w-4" />
                  )}
                  {campaignTimingLabel(campaign)}
                </span>
              </div>
            </div>
          </div>

          {canEdit ? (
            <div className="flex gap-2">
              {editing ? (
                <>
                  <Button
                    variant="outline"
                    onClick={() => {
                      setForm(buildFormState(campaign))
                      setAudiencePreview(readCampaignAudienceCache(campaign))
                      setEditing(false)
                      setError(null)
                    }}
                    disabled={saving}
                  >
                    <X className="mr-2 h-4 w-4" />
                    Cancel
                  </Button>
                  <Button onClick={handleSave} disabled={saving}>
                    {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                    Save changes
                  </Button>
                </>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    onClick={() => {
                      audiencePreviewRequestRef.current += 1
                      setAudiencePreviewing(false)
                      setAudiencePreview(null)
                      setAudiencePreviewError(null)
                      setEditing(true)
                    }}
                    disabled={launching || launchUncertain}
                  >
                    <Pencil className="mr-2 h-4 w-4" />
                    Edit campaign
                  </Button>
                  <Button onClick={handleLaunch} disabled={launching || launchUncertain}>
                    {launching ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
                    {campaign.scheduledAt ? "Schedule campaign" : "Send campaign"}
                  </Button>
                </div>
              )}
            </div>
          ) : canStopRemaining ? (
            <div className="max-w-sm space-y-2 lg:text-right">
              <Button
                type="button"
                variant="destructive"
                onClick={handleCancelRemaining}
                disabled={cancelling}
              >
                {cancelling ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <X className="mr-2 h-4 w-4" />
                )}
                Stop remaining sends
              </Button>
              <p className="text-xs leading-5 text-gray-500">
                Messages already sent or currently in flight cannot be recalled.
              </p>
            </div>
          ) : null}
        </div>
      </div>

      <div className={`mb-8 grid grid-cols-1 gap-4 md:grid-cols-2 ${campaign.conversion ? "lg:grid-cols-3 xl:grid-cols-5" : "lg:grid-cols-4"}`}>
        <Card className="border-0 shadow-sm"><CardContent className="p-4"><div className="flex items-center gap-3"><Users className="h-5 w-5 text-gray-400" /><div>{campaign.status === "DRAFT" ? <><p className="text-2xl font-bold text-gray-900" aria-live="polite">0 / {audiencePreview ? audiencePreview.eligibleRecipients : audiencePreviewing ? "…" : "—"}</p><p className="text-xs text-gray-500">Sent / currently eligible</p></> : <><p className="text-2xl font-bold text-gray-900">{campaign.sentCount} / {campaign.totalRecipients}</p><p className="text-xs text-gray-500">Sent / queued</p></>}</div></div></CardContent></Card>
        {campaign.channel === "EMAIL" ? (
          <Card className="border-0 shadow-sm"><CardContent className="p-4"><div className="flex items-center gap-3"><Eye className="h-5 w-5 text-violet-500" /><div><p className="text-2xl font-bold text-gray-900">{stats.openRate}%</p><p className="text-xs text-gray-500">Open rate · {campaign.deliveredCount} delivered</p></div></div></CardContent></Card>
        ) : (
          <Card className="border-0 shadow-sm"><CardContent className="p-4"><div className="flex items-center gap-3"><Send className="h-5 w-5 text-blue-500" /><div><p className="text-2xl font-bold text-gray-900">{campaign.totalRecipients}</p><p className="text-xs text-gray-500">Queued recipients</p></div></div></CardContent></Card>
        )}
        {campaign.channel === "EMAIL" ? (
          <Card className="border-0 shadow-sm"><CardContent className="p-4"><div className="flex items-center gap-3"><MousePointer className="h-5 w-5 text-teal-500" /><div><p className="text-2xl font-bold text-gray-900">{stats.clickRate}%</p><p className="text-xs text-gray-500">Click rate</p></div></div></CardContent></Card>
        ) : (
          <Card className="border-0 shadow-sm"><CardContent className="p-4"><div className="flex items-center gap-3"><X className="h-5 w-5 text-gray-400" /><div><p className="text-2xl font-bold text-gray-900">{campaign.skippedCount}</p><p className="text-xs text-gray-500">Skipped</p></div></div></CardContent></Card>
        )}
        <Card className="border-0 shadow-sm"><CardContent className="p-4"><div className="flex items-center gap-3"><Send className="h-5 w-5 text-amber-500" /><div><p className="text-2xl font-bold text-gray-900">{campaign.failedCount}</p><p className="text-xs text-gray-500">Failed{campaign.channel === "EMAIL" && campaign.skippedCount > 0 ? ` · ${campaign.skippedCount} skipped` : ""}</p></div></div></CardContent></Card>
        {campaign.conversion ? (
          <Card className="border-0 shadow-sm"><CardContent className="p-4"><div className="flex items-center gap-3"><Calendar className="h-5 w-5 text-emerald-500" /><div><p className="text-2xl font-bold text-gray-900">{campaign.conversion.booked} of {campaign.conversion.recipients}</p><p className="text-xs text-gray-500" title={`Used its offer or code, or clicked a link in it and booked within ${campaign.conversion.windowDays} days`}>Booked from this {campaign.channel === "EMAIL" ? "email" : "text"}</p></div></div></CardContent></Card>
        ) : null}
      </div>

      {campaign.channel === "EMAIL" && campaign.linkClicks && campaign.linkClicks.length > 0 ? (
        <div className="mb-8">
          <EmailLinkClicksCard rows={campaign.linkClicks} />
        </div>
      ) : null}

      {campaign.channel === "EMAIL" && campaign.sentCount > 0 ? (
        <div className="mb-8">
          <EmailSalesCard kind="campaign" id={campaign.id} />
        </div>
      ) : null}

      {campaign.channel === "EMAIL" && campaign.status !== "DRAFT" && (campaign.sentCount > 0 || campaign.failedCount > 0) ? (
        <div className="mb-8">
          <EmailRecipientsCard kind="campaign" id={campaign.id} name={campaign.name} />
        </div>
      ) : null}

      {cancelFeedback ? (
        <div role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          <p className="font-medium">
            {cancelFeedback.stopped > 0
              ? `${cancelFeedback.stopped} remaining ${cancelFeedback.stopped === 1 ? "send was" : "sends were"} stopped.`
              : "No queued sends remained to stop."}
          </p>
          {cancelFeedback.inFlight > 0 ? (
            <p className="mt-1 text-amber-800">
              {cancelFeedback.inFlight} {cancelFeedback.inFlight === 1 ? "message was" : "messages were"} already in flight and may still be delivered.
            </p>
          ) : null}
        </div>
      ) : null}

      {error ? <p className="mb-4 text-sm text-red-600">{error}</p> : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card className="border-0 shadow-sm">
            <CardContent className="space-y-5 p-6">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-lg font-semibold text-gray-900">Message Content</h2>
                {editing ? <Badge variant="secondary">Editing live draft</Badge> : null}
              </div>

              {campaign.channel === "EMAIL" ? (
                editing ? (
                  <>
                  <MarketingMessageComposer
                    channel="EMAIL"
                    availableVariables={campaignComposerVariables}
                    offerLinks={offerLinks}
                    personalReferralLink={personalReferralLink}
                    availableUrlVariables={campaignComposerUrlVariables}
                    availablePresets={CAMPAIGN_COMPOSER_PRESETS}
                    subject={form.subject}
                    preheader={form.preheader}
                    onPreheaderChange={(value) => setForm((current) => current ? { ...current, preheader: value } : current)}
                    body={form.body}
                    htmlBody={form.htmlBody}
                    emailMode={form.emailMode}
                    branding={studioBranding}
                    onSubjectChange={(value) => setForm((current) => current ? { ...current, subject: value } : current)}
                    onBodyChange={(value) => setForm((current) => current ? { ...current, body: value } : current)}
                    onHtmlBodyChange={(value) => setForm((current) => current ? { ...current, htmlBody: value } : current)}
                    onEmailModeChange={(value) => setForm((current) => current ? { ...current, emailMode: value } : current)}
                  />
                  <AbTestVersionB
                    idPrefix="campaign"
                    enabled={form.abEnabled}
                    version={form.versionB}
                    onEnabledChange={(enabled) =>
                      setForm((current) =>
                        current
                          ? {
                              ...current,
                              abEnabled: enabled,
                              // Version B starts as a copy of version A, ready to change.
                              versionB:
                                current.versionB ||
                                (enabled
                                  ? {
                                      subject: current.subject,
                                      preheader: current.preheader,
                                      body: current.body,
                                      htmlBody: current.htmlBody,
                                      emailMode: current.emailMode,
                                    }
                                  : null),
                            }
                          : current
                      )
                    }
                    onChange={(versionB) => setForm((current) => (current ? { ...current, versionB } : current))}
                    branding={studioBranding}
                    availableVariables={campaignComposerVariables}
                    availableUrlVariables={campaignComposerUrlVariables}
                    availablePresets={CAMPAIGN_COMPOSER_PRESETS}
                    offerLinks={offerLinks}
                    personalReferralLink={personalReferralLink}
                  />
                  </>
                ) : (
                  <div className="space-y-4">
                    {campaign.abTestEnabled ? (
                      <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Version A · half the recipients</p>
                    ) : null}
                    <div className="space-y-2">
                      <Label>Subject</Label>
                      <div className="rounded-lg bg-gray-50 p-3 font-medium text-gray-900">{campaign.subject}</div>
                    </div>
                    <div className="space-y-2">
                      <Label>Email preview</Label>
                      <iframe
                        title="Email preview"
                        sandbox=""
                        srcDoc={renderMarketingPreviewVariables(
                          campaign.htmlBody || buildMarketingEmailHtml({
                            subject: campaign.subject,
                            body: campaign.body,
                            branding: studioBranding,
                          }),
                          marketingPreviewOverridesForBranding(studioBranding)
                        )}
                        className="h-[430px] w-full rounded-xl border border-gray-100 bg-white"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Plain text fallback</Label>
                      <div className="whitespace-pre-wrap rounded-lg bg-gray-50 p-4 text-sm text-gray-700">{campaign.body}</div>
                    </div>
                    {campaign.abTestEnabled ? (
                      <div className="space-y-4 rounded-xl border border-indigo-100 bg-indigo-50/40 p-4" data-testid="campaign-version-b">
                        <p className="text-xs font-semibold uppercase tracking-wide text-indigo-700">Version B · the other half</p>
                        <div className="space-y-2">
                          <Label>Subject</Label>
                          <div className="rounded-lg bg-white p-3 font-medium text-gray-900">{campaign.variantBSubject}</div>
                        </div>
                        <iframe
                          title="Version B email preview"
                          sandbox=""
                          srcDoc={renderMarketingPreviewVariables(
                            campaign.variantBHtmlBody || buildMarketingEmailHtml({
                              subject: campaign.variantBSubject || "",
                              body: campaign.variantBBody || "",
                              branding: studioBranding,
                            }),
                            marketingPreviewOverridesForBranding(studioBranding)
                          )}
                          className="h-[430px] w-full rounded-xl border border-gray-100 bg-white"
                        />
                      </div>
                    ) : null}
                  </div>
                )
              ) : editing ? (
                <MarketingMessageComposer
                  channel="SMS"
                  availableVariables={campaignComposerVariables}
                  offerLinks={offerLinks}
                  personalReferralLink={personalReferralLink}
                  body={form.body}
                  onBodyChange={(value) => setForm((current) => current ? { ...current, body: value } : current)}
                />
              ) : (
                <div className="space-y-2">
                  <Label>Message</Label>
                  <div className="whitespace-pre-wrap rounded-lg bg-gray-50 p-4 text-sm text-gray-700">{campaign.body}</div>
                </div>
              )}
            </CardContent>
          </Card>

          {editing ? (
            <Card className="border-0 shadow-sm">
              <CardContent className="space-y-5 p-6">
                <h2 className="text-lg font-semibold text-gray-900">Audience & Timing</h2>

                <div className="grid gap-4 md:grid-cols-2">
                  <div className="space-y-2">
                    <Label>Campaign name</Label>
                    <Input
                      value={form.name}
                      onChange={(event) => setForm((current) => current ? { ...current, name: event.target.value } : current)}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label>Location</Label>
                    <Select
                      value={form.locationId}
                      onValueChange={(value) => setForm((current) => current ? { ...current, locationId: value } : current)}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {locations.map((location) => (
                          <SelectItem key={location.id} value={location.id}>
                            {location.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="campaign-promotion">Campaign promotion</Label>
                  <select
                    id="campaign-promotion"
                    value={form.promotionId}
                    onChange={(event) => setForm((current) => current ? { ...current, promotionId: event.target.value } : current)}
                    className="h-10 w-full rounded-md border border-gray-200 bg-white px-3 text-sm"
                  >
                    <option value="">No discount code</option>
                    {promotions.map((promotion) => (
                      <option key={promotion.id} value={promotion.id}>{promotion.code} — {promotion.name}</option>
                    ))}
                  </select>
                  <p className="text-xs text-gray-500">
                    Optional. Choosing a code turns on the {"{promoCode}"} and {"{promoBookingLink}"} variables.
                  </p>
                </div>

                <SegmentTargetPicker
                  options={segments}
                  selectedIds={form.segmentIds}
                  onChange={(nextIds) => setForm((current) => current ? { ...current, segmentIds: nextIds } : current)}
                  description="Choose one or more saved audience segments for this campaign."
                  emptyStateLabel="All subscribers"
                  emptyStateDescription="Leave segments off to target all opted-in subscribers in the selected location scope."
                  helperText="Multiple selected segments are combined into one audience when the campaign sends."
                />

                <CampaignExclusionPicker
                  options={exclusionOptions}
                  selectedIds={form.excludedCampaignIds}
                  onChange={(nextIds) => setForm((current) => current ? { ...current, excludedCampaignIds: nextIds } : current)}
                />

                <div className="space-y-3 rounded-2xl border border-gray-200 bg-gray-50 p-4">
                  <div className="flex flex-wrap gap-3">
                    <Button
                      type="button"
                      variant={form.scheduleType === "now" ? "default" : "outline"}
                      onClick={() => setForm((current) => current ? { ...current, scheduleType: "now", scheduledAt: "" } : current)}
                    >
                      Send manually later
                    </Button>
                    <Button
                      type="button"
                      variant={form.scheduleType === "scheduled" ? "default" : "outline"}
                      onClick={() => setForm((current) => current ? { ...current, scheduleType: "scheduled" } : current)}
                    >
                      Schedule send
                    </Button>
                  </div>

                  {form.scheduleType === "scheduled" ? (
                    <div className="space-y-2">
                      <Label>Scheduled send time</Label>
                      <Input
                        type="datetime-local"
                        value={form.scheduledAt}
                        onChange={(event) => setForm((current) => current ? { ...current, scheduledAt: event.target.value } : current)}
                      />
                    </div>
                  ) : (
                    <p className="text-sm text-gray-500">
                      This campaign will stay in draft after you save it, so you can keep editing before sending.
                    </p>
                  )}
                </div>
              </CardContent>
            </Card>
          ) : null}
        </div>

        <div>
          <Card className="border-0 shadow-sm">
            <CardContent className="space-y-4 p-6">
              <div className="space-y-3 rounded-xl border border-gray-200 bg-gray-50 p-4">
                <div>
                  <h2 className="font-semibold text-gray-900">Test Send</h2>
                  <p className="text-sm text-gray-500">Send this campaign to one {campaign.channel === "EMAIL" ? "inbox" : "phone"} without changing campaign stats.</p>
                </div>
                <Input
                  value={testRecipient}
                  onChange={(event) => setTestRecipient(event.target.value)}
                  placeholder={campaign.channel === "EMAIL" ? "owner@example.com" : "+15551234567"}
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleTestSend}
                  disabled={testSending || (campaign.channel === "EMAIL" && !(editing ? form.subject : campaign.subject)) || !(editing ? form.body : campaign.body)}
                  className="w-full"
                >
                  {testSending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
                  Send test
                </Button>
                {testSendStatus ? <p className="text-sm text-gray-600">{testSendStatus}</p> : null}
              </div>

              <h2 className="text-lg font-semibold text-gray-900">Campaign Details</h2>
              <div>
                <p className="text-sm text-gray-500">Channel</p>
                <p className="font-medium text-gray-900">{campaign.channel === "EMAIL" ? "Email" : "SMS"}</p>
              </div>
              <div>
                <p className="text-sm text-gray-500">Status</p>
                <p className="font-medium text-gray-900">{CAMPAIGN_STATUS_LABELS[campaign.status]}</p>
              </div>
              <div>
                <p className="text-sm text-gray-500">Audience</p>
                <p className="font-medium text-gray-900">{editing ? audienceSummary : campaign.segments?.length ? campaign.segments.map((segment) => segment.name).join(", ") : "All subscribers"}</p>
              </div>
              <div>
                <p className="text-sm text-gray-500">Previous campaign exclusions</p>
                <p className="font-medium text-gray-900">
                  {editing
                    ? selectedExclusions.length
                      ? selectedExclusions.map((option) => option.name).join(", ")
                      : "None"
                    : campaign.excludedCampaigns?.length
                      ? campaign.excludedCampaigns.map((option) => option.name).join(", ")
                      : "None"}
                </p>
              </div>
              <div>
                <p className="text-sm text-gray-500">{campaign.status === "DRAFT" ? "Delivery queue" : "Queued recipients"}</p>
                <p className="font-medium text-gray-900">{campaign.status === "DRAFT" ? "Not created" : campaign.totalRecipients}</p>
              </div>
              {campaign.status === "DRAFT" ? (
                <div className="space-y-3 rounded-xl border border-violet-200 bg-violet-50 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-sm text-violet-700">People in this campaign</p>
                      <p className="text-lg font-semibold text-violet-950" aria-live="polite">
                        {audiencePreview
                          ? `${audiencePreview.eligibleRecipients} eligible ${audiencePreview.eligibleRecipients === 1 ? "recipient" : "recipients"}`
                          : audiencePreviewing
                            ? "Checking…"
                            : "Not available"}
                      </p>
                      {audiencePreview?.excludedRecipients ? (
                        <p className="mt-1 text-xs font-medium text-amber-700">
                          {audiencePreview.excludedRecipients} removed by previous campaign exclusions from {audiencePreview.matchedRecipients} matched recipients
                        </p>
                      ) : null}
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={handleRefreshAudience}
                      disabled={audiencePreviewing || editing || launching || launchUncertain}
                    >
                      <RefreshCw className={`mr-2 h-4 w-4 ${audiencePreviewing ? "animate-spin" : ""}`} />
                      {audiencePreviewing ? "Checking" : "Check again"}
                    </Button>
                  </div>
                  {audiencePreview ? (
                    <p className="text-xs text-violet-700">
                      Checked automatically {formatLocalDateTime(new Date(audiencePreview.checkedAt))}. Sending checks eligibility again.
                    </p>
                  ) : (
                    <p className="text-xs text-violet-700">
                      {editing
                        ? "Save or cancel your changes before refreshing the saved draft audience."
                        : audiencePreviewing
                          ? "Checking the saved draft audience. No messages will be queued or sent."
                          : "The audience could not be checked automatically. No messages were queued or sent."}
                    </p>
                  )}
                  {audiencePreviewError ? (
                    <p className="text-xs text-red-600" role="alert">{audiencePreviewError}</p>
                  ) : null}
                </div>
              ) : null}
              <div>
                <p className="text-sm text-gray-500">Send time</p>
                <p className="font-medium text-gray-900">
                  {editing
                    ? form.scheduleType === "scheduled" && form.scheduledAt
                      ? formatLocalDateTime(new Date(form.scheduledAt))
                      : "Draft / manual send later"
                    : campaignTimingLabel(campaign)}
                </p>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
