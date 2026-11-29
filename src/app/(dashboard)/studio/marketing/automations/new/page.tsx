"use client"

import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useEffect, useMemo, useState } from "react"
import {
  ArrowLeft,
  Bell,
  CalendarClock,
  Gift,
  Hourglass,
  Loader2,
  Mail,
  MessageSquare,
  Plus,
  Sparkles,
  Star,
  Ticket,
  Trash2,
  UserPlus,
  Users,
  UserX,
  Zap,
} from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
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
import { AutomationSwitchOnDialog } from "@/components/studio/automation-status-controls"
import {
  DELAY_UNIT_OPTIONS,
  DelayUnit,
  formatDelayLabel,
  splitDelayMinutes,
  toDelayMinutes,
} from "@/lib/automation-delay"
import {
  buildMarketingEmailHtml,
  buildPlainTextFromMarketingEmailBuilder,
  parseMarketingEmailBuilderDocument,
  type MarketingPreviewBranding,
} from "@/lib/marketing-message-preview"
import { ReferralMembershipRecipe } from "@/components/studio/referral-membership-recipe"
import {
  REFERRAL_MEMBERSHIP_AUTOMATION_DEFAULTS,
  REFERRAL_MEMBERSHIP_RECIPE_KEY,
  buildReferralMembershipEmail,
  findReferralMembershipGroup,
  referralMembershipSegmentIds,
  referralMembershipTiming,
  setReferralMembershipOfferUrl,
  type ReferralMembershipGroupOption,
  type ReferralMembershipTiming,
} from "@/lib/marketing/referral-membership-recipe"
import {
  describeUnsupportedAutomationVariables,
  findUnsupportedAutomationVariables,
  getAutomationPresetKeys,
  getAutomationUrlVariableTokens,
  getAutomationVariableTokens,
} from "@/lib/marketing/automation-variables"
import { describeSwitchOnAudience } from "@/lib/marketing/automation-status"
import {
  FILL_QUIET_CLASSES_AUTOMATION_DEFAULTS,
  FILL_QUIET_CLASSES_DEFAULTS,
  FILL_QUIET_CLASSES_RECIPE_KEY,
  buildFillQuietClassesEmail,
  type FillQuietClassesSettings,
} from "@/lib/marketing/fill-quiet-classes"
import { FillQuietClassesSettingsPanel, useFillQuietClassesAvailable } from "@/components/studio/fill-quiet-classes-settings"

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
  {
    value: "REVIEW_REQUEST",
    label: "Review Request",
    description: "Ask for teacher feedback after every X completed classes",
    icon: Star,
    badgeClass: "bg-amber-100 text-amber-700",
  },
  {
    value: "WELCOME",
    label: "Client Signs Up",
    description: "Start onboarding when a new client joins",
    icon: UserPlus,
    badgeClass: "bg-violet-100 text-violet-700",
  },
  {
    value: "SIGNUP_NO_BOOKING",
    label: "Signed Up, No Booking",
    description: "Nudge new clients who still haven't booked after a few days",
    icon: Hourglass,
    badgeClass: "bg-teal-100 text-teal-700",
  },
  {
    value: "SEGMENT_JOINED",
    label: "Joins a Segment",
    description: "Start when a client newly matches a segment you choose",
    icon: Users,
    badgeClass: "bg-sky-100 text-sky-700",
  },
  {
    value: "BOOKING_CONFIRMED",
    label: "Booking Confirmed",
    description: "Send sequence after a booking is made",
    icon: CalendarClock,
    badgeClass: "bg-blue-100 text-blue-700",
  },
  {
    value: "BOOKING_CANCELLED",
    label: "Booking Cancelled",
    description: "Recover cancelled bookings with follow-ups",
    icon: UserX,
    badgeClass: "bg-rose-100 text-rose-700",
  },
  {
    value: "CLASS_REMINDER",
    label: "Class Reminder",
    description: "Remind clients before upcoming classes",
    icon: Bell,
    badgeClass: "bg-amber-100 text-amber-700",
  },
  {
    value: "CLASS_FOLLOWUP",
    label: "Class Follow-up",
    description: "Send message after class completion",
    icon: MessageSquare,
    badgeClass: "bg-teal-100 text-teal-700",
  },
  {
    value: "CLIENT_INACTIVE",
    label: "Client Inactive",
    description: "Win-back clients inactive for X days",
    icon: Zap,
    badgeClass: "bg-orange-100 text-orange-700",
  },
  {
    value: "BIRTHDAY",
    label: "Birthday",
    description: "Celebrate clients on their birthday",
    icon: Gift,
    badgeClass: "bg-pink-100 text-pink-700",
  },
  {
    value: "MEMBERSHIP_EXPIRING",
    label: "Membership Expiring",
    description: "Nudge renewals before plan expiry",
    icon: CalendarClock,
    badgeClass: "bg-indigo-100 text-indigo-700",
  },
  {
    value: "CREDITS_LOW",
    label: "Class Pack Running Low",
    description: "Nudge clients to top up when their class pack is nearly used",
    icon: Ticket,
    badgeClass: "bg-emerald-100 text-emerald-700",
  },
  {
    value: "FILL_QUIET_CLASSES",
    label: "Fill Quiet Classes",
    description: "Email a class's regulars when it's running low, with a button to book it",
    icon: Sparkles,
    badgeClass: "bg-violet-100 text-violet-700",
  },
] as const

