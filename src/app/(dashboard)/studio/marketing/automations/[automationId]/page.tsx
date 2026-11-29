"use client"

import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import { useEffect, useMemo, useState } from "react"
import { ArrowLeft, Loader2, Mail, MessageSquare, Plus, Settings2, Trash2 } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { AutomationPerformanceCards, EmailLinkClicksCard } from "@/components/studio/email-performance"
import type { EmailLinkClickSummaryRow } from "@/lib/marketing/email-link-clicks-logic"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { MarketingMessageComposer } from "@/components/studio/marketing-message-composer"
import { SegmentTargetPicker } from "@/components/studio/segment-target-picker"
import { AutomationTestSend } from "@/components/studio/automation-test-send"
import {
  AbTestVersionB,
  emailVersionFromSaved,
  emailVersionHtml,
  emailVersionIsComplete,
  type EmailVersionForm,
} from "@/components/studio/ab-test-version-b"
import { useSpecialOfferLinks } from "@/components/studio/use-special-offer-links"
import { usePersonalReferralLinkAvailable } from "@/components/studio/use-personal-referral-link"
import { EmailSalesCard } from "@/components/studio/email-sales-card"
import { EmailRecipientsCard } from "@/components/studio/email-recipients-card"
import { AutomationStatusBanner, AutomationSwitchOnDialog } from "@/components/studio/automation-status-controls"
import { describeSwitchOnAudience, isAutomationOn } from "@/lib/marketing/automation-status"
import {
  DELAY_UNIT_OPTIONS,
  DelayUnit,
  formatDelayLabel,
  splitDelayMinutes,
  toDelayMinutes,
} from "@/lib/automation-delay"
import {
  buildMarketingEmailHtml,
  parseMarketingEmailBuilderDocument,
  parseMarketingEmailGeneratedMetadata,
  type MarketingPreviewBranding,
} from "@/lib/marketing-message-preview"
import {
  describeUnsupportedAutomationVariables,
  findUnsupportedAutomationVariables,
  getAutomationPresetKeys,
  getAutomationUrlVariableTokens,
  getAutomationVariableTokens,
} from "@/lib/marketing/automation-variables"
import {
  FILL_QUIET_CLASSES_DEFAULTS,
  normalizeFillQuietClassesSettings,
  type FillQuietClassesSettings,
} from "@/lib/marketing/fill-quiet-classes"
import { FillQuietClassesSettingsPanel, useFillQuietClassesAvailable } from "@/components/studio/fill-quiet-classes-settings"

type StepForm = {
  id: string
  channel: "EMAIL" | "SMS"
  delayValue: number
  delayUnit: DelayUnit
  subject: string
  // The grey line shown next to the subject in the inbox. Saved inside the email design.
  preheader: string
  body: string
  htmlBody: string
  emailMode: "builder" | "plain" | "html"
  // A/B test: version B of this email, sent to half the people.
  abEnabled?: boolean
  versionB?: EmailVersionForm | null
}

type Location = {
  id: string
  name: string
  isActive?: boolean
}

type SegmentOption = {
  id: string
  name: string
  clientCount: number
}

