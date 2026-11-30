"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { SettingsShortcuts } from "@/components/settings/settings-shortcut"
import { useDashboardLook } from "@/components/layout/dashboard-look-flag"
import { Card, CardContent } from "@/components/ui/card"
import { Switch } from "@/components/ui/switch"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  readCachedCampaignAudiencePreview,
  removeCachedCampaignAudiencePreview,
  writeCachedCampaignAudiencePreview,
} from "@/lib/marketing/campaign-audience-cache"
import { summarizeDeliveryMetrics } from "@/lib/marketing/analytics"
import { describeSwitchOnAudience } from "@/lib/marketing/automation-status"
import { AutomationStatusChip, AutomationSwitchOnDialog } from "@/components/studio/automation-status-controls"
import { OffersInMarketing } from "@/components/studio/offers/offers-hub"
import { offersPathForOldMarketingLink } from "@/lib/offers-overview"
import { AppAnnouncements } from "@/components/studio/app-announcements"
import { useFillQuietClassesAvailable } from "@/components/studio/fill-quiet-classes-settings"
import {
  Mail,
  MessageSquare,
  Zap,
  FileText,
  Settings,
  TrendingUp,
  Gift,
  Bell,
  Sparkles,
  Plus,
  Clock,
  Send,
  ChevronRight,
  Filter,
  Star,
  Copy,
  Loader2,
  AlertCircle,
  Instagram,
  Users,
  HeartHandshake,
} from "lucide-react"
import { formatLocalDateTime } from "@/lib/date-locale"

interface Automation {
  id: string
  name: string
  trigger: string
  channel: "EMAIL" | "SMS"
  status: "DRAFT" | "ACTIVE" | "PAUSED" | "ARCHIVED"
  triggerDays?: number | null
  reminderHours?: number | null
  creditsThreshold?: number | null
  fillClassSettings?: unknown
  totalSent: number
  totalOpened: number
  totalClicked?: number
  stopOnBooking?: boolean
  stopOnReply?: boolean
  location?: {
    id: string
    name: string
  } | null
  segment?: {
    id: string
    name: string
  } | null
  segments?: Array<{
    id: string
    name: string
  }>
}

interface Campaign {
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
  updatedAt: string
  scheduledAt?: string | null
  sentAt?: string | null
}

// Sent / opened / clicked / failed / booked for a campaign row. Rates use the delivered
// denominator (summarizeDeliveryMetrics) so this list agrees with the campaign page.
function CampaignRowStats({ campaign }: { campaign: Campaign }) {
  const isEmail = campaign.channel === "EMAIL"
  const failedCount = campaign.failedCount ?? 0
  const rates = summarizeDeliveryMetrics(
    campaign.sentCount,
    campaign.deliveredCount ?? 0,
    campaign.openedCount,
    campaign.clickedCount,
    failedCount
  )

  return (
    <>
      <span className="text-xs text-gray-500">
        {campaign.sentCount} sent
      </span>
      {isEmail ? (
        <>
          <span className="text-xs text-gray-500">
            {Math.round(rates.openRate)}% opened
          </span>
          <span className="text-xs text-gray-500">
            {Math.round(rates.clickRate)}% clicked
          </span>
        </>
      ) : null}
      <span className={`text-xs ${failedCount > 0 ? "text-red-600" : "text-gray-500"}`}>
        {failedCount} failed
      </span>
      {campaign.conversion ? (
        <span
          className="text-xs text-gray-500"
          title={`Booked from this ${isEmail ? "email" : "text"}: used its offer or code, or clicked a link in it and booked within ${campaign.conversion.windowDays} days`}
        >
          {campaign.conversion.booked} of {campaign.conversion.recipients} booked
        </span>
      ) : null}
    </>
  )
}

type DraftAudienceCount = number | "checking" | "unavailable"

function buildInitialDraftAudienceCounts(campaigns: Campaign[]) {
  const counts: Record<string, DraftAudienceCount> = {}

  for (const campaign of campaigns) {
    if (campaign.status !== "DRAFT") {
      removeCachedCampaignAudiencePreview(campaign.studioId, campaign.id)
      continue
    }

    const cached = readCachedCampaignAudiencePreview({
      studioId: campaign.studioId,
      campaignId: campaign.id,
      campaignUpdatedAt: campaign.updatedAt,
    })
    counts[campaign.id] = cached?.eligibleRecipients ?? "checking"
  }

  return counts
}

interface Template {
  id: string
  name: string
  type: "EMAIL" | "SMS"
  subject?: string | null
  body: string
  htmlBody?: string | null
  variables: string[]
  usedCount?: number
  updatedAt?: string
}

interface SegmentSummary {
  id: string
  name: string
  description: string | null
  type: "dynamic"
  clientCount: number
  countFailed?: boolean
  lastCalculated: string | null
  conditions: string[]
}

// Default automation templates (for new studio)
const MARKETING_TABS = ["automations", "campaigns", "segments", "templates", "social", "offers", "app-notifications"]