type TriggerValue = (typeof TRIGGERS)[number]["value"]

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
  rules?: ReferralMembershipGroupOption["rules"]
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

function makeStep(index: number): StepForm {
  const seedDelay = index === 0 ? 1 : index * 24 * 60
  const initialDelay = splitDelayMinutes(seedDelay)
  return {
    id: `step-${index + 1}`,
    channel: index % 2 === 0 ? "EMAIL" : "SMS",
    delayValue: initialDelay.value,
    delayUnit: initialDelay.unit,
    subject: index === 0 ? "Welcome to {studioName}" : "",
    preheader: "",
    body: "",
    htmlBody: "",
    emailMode: "builder",
  }
}

/** The ready-made "Fill quiet classes" email, in the studio's own branding. */
function fillQuietClassesStep(branding: MarketingPreviewBranding | null): StepForm {
  const defaults = FILL_QUIET_CLASSES_AUTOMATION_DEFAULTS
  const builder = buildFillQuietClassesEmail()
  const body = buildPlainTextFromMarketingEmailBuilder(builder)
  return {
    id: "step-1",
    channel: "EMAIL",
    delayValue: 1,
    delayUnit: "minutes",
    subject: defaults.subject,
    preheader: defaults.preheader,
    body,
    htmlBody: buildMarketingEmailHtml({ subject: defaults.subject, preheader: defaults.preheader, body, branding, builder, renderMode: "template" }),
    emailMode: "builder",
  }
}

/** Step 1 of the ready-made membership offer email, with the chosen offer on its button. */
function referralMembershipStep(
  current: StepForm | undefined,
  input: { timing: ReferralMembershipTiming; offerUrl?: string | null; branding: MarketingPreviewBranding | null }
): StepForm {
  const defaults = REFERRAL_MEMBERSHIP_AUTOMATION_DEFAULTS
  const saved = current ? parseMarketingEmailBuilderDocument(current.htmlBody) : null
  const builder =
    input.offerUrl !== undefined
      ? setReferralMembershipOfferUrl(saved || buildReferralMembershipEmail(), input.offerUrl)
      : saved || buildReferralMembershipEmail()
  const subject = current?.subject || defaults.subject
  const preheader = current?.preheader ?? defaults.preheader
  const body = buildPlainTextFromMarketingEmailBuilder(builder)
  const delay = splitDelayMinutes(referralMembershipTiming(input.timing).delayDays * 24 * 60)
  return {
    id: current?.id || "step-1",
    channel: "EMAIL",
    delayValue: current && input.offerUrl !== undefined ? current.delayValue : delay.value,
    delayUnit: current && input.offerUrl !== undefined ? current.delayUnit : delay.unit,
    subject,
    preheader: preheader || defaults.preheader,
    body,
    htmlBody: buildMarketingEmailHtml({ subject, preheader, body, branding: input.branding, builder, renderMode: "template" }),
    emailMode: "builder",
  }
}