type FormTemplateOption = {
  id: string
  title: string
  type: string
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

type AutomationResponse = {
  id: string
  name: string
  trigger:
    | "REVIEW_REQUEST"
    | "WELCOME"
    | "BOOKING_CONFIRMED"
    | "BOOKING_CANCELLED"
    | "CLASS_REMINDER"
    | "CLASS_FOLLOWUP"
    | "CLIENT_INACTIVE"
    | "BIRTHDAY"
    | "MEMBERSHIP_EXPIRING"
    | "SIGNUP_NO_BOOKING"
    | "SEGMENT_JOINED"
    | "CREDITS_LOW"
    | "FILL_QUIET_CLASSES"
  status: "DRAFT" | "ACTIVE" | "PAUSED" | "ARCHIVED"
  triggerDays: number | null
  reminderHours: number | null
  reviewRequestFrequency?: number | null
  creditsThreshold?: number | null
  fillClassSettings?: unknown
  locationId: string | null
  segmentId?: string | null
  segment?: {
    id: string
    name: string
  } | null
  segments?: Array<{
    id: string
    name: string
  }>
  formTemplate?: {
    id: string
    title: string
    type: string
  } | null
  stopOnBooking?: boolean
  stopOnReply?: boolean
  channel: "EMAIL" | "SMS"
  subject: string | null
  body: string
  steps?: Array<{
    id: string
    order: number
    channel: "EMAIL" | "SMS"
    subject: string | null
    body: string
    htmlBody: string | null
    delayMinutes: number
    variantB?: { subject: string | null; body: string; htmlBody: string | null } | null
  }>
  triggerDelay?: number
}

// Triggers whose emails stop when the customer books (the same list the automation worker uses).
const STOP_ON_BOOKING_TRIGGER_VALUES: readonly string[] = [
  "WELCOME",
  "CLIENT_INACTIVE",
  "BIRTHDAY",
  "MEMBERSHIP_EXPIRING",
  "BOOKING_CANCELLED",
  "SEGMENT_JOINED",
]

const TRIGGERS = [
  { value: "REVIEW_REQUEST", label: "Review Request" },
  { value: "WELCOME", label: "Client Signs Up" },
  { value: "SIGNUP_NO_BOOKING", label: "Signed Up, No Booking" },
  { value: "SEGMENT_JOINED", label: "Joins a Segment" },
  { value: "BOOKING_CONFIRMED", label: "Booking Confirmed" },
  { value: "BOOKING_CANCELLED", label: "Booking Cancelled" },
  { value: "CLASS_REMINDER", label: "Class Reminder" },
  { value: "CLASS_FOLLOWUP", label: "Class Follow-up" },
  { value: "CLIENT_INACTIVE", label: "Client Inactive" },
  { value: "BIRTHDAY", label: "Birthday" },
  { value: "MEMBERSHIP_EXPIRING", label: "Membership Expiring" },
  { value: "CREDITS_LOW", label: "Class Pack Running Low" },
  { value: "FILL_QUIET_CLASSES", label: "Fill Quiet Classes" },
] as const

function getDefaultStep(index = 0): StepForm {
  return {
    id: `step-${index + 1}`,
    channel: "EMAIL",
    delayValue: 1,
    delayUnit: "minutes",
    subject: "",
    body: "",
    preheader: "",
    htmlBody: "",
    emailMode: "builder",
  }
}

export default function AutomationConfigPage() {
  // Read the id straight from the address: waiting on the params promise made the server stream the
  // loading placeholder first, and React then holds the real page back ~300 ms so it doesn't flash.
  const { automationId } = useParams<{ automationId: string }>()
  const router = useRouter()

  const [name, setName] = useState("")
  const [trigger, setTrigger] = useState<(typeof TRIGGERS)[number]["value"]>("WELCOME")
  const [status, setStatus] = useState<"DRAFT" | "ACTIVE" | "PAUSED" | "ARCHIVED">("DRAFT")
  const [triggerDays, setTriggerDays] = useState(30)
  const [signupWaitDays, setSignupWaitDays] = useState(3)
  const [reminderHours, setReminderHours] = useState(24)
  const [reviewRequestFrequency, setReviewRequestFrequency] = useState(5)
  const [creditsThreshold, setCreditsThreshold] = useState(1)
  const [fillClassSettings, setFillClassSettings] = useState<FillQuietClassesSettings>(FILL_QUIET_CLASSES_DEFAULTS)
  const fillAvailable = useFillQuietClassesAvailable()
  const isFillTrigger = trigger === "FILL_QUIET_CLASSES"
  const offerLinks = useSpecialOfferLinks()
  const personalReferralLink = usePersonalReferralLinkAvailable()
  const [stopOnBooking, setStopOnBooking] = useState(true)
  const [stopOnReply, setStopOnReply] = useState(false)
  const [repeatOnRejoin, setRepeatOnRejoin] = useState(false)
  const [locationId, setLocationId] = useState<string>("all")
  const [segmentIds, setSegmentIds] = useState<string[]>([])
  const [formTemplateId, setFormTemplateId] = useState<string>("none")
  const [steps, setSteps] = useState<StepForm[]>([getDefaultStep(0)])
  const [locations, setLocations] = useState<Location[]>([])
  const [segments, setSegments] = useState<SegmentOption[]>([])
  const [formTemplates, setFormTemplates] = useState<FormTemplateOption[]>([])
  const [branding, setBranding] = useState<MarketingPreviewBranding | null>(null)

  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [confirmSwitchOn, setConfirmSwitchOn] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [performance, setPerformance] = useState<{
    channel: "EMAIL" | "SMS"
    totalSent: number
    totalDelivered: number
    totalOpened: number
    totalClicked: number
    linkClicks: EmailLinkClickSummaryRow[]
  } | null>(null)

  const locationOptions = useMemo(
    () => [{ id: "all", name: "All locations" }, ...locations.filter((loc) => loc.isActive !== false)],
    [locations]
  )

  useEffect(() => {
    let cancelled = false
    // Every request starts at once, but only the automation itself holds the page back: the pickers
    // (locations, groups, forms) and the branding for the preview fill in as they arrive. The
    // automation and its group counts always come fresh, never from the dashboard cache.
    const loadInto = <T,>(url: string, init: RequestInit | undefined, apply: (data: T) => void) => {
      fetch(url, init)
        .then(async (res) => {
          if (!res.ok) return
          const data = (await res.json()) as T
          if (!cancelled) apply(data)
        })
        .catch((err) => console.error(`Failed to load ${url}`, err))
    }

    loadInto<Location[]>("/api/studio/locations", undefined, (data) => setLocations(Array.isArray(data) ? data : []))
    loadInto<{ segments?: SegmentOption[] }>("/api/studio/segments", { cache: "no-store" }, (data) => setSegments(data.segments || []))
    loadInto<{ templates?: Array<{ id: string; title: string; type: string; status?: string }> }>("/api/studio/forms", undefined, (data) => {
      setFormTemplates(
        Array.isArray(data.templates)
          ? data.templates
              .filter((template: { status?: string }) => template.status === "PUBLISHED")
              .map((template: { id: string; title: string; type: string }) => ({
                id: template.id,
                title: template.title,
                type: template.type,
              }))
          : []
      )
    })
    loadInto<StudioSettingsResponse>("/api/studio/settings", undefined, (settings) => {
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

    async function load() {
      try {
        const automationRes = await fetch(`/api/studio/automations/${automationId}`, { cache: "no-store" })
        if (cancelled) return

        if (!automationRes.ok) {
          setError("Failed to load automation")
          return
        }

        const automationData = await automationRes.json()
        const automation = automationData.automation as AutomationResponse

        setName(automation.name)
        setTrigger(automation.trigger)
        setStatus(automation.status)
        setTriggerDays(automation.triggerDays ?? 30)
        setSignupWaitDays(automation.triggerDays ?? 3)
        setReminderHours(automation.reminderHours ?? 24)
        setReviewRequestFrequency((automation as AutomationResponse & { reviewRequestFrequency?: number | null }).reviewRequestFrequency ?? 5)
        setCreditsThreshold(automation.creditsThreshold ?? 1)
        setFillClassSettings(normalizeFillQuietClassesSettings(automation.fillClassSettings))
        setStopOnBooking(Boolean(automation.stopOnBooking))
        setStopOnReply(Boolean(automation.stopOnReply))
        setRepeatOnRejoin(Boolean((automation as AutomationResponse & { repeatOnRejoin?: boolean }).repeatOnRejoin))
        setLocationId(automation.locationId ?? "all")
        setSegmentIds(
          Array.isArray(automation.segments) && automation.segments.length > 0
            ? automation.segments.map((segment) => segment.id)
            : automation.segmentId
              ? [automation.segmentId]
              : []
        )
        setFormTemplateId(automation.formTemplate?.id || "none")
        const sentSoFar = automation as AutomationResponse & {
          channel?: "EMAIL" | "SMS"
          totalSent?: number
          totalDelivered?: number
          totalOpened?: number
          totalClicked?: number
          linkClicks?: EmailLinkClickSummaryRow[]
        }
        setPerformance({
          channel: sentSoFar.channel === "SMS" ? "SMS" : "EMAIL",
          totalSent: sentSoFar.totalSent ?? 0,
          totalDelivered: sentSoFar.totalDelivered ?? 0,
          totalOpened: sentSoFar.totalOpened ?? 0,
          totalClicked: sentSoFar.totalClicked ?? 0,
          linkClicks: sentSoFar.linkClicks ?? [],
        })

        const normalizedSteps =
          Array.isArray(automation.steps) && automation.steps.length > 0
            ? [...automation.steps]
                .sort((a, b) => a.order - b.order)
                .map((loadedStep, index) => {
                  const splitDelay = splitDelayMinutes(Number(loadedStep.delayMinutes || 0))
                  return {
                    id: loadedStep.id || `step-${index + 1}`,
                    channel: loadedStep.channel,
                    delayValue: Math.max(1, splitDelay.value),
                    delayUnit: splitDelay.unit,
                    subject: loadedStep.subject || "",
                    preheader: parseMarketingEmailGeneratedMetadata(loadedStep.htmlBody)?.preheader || "",
                    body: loadedStep.body || "",
                    htmlBody: loadedStep.htmlBody || "",
                    emailMode: loadedStep.htmlBody
                      ? parseMarketingEmailBuilderDocument(loadedStep.htmlBody)
                        ? "builder"
                        : "html"
                      : "plain",
                    abEnabled: Boolean(loadedStep.variantB),
                    versionB: emailVersionFromSaved(loadedStep.variantB),
                  } as StepForm
                })
            : (() => {
                const splitDelay = splitDelayMinutes(Number(automation.triggerDelay || 0))
                return [
                  {
                    id: "step-1",
                    channel: automation.channel,
                    delayValue: Math.max(1, splitDelay.value),
                    delayUnit: splitDelay.unit,
                    subject: automation.subject || "",
                    preheader: "",
                    body: automation.body || "",
                    htmlBody: "",
                    emailMode: "builder",
                  } satisfies StepForm,
                ]
              })()

        setSteps(normalizedSteps)
      } catch (err) {
        console.error("Failed to load automation", err)
        if (!cancelled) setError("Failed to load automation")
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    load()
    return () => {
      cancelled = true
    }
  }, [automationId])

  const updateStep = (stepId: string, patch: Partial<StepForm>) => {
    setSteps((prev) => prev.map((step) => (step.id === stepId ? { ...step, ...patch } : step)))
  }

  const addStep = () => {
    setSteps((prev) => [...prev, getDefaultStep(prev.length)])
  }

  const removeStep = (stepId: string) => {
    setSteps((prev) => {
      if (prev.length <= 1) return prev
      return prev.filter((step) => step.id !== stepId)
    })
  }

  // Variables depend on the trigger: class details only exist when the automation
  // is tied to a booking, and a review link only after a class.
  const availableVariables = useMemo(() => getAutomationVariableTokens(trigger), [trigger])
  const availableUrlVariables = useMemo(() => getAutomationUrlVariableTokens(trigger), [trigger])
  const availablePresets = useMemo(() => getAutomationPresetKeys(trigger), [trigger])
  const unsupportedVariablesByStep = useMemo(
    () =>
      new Map(
        steps.map((step) => [
          step.id,
          findUnsupportedAutomationVariables(trigger, [
            step.subject,
            step.body,
            step.htmlBody,
            ...(step.abEnabled && step.versionB ? [step.versionB.subject, step.versionB.body, step.versionB.htmlBody] : []),
          ]),
        ])
      ),
    [steps, trigger]
  )
  const hasUnsupportedVariables = [...unsupportedVariablesByStep.values()].some((keys) => keys.length > 0)
  const needsSegment = trigger === "SEGMENT_JOINED" && segmentIds.length === 0
  const fillNeedsOneEmail = isFillTrigger && (steps.length !== 1 || steps[0]?.channel !== "EMAIL")
  // "Fill quiet classes" is only offered once CURRENT has switched it on (or when this automation already is one).
  const triggerOptions = TRIGGERS.filter(
    (option) => option.value !== "FILL_QUIET_CLASSES" || fillAvailable === true || isFillTrigger
  )

  const canSave =
    name.trim().length > 0 &&
    steps.length > 0 &&
    !fillNeedsOneEmail &&
    !hasUnsupportedVariables &&
    !needsSegment &&
    steps.every((step) => {
      if (!step.body.trim()) return false
      if (step.channel === "EMAIL" && !step.subject.trim()) return false
      if (step.channel === "EMAIL" && step.abEnabled && !emailVersionIsComplete(step.versionB)) return false
      if (step.delayValue <= 0) return false
      return true
    })

  const stopRules: string[] = []
  if (stopOnBooking && STOP_ON_BOOKING_TRIGGER_VALUES.includes(trigger)) stopRules.push("books")
  if (stopOnReply) stopRules.push("replies")
  const stopRuleSummary = stopRules.length > 0 ? `Stops when client ${stopRules.join(" or ")}` : "No stop rules"

  // What is saved as the email's HTML, and what a test sends: the same thing.
  const stepHtmlBody = (step: StepForm) =>
    step.channel === "EMAIL"
      ? step.emailMode === "html"
        ? step.htmlBody
        : step.htmlBody || buildMarketingEmailHtml({ subject: step.subject, preheader: step.preheader, body: step.body, branding })
      : null
  const triggerDaysValue =
    trigger === "CLIENT_INACTIVE" || trigger === "MEMBERSHIP_EXPIRING"
      ? triggerDays
      : trigger === "SIGNUP_NO_BOOKING"
        ? signupWaitDays
        : undefined

  // On/off is never part of a save: only "Switch on" and "Switch off" change it.
  const buildPayload = () => ({
    name: name.trim(),
    trigger,
    triggerDays: triggerDaysValue,
    reminderHours: trigger === "CLASS_REMINDER" ? reminderHours : undefined,
    reviewRequestFrequency: trigger === "REVIEW_REQUEST" ? reviewRequestFrequency : undefined,
    creditsThreshold: trigger === "CREDITS_LOW" ? creditsThreshold : undefined,
    fillClassSettings: isFillTrigger ? fillClassSettings : undefined,
    locationId: locationId === "all" ? null : locationId,
      segmentIds,
      formTemplateId: formTemplateId === "none" ? null : formTemplateId,
      stopOnBooking,
    stopOnReply,
    repeatOnRejoin: trigger === "SEGMENT_JOINED" && repeatOnRejoin,
    replaceAllSteps: true,
    steps: steps.map((step, index) => ({
        id: step.id || `step-${index + 1}`,
        order: index,
        channel: step.channel,
        subject: step.channel === "EMAIL" ? step.subject.trim() : null,
        body: step.body,
        htmlBody: stepHtmlBody(step),
        delayMinutes: toDelayMinutes(step.delayValue, step.delayUnit),
        variantB:
          step.channel === "EMAIL" && step.abEnabled && step.versionB
            ? { subject: step.versionB.subject.trim(), body: step.versionB.body, htmlBody: emailVersionHtml(step.versionB, branding) }
            : null,
      })),
  })

  const saveForm = async () => {
    if (!canSave) {
      setError("Complete all required fields before saving")
      return false
    }

    setError(null)
    try {
      const res = await fetch(`/api/studio/automations/${automationId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildPayload()),
      })

      if (!res.ok) {
        const data = await res.json().catch(() => null)
        setError(data?.error || "Failed to save automation")
        return false
      }
      return true
    } catch (err) {
      console.error("Failed to save automation", err)
      setError("Failed to save automation")
      return false
    }
  }

  const handleSave = async () => {
    setSaving(true)
    try {
      if (await saveForm()) router.push("/studio/marketing?tab=automations")
    } finally {
      setSaving(false)
    }
  }

  // Switching on saves what is on screen first, so customers get exactly what was tested.
  const handleSwitchOn = async () => {
    setSwitching(true)
    setNotice(null)
    try {
      if (!(await saveForm())) return
      const res = await fetch(`/api/studio/automations/${automationId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "activate" }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => null)
        setError(data?.error || "Your changes were saved, but the automation could not be switched on. Try again.")
        return
      }
      setStatus("ACTIVE")
      setNotice("Switched on. It is now sending to customers.")
    } finally {
      setSwitching(false)
      setConfirmSwitchOn(false)
    }
  }

  const handleSwitchOff = async () => {
    setSwitching(true)
    setNotice(null)
    setError(null)
    try {
      const res = await fetch(`/api/studio/automations/${automationId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "pause" }),
      })
      if (!res.ok) {
        setError("The automation could not be switched off. Try again.")
        return
      }
      setStatus("PAUSED")
      setNotice("Switched off. Nobody receives this email now, and anything waiting to send was cancelled.")
    } finally {
      setSwitching(false)
    }
  }

  const handleDelete = async () => {
    const confirmed = window.confirm("Delete this automation? This cannot be undone.")
    if (!confirmed) return

    setDeleting(true)
    setError(null)

    try {
      const res = await fetch(`/api/studio/automations/${automationId}`, { method: "DELETE" })
      if (!res.ok) {
        const data = await res.json().catch(() => null)
        setError(data?.error || "Failed to delete automation")
        return
      }
      router.push("/studio/marketing?tab=automations")
    } catch (err) {
      console.error("Failed to delete automation", err)
      setError("Failed to delete automation")
    } finally {
      setDeleting(false)
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:p-8 flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-violet-600" />
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:p-8">
      <div className="mb-8">
        <Link href="/studio/marketing?tab=automations" className="mb-4 inline-flex items-center gap-2 text-sm text-gray-500 hover:text-gray-900">
          <ArrowLeft className="h-4 w-4" />
          Back to Marketing
        </Link>
        <h1 className="text-2xl font-bold text-gray-900">Edit Automation</h1>
        <p className="mt-1 text-gray-500">Update trigger rules, timing, and message content.</p>
      </div>

      <div className="max-w-[1600px] space-y-6">
        <AutomationStatusBanner
          status={status}
          busy={switching}
          onSwitchOn={() => {
            if (!canSave) {
              setError("Complete all required fields before switching this on")
              return
            }
            setConfirmSwitchOn(true)
          }}
          onSwitchOff={handleSwitchOff}
        />
        {notice ? <p className="text-sm text-emerald-700" role="status">{notice}</p> : null}
        <AutomationSwitchOnDialog
          open={confirmSwitchOn}
          name={name.trim()}
          audience={describeSwitchOnAudience({
            trigger,
            triggerDays: triggerDaysValue,
            reminderHours,
            creditsThreshold,
            fillClassSettings,
            hasSegments: segmentIds.length > 0,
          })}
          busy={switching}
          confirmLabel="Save and switch on"
          onCancel={() => setConfirmSwitchOn(false)}
          onConfirm={() => void handleSwitchOn()}
        />
        {performance && performance.channel === "EMAIL" && performance.totalSent > 0 ? (
          <>
            <AutomationPerformanceCards
              totalSent={performance.totalSent}
              totalDelivered={performance.totalDelivered}
              totalOpened={performance.totalOpened}
              totalClicked={performance.totalClicked}
            />
            <EmailLinkClicksCard rows={performance.linkClicks} />
            <EmailSalesCard kind="automation" id={automationId} />
            <EmailRecipientsCard kind="automation" id={automationId} name={name} />
          </>
        ) : null}
        <Card className="border-0 shadow-sm">
          <CardContent className="space-y-5 p-6">
            <div className="flex items-center gap-2">
              <Settings2 className="h-5 w-5 text-violet-600" />
              <h2 className="text-lg font-semibold text-gray-900">Automation Settings</h2>
            </div>

            <div className="space-y-2">
              <Label htmlFor="automation-name">Automation Name</Label>
              <Input id="automation-name" value={name} onChange={(e) => setName(e.target.value)} />
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label>Trigger</Label>
                <Select value={trigger} onValueChange={(value) => setTrigger(value as (typeof TRIGGERS)[number]["value"])}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {triggerOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label>Location</Label>
                <Select value={locationId} onValueChange={setLocationId}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {locationOptions.map((option) => (
                      <SelectItem key={option.id} value={option.id}>
                        {option.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {trigger === "SIGNUP_NO_BOOKING" && (
              <div className="space-y-3 rounded-lg border border-teal-200 bg-teal-50 p-4">
                <div>
                  <p className="text-sm font-semibold text-teal-900">Trigger setting</p>
                  <p className="text-xs text-teal-700">
                    Starts this many days after someone signs up, but only if they still have no booking. It stops by
                    itself the moment they book.
                  </p>
                </div>
                <div className="space-y-2">
                  <Label>Days after sign-up</Label>
                  <Input
                    type="number"
                    value={signupWaitDays}
                    onChange={(e) => setSignupWaitDays(Math.min(90, Math.max(0, Number(e.target.value || 0))))}
                    min={0}
                    max={90}
                    className="w-full max-w-[220px] bg-white"
                  />
                  <p className="text-xs text-teal-700">
                    Applies to new sign-ups, plus anyone who signed up in the last {signupWaitDays}{" "}
                    {signupWaitDays === 1 ? "day" : "days"} and hasn&apos;t booked. Older sign-ups are never emailed.
                  </p>
                </div>
              </div>
            )}

            {trigger === "SEGMENT_JOINED" && (
              <div className="space-y-3 rounded-lg border border-sky-200 bg-sky-50 p-4">
                <div>
                  <p className="text-sm font-semibold text-sky-900">Trigger setting</p>
                  <p className="text-xs text-sky-700">
                    Choose the segment to watch. The sequence starts when a client newly matches it. People already in
                    the segment when you switch this on are not emailed, and editing the segment&apos;s rules never emails
                    everyone who suddenly matches. Segments are re-checked every 10 minutes.
                  </p>
                </div>
                <SegmentTargetPicker
                  options={segments}
                  selectedIds={segmentIds}
                  onChange={setSegmentIds}
                  description="Pick one or more saved segments. Joining any of them starts the sequence."
                  emptyStateLabel="No segment chosen yet"
                  emptyStateDescription="This trigger needs at least one segment."
                  helperText="Create segments under Marketing, Segments."
                  variant="compact"
                />
                {needsSegment && <p className="text-xs font-medium text-red-600">Choose at least one segment to save.</p>}
                <div className="flex flex-col gap-3 rounded-lg border border-sky-200 bg-white p-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-sm font-medium text-sky-900">Send again if they leave the group and later rejoin</p>
                    <p className="text-xs text-sky-700">
                      {repeatOnRejoin
                        ? "On: someone who leaves the group and joins again gets this again."
                        : "Off: each person gets this once, even if they leave the group and join again."}
                    </p>
                  </div>
                  <Switch checked={repeatOnRejoin} onCheckedChange={setRepeatOnRejoin} aria-label="Send again if they leave the group and later rejoin" />
                </div>
              </div>
            )}

            {(trigger === "CLIENT_INACTIVE" || trigger === "MEMBERSHIP_EXPIRING") && (
              <div className="space-y-3 rounded-lg border border-amber-200 bg-amber-50 p-4">
                <div>
                  <p className="text-sm font-semibold text-amber-900">Trigger setting</p>
                  <p className="text-xs text-amber-700">
                    {trigger === "CLIENT_INACTIVE"
                      ? "Choose how long a client must be inactive before this automation starts."
                      : "Choose how many days before a membership expires this automation starts."}
                  </p>
                </div>
                <div className="space-y-2">
                  <Label>{trigger === "CLIENT_INACTIVE" ? "Inactive days" : "Days before expiry"}</Label>
                  <Input
                    type="number"
                    value={triggerDays}
                    onChange={(e) => setTriggerDays(Math.max(1, Number(e.target.value || 1)))}
                    min={1}
                    max={365}
                    className="w-full max-w-[220px] bg-white"
                  />
                </div>
              </div>
            )}

            {trigger === "CLASS_REMINDER" && (
              <div className="space-y-3 rounded-lg border border-blue-200 bg-blue-50 p-4">
                <div>
                  <p className="text-sm font-semibold text-blue-900">Trigger setting</p>
                  <p className="text-xs text-blue-700">Choose how long before class starts this reminder is queued.</p>
                </div>
                <div className="space-y-2">
                  <Label>Hours before class</Label>
                  <Input
                    type="number"
                    value={reminderHours}
                    onChange={(e) => setReminderHours(Math.max(1, Number(e.target.value || 1)))}
                    min={1}
                    max={168}
                    className="w-full max-w-[220px] bg-white"
                  />
                </div>
              </div>
            )}

            {trigger === "CREDITS_LOW" && (
              <div className="space-y-3 rounded-lg border border-emerald-200 bg-emerald-50 p-4">
                <div>
                  <p className="text-sm font-semibold text-emerald-900">Trigger setting</p>
                  <p className="text-xs text-emerald-700">
                    Sends after a booking with a class pack leaves the customer with this many credits or fewer, counting
                    all their credits. Once per pack, and not sent if they have bought more credits by the time it is due.
                  </p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="credits-threshold">Credits left</Label>
                  <Input
                    id="credits-threshold"
                    type="number"
                    value={creditsThreshold}
                    onChange={(e) => setCreditsThreshold(Math.min(20, Math.max(0, Math.floor(Number(e.target.value || 0)))))}
                    min={0}
                    max={20}
                    className="w-full max-w-[220px] bg-white"
                  />
                  <p className="text-xs text-emerald-700">
                    Example: 1 sends when they book the second-to-last class of their pack. You can use {"{creditsLeft}"},{" "}
                    {"{packName}"} and {"{packExpiryDate}"} in the message.
                  </p>
                </div>
              </div>
            )}

            {isFillTrigger && (
              <FillQuietClassesSettingsPanel
                value={fillClassSettings}
                onChange={setFillClassSettings}
                locationId={locationId === "all" ? null : locationId}
                segmentIds={segmentIds}
              />
            )}

            {trigger === "REVIEW_REQUEST" && (
              <div className="space-y-3 rounded-lg border border-amber-200 bg-amber-50 p-4">
                <div>
                  <p className="text-sm font-semibold text-amber-900">Trigger setting</p>
                  <p className="text-xs text-amber-700">
                    Asks for a review of the teacher after a class marked as attended. Only classes from the last few days count, so switching this on never emails anyone about old classes.
                  </p>
                </div>
                <div className="space-y-2">
                  <Label>Send after every X attended classes</Label>
                  <Input
                    type="number"
                    value={reviewRequestFrequency}
                    onChange={(e) => setReviewRequestFrequency(Math.max(1, Number(e.target.value || 1)))}
                    min={1}
                    max={100}
                    className="w-full max-w-[220px] bg-white"
                  />
                  <p className="text-xs text-amber-700">
                    This fires on the matching class milestones for each client and sends them to the teacher review page.
                  </p>
                </div>
              </div>
            )}

            {trigger !== "SEGMENT_JOINED" && (
            <SegmentTargetPicker
              options={segments}
              selectedIds={segmentIds}
              onChange={setSegmentIds}
              description="Choose one or more saved audience segments for this automation."
              emptyStateLabel="All matching clients"
              emptyStateDescription="Leave segments off to send to everyone who matches this automation trigger."
              helperText="Pick multiple saved segments to target the combined audience, or leave them all off to target everyone who matches the trigger."
              variant="compact"
            />
            )}

            <div className="space-y-2">
              <Label>Linked Form / Waiver</Label>
              <Select value={formTemplateId} onValueChange={setFormTemplateId}>
                <SelectTrigger>
                  <SelectValue placeholder="No linked form" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No linked form</SelectItem>
                  {formTemplates.map((template) => (
                    <SelectItem key={template.id} value={template.id}>
                      {template.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-gray-500">
                When selected, this automation will attach a signing link automatically to the client message.
              </p>
            </div>

            {!isFillTrigger && (
            <div className="space-y-3 rounded-lg border border-emerald-200 bg-emerald-50 p-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-emerald-900">Stop chain conditions</p>
                  <p className="text-xs text-emerald-700">Control when this automation should stop sending future steps.</p>
                </div>
                <Badge className="border-0 bg-white/80 text-emerald-800">{stopRuleSummary}</Badge>
              </div>

              {/* Emails about a booking (reminders, follow-ups, review requests, running low) never stop on a booking. */}
              {STOP_ON_BOOKING_TRIGGER_VALUES.includes(trigger) ? (
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-medium text-emerald-900">Stop if client books</p>
                  <p className="text-xs text-emerald-700">
                    If the client books after entering this chain, all unsent steps are cancelled immediately.
                  </p>
                </div>
                <Switch checked={stopOnBooking} onCheckedChange={setStopOnBooking} />
              </div>
              ) : null}

              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-medium text-emerald-900">Stop if client replies</p>
                  <p className="text-xs text-emerald-700">
                    If the client replies to any automation email in this chain, all unsent follow-up steps are cancelled.
                  </p>
                </div>
                <Switch checked={stopOnReply} onCheckedChange={setStopOnReply} />
              </div>
            </div>
            )}
          </CardContent>
        </Card>

        <Card className="border-0 shadow-sm">
          <CardContent className="space-y-5 p-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <h2 className="text-lg font-semibold text-gray-900">{isFillTrigger ? "Email" : "Sequence Steps"}</h2>
              {isFillTrigger ? null : (
                <Button type="button" variant="outline" onClick={addStep} className="w-full sm:w-auto">
                  <Plus className="mr-2 h-4 w-4" />
                  Add Step
                </Button>
              )}
            </div>

            <div className="space-y-4">
              {steps.map((step, index) => (
                <div key={step.id} className="rounded-xl border border-gray-200 bg-white p-4">
                  <div className="mb-4 flex items-center justify-between">
                    <p className="text-sm font-semibold text-gray-900">Step {index + 1}</p>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => removeStep(step.id)}
                      disabled={steps.length <= 1}
                      className="text-red-600 hover:bg-red-50 hover:text-red-700"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>

                  {isFillTrigger ? (
                    <p className="text-xs text-gray-500">
                      Sends as soon as a class running low is found, between 9am and 9pm. The button opens that
                      class&apos;s booking straight away.
                    </p>
                  ) : (
                  <>
                  <div className="grid gap-4 md:grid-cols-5">
                    <div className="space-y-2 md:col-span-2">
                      <Label>Channel</Label>
                      <Select
                        value={step.channel}
                        onValueChange={(value) =>
                          updateStep(step.id, {
                            channel: value as "EMAIL" | "SMS",
                            emailMode: value === "SMS" ? "plain" : step.emailMode,
                          })
                        }
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="EMAIL">
                            <div className="flex items-center gap-2">
                              <Mail className="h-4 w-4" />
                              Email
                            </div>
                          </SelectItem>
                          <SelectItem value="SMS">
                            <div className="flex items-center gap-2">
                              <MessageSquare className="h-4 w-4" />
                              SMS
                            </div>
                          </SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-2 md:col-span-2">
                      <Label>Send after trigger event</Label>
                      <div className="grid grid-cols-2 gap-2">
                        <Input
                          type="number"
                          value={step.delayValue}
                          min={1}
                          onChange={(e) => updateStep(step.id, { delayValue: Math.max(1, Number(e.target.value || 1)) })}
                        />
                        <Select
                          value={step.delayUnit}
                          onValueChange={(value) => updateStep(step.id, { delayUnit: value as DelayUnit })}
                        >
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {DELAY_UNIT_OPTIONS.map((option) => (
                              <SelectItem key={option} value={option}>
                                {option[0].toUpperCase() + option.slice(1)}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                  </div>

                  <p className="mt-2 text-xs text-gray-500">
                    Choose a delay greater than 0. This step sends {formatDelayLabel(step.delayValue, step.delayUnit)} after trigger.
                  </p>
                  </>
                  )}

                  <div className="mt-4">
                    <MarketingMessageComposer
                      channel={step.channel}
                      subject={step.subject}
                      preheader={step.preheader}
                      onPreheaderChange={(value) => updateStep(step.id, { preheader: value })}
                      body={step.body}
                      htmlBody={step.htmlBody}
                      emailMode={step.emailMode}
                      branding={branding}
                      availableVariables={availableVariables}
                      availableUrlVariables={availableUrlVariables}
                      availablePresets={availablePresets}
                      offerLinks={offerLinks}
                      personalReferralLink={personalReferralLink}
                      onSubjectChange={(value) => updateStep(step.id, { subject: value })}
                      onBodyChange={(value) => updateStep(step.id, { body: value })}
                      onHtmlBodyChange={(value) => updateStep(step.id, { htmlBody: value })}
                      onEmailModeChange={(value) => updateStep(step.id, { emailMode: value })}
                    />
                    {(unsupportedVariablesByStep.get(step.id) || []).length > 0 && (
                      <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                        {describeUnsupportedAutomationVariables(unsupportedVariablesByStep.get(step.id) || [])}
                      </p>
                    )}
                    <AutomationTestSend
                      trigger={trigger}
                      channel={step.channel}
                      subject={step.subject}
                      body={step.body}
                      getHtmlBody={() => stepHtmlBody(step)}
                      triggerDays={triggerDaysValue}
                      segmentIds={segmentIds}
                      formTemplateId={formTemplateId === "none" ? null : formTemplateId}
                      locationId={locationId === "all" ? null : locationId}
                    />
                    {step.channel === "EMAIL" ? (
                      <AbTestVersionB
                        idPrefix={step.id}
                        enabled={Boolean(step.abEnabled)}
                        version={step.versionB}
                        onEnabledChange={(enabled) =>
                          updateStep(step.id, {
                            abEnabled: enabled,
                            // Version B starts as a copy of version A, ready to change.
                            ...(enabled && !step.versionB
                              ? {
                                  versionB: {
                                    subject: step.subject,
                                    preheader: step.preheader,
                                    body: step.body,
                                    htmlBody: step.htmlBody,
                                    emailMode: step.emailMode,
                                  },
                                }
                              : {}),
                          })
                        }
                        onChange={(versionB) => updateStep(step.id, { versionB })}
                        branding={branding}
                        availableVariables={availableVariables}
                        availableUrlVariables={availableUrlVariables}
                        availablePresets={availablePresets}
                        offerLinks={offerLinks}
                        personalReferralLink={personalReferralLink}
                      >
                        {step.abEnabled && step.versionB ? (
                          <AutomationTestSend
                            trigger={trigger}
                            channel="EMAIL"
                            subject={step.versionB.subject}
                            body={step.versionB.body}
                            getHtmlBody={() => (step.versionB ? emailVersionHtml(step.versionB, branding) : null)}
                            triggerDays={triggerDaysValue}
                            segmentIds={segmentIds}
                            formTemplateId={formTemplateId === "none" ? null : formTemplateId}
                            locationId={locationId === "all" ? null : locationId}
                          />
                        ) : null}
                      </AbTestVersionB>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        {error && <p className="text-sm text-red-600">{error}</p>}

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <Button
            variant="outline"
            className="w-full text-red-600 hover:bg-red-50 hover:text-red-700 sm:w-auto"
            onClick={handleDelete}
            disabled={deleting || saving}
          >
            {deleting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Delete
          </Button>

          <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row sm:items-center">
            <Link href="/studio/marketing?tab=automations">
              <Button variant="outline" className="w-full sm:w-auto">Cancel</Button>
            </Link>
            <Button onClick={handleSave} disabled={saving || switching || !canSave} className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto">
              {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              {isAutomationOn(status) ? "Save changes" : "Save changes (stays off)"}
            </Button>
          </div>
        </div>
        <p className="text-right text-xs text-gray-500">
          {isAutomationOn(status)
            ? "Saving keeps it on."
            : "Saving never switches it on. Use Switch on at the top when you are ready."}
        </p>
      </div>
    </div>
  )
}