const defaultAutomationTemplates = [
  {
    icon: TrendingUp,
    iconBg: "bg-orange-50",
    title: "Win-back 30 Days",
    trigger: "CLIENT_INACTIVE",
    description: "Re-engage clients who haven't booked in 30 days",
    emailEnabled: true,
    smsEnabled: false
  },
  {
    icon: Gift,
    iconBg: "bg-pink-50",
    title: "Birthday Message",
    trigger: "BIRTHDAY",
    description: "Celebrate clients on their special day",
    emailEnabled: true,
    smsEnabled: true
  },
  {
    icon: Star,
    iconBg: "bg-amber-50",
    title: "Review Request",
    trigger: "REVIEW_REQUEST",
    description: "Collect teacher reviews after every X attended classes",
    emailEnabled: true,
    smsEnabled: true
  },
  {
    icon: Bell,
    iconBg: "bg-blue-50",
    title: "Class Reminder (24h)",
    trigger: "CLASS_REMINDER",
    description: "Remind clients about upcoming class",
    emailEnabled: true,
    smsEnabled: true
  },
  {
    icon: Sparkles,
    iconBg: "bg-violet-50",
    title: "Welcome Series",
    trigger: "WELCOME",
    description: "Welcome new clients to your studio",
    emailEnabled: true,
    smsEnabled: false
  },
  {
    icon: MessageSquare,
    iconBg: "bg-teal-50",
    title: "Post-Class Follow-up",
    trigger: "CLASS_FOLLOWUP",
    description: "Thank clients after their class",
    emailEnabled: true,
    smsEnabled: false
  },
  {
    icon: Clock,
    iconBg: "bg-emerald-50",
    title: "Class Pack Running Low",
    trigger: "CREDITS_LOW",
    description: "Nudge clients to top up when their class pack is nearly used",
    emailEnabled: true,
    smsEnabled: false
  },
  {
    icon: HeartHandshake,
    iconBg: "bg-rose-50",
    title: "Membership Offer for Referred Friends",
    trigger: "SEGMENT_JOINED",
    href: "/studio/marketing/automations/new?recipe=referral-membership",
    description: "Offer a membership to people who came through a friend or affiliate link, until they buy one",
    emailEnabled: true,
    smsEnabled: false
  },
  {
    icon: Users,
    iconBg: "bg-violet-50",
    title: "Fill Quiet Classes",
    trigger: "FILL_QUIET_CLASSES",
    href: "/studio/marketing/automations/new?recipe=fill-quiet-classes",
    description: "When a class is running low, email the people who usually come to it, with a button to book it",
    emailEnabled: true,
    smsEnabled: false
  }
]