export default function NewAutomationPage() {
  const router = useRouter()
  const searchParams = useSearchParams()
  // ?recipe=referral-membership: the ready-made membership offer for friends and affiliate sign-ups.
  const referralRecipe = searchParams.get("recipe") === REFERRAL_MEMBERSHIP_RECIPE_KEY
  // ?recipe=fill-quiet-classes: the ready-made "Fill quiet classes" email (only once CURRENT switched it on).
  const fillRecipe = searchParams.get("recipe") === FILL_QUIET_CLASSES_RECIPE_KEY
  const fillAvailable = useFillQuietClassesAvailable()
  const [fillClassSettings, setFillClassSettings] = useState<FillQuietClassesSettings>(FILL_QUIET_CLASSES_DEFAULTS)
  const [recipeTiming, setRecipeTiming] = useState<ReferralMembershipTiming>("first_class")

  const [name, setName] = useState("")
  const [trigger, setTrigger] = useState<TriggerValue>("WELCOME")
  const [triggerDays, setTriggerDays] = useState(30)
  const [signupWaitDays, setSignupWaitDays] = useState(3)
  const [reminderHours, setReminderHours] = useState(24)
  const [reviewRequestFrequency, setReviewRequestFrequency] = useState(5)
  const [creditsThreshold, setCreditsThreshold] = useState(1)
  const offerLinks = useSpecialOfferLinks()
  const personalReferralLink = usePersonalReferralLinkAvailable()
  const [stopOnBooking, setStopOnBooking] = useState(true)
  const [stopOnReply, setStopOnReply] = useState(false)
  const [repeatOnRejoin, setRepeatOnRejoin] = useState(false)
  const [locationId, setLocationId] = useState<string>("all")
  const [segmentIds, setSegmentIds] = useState<string[]>([])
  const [formTemplateId, setFormTemplateId] = useState<string>("none")
  const [steps, setSteps] = useState<StepForm[]>([makeStep(0)])
  const [locations, setLocations] = useState<Location[]>([])
  const [segments, setSegments] = useState<SegmentOption[]>([])
  const [formTemplates, setFormTemplates] = useState<FormTemplateOption[]>([])
  const [branding, setBranding] = useState<MarketingPreviewBranding | null>(null)
  const [saving, setSaving] = useState(false)
  const [confirmSwitchOn, setConfirmSwitchOn] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const selectedTrigger = useMemo(
    () => TRIGGERS.find((item) => item.value === trigger) ?? TRIGGERS[0],
    [trigger]
  )
  // "Fill quiet classes" only shows once CURRENT has switched it on for the studio.
  const triggerOptions = useMemo(
    () => TRIGGERS.filter((item) => item.value !== "FILL_QUIET_CLASSES" || fillAvailable === true),
    [fillAvailable]
  )
  const isFillTrigger = trigger === "FILL_QUIET_CLASSES"

  // Picking "Fill quiet classes" fills in its ready-made email (one email, sent straight away)
  // unless something has already been written.
  const chooseTrigger = (value: TriggerValue) => {
    setTrigger(value)
    if (value !== "FILL_QUIET_CLASSES") return
    setStopOnBooking(FILL_QUIET_CLASSES_AUTOMATION_DEFAULTS.stopOnBooking)
    setStopOnReply(FILL_QUIET_CLASSES_AUTOMATION_DEFAULTS.stopOnReply)
    setName((current) => current || FILL_QUIET_CLASSES_AUTOMATION_DEFAULTS.name)
    setSteps((prev) => {
      const untouched = prev.length === 1 && !prev[0].body.trim()
      if (untouched) return [fillQuietClassesStep(branding)]
      return [{ ...prev[0], channel: "EMAIL", delayValue: 1, delayUnit: "minutes" }]
    })
  }

  const locationOptions = useMemo(
    () => [{ id: "all", name: "All locations" }, ...locations.filter((loc) => loc.isActive !== false)],
    [locations]
  )

  // Fill in the ready-made membership offer once. It is still saved as a draft (off).
  useEffect(() => {
    if (!referralRecipe) return
    const defaults = REFERRAL_MEMBERSHIP_AUTOMATION_DEFAULTS
    setName((current) => current || defaults.name)
    setTrigger(defaults.trigger)
    setStopOnBooking(defaults.stopOnBooking)
    setStopOnReply(defaults.stopOnReply)
    setRepeatOnRejoin(defaults.repeatOnRejoin)
    setSteps([referralMembershipStep(undefined, { timing: "first_class", branding: null })])
  }, [referralRecipe])

  // The ready-made group for the chosen timing is picked as soon as it exists. Only a group with
  // every one of its rules counts (came through a friend or affiliate AND no membership, not even a
  // paused one), never just one with the same name.
  const recipeGroupId = useMemo(
    () => (referralRecipe ? findReferralMembershipGroup(segments, recipeTiming)?.id || null : null),
    [referralRecipe, recipeTiming, segments]
  )
  useEffect(() => {
    if (recipeGroupId) setSegmentIds([recipeGroupId])
  }, [recipeGroupId])

  const changeRecipeTiming = (timing: ReferralMembershipTiming) => {
    setRecipeTiming(timing)
    // The new timing's group, or none yet: the old timing's group must not stay selected.
    setSegmentIds(referralMembershipSegmentIds(segments, timing))
    const delay = splitDelayMinutes(referralMembershipTiming(timing).delayDays * 24 * 60)
    setSteps((prev) => prev.map((step, index) => (index === 0 ? { ...step, delayValue: delay.value, delayUnit: delay.unit } : step)))
  }

  const changeRecipeOffer = (offerUrl: string | null) => {
    setSteps((prev) =>
      prev.map((step, index) =>
        index === 0 && step.channel === "EMAIL" ? referralMembershipStep(step, { timing: recipeTiming, offerUrl, branding }) : step
      )
    )
  }

  // The ready-made "Fill quiet classes" automation, once we know CURRENT has switched it on.
  useEffect(() => {
    if (!fillRecipe || fillAvailable !== true) return
    setName((current) => current || FILL_QUIET_CLASSES_AUTOMATION_DEFAULTS.name)
    setTrigger("FILL_QUIET_CLASSES")
    setStopOnBooking(FILL_QUIET_CLASSES_AUTOMATION_DEFAULTS.stopOnBooking)
    setStopOnReply(FILL_QUIET_CLASSES_AUTOMATION_DEFAULTS.stopOnReply)
    setSteps([fillQuietClassesStep(null)])
  }, [fillRecipe, fillAvailable])

  useEffect(() => {
    if (referralRecipe || fillRecipe) return
    const triggerFromQuery = searchParams.get("trigger")
    if (!triggerFromQuery) return

    const matched = TRIGGERS.find((item) => item.value === triggerFromQuery)
    if (!matched || matched.value === "FILL_QUIET_CLASSES") return

    setTrigger(matched.value)
  }, [referralRecipe, fillRecipe, searchParams])

  useEffect(() => {
    async function fetchDependencies() {
      try {
        const [locationsRes, segmentsRes, formsRes, settingsRes] = await Promise.all([
          fetch("/api/studio/locations"),
          // Group counts are always read fresh (never from the dashboard cache).
          fetch("/api/studio/segments", { cache: "no-store" }),
          fetch("/api/studio/forms"),
          fetch("/api/studio/settings"),
        ])

        if (locationsRes.ok) {
          const data = await locationsRes.json()
          setLocations(data)
        }

        if (segmentsRes.ok) {
          const data = await segmentsRes.json()
          setSegments(data.segments || [])
        }

        if (formsRes.ok) {
          const data = await formsRes.json()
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
        }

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
        console.error("Failed to fetch automation dependencies", err)
      }
    }
    fetchDependencies()
  }, [])

  const updateStep = (stepId: string, patch: Partial<StepForm>) => {
    setSteps((prev) => prev.map((step) => (step.id === stepId ? { ...step, ...patch } : step)))
  }

  const addStep = () => {
    setSteps((prev) => [...prev, makeStep(prev.length)])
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

  // Say exactly what is still needed, instead of a greyed-out button with no reason.
  const missingItems: string[] = []
  if (!name.trim()) missingItems.push("Give the automation a name")
  if (needsSegment) missingItems.push("Choose at least one segment to watch")
  if (fillNeedsOneEmail) missingItems.push("Fill quiet classes sends one email: keep a single email step")
  steps.forEach((step, index) => {
    const label = `Step ${index + 1}`
    if (step.channel === "EMAIL" && !step.subject.trim()) missingItems.push(`${label}: add a subject line`)
    if (step.channel === "EMAIL" && step.abEnabled && !emailVersionIsComplete(step.versionB)) {
      missingItems.push(`${label}: give version B a subject and a message, or switch the A/B test off`)
    }
    if (!step.body.trim()) missingItems.push(`${label}: add some message content`)
    if (step.delayValue <= 0) missingItems.push(`${label}: set when it sends`)
    if ((unsupportedVariablesByStep.get(step.id) || []).length > 0) {
      missingItems.push(`${label}: remove the variables this trigger can't fill in`)
    }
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

  const handleSave = async (options: { switchOn: boolean } = { switchOn: false }) => {
    if (!canSave) {
      setError("Complete all required fields before saving")
      return
    }

    setSaving(true)
    setError(null)

    try {
      const payload = {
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
        steps: steps.map((step, index) => ({
          id: `step-${index + 1}`,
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
      }

      const res = await fetch("/api/studio/automations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })

      const data = await res.json().catch(() => null)
      if (!res.ok) {
        setError(data?.error || "Failed to create automation")
        return
      }

      // New automations are saved as a draft. "Create and switch on" makes it live in one go.
      if (options.switchOn && data?.automation?.id) {
        const activateRes = await fetch(`/api/studio/automations/${data.automation.id}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "activate" }),
        })
        if (!activateRes.ok) {
          setError("The automation was saved as a draft, but could not be switched on. Switch it on from the Automations list.")
          return
        }
      }

      router.push("/studio/marketing?tab=automations")
    } catch (err) {
      console.error("Failed to create automation", err)
      setError("Failed to create automation")
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="min-h-screen bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:p-8">
      <div className="mb-8">
        <Link href="/studio/marketing?tab=automations" className="mb-4 inline-flex items-center gap-2 text-sm text-gray-500 hover:text-gray-900">
          <ArrowLeft className="h-4 w-4" />
          Back to Marketing
        </Link>
        <h1 className="text-2xl font-bold text-gray-900">Create Automation Chain</h1>
        <p className="mt-1 text-gray-500">Build multi-step email and SMS sequences from one trigger.</p>
      </div>

      <div className="max-w-[1600px] space-y-6">
        {referralRecipe ? (
          <ReferralMembershipRecipe
            segments={segments}
            selectedSegmentIds={segmentIds}
            timing={recipeTiming}
            onTimingChange={changeRecipeTiming}
            onGroupCreated={(segment) => {
              setSegments((prev) => [segment, ...prev.filter((item) => item.id !== segment.id)])
              setSegmentIds([segment.id])
            }}
            onOfferUrlChange={changeRecipeOffer}
          />
        ) : null}

        <Card className="border-0 shadow-sm">
          <CardContent className="space-y-5 p-6">
            <div className="flex items-center gap-2">
              <selectedTrigger.icon className="h-5 w-5 text-violet-600" />
              <h2 className="text-lg font-semibold text-gray-900">Trigger & Rules</h2>
            </div>

            <div className="space-y-2">
              <Label htmlFor="automation-name">Automation Name</Label>
              <Input
                id="automation-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. New Client Onboarding"
                className="text-base"
              />
            </div>

            <div className="space-y-3">
              <Label>Trigger</Label>
              <div className="grid gap-3 md:grid-cols-2">
                {triggerOptions.map((item) => {
                  const Icon = item.icon
                  const isActive = trigger === item.value

                  return (
                    <button
                      key={item.value}
                      type="button"
                      onClick={() => chooseTrigger(item.value)}
                      className={`rounded-xl border p-4 text-left transition-all ${
                        isActive
                          ? "border-violet-400 bg-violet-50 shadow-sm"
                          : "border-gray-200 bg-white hover:border-violet-300 hover:bg-violet-50/40"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className={`inline-flex h-9 w-9 items-center justify-center rounded-lg ${item.badgeClass}`}>
                          <Icon className="h-4 w-4" />
                        </div>
                      </div>
                      <p className="mt-3 text-sm font-semibold text-gray-900">{item.label}</p>
                      <p className="mt-1 text-xs text-gray-500">{item.description}</p>
                    </button>
                  )
                })}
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
                    Example: 5 sends after a client&apos;s 5th, 10th, 15th class and so on, about that class&apos;s teacher. Set 1 to ask after every class. The review link is added to the email automatically if you don&apos;t place {"{reviewLink}"} yourself.
                  </p>
                </div>
              </div>
            )}

            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label>Location</Label>
                <Select value={locationId} onValueChange={setLocationId}>
                  <SelectTrigger>
                    <SelectValue placeholder="All locations" />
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
                If selected, this automation will create or reuse a signing link and include it in the message automatically.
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

        {missingItems.length > 0 && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <p className="font-semibold">Still needed before you can create this:</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-5">
              {missingItems.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        )}

        <div className="flex flex-col items-stretch justify-end gap-3 sm:flex-row sm:items-center">
          <Link href="/studio/marketing?tab=automations">
            <Button variant="outline" className="w-full sm:w-auto">Cancel</Button>
          </Link>
          <Button
            variant="outline"
            onClick={() => handleSave({ switchOn: false })}
            disabled={saving || !canSave}
            className="w-full sm:w-auto"
          >
            Save as draft (stays off)
          </Button>
          <Button
            onClick={() => setConfirmSwitchOn(true)}
            disabled={saving || !canSave}
            className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto"
          >
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Save and switch on…
          </Button>
        </div>
        <p className="text-right text-xs text-gray-500">
          A draft sends nothing. Customers only receive this once you switch it on.
        </p>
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
          busy={saving}
          confirmLabel="Save and switch on"
          onCancel={() => setConfirmSwitchOn(false)}
          onConfirm={() => {
            setConfirmSwitchOn(false)
            void handleSave({ switchOn: true })
          }}
        />
      </div>
    </div>
  )
}