export default function MarketingPage() {
  const router = useRouter()
  // New look: the four figures' icons are all the studio's colour. Today's look keeps its colours.
  const oneColour = useDashboardLook() === "simple"
  const tileClass = (legacy: string) => `w-12 h-12 rounded-xl flex items-center justify-center ${oneColour ? "bg-studio-tint" : legacy}`
  const iconClass = (legacy: string) => `h-6 w-6 ${oneColour ? "text-studio-deep" : legacy}`
  // "Fill quiet classes" is only suggested once CURRENT has switched it on for the studio.
  const fillQuietClassesAvailable = useFillQuietClassesAvailable()
  const [automations, setAutomations] = useState<Automation[]>([])
  const [campaigns, setCampaigns] = useState<Campaign[]>([])
  const [segments, setSegments] = useState<SegmentSummary[]>([])
  const [templates, setTemplates] = useState<Template[]>([])
  const [activeTab, setActiveTab] = useState("automations")
  const [loading, setLoading] = useState(true)
  const [segmentsLoading, setSegmentsLoading] = useState(true)
  const [toggling, setToggling] = useState<string | null>(null)
  const [draftAudienceCounts, setDraftAudienceCounts] = useState<Record<string, DraftAudienceCount>>({})
  const draftAudienceRequestRef = useRef(0)
  
  // Stats (null until counted)
  const [subscriberStats, setSubscriberStats] = useState<{ email: number; sms: number } | null>(null)

  useEffect(() => {
    fetchData()
    fetchSegments()
    fetchSubscriberStats()
  }, [])

  // "Back to Templates", "Back to Campaigns" and the redirect after creating an
  // automation all link here with ?tab=. Honour it so people land where they were.
  useEffect(() => {
    const search = new URLSearchParams(window.location.search)
    const requestedTab = search.get("tab")
    // Offers & codes has its own page now (/studio/offers). Old links and bookmarks to the Offers
    // or Promotions tab are sent on to it, on the matching section.
    const offersAddress = offersPathForOldMarketingLink(window.location.search)
    if (offersAddress) {
      router.replace(offersAddress)
    } else if (requestedTab && MARKETING_TABS.includes(requestedTab)) {
      setActiveTab(requestedTab)
    }
  }, [router])

  const refreshDraftAudienceCounts = useCallback(async (drafts: Campaign[]) => {
    const requestId = draftAudienceRequestRef.current + 1
    draftAudienceRequestRef.current = requestId

    const cachedByCampaign = new Map(
      drafts.map((campaign) => [
        campaign.id,
        readCachedCampaignAudiencePreview({
          studioId: campaign.studioId,
          campaignId: campaign.id,
          campaignUpdatedAt: campaign.updatedAt,
        }),
      ])
    )
    setDraftAudienceCounts((current) => Object.fromEntries(
      drafts.map((campaign) => [
        campaign.id,
        typeof current[campaign.id] === "number"
          ? current[campaign.id]
          : cachedByCampaign.get(campaign.id)?.eligibleRecipients ?? "checking",
      ])
    ))

    const orderedDrafts = [...drafts].sort(
      (left, right) => Number(Boolean(cachedByCampaign.get(left.id))) - Number(Boolean(cachedByCampaign.get(right.id)))
    )

    // Check drafts one at a time so opening a long campaign list cannot create
    // a burst of expensive audience evaluations. Cache misses update first.
    for (const campaign of orderedDrafts) {
      if (requestId !== draftAudienceRequestRef.current) return

      try {
        const response = await fetch(`/api/studio/campaigns/${campaign.id}/audience-preview`, {
          method: "GET",
          cache: "no-store",
          headers: { Accept: "application/json" },
        })
        const payload = await response.json().catch(() => null)
        const preview = payload?.preview as {
          campaignId?: unknown
          eligibleRecipients?: unknown
          excludedRecipients?: unknown
          matchedRecipients?: unknown
          checkedAt?: unknown
          campaignUpdatedAt?: unknown
        } | undefined

        if (
          !response.ok ||
          !preview ||
          preview.campaignId !== campaign.id ||
          typeof preview.eligibleRecipients !== "number" ||
          typeof preview.excludedRecipients !== "number" ||
          typeof preview.matchedRecipients !== "number" ||
          typeof preview.checkedAt !== "string" ||
          preview.campaignUpdatedAt !== campaign.updatedAt
        ) {
          throw new Error("Campaign audience could not be checked")
        }

        if (requestId !== draftAudienceRequestRef.current) return
        const verifiedPreview = {
          campaignId: campaign.id,
          eligibleRecipients: preview.eligibleRecipients as number,
          excludedRecipients: preview.excludedRecipients as number,
          matchedRecipients: preview.matchedRecipients as number,
          checkedAt: preview.checkedAt as string,
          campaignUpdatedAt: campaign.updatedAt,
        }
        writeCachedCampaignAudiencePreview(campaign.studioId, verifiedPreview)
        setDraftAudienceCounts((current) => ({
          ...current,
          [campaign.id]: verifiedPreview.eligibleRecipients,
        }))
      } catch {
        if (requestId !== draftAudienceRequestRef.current) return
        setDraftAudienceCounts((current) => ({
          ...current,
          [campaign.id]: typeof current[campaign.id] === "number" ? current[campaign.id] : "unavailable",
        }))
      }
    }
  }, [])

  useEffect(() => {
    const drafts = campaigns.filter((campaign) => campaign.status === "DRAFT")
    if (drafts.length === 0) return

    void refreshDraftAudienceCounts(drafts)

    return () => {
      draftAudienceRequestRef.current += 1
    }
  }, [campaigns, refreshDraftAudienceCounts])

  // Everything on this page always comes fresh from the server, never from the dashboard cache: these
  // lists and counts change the moment something is created, sent or booked elsewhere. The page shows
  // as soon as automations, campaigns and templates are in; group counts and subscriber numbers fill
  // in on their own when they arrive.
  const fetchData = async () => {
    setLoading(true)
    try {
      const [automationsRes, campaignsRes, templatesRes] = await Promise.all([
        fetch('/api/studio/automations', { cache: "no-store" }),
        fetch('/api/studio/campaigns', { cache: "no-store" }),
        fetch('/api/studio/message-templates', { cache: "no-store" }),
      ])

      if (automationsRes.ok) {
        const data = await automationsRes.json()
        setAutomations(data.automations || [])
      }

      if (campaignsRes.ok) {
        const data = await campaignsRes.json()
        const nextCampaigns = Array.isArray(data.campaigns) ? data.campaigns as Campaign[] : []
        setDraftAudienceCounts(buildInitialDraftAudienceCounts(nextCampaigns))
        setCampaigns(nextCampaigns)
      }

      if (templatesRes.ok) {
        const data = await templatesRes.json()
        setTemplates(data.templates || [])
      }
    } catch (error) {
      console.error("Error fetching marketing data:", error)
    } finally {
      setLoading(false)
    }
  }

  // Counting every group is the slowest part of the page, so it never holds the page back.
  const fetchSegments = async () => {
    setSegmentsLoading(true)
    try {
      const res = await fetch('/api/studio/segments', { cache: "no-store" })
      if (res.ok) {
        const data = await res.json()
        setSegments(data.segments || [])
      }
    } catch (error) {
      console.error("Error fetching segments:", error)
    } finally {
      setSegmentsLoading(false)
    }
  }

  const fetchSubscriberStats = async () => {
    try {
      const res = await fetch('/api/studio/clients/counts', { cache: "no-store" })
      if (res.ok) {
        const counts = await res.json() as { withEmail?: number; withPhone?: number }
        setSubscriberStats({ email: counts.withEmail ?? 0, sms: counts.withPhone ?? 0 })
      }
    } catch (error) {
      console.error("Error counting subscribers:", error)
    }
  }

  // Switching on always asks first (it starts sending to real customers); switching off does not.
  const [pendingSwitchOn, setPendingSwitchOn] = useState<Automation | null>(null)
  const requestToggleAutomation = (automation: Automation) => {
    if (automation.status === "ACTIVE") {
      void handleToggleAutomation(automation)
    } else {
      setPendingSwitchOn(automation)
    }
  }

  const handleToggleAutomation = async (automation: Automation) => {
    setToggling(automation.id)
    try {
      const action = automation.status === "ACTIVE" ? "pause" : "activate"
      const res = await fetch(`/api/studio/automations/${automation.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action })
      })

      if (res.ok) {
        const data = await res.json()
        setAutomations(prev => prev.map(a => 
          a.id === automation.id ? { ...a, status: data.automation.status } : a
        ))
      }
    } catch (error) {
      console.error("Error toggling automation:", error)
    } finally {
      setToggling(null)
    }
  }

  const activeAutomations = automations.filter(a => a.status === "ACTIVE").length

  const getTriggerIcon = (trigger: string) => {
    switch (trigger) {
      case "REVIEW_REQUEST": return Star
      case "CLIENT_INACTIVE": return TrendingUp
      case "BIRTHDAY": return Gift
      case "CLASS_REMINDER": return Bell
      case "WELCOME": return Sparkles
      case "SIGNUP_NO_BOOKING": return Clock
      case "SEGMENT_JOINED": return Users
      case "CLASS_FOLLOWUP": return MessageSquare
      case "BOOKING_CONFIRMED": return Clock
      default: return Zap
    }
  }

  const getTriggerLabel = (trigger: string) => {
    switch (trigger) {
      case "REVIEW_REQUEST": return "Review Request"
      case "CLIENT_INACTIVE": return "Client Inactive"
      case "BIRTHDAY": return "Birthday"
      case "CLASS_REMINDER": return "Class Reminder"
      case "WELCOME": return "Welcome"
      case "SIGNUP_NO_BOOKING": return "Signed Up, No Booking"
      case "SEGMENT_JOINED": return "Joins a Segment"
      case "CLASS_FOLLOWUP": return "Post-Class"
      case "BOOKING_CONFIRMED": return "Booking Confirmed"
      case "BOOKING_CANCELLED": return "Booking Cancelled"
      case "MEMBERSHIP_EXPIRING": return "Membership Expiring"
      case "CREDITS_LOW": return "Class Pack Running Low"
      case "FILL_QUIET_CLASSES": return "Fill Quiet Classes"
      default: return trigger
    }
  }


  const getStopBehaviorLabel = (stopOnBooking?: boolean, stopOnReply?: boolean) => {
    const rules: string[] = []
    if (stopOnBooking) rules.push("books")
    if (stopOnReply) rules.push("replies")
    if (rules.length === 0) {
      return "Continues regardless of bookings or replies"
    }
    return `Stops when client ${rules.join(" or ")}`
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-violet-600" />
      </div>
    )
  }

  return (
    <div className="px-3 py-4 sm:px-4 sm:py-5 lg:p-8 bg-gray-50/50 min-h-screen">
      {/* Header */}
      <div className="mb-8">
        <h1 className="text-2xl font-bold text-gray-900">Marketing</h1>
        <p className="text-gray-500 mt-1">Automate client communication and run campaigns</p>
        <SettingsShortcuts
          links={[
            { href: "/studio/settings/emails", label: "Automatic messages" },
            { href: "/studio/settings/email", label: "Email sender" },
          ]}
          className="mt-3"
        />
      </div>

      {/* Stats Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-8">
        <Card className="border-0 shadow-sm">
          <CardContent className="p-6">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-sm text-gray-500 mb-1">Email Subscribers</p>
                <p className="text-3xl font-bold text-gray-900">{subscriberStats ? subscriberStats.email : "…"}</p>
                <p className="text-xs text-gray-400 mt-1">With email address</p>
              </div>
              <div className={tileClass("bg-violet-50")}>
                <Mail className={iconClass("text-violet-500")} />
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border-0 shadow-sm">
          <CardContent className="p-6">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-sm text-gray-500 mb-1">SMS Subscribers</p>
                <p className="text-3xl font-bold text-gray-900">{subscriberStats ? subscriberStats.sms : "…"}</p>
                <p className="text-xs text-gray-400 mt-1">With phone number</p>
              </div>
              <div className={tileClass("bg-blue-50")}>
                <MessageSquare className={iconClass("text-blue-500")} />
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border-0 shadow-sm">
          <CardContent className="p-6">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-sm text-gray-500 mb-1">Active Automations</p>
                <p className="text-3xl font-bold text-gray-900">{activeAutomations}</p>
                <p className="text-xs text-gray-400 mt-1">{automations.length} total</p>
              </div>
              <div className={tileClass("bg-amber-50")}>
                <Zap className={iconClass("text-amber-500")} />
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border-0 shadow-sm">
          <CardContent className="p-6">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-sm text-gray-500 mb-1">Campaigns</p>
                <p className="text-3xl font-bold text-gray-900">{campaigns.length}</p>
                <p className="text-xs text-gray-400 mt-1">{campaigns.filter(c => c.status === "SENT").length} sent</p>
              </div>
              <div className={tileClass("bg-teal-50")}>
                <Send className={iconClass("text-teal-500")} />
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Tabs */}
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="app-scrollbar mb-6 flex w-fit max-w-full justify-start overflow-x-auto bg-white shadow-sm border-0">
          <TabsTrigger value="automations" className="data-[state=active]:bg-violet-50 data-[state=active]:text-violet-700">
            <Zap className="h-4 w-4 mr-2" />
            Automations
          </TabsTrigger>
          <TabsTrigger value="campaigns" className="data-[state=active]:bg-violet-50 data-[state=active]:text-violet-700">
            <Send className="h-4 w-4 mr-2" />
            Campaigns
          </TabsTrigger>
          <TabsTrigger value="segments" className="data-[state=active]:bg-violet-50 data-[state=active]:text-violet-700">
            <Filter className="h-4 w-4 mr-2" />
            Segments
          </TabsTrigger>
          <TabsTrigger value="templates" className="data-[state=active]:bg-violet-50 data-[state=active]:text-violet-700">
            <FileText className="h-4 w-4 mr-2" />
            Templates
          </TabsTrigger>
          <TabsTrigger value="social" className="data-[state=active]:bg-violet-50 data-[state=active]:text-violet-700">
            <Instagram className="h-4 w-4 mr-2" />
            Social Media
          </TabsTrigger>
          <TabsTrigger value="offers" className="data-[state=active]:bg-violet-50 data-[state=active]:text-violet-700">
            <Gift className="mr-2 h-4 w-4" />
            Offers
          </TabsTrigger>
          <TabsTrigger value="app-notifications" className="data-[state=active]:bg-violet-50 data-[state=active]:text-violet-700">
            <Bell className="mr-2 h-4 w-4" />
            App notifications
          </TabsTrigger>
        </TabsList>

        {/* Automations Tab */}
        <TabsContent value="automations">
          <AutomationSwitchOnDialog
            open={Boolean(pendingSwitchOn)}
            name={pendingSwitchOn?.name || ""}
            audience={
              pendingSwitchOn
                ? describeSwitchOnAudience({
                    trigger: pendingSwitchOn.trigger,
                    triggerDays: pendingSwitchOn.triggerDays,
                    reminderHours: pendingSwitchOn.reminderHours,
                    creditsThreshold: pendingSwitchOn.creditsThreshold,
                    fillClassSettings: pendingSwitchOn.fillClassSettings,
                    hasSegments: Boolean(pendingSwitchOn.segments?.length || pendingSwitchOn.segment),
                  })
                : ""
            }
            busy={Boolean(pendingSwitchOn && toggling === pendingSwitchOn.id)}
            onCancel={() => setPendingSwitchOn(null)}
            onConfirm={() => {
              const automation = pendingSwitchOn
              setPendingSwitchOn(null)
              if (automation) void handleToggleAutomation(automation)
            }}
          />
          <Card className="border-0 shadow-sm">
            <CardContent className="p-6">
              <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h3 className="font-semibold text-gray-900">Marketing Automations</h3>
                  <p className="text-sm text-gray-500">Set up automated messages based on client behavior</p>
                </div>
                <Link href="/studio/marketing/automations/new">
                  <Button className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto">
                    <Plus className="h-4 w-4 mr-2" />
                    New Automation
                  </Button>
                </Link>
              </div>

              <div className="space-y-3">
                {automations.length > 0 ? (
                  automations.map((automation) => {
                    const Icon = getTriggerIcon(automation.trigger)
                    return (
                      <div 
                        key={automation.id} 
                        className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between p-4 border border-gray-100 rounded-xl hover:border-gray-200 hover:bg-gray-50/50 transition-colors group"
                      >
                        <div className="flex items-center gap-4">
                          <div className="w-10 h-10 rounded-lg bg-violet-50 flex items-center justify-center">
                            <Icon className="h-5 w-5 text-violet-600" />
                          </div>
                          <div>
                            <div className="flex items-center gap-2">
                              <p className="font-medium text-gray-900">{automation.name}</p>
                              <Badge variant="secondary" className={`text-xs ${
                                automation.channel === "EMAIL" 
                                  ? "bg-violet-100 text-violet-700" 
                                  : "bg-blue-100 text-blue-700"
                              } border-0`}>
                                {automation.channel === "EMAIL" ? (
                                  <><Mail className="h-3 w-3 mr-1" /> Email</>
                                ) : (
                                  <><MessageSquare className="h-3 w-3 mr-1" /> SMS</>
                                )}
                              </Badge>
                              {automation.location && (
                                <Badge variant="secondary" className="text-xs">
                                  {automation.location.name}
                                </Badge>
                              )}
                              {Array.isArray(automation.segments) && automation.segments.length > 0 && (
                                <Badge variant="secondary" className="text-xs">
                                  {automation.segments.length === 1
                                    ? `Segment: ${automation.segments[0].name}`
                                    : `${automation.segments.length} segments`}
                                </Badge>
                              )}
                            </div>
                            <p className="text-sm text-gray-500">
                              Trigger: {getTriggerLabel(automation.trigger)} • {automation.totalSent} sent
                              {automation.channel === "EMAIL" && automation.totalSent > 0 && (
                                <> • {automation.totalOpened} opened • {automation.totalClicked ?? 0} clicked</>
                              )}
                            </p>
                            <p className={`mt-1 text-xs ${automation.stopOnBooking || automation.stopOnReply ? "text-emerald-600" : "text-gray-500"}`}>
                              {automation.trigger === "FILL_QUIET_CLASSES"
                                ? "Never sent to someone already booked, or once the class is full"
                                : <>Stop behavior: {getStopBehaviorLabel(automation.stopOnBooking, automation.stopOnReply)}</>}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-4">
                          <Link 
                            href={`/studio/marketing/automations/${automation.id}`}
                            className="flex items-center gap-1 text-sm text-gray-500 hover:text-violet-600 transition-colors px-3 py-1.5 rounded-lg hover:bg-violet-50"
                          >
                            <Settings className="h-4 w-4" />
                            Configure
                            <ChevronRight className="h-4 w-4 opacity-0 -ml-1 group-hover:opacity-100 transition-opacity" />
                          </Link>
                          <AutomationStatusChip status={automation.status} />
                          {toggling === automation.id ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Switch 
                              checked={automation.status === "ACTIVE"}
                              onCheckedChange={() => requestToggleAutomation(automation)}
                              aria-label={automation.status === "ACTIVE" ? `Switch off ${automation.name}` : `Switch on ${automation.name}`}
                            />
                          )}
                        </div>
                      </div>
                    )
                  })
                ) : (
                  <div className="text-center py-8 bg-gray-50 rounded-xl mb-3">
                    <AlertCircle className="h-8 w-8 text-gray-300 mx-auto mb-2" />
                    <p className="text-gray-500">No automations set up yet</p>
                    <p className="text-sm text-gray-400">Create your first automation to get started</p>
                  </div>
                )}

                <div className="mt-6 pt-6 border-t border-gray-100">
                  <p className="text-sm font-medium text-gray-500 mb-3">Suggested Automations:</p>
                  <div className="space-y-3">
                    {defaultAutomationTemplates
                      .filter((template) => template.trigger !== "FILL_QUIET_CLASSES" || fillQuietClassesAvailable === true)
                      .map((template, idx) => {
                      const Icon = template.icon
                      return (
                        <Link
                          key={idx}
                          href={"href" in template && template.href ? template.href : `/studio/marketing/automations/new?trigger=${template.trigger}`}
                          className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between p-4 border border-dashed border-gray-200 rounded-xl hover:border-violet-300 hover:bg-violet-50/50 transition-colors group"
                        >
                          <div className="flex items-center gap-4">
                            <div className={`w-10 h-10 rounded-lg ${template.iconBg} flex items-center justify-center`}>
                              <Icon className="h-5 w-5 text-gray-600" />
                            </div>
                            <div>
                              <div className="flex items-center gap-2">
                                <p className="font-medium text-gray-900">{template.title}</p>
                                <div className="flex gap-1">
                                  {template.emailEnabled && (
                                    <Badge variant="secondary" className="text-xs bg-violet-100 text-violet-700 border-0">
                                      <Mail className="h-3 w-3 mr-1" />
                                      Email
                                    </Badge>
                                  )}
                                  {template.smsEnabled && (
                                    <Badge variant="secondary" className="text-xs bg-blue-100 text-blue-700 border-0">
                                      <MessageSquare className="h-3 w-3 mr-1" />
                                      SMS
                                    </Badge>
                                  )}
                                </div>
                              </div>
                              <p className="text-sm text-gray-500">{template.description}</p>
                            </div>
                          </div>
                          <Button variant="outline" size="sm" className="opacity-0 group-hover:opacity-100 transition-opacity">
                            <Plus className="h-4 w-4 mr-1" />
                            Set Up
                          </Button>
                        </Link>
                      )
                    })}
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Campaigns Tab */}
        <TabsContent value="campaigns">
          <Card className="border-0 shadow-sm">
            <CardContent className="p-6">
              <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h3 className="font-semibold text-gray-900">Campaigns</h3>
                  <p className="text-sm text-gray-500">One-time email and SMS campaigns</p>
                </div>
                <Link href="/studio/marketing/campaigns/new">
                  <Button className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto">
                    <Plus className="h-4 w-4 mr-2" />
                    New Campaign
                  </Button>
                </Link>
              </div>

              {campaigns.length > 0 ? (
                <div className="space-y-3">
                  {campaigns.map((campaign) => (
                    <Link 
                      key={campaign.id} 
                      href={`/studio/marketing/campaigns/${campaign.id}`}
                      className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between p-4 bg-gray-50 rounded-xl hover:bg-gray-100 transition-colors group"
                    >
                      <div className="flex items-center gap-4">
                        <div className={`w-10 h-10 rounded-lg flex items-center justify-center ${
                          campaign.channel === "EMAIL" ? "bg-violet-100" : "bg-blue-100"
                        }`}>
                          {campaign.channel === "EMAIL" ? (
                            <Mail className="h-5 w-5 text-violet-600" />
                          ) : (
                            <MessageSquare className="h-5 w-5 text-blue-600" />
                          )}
                        </div>
                        <div>
                          <p className="font-medium text-gray-900">{campaign.name}</p>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1">
                            {campaign.status === "DRAFT" ? (
                              <span className="text-xs text-gray-500" aria-live="polite">
                                {typeof draftAudienceCounts[campaign.id] === "number"
                                  ? `${draftAudienceCounts[campaign.id]} eligible ${draftAudienceCounts[campaign.id] === 1 ? "recipient" : "recipients"}`
                                  : draftAudienceCounts[campaign.id] === "unavailable"
                                    ? "Audience unavailable"
                                    : "Checking recipients…"}
                              </span>
                            ) : campaign.status === "SCHEDULED" && campaign.scheduledAt ? (
                              <span className="text-xs text-gray-500 flex items-center gap-1">
                                <Clock className="h-3 w-3" />
                                {formatLocalDateTime(new Date(campaign.scheduledAt))}
                              </span>
                            ) : campaign.status === "SENT" || (campaign.status === "SENDING" && campaign.sentCount > 0) ? (
                              <CampaignRowStats campaign={campaign} />
                            ) : (
                              <span className="text-xs text-gray-500">
                                {campaign.totalRecipients} recipients
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        <Badge 
                          className={
                            campaign.status === "SENT" ? "bg-emerald-100 text-emerald-700" :
                            campaign.status === "SCHEDULED" ? "bg-blue-100 text-blue-700" :
                            campaign.status === "SENDING" ? "bg-amber-100 text-amber-700" :
                            campaign.status === "DRAFT" ? "bg-gray-100 text-gray-700" :
                            "bg-gray-100 text-gray-700"
                          }
                        >
                          {campaign.status.toLowerCase()}
                        </Badge>
                        <ChevronRight className="h-4 w-4 text-gray-400 opacity-0 group-hover:opacity-100 transition-opacity" />
                      </div>
                    </Link>
                  ))}
                </div>
              ) : (
                <div className="text-center py-12">
                  <Send className="h-12 w-12 text-gray-200 mx-auto mb-4" />
                  <p className="text-gray-500 mb-4">No campaigns yet</p>
                  <Link href="/studio/marketing/campaigns/new">
                    <Button className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto">
                      Create your first campaign
                    </Button>
                  </Link>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Segments Tab */}
        <TabsContent value="segments">
          <Card className="border-0 shadow-sm">
            <CardContent className="p-6">
              <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h3 className="font-semibold text-gray-900">Audience Segments</h3>
                  <p className="text-sm text-gray-500">Create and manage client segments for targeted campaigns</p>
                </div>
                <Link href="/studio/marketing/segments/new">
                  <Button className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto">
                    <Plus className="h-4 w-4 mr-2" />
                    New Segment
                  </Button>
                </Link>
              </div>

              <div className="space-y-3">
                {segmentsLoading && segments.length === 0 ? (
                  <div className="flex items-center justify-center gap-2 py-12 text-sm text-gray-500">
                    <Loader2 className="h-4 w-4 animate-spin text-violet-600" />
                    Counting your segments…
                  </div>
                ) : segments.length > 0 ? segments.map((segment) => {
                  const Icon = Filter
                  return (
                    <Link
                      key={segment.id}
                      href={`/studio/marketing/segments/${segment.id}`}
                      className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between p-4 border border-gray-100 rounded-xl hover:border-gray-200 hover:bg-gray-50/50 transition-colors group"
                    >
                      <div className="flex items-center gap-4">
                        <div className="w-10 h-10 rounded-lg bg-violet-50 flex items-center justify-center">
                          <Icon className="h-5 w-5 text-violet-600" />
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <p className="font-medium text-gray-900">{segment.name}</p>
                            <Badge variant="secondary" className="text-xs">
                              {segment.type}
                            </Badge>
                          </div>
                          <p className="text-sm text-gray-500">{segment.description || "Dynamic audience segment"}</p>
                          {segment.conditions && segment.conditions.length > 0 && (
                            <div className="flex gap-2 mt-1">
                              {segment.conditions.map((condition, i) => (
                                <span key={i} className="text-xs text-violet-600 bg-violet-50 px-2 py-0.5 rounded">
                                  {condition}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                        <div className="flex items-center gap-4">
                          {segment.countFailed ? (
                            <div className="text-right text-xs text-amber-700">
                              <p className="font-medium">Couldn&apos;t count this group</p>
                              <button
                                type="button"
                                className="underline"
                                onClick={(event) => {
                                  event.preventDefault()
                                  void fetchSegments()
                                }}
                              >
                                Try again
                              </button>
                            </div>
                          ) : (
                          <div className="text-right">
                          <p className="text-2xl font-bold text-gray-900">{segment.clientCount}</p>
                          <p className="text-xs text-gray-500">clients</p>
                        </div>
                          )}
                        <ChevronRight className="h-4 w-4 text-gray-400 opacity-0 group-hover:opacity-100 transition-opacity" />
                      </div>
                    </Link>
                  )
                }) : (
                  <div className="text-center py-12">
                    <Filter className="mx-auto mb-4 h-12 w-12 text-gray-200" />
                    <p className="text-gray-500 mb-2">No segments yet</p>
                    <p className="text-sm text-gray-400">Create your first dynamic audience segment to target campaigns and automations.</p>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Templates Tab */}
        <TabsContent value="templates">
          <Card className="border-0 shadow-sm">
            <CardContent className="p-6">
              <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h3 className="font-semibold text-gray-900">Message Templates</h3>
                  <p className="text-sm text-gray-500">Reusable templates for campaigns and automations</p>
                </div>
                <Link href="/studio/marketing/templates/new">
                  <Button className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto">
                    <Plus className="h-4 w-4 mr-2" />
                    New Template
                  </Button>
                </Link>
              </div>

              {templates.length > 0 ? (
                <>
                  {/* Email Templates */}
                  <div className="mb-8">
                    <h4 className="text-sm font-medium text-gray-700 mb-3 flex items-center gap-2">
                      <Mail className="h-4 w-4 text-violet-500" />
                      Email Templates
                    </h4>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {templates.filter(t => t.type === "EMAIL").map((template) => (
                        <Link
                          key={template.id}
                          href={`/studio/marketing/templates/${template.id}`}
                          className="p-4 border border-gray-100 rounded-xl hover:border-gray-200 hover:bg-gray-50/50 transition-colors group"
                        >
                          <div className="flex items-start justify-between mb-2">
                            <p className="font-medium text-gray-900">{template.name}</p>
                            <div className="flex items-center gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                              <button className="p-1.5 hover:bg-gray-200 rounded">
                                <Copy className="h-4 w-4 text-gray-400" />
                              </button>
                            </div>
                          </div>
                          {template.subject && (
                            <p className="text-sm text-gray-600 mb-1">
                              <span className="text-gray-400">Subject:</span> {template.subject}
                            </p>
                          )}
                          <p className="text-sm text-gray-500 line-clamp-2">{template.body}</p>
                          <p className="mt-3 text-xs text-gray-400">Used {template.usedCount || 0} times</p>
                        </Link>
                      ))}
                    </div>
                  </div>

                  {/* SMS Templates */}
                  <div>
                    <h4 className="text-sm font-medium text-gray-700 mb-3 flex items-center gap-2">
                      <MessageSquare className="h-4 w-4 text-blue-500" />
                      SMS Templates
                    </h4>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {templates.filter(t => t.type === "SMS").map((template) => (
                        <Link
                          key={template.id}
                          href={`/studio/marketing/templates/${template.id}`}
                          className="p-4 border border-gray-100 rounded-xl hover:border-gray-200 hover:bg-gray-50/50 transition-colors group"
                        >
                          <div className="flex items-start justify-between mb-2">
                            <p className="font-medium text-gray-900">{template.name}</p>
                            <div className="flex items-center gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                              <button className="p-1.5 hover:bg-gray-200 rounded">
                                <Copy className="h-4 w-4 text-gray-400" />
                              </button>
                            </div>
                          </div>
                          <p className="text-sm text-gray-500 line-clamp-2">{template.body}</p>
                          <p className="mt-3 text-xs text-gray-400">Used {template.usedCount || 0} times</p>
                        </Link>
                      ))}
                    </div>
                  </div>
                </>
              ) : (
                <div className="text-center py-12">
                  <FileText className="h-12 w-12 text-gray-200 mx-auto mb-4" />
                  <p className="text-gray-500 mb-4">No templates yet</p>
                  <Link href="/studio/marketing/templates/new">
                    <Button className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto">
                      Create your first template
                    </Button>
                  </Link>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Social Media Tab */}
        <TabsContent value="social">
          <Card className="border-0 shadow-sm">
            <CardContent className="p-6">
              <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h3 className="font-semibold text-gray-900">Social Media Marketing</h3>
                  <p className="text-sm text-gray-500">Training, automation tools, and tracking for Instagram & TikTok</p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                <Link href="/studio/marketing/social" className="block p-6 bg-gradient-to-br from-pink-50 to-violet-50 rounded-xl hover:shadow-md transition-shadow">
                  <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-pink-500 to-violet-500 flex items-center justify-center mb-4">
                    <Instagram className="h-6 w-6 text-white" />
                  </div>
                  <h4 className="font-semibold text-gray-900 mb-1">Training & Content</h4>
                  <p className="text-sm text-gray-600">Video courses on content creation, hooks, storytelling, and more</p>
                </Link>

                <Link href="/studio/marketing/social?tab=tools" className="block p-6 bg-gradient-to-br from-amber-50 to-orange-50 rounded-xl hover:shadow-md transition-shadow">
                  <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-amber-500 to-orange-500 flex items-center justify-center mb-4">
                    <Zap className="h-6 w-6 text-white" />
                  </div>
                  <h4 className="font-semibold text-gray-900 mb-1">Automation Tools</h4>
                  <p className="text-sm text-gray-600">Auto-reply to comments and DMs, build booking flows</p>
                </Link>

                <Link href="/studio/marketing/social?tab=tracking" className="block p-6 bg-gradient-to-br from-emerald-50 to-teal-50 rounded-xl hover:shadow-md transition-shadow">
                  <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-500 flex items-center justify-center mb-4">
                    <TrendingUp className="h-6 w-6 text-white" />
                  </div>
                  <h4 className="font-semibold text-gray-900 mb-1">Tracking & Analytics</h4>
                  <p className="text-sm text-gray-600">Track conversions from social with auto-generated links</p>
                </Link>
              </div>

              <div className="mt-6 text-center">
                <Link href="/studio/marketing/social">
                  <Button className="bg-gradient-to-r from-pink-500 to-violet-500 hover:from-pink-600 hover:to-violet-600">
                    Open Social Media Hub
                    <ChevronRight className="h-4 w-4 ml-2" />
                  </Button>
                </Link>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="offers">
          <OffersInMarketing onOpen={(href) => router.push(href)} />
        </TabsContent>
        <TabsContent value="app-notifications">
          <AppAnnouncements />
        </TabsContent>
      </Tabs>
    </div>
  )
}
