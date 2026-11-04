"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { AlertCircle, CheckCircle, Clock, ExternalLink, ImagePlus, Instagram, Loader2, Plus, Send, Sparkles, Star, Trash2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"

// Marketing > Social > Auto stories. The owner sets when CURRENT should post a story for a quiet
// class; stories then go up by themselves with no approval step (Charlie, 28 Sep 2026). A story can
// hold up to four classes: the rules can group quiet classes, and the owner can tick classes and
// post a story for them straight away (Tommy's ask, 15 Oct 2026).

type CallToAction = "REPLY" | "LINK" | "BIO"
type DesignStyle = "BRAND" | "LIGHT"

type Settings = {
  isActive: boolean
  maxPerDay: number
  quietStart: string
  quietEnd: string
  callToAction: CallToAction
  design: DesignStyle
  headline: string
  classesPerStory: number
}

type Rule = {
  id?: string
  key: string
  name: string
  isActive: boolean
  fillBelowPercent: number
  hoursBefore: number
  classTypeIds: string[]
  locationIds: string[]
}

type Decision = "post" | "waiting_quiet_hours" | "waiting_daily_limit" | "waiting_turn" | "not_in_window_yet" | "misses_quiet_hours"

type Overview = {
  switchOn: boolean
  schemaReady: boolean
  mode: "live" | "log-only"
  account: { state: "ready" | "not_connected" | "expired" | "test_mode"; username: string | null }
  timeZone: string
  classTypes: { id: string; name: string }[]
  locations: { id: string; name: string }[]
  limits: {
    maxRules: number
    maxPerDay: { min: number; max: number }
    fillBelowPercent: { min: number; max: number }
    hoursBefore: { min: number; max: number }
    headlineLength: number
    ruleNameLength: number
    classesPerStory: { min: number; max: number }
  }
  settings?: Settings
  rules?: Omit<Rule, "key">[]
  repliesReady?: boolean
  postsToday?: number | null
  upcoming?: {
    classSessionId: string
    name: string
    startTime: string
    timeZone: string
    teacherFirstName: string | null
    booked: number
    capacity: number
    fill: number
    decision: Decision
    storySize: number | null
    ruleName: string
    checkFrom: string | null
  }[]
  pickable?: {
    classSessionId: string
    name: string
    startTime: string
    timeZone: string
    teacherFirstName: string | null
    locationName: string | null
    booked: number
    capacity: number
    fill: number
    lastStoryAt: string | null
  }[]
  posts?: {
    id: string
    status: string
    source: "RULE" | "OWNER"
    className: string
    dateLabel: string
    timeLabel: string
    classes: { className: string; dateLabel: string; shortDateLabel: string; timeLabel: string }[]
    callToAction: CallToAction | null
    backgroundKind?: "PLAIN" | "PHOTO"
    reason: string
    ruleName: string | null
    createdAt: string
    postedAt: string | null
    classStartTime: string
    bookedAtPost: number
    capacityAtPost: number
    bookedNow: number | null
    linkOpens: number
    replyCount: number
    errorMessage: string | null
    imageUrl: string | null
    shortLink: string
  }[]
}

type BackgroundSettings = { mode: "PLAIN" | "PHOTO"; defaultPhotoId: string | null; rotate: boolean; overlay: "DARK" | "LIGHT" }

type Backgrounds = {
  ready: boolean
  settings: BackgroundSettings
  photos: { id: string; url: string; width: number; height: number; createdAt: string }[]
  limits: { maxPhotos: number; maxUploadBytes: number; minShortSide: number }
}

/** "DEFAULT" = the studio's usual background, "PLAIN", or a photo id. */
type BackgroundChoice = string

const UPLOAD_LONG_SIDE = 2560

/**
 * Shrinks a photo in the browser before it is sent (phone photos are often bigger than a request
 * can carry). Anything the browser can open works, including iPhone HEIC photos in Safari.
 */
async function shrinkPhoto(file: File, maxBytes: number): Promise<Blob> {
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    try {
      await image.decode()
    } catch {
      throw new Error("This photo can't be opened in this browser. Save it as a JPEG or PNG and try again (iPhone HEIC photos open in Safari).")
    }
    const scale = Math.min(1, UPLOAD_LONG_SIDE / Math.max(image.naturalWidth, image.naturalHeight))
    const canvas = document.createElement("canvas")
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    const context = canvas.getContext("2d")
    if (!context) throw new Error("This browser can't prepare the photo. Try another browser.")
    context.fillStyle = "#ffffff"
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    for (const quality of [0.88, 0.78, 0.68]) {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality))
      if (blob && blob.size <= maxBytes) return blob
    }
    throw new Error("That photo is too big. Try a smaller one.")
  } finally {
    URL.revokeObjectURL(url)
  }
}

const CALL_TO_ACTION_OPTIONS:{ value: CallToAction; label: string; description: string }[] = [
  {
    value: "REPLY",
    label: "Reply to book",
    description: "The story says \"Reply to this story to book\" and shows a short link. Anyone who replies gets the booking link by DM straight away (one link for each class on the story).",
  },
  { value: "LINK", label: "Short link", description: "The story shows a short link to type in, like thecurrent.app/s/k7q2mx. For several classes it opens a page listing them. No DMs are sent." },
  { value: "BIO", label: "Link in bio", description: "The story says \"Book through the link in our bio\". Keep your bio link pointing at your booking page." },
]

const DESIGN_OPTIONS: { value: DesignStyle; label: string; description: string }[] = [
  { value: "BRAND", label: "Brand colour", description: "Your main colour fills the story, with white or dark text." },
  { value: "LIGHT", label: "Light", description: "A soft light background with your colour for the details." },
]

const DECISION_LABELS: Record<Decision, string> = {
  post: "Posts on the next check (within 10 minutes)",
  waiting_quiet_hours: "Waiting for quiet hours to end",
  waiting_daily_limit: "Waiting: today's story limit is reached",
  waiting_turn: "Posts after the story ahead of it",
  not_in_window_yet: "Quiet now; a story can go up from",
  misses_quiet_hours: "No story: quiet hours cover its whole window",
}

const STATUS_LABELS: Record<string, { label: string; tone: "good" | "wait" | "bad" | "muted" }> = {
  POSTED: { label: "Posted", tone: "good" },
  SIMULATED: { label: "Test copy: not sent to Instagram", tone: "muted" },
  POSTING: { label: "Posting", tone: "wait" },
  WAITING: { label: "Instagram is finishing it", tone: "wait" },
  RETRYING: { label: "Trying again shortly", tone: "wait" },
  SKIPPED: { label: "Not posted", tone: "muted" },
  FAILED: { label: "Could not post", tone: "bad" },
}

const CLASSES_PER_STORY_OPTIONS = [
  { value: 1, label: "1 class", description: "A story for each quiet class." },
  { value: 2, label: "Up to 2", description: "Quiet classes that are due share a story." },
  { value: 3, label: "Up to 3", description: "Quiet classes that are due share a story." },
  { value: 4, label: "Up to 4", description: "Quiet classes that are due share a story." },
]

/** Days shown in the picker before "Show more days". */
const PICKER_DAYS_SHOWN = 3

let ruleKeySeed = 0
const newRuleKey = () => `rule-${Date.now()}-${(ruleKeySeed += 1)}`

function formatInZone(iso: string, timeZone: string, options: Intl.DateTimeFormatOptions) {
  try {
    return new Date(iso).toLocaleString("en-GB", { timeZone, ...options })
  } catch {
    return new Date(iso).toLocaleString("en-GB", options)
  }
}

function classWhen(iso: string, timeZone: string) {
  return formatInZone(iso, timeZone, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })
}

function classDay(iso: string, timeZone: string) {
  return formatInZone(iso, timeZone, { weekday: "long", day: "numeric", month: "long" })
}

function classTime(iso: string, timeZone: string) {
  return formatInZone(iso, timeZone, { hour: "numeric", minute: "2-digit" })
}

function Chip({ active, children, onClick }: { active: boolean; children: React.ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
        active ? "border-violet-600 bg-violet-50 text-violet-700" : "border-gray-200 bg-white text-gray-600 hover:border-gray-300"
      }`}
    >
      {children}
    </button>
  )
}

function PickList({
  label,
  allLabel,
  options,
  selected,
  onChange,
}: {
  label: string
  allLabel: string
  options: { id: string; name: string }[]
  selected: string[]
  onChange: (ids: string[]) => void
}) {
  return (
    <div className="space-y-2">
      <p className="text-xs font-medium text-gray-500">{label}</p>
      <div className="flex flex-wrap gap-2">
        <Chip active={selected.length === 0} onClick={() => onChange([])}>
          {allLabel}
        </Chip>
        {options.map((option) => (
          <Chip
            key={option.id}
            active={selected.includes(option.id)}
            onClick={() => onChange(selected.includes(option.id) ? selected.filter((id) => id !== option.id) : [...selected, option.id])}
          >
            {option.name}
          </Chip>
        ))}
      </div>
    </div>
  )
}

function NumberBox({ value, min, max, onChange, className = "w-20" }: { value: number; min: number; max: number; onChange: (value: number) => void; className?: string }) {
  return (
    <Input
      type="number"
      inputMode="numeric"
      min={min}
      max={max}
      value={Number.isFinite(value) ? value : ""}
      onChange={(event) => onChange(event.target.value === "" ? Number.NaN : Math.round(Number(event.target.value)))}
      className={`${className} inline-flex h-9 text-center`}
    />
  )
}

export function InstagramAutoStories({ onConnectInstagram }: { onConnectInstagram?: () => void }) {
  const [overview, setOverview] = useState<Overview | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [settings, setSettings] = useState<Settings | null>(null)
  const [rules, setRules] = useState<Rule[]>([])
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveMessage, setSaveMessage] = useState<{ tone: "good" | "bad"; text: string } | null>(null)
  const [previewClassId, setPreviewClassId] = useState<string | null>(null)
  const [previewLoading, setPreviewLoading] = useState(true)
  const [picked, setPicked] = useState<string[]>([])
  const [showAllDays, setShowAllDays] = useState(false)
  const [confirmingPost, setConfirmingPost] = useState(false)
  const [posting, setPosting] = useState(false)
  const [postMessage, setPostMessage] = useState<{ tone: "good" | "bad"; text: string } | null>(null)
  const [backgrounds, setBackgrounds] = useState<Backgrounds | null>(null)
  const [backgroundBusy, setBackgroundBusy] = useState<string | null>(null)
  const [backgroundMessage, setBackgroundMessage] = useState<{ tone: "good" | "bad"; text: string } | null>(null)
  // Bumped whenever the background settings change, so the preview is drawn again.
  const [backgroundVersion, setBackgroundVersion] = useState(0)
  const [postBackground, setPostBackground] = useState<BackgroundChoice>("DEFAULT")

  const loadBackgrounds = useCallback(async () => {
    try {
      const response = await fetch("/api/studio/instagram-stories/backgrounds", { cache: "no-store" })
      const data = await response.json()
      if (response.ok) setBackgrounds(data as Backgrounds)
    } catch {
      // The story photos are optional: without them stories use the plain background.
    }
  }, [])

  useEffect(() => {
    void loadBackgrounds()
  }, [loadBackgrounds])

  async function changeBackgrounds(busy: string, request: () => Promise<Response>, success?: string) {
    setBackgroundBusy(busy)
    setBackgroundMessage(null)
    try {
      const response = await request()
      const data = await response.json().catch(() => null)
      if (!response.ok) throw new Error(data?.error || "Could not save the background.")
      setBackgrounds(data as Backgrounds)
      setBackgroundVersion((value) => value + 1)
      if (success) setBackgroundMessage({ tone: "good", text: success })
      // A photo picked for "Post a story now" that has been removed goes back to the usual background.
      setPostBackground((current) => (current === "DEFAULT" || current === "PLAIN" || (data as Backgrounds).photos.some((photo) => photo.id === current) ? current : "DEFAULT"))
    } catch (error) {
      setBackgroundMessage({ tone: "bad", text: error instanceof Error ? error.message : "Could not save the background." })
    } finally {
      setBackgroundBusy(null)
    }
  }

  function saveBackgroundSettings(patch: Partial<BackgroundSettings>) {
    if (!backgrounds) return
    const next = { ...backgrounds.settings, ...patch }
    void changeBackgrounds("settings", () =>
      fetch("/api/studio/instagram-stories/backgrounds", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ settings: next }) })
    )
  }

  async function addBackgroundPhoto(file: File) {
    if (!backgrounds) return
    setBackgroundBusy("upload")
    setBackgroundMessage(null)
    let blob: Blob
    try {
      blob = await shrinkPhoto(file, backgrounds.limits.maxUploadBytes)
    } catch (error) {
      setBackgroundBusy(null)
      setBackgroundMessage({ tone: "bad", text: error instanceof Error ? error.message : "Could not read the photo." })
      return
    }
    const form = new FormData()
    form.append("file", blob, "story-photo.jpg")
    await changeBackgrounds("upload", () => fetch("/api/studio/instagram-stories/backgrounds", { method: "POST", body: form }), "Photo added.")
  }

  function removeBackgroundPhoto(photoId: string) {
    void changeBackgrounds("remove", () => fetch(`/api/studio/instagram-stories/backgrounds?photoId=${encodeURIComponent(photoId)}`, { method: "DELETE" }), "Photo removed.")
  }

  const applyOverview = useCallback((data: Overview) => {
    setOverview(data)
    if (data.settings) setSettings(data.settings)
    if (data.rules) setRules(data.rules.map((rule) => ({ ...rule, key: rule.id || newRuleKey() })))
    setDirty(false)
  }, [])

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/studio/instagram-stories", { cache: "no-store" })
      const data = await response.json()
      if (!response.ok) throw new Error(data?.error || "Could not load auto stories.")
      applyOverview(data as Overview)
      setLoadError(null)
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Could not load auto stories.")
    }
  }, [applyOverview])

  useEffect(() => {
    void load()
  }, [load])

  const previewUrl = useMemo(() => {
    if (!settings) return null
    const params = new URLSearchParams({ design: settings.design, cta: settings.callToAction, headline: settings.headline, classesPerStory: String(settings.classesPerStory) })
    if (picked.length > 0) params.set("classSessionIds", picked.join(","))
    else if (previewClassId) params.set("classSessionId", previewClassId)
    params.set("background", postBackground)
    if (backgroundVersion > 0) params.set("v", String(backgroundVersion))
    return `/api/studio/instagram-stories/preview?${params.toString()}`
  }, [settings, previewClassId, picked, postBackground, backgroundVersion])

  // Wait for typing to settle before drawing a new preview.
  const [debouncedPreviewUrl, setDebouncedPreviewUrl] = useState<string | null>(null)
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedPreviewUrl(previewUrl), 450)
    return () => clearTimeout(timer)
  }, [previewUrl])
  useEffect(() => {
    if (debouncedPreviewUrl) setPreviewLoading(true)
  }, [debouncedPreviewUrl])

  function updateSettings(patch: Partial<Settings>) {
    setSettings((current) => (current ? { ...current, ...patch } : current))
    setDirty(true)
    setSaveMessage(null)
  }

  function updateRule(key: string, patch: Partial<Rule>) {
    setRules((current) => current.map((rule) => (rule.key === key ? { ...rule, ...patch } : rule)))
    setDirty(true)
    setSaveMessage(null)
  }

  function addRule() {
    setRules((current) => [
      ...current,
      { key: newRuleKey(), name: current.length === 0 ? "Quiet class" : `Rule ${current.length + 1}`, isActive: true, fillBelowPercent: 40, hoursBefore: 24, classTypeIds: [], locationIds: [] },
    ])
    setDirty(true)
    setSaveMessage(null)
  }

  function removeRule(key: string) {
    setRules((current) => current.filter((rule) => rule.key !== key))
    setDirty(true)
    setSaveMessage(null)
  }

  function togglePicked(classSessionId: string) {
    setPicked((current) => (current.includes(classSessionId) ? current.filter((id) => id !== classSessionId) : [...current, classSessionId]))
    setConfirmingPost(false)
    setPostMessage(null)
  }

  async function postPicked() {
    setPosting(true)
    setPostMessage(null)
    try {
      const response = await fetch("/api/studio/instagram-stories/post", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ classSessionIds: picked, background: postBackground }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data?.error || "Could not post the story.")
      const status = data?.result?.status as string | undefined
      setPostMessage(
        status === "POSTED"
          ? { tone: "good", text: "Posted to Instagram." }
          : status === "SIMULATED"
            ? { tone: "good", text: "Test copy made: see Posted stories below. Nothing was sent to Instagram." }
            : status === "FAILED" || status === "SKIPPED"
              ? { tone: "bad", text: "The story didn't go up. Posted stories below says why." }
              : { tone: "good", text: "Sent. Instagram is finishing it: it should be up within a few minutes." }
      )
      setPicked([])
      // With photos taking turns, the next story has a new photo.
      setBackgroundVersion((value) => value + 1)
      // Keep any unsaved rule changes; only the lists and log are refreshed then.
      if (data?.overview) {
        if (dirty) setOverview(data.overview as Overview)
        else applyOverview(data.overview as Overview)
      }
    } catch (error) {
      setPostMessage({ tone: "bad", text: error instanceof Error ? error.message : "Could not post the story." })
    } finally {
      setPosting(false)
      setConfirmingPost(false)
    }
  }

  async function save(nextSettings = settings) {
    if (!nextSettings) return
    setSaving(true)
    setSaveMessage(null)
    try {
      const response = await fetch("/api/studio/instagram-stories", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ settings: nextSettings, rules: rules.map((rule) => ({ id: rule.id, name: rule.name, isActive: rule.isActive, fillBelowPercent: rule.fillBelowPercent, hoursBefore: rule.hoursBefore, classTypeIds: rule.classTypeIds, locationIds: rule.locationIds })) }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data?.error || "Could not save.")
      applyOverview(data as Overview)
      setSaveMessage({ tone: "good", text: "Saved." })
    } catch (error) {
      setSaveMessage({ tone: "bad", text: error instanceof Error ? error.message : "Could not save." })
    } finally {
      setSaving(false)
    }
  }

  if (loadError) {
    return (
      <Card className="border-0 shadow-sm">
        <CardContent className="p-6 text-sm text-red-700">{loadError}</CardContent>
      </Card>
    )
  }

  if (!overview) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="h-6 w-6 animate-spin text-violet-600" />
      </div>
    )
  }

  if (!overview.schemaReady || !settings) {
    return (
      <Card className="border-0 shadow-sm">
        <CardContent className="p-6 text-sm text-gray-600">Auto stories are almost ready. CURRENT is finishing a database update; check back soon.</CardContent>
      </Card>
    )
  }

  const { limits } = overview
  const accountReady = overview.account.state === "ready"
  const canRun = overview.switchOn && (accountReady || overview.mode === "log-only")
  const rulesValid = rules.every(
    (rule) =>
      Number.isInteger(rule.fillBelowPercent) &&
      rule.fillBelowPercent >= limits.fillBelowPercent.min &&
      rule.fillBelowPercent <= limits.fillBelowPercent.max &&
      Number.isInteger(rule.hoursBefore) &&
      rule.hoursBefore >= limits.hoursBefore.min &&
      rule.hoursBefore <= limits.hoursBefore.max
  )
  const settingsValid = Number.isInteger(settings.maxPerDay) && settings.maxPerDay >= limits.maxPerDay.min && settings.maxPerDay <= limits.maxPerDay.max
  const maxPicked = limits.classesPerStory?.max ?? 4
  const canPost = overview.switchOn && (accountReady || overview.mode === "log-only")
  const pickable = overview.pickable ?? []
  const pickDays: { day: string; items: typeof pickable }[] = []
  for (const item of pickable) {
    const day = classDay(item.startTime, overview.timeZone)
    const last = pickDays[pickDays.length - 1]
    if (last && last.day === day) last.items.push(item)
    else pickDays.push({ day, items: [item] })
  }
  const visibleDays = showAllDays ? pickDays : pickDays.slice(0, PICKER_DAYS_SHOWN)
  const pickedClasses = picked.map((id) => pickable.find((item) => item.classSessionId === id)).filter((item): item is (typeof pickable)[number] => Boolean(item))
  const storyPhotos = backgrounds?.ready ? backgrounds.photos : []
  const backgroundSettings = backgrounds?.settings
  const usualPhotoId = backgroundSettings?.mode === "PHOTO" ? backgroundSettings.defaultPhotoId ?? storyPhotos[0]?.id ?? null : null
  const usualBackgroundLabel =
    backgroundSettings?.mode === "PHOTO" && storyPhotos.length > 0
      ? backgroundSettings.rotate && storyPhotos.length > 1
        ? "Usual: next photo in turn"
        : "Usual: your photo"
      : "Usual: plain"

  return (
    <div className="space-y-6">
      <Card className="border-0 shadow-sm">
        <CardContent className="space-y-5 p-6">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div className="max-w-2xl">
              <div className="flex items-center gap-2">
                <Sparkles className="h-5 w-5 text-violet-600" />
                <h3 className="font-semibold text-gray-900">Auto stories</h3>
              </div>
              <p className="mt-1 text-sm text-gray-600">
                When a class is still quiet, CURRENT posts a story in your brand on your Instagram. You set the rules below; stories then go up by themselves, with no approval step.
              </p>
            </div>
            <div className="flex items-center gap-3 rounded-lg border border-gray-200 bg-white px-4 py-3">
              <div>
                <p className="text-sm font-medium text-gray-900">Post stories automatically</p>
                <p className="text-xs text-gray-500">{settings.isActive ? "On: stories post when a class meets a rule" : "Off: nothing is posted"}</p>
              </div>
              <Switch
                checked={settings.isActive}
                disabled={saving || !rulesValid || !settingsValid}
                onCheckedChange={(checked) => {
                  const next = { ...settings, isActive: checked }
                  setSettings(next)
                  void save(next)
                }}
                aria-label="Post stories automatically"
              />
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <div className={`flex items-start gap-3 rounded-lg p-3 text-sm ${overview.switchOn ? "bg-emerald-50 text-emerald-900" : "bg-amber-50 text-amber-900"}`}>
              {overview.switchOn ? <CheckCircle className="mt-0.5 h-4 w-4 shrink-0" /> : <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />}
              <span>
                {overview.switchOn
                  ? "Auto stories are available for your studio."
                  : "Auto stories aren't switched on for your studio yet. You can set your rules now; ask CURRENT to switch the feature on."}
              </span>
            </div>
            <div className={`flex items-start gap-3 rounded-lg p-3 text-sm ${accountReady ? "bg-emerald-50 text-emerald-900" : "bg-amber-50 text-amber-900"}`}>
              <Instagram className="mt-0.5 h-4 w-4 shrink-0" />
              <span className="flex-1">
                {overview.account.state === "ready" && <>Posting to @{overview.account.username}.</>}
                {overview.account.state === "not_connected" && <>Connect your studio&apos;s Instagram account first (Tools &amp; Automation tab).</>}
                {overview.account.state === "expired" && <>Instagram has logged @{overview.account.username} out. Reconnect it on the Tools &amp; Automation tab.</>}
                {overview.account.state === "test_mode" && <>Instagram is connected in test mode, so stories can&apos;t be posted yet.</>}
                {!accountReady && onConnectInstagram && (
                  <button type="button" onClick={onConnectInstagram} className="ml-2 font-medium underline">
                    Go there
                  </button>
                )}
              </span>
            </div>
          </div>
          {overview.mode === "log-only" && (
            <p className="rounded-lg bg-gray-50 p-3 text-xs text-gray-500">
              This is a test copy of CURRENT: stories are logged below as they would be posted, but nothing is sent to Instagram.
            </p>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-6">
          <Card className="border-0 shadow-sm">
            <CardContent className="space-y-4 p-6">
              <div>
                <h3 className="font-semibold text-gray-900">Post a story now</h3>
                <p className="text-sm text-gray-500">
                  Tick up to {maxPicked} classes with space, for example tonight&apos;s 7pm and tomorrow&apos;s 7am, and post one story for them straight away. The preview shows it before you post.
                </p>
              </div>

              {pickDays.length === 0 ? (
                <p className="rounded-lg bg-gray-50 p-6 text-center text-sm text-gray-500">No class in the next 7 days has a place left.</p>
              ) : (
                <div className="space-y-4">
                  {visibleDays.map((group) => (
                    <div key={group.day} className="space-y-2">
                      <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">{group.day}</p>
                      <div className="grid gap-2 md:grid-cols-2">
                        {group.items.map((item) => {
                          const checked = picked.includes(item.classSessionId)
                          const disabled = !checked && picked.length >= maxPicked
                          return (
                            <label
                              key={item.classSessionId}
                              className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm transition-colors ${
                                checked ? "border-violet-600 bg-violet-50" : disabled ? "cursor-not-allowed border-gray-100 opacity-60" : "border-gray-200 hover:border-gray-300"
                              }`}
                            >
                              <input
                                type="checkbox"
                                className="mt-1 h-4 w-4 accent-violet-600"
                                checked={checked}
                                disabled={disabled || posting}
                                onChange={() => togglePicked(item.classSessionId)}
                                aria-label={`${group.day}, ${classTime(item.startTime, item.timeZone)} ${item.name}`}
                              />
                              <span className="min-w-0 flex-1">
                                <span className="block font-medium text-gray-900">
                                  {classTime(item.startTime, item.timeZone)} · {item.name}
                                </span>
                                <span className="block text-xs text-gray-500">
                                  {[item.teacherFirstName ? `with ${item.teacherFirstName}` : null, item.locationName, `${item.booked} of ${item.capacity} booked (${item.fill}%)`]
                                    .filter(Boolean)
                                    .join(" · ")}
                                </span>
                                {item.lastStoryAt && (
                                  <span className="mt-1 block text-xs text-amber-700">Already on a story {classWhen(item.lastStoryAt, overview.timeZone)}</span>
                                )}
                              </span>
                            </label>
                          )
                        })}
                      </div>
                    </div>
                  ))}
                  {pickDays.length > PICKER_DAYS_SHOWN && (
                    <Button type="button" variant="ghost" size="sm" onClick={() => setShowAllDays((value) => !value)}>
                      {showAllDays ? "Show fewer days" : `Show all ${pickDays.length} days`}
                    </Button>
                  )}
                </div>
              )}

              {storyPhotos.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-medium text-gray-500">Background for this story</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <Chip active={postBackground === "DEFAULT"} onClick={() => setPostBackground("DEFAULT")}>
                      {usualBackgroundLabel}
                    </Chip>
                    <Chip active={postBackground === "PLAIN"} onClick={() => setPostBackground("PLAIN")}>
                      Plain
                    </Chip>
                    {storyPhotos.map((photo, index) => (
                      <button
                        key={photo.id}
                        type="button"
                        onClick={() => setPostBackground(photo.id)}
                        aria-label={`Photo ${index + 1}`}
                        aria-pressed={postBackground === photo.id}
                        className={`h-12 w-9 overflow-hidden rounded-md border-2 transition-colors ${postBackground === photo.id ? "border-violet-600" : "border-transparent hover:border-gray-300"}`}
                      >
                        { }
                        <img src={photo.url} alt="" className="h-full w-full object-cover" />
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3 border-t pt-4">
                {confirmingPost ? (
                  <>
                    <span className="text-sm text-gray-700">
                      {overview.mode === "log-only"
                        ? `Make a test story with ${pickedClasses.length === 1 ? "this class" : `these ${pickedClasses.length} classes`}? Nothing is sent to Instagram.`
                        : `Post a story with ${pickedClasses.length === 1 ? "this class" : `these ${pickedClasses.length} classes`} to @${overview.account.username} now?`}
                    </span>
                    <Button type="button" onClick={() => void postPicked()} disabled={posting} className="bg-violet-600 hover:bg-violet-700">
                      {posting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                      Yes, post it
                    </Button>
                    <Button type="button" variant="outline" onClick={() => setConfirmingPost(false)} disabled={posting}>
                      Cancel
                    </Button>
                  </>
                ) : (
                  <>
                    <Button type="button" onClick={() => setConfirmingPost(true)} disabled={!canPost || picked.length === 0 || posting} className="bg-violet-600 hover:bg-violet-700">
                      <Send className="mr-2 h-4 w-4" />
                      {overview.mode === "log-only" ? "Make a test story" : "Post story"}
                    </Button>
                    <span className="text-sm text-gray-500">
                      {picked.length === 0 ? "Nothing ticked yet." : `${picked.length} of ${maxPicked} ticked.`}
                    </span>
                    {picked.length > 0 && (
                      <button type="button" onClick={() => setPicked([])} className="text-sm text-violet-700 hover:underline">
                        Clear
                      </button>
                    )}
                  </>
                )}
                {postMessage && <span className={`text-sm ${postMessage.tone === "good" ? "text-emerald-700" : "text-red-700"}`}>{postMessage.text}</span>}
              </div>
              {!canPost && <p className="text-xs text-gray-500">Posting needs the notes at the top sorted first.</p>}
              <p className="text-xs text-gray-500">
                It goes up straight away and uses the booking option and design below. It counts towards today&apos;s limit for automatic stories, and the rules won&apos;t post these classes again.
              </p>
            </CardContent>
          </Card>

          <Card className="border-0 shadow-sm">
            <CardContent className="space-y-4 p-6">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="font-semibold text-gray-900">Rules</h3>
                  <p className="text-sm text-gray-500">A story goes up when a class meets any rule that is on. The rules put each class on one story at most.</p>
                </div>
                <Button type="button" variant="outline" size="sm" onClick={addRule} disabled={rules.length >= limits.maxRules}>
                  <Plus className="mr-1 h-4 w-4" />
                  Add rule
                </Button>
              </div>

              {rules.length === 0 && (
                <div className="rounded-lg bg-gray-50 p-6 text-center text-sm text-gray-500">
                  No rules yet. Add one, for example &quot;less than 40% full in the 24 hours before it starts&quot;.
                </div>
              )}

              {rules.map((rule) => (
                <div key={rule.key} className={`space-y-4 rounded-lg border p-4 ${rule.isActive ? "border-gray-200" : "border-dashed border-gray-200 opacity-70"}`}>
                  <div className="flex flex-wrap items-center gap-3">
                    <Input
                      value={rule.name}
                      maxLength={limits.ruleNameLength}
                      onChange={(event) => updateRule(rule.key, { name: event.target.value })}
                      className="h-9 max-w-xs font-medium"
                      aria-label="Rule name"
                    />
                    <div className="ml-auto flex items-center gap-2">
                      <span className="text-xs text-gray-500">{rule.isActive ? "On" : "Off"}</span>
                      <Switch checked={rule.isActive} onCheckedChange={(checked) => updateRule(rule.key, { isActive: checked })} aria-label="Rule on" />
                      <Button type="button" variant="ghost" size="sm" onClick={() => removeRule(rule.key)} aria-label="Delete rule">
                        <Trash2 className="h-4 w-4 text-gray-500" />
                      </Button>
                    </div>
                  </div>
                  <p className="flex flex-wrap items-center gap-2 text-sm text-gray-700">
                    Post when a class starting in the next
                    <NumberBox value={rule.hoursBefore} min={limits.hoursBefore.min} max={limits.hoursBefore.max} onChange={(value) => updateRule(rule.key, { hoursBefore: value })} />
                    hours is less than
                    <NumberBox value={rule.fillBelowPercent} min={limits.fillBelowPercent.min} max={limits.fillBelowPercent.max} onChange={(value) => updateRule(rule.key, { fillBelowPercent: value })} />
                    % full.
                  </p>
                  {(!Number.isInteger(rule.hoursBefore) || rule.hoursBefore < limits.hoursBefore.min || rule.hoursBefore > limits.hoursBefore.max) && (
                    <p className="text-xs text-red-600">Hours must be from {limits.hoursBefore.min} to {limits.hoursBefore.max}.</p>
                  )}
                  {(!Number.isInteger(rule.fillBelowPercent) || rule.fillBelowPercent < limits.fillBelowPercent.min || rule.fillBelowPercent > limits.fillBelowPercent.max) && (
                    <p className="text-xs text-red-600">The fill level must be from {limits.fillBelowPercent.min}% to {limits.fillBelowPercent.max}%.</p>
                  )}
                  {overview.classTypes.length > 1 && (
                    <PickList label="Class types" allLabel="All class types" options={overview.classTypes} selected={rule.classTypeIds} onChange={(ids) => updateRule(rule.key, { classTypeIds: ids })} />
                  )}
                  {overview.locations.length > 1 && (
                    <PickList label="Locations" allLabel="All locations" options={overview.locations} selected={rule.locationIds} onChange={(ids) => updateRule(rule.key, { locationIds: ids })} />
                  )}
                </div>
              ))}
              <p className="text-xs text-gray-500">Never for a class that is full, cancelled or starts within the hour.</p>
            </CardContent>
          </Card>

          <Card className="border-0 shadow-sm">
            <CardContent className="space-y-6 p-6">
              <h3 className="font-semibold text-gray-900">When and how</h3>
              <div className="grid gap-6 md:grid-cols-2">
                <div className="space-y-2">
                  <Label>Most stories a day</Label>
                  <div className="flex items-center gap-2 text-sm text-gray-600">
                    <NumberBox value={settings.maxPerDay} min={limits.maxPerDay.min} max={limits.maxPerDay.max} onChange={(value) => updateSettings({ maxPerDay: value })} />
                    <span>({limits.maxPerDay.min} to {limits.maxPerDay.max})</span>
                  </div>
                  {typeof overview.postsToday === "number" && <p className="text-xs text-gray-500">{overview.postsToday} posted today.</p>}
                </div>
                <div className="space-y-2 md:col-span-2">
                  <Label>Classes in each automatic story</Label>
                  <div className="flex flex-wrap gap-2">
                    {CLASSES_PER_STORY_OPTIONS.filter((option) => option.value <= maxPicked).map((option) => (
                      <Chip key={option.value} active={settings.classesPerStory === option.value} onClick={() => updateSettings({ classesPerStory: option.value })}>
                        {option.label}
                      </Chip>
                    ))}
                  </div>
                  <p className="text-xs text-gray-500">
                    {settings.classesPerStory > 1
                      ? `When several classes meet a rule at the same time, up to ${settings.classesPerStory} go into one story, soonest first. Use a rule with more hours (say 48 or 72) to cover the next few days in one story.`
                      : "Each quiet class gets its own story."}
                  </p>
                </div>
                <div className="space-y-2">
                  <Label>Quiet hours (no stories)</Label>
                  <div className="flex items-center gap-2 text-sm text-gray-600">
                    from
                    <Input type="time" value={settings.quietStart} onChange={(event) => updateSettings({ quietStart: event.target.value })} className="h-9 w-28" />
                    to
                    <Input type="time" value={settings.quietEnd} onChange={(event) => updateSettings({ quietEnd: event.target.value })} className="h-9 w-28" />
                  </div>
                  <p className="text-xs text-gray-500">Your studio&apos;s time ({overview.timeZone}). The same time twice means no quiet hours.</p>
                </div>
              </div>

              <div className="space-y-2">
                <Label>How people book from the story</Label>
                <p className="text-xs text-gray-500">Instagram doesn&apos;t let apps add link stickers to stories, so pick one of these.</p>
                <div className="grid gap-3 md:grid-cols-3">
                  {CALL_TO_ACTION_OPTIONS.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      onClick={() => updateSettings({ callToAction: option.value })}
                      className={`rounded-lg border p-3 text-left transition-colors ${settings.callToAction === option.value ? "border-violet-600 bg-violet-50" : "border-gray-200 hover:border-gray-300"}`}
                    >
                      <p className="text-sm font-medium text-gray-900">{option.label}</p>
                      <p className="mt-1 text-xs text-gray-500">{option.description}</p>
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid gap-6 md:grid-cols-2">
                <div className="space-y-2">
                  <Label>Design</Label>
                  <div className="grid gap-2">
                    {DESIGN_OPTIONS.map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        onClick={() => updateSettings({ design: option.value })}
                        className={`rounded-lg border p-3 text-left transition-colors ${settings.design === option.value ? "border-violet-600 bg-violet-50" : "border-gray-200 hover:border-gray-300"}`}
                      >
                        <p className="text-sm font-medium text-gray-900">{option.label}</p>
                        <p className="mt-1 text-xs text-gray-500">{option.description}</p>
                      </button>
                    ))}
                  </div>
                  <p className="text-xs text-gray-500">Your logo, colours and fonts come from your studio branding.</p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="story-headline">Top line</Label>
                  <Input
                    id="story-headline"
                    value={settings.headline}
                    maxLength={limits.headlineLength}
                    onChange={(event) => updateSettings({ headline: event.target.value })}
                    placeholder="Spaces available"
                  />
                  <p className="text-xs text-gray-500">Shown above the class name (or above the classes on a story with several), for example &quot;Spaces available&quot; or &quot;Join us&quot;.</p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 border-t pt-4">
                <Button type="button" onClick={() => void save()} disabled={saving || !dirty || !rulesValid || !settingsValid} className="bg-violet-600 hover:bg-violet-700">
                  {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  Save changes
                </Button>
                {dirty && !saving && <span className="text-sm text-amber-700">Unsaved changes</span>}
                {saveMessage && <span className={`text-sm ${saveMessage.tone === "good" ? "text-emerald-700" : "text-red-700"}`}>{saveMessage.text}</span>}
                {!canRun && settings.isActive && <span className="text-sm text-gray-500">Nothing will post until the notes at the top are sorted.</span>}
              </div>
            </CardContent>
          </Card>

          {backgrounds && (
            <Card className="border-0 shadow-sm">
              <CardContent className="space-y-4 p-6">
                <div>
                  <h3 className="font-semibold text-gray-900">Background</h3>
                  <p className="text-sm text-gray-500">Put your stories on a photo of your studio, or keep the plain design. Changes here save straight away.</p>
                </div>
                {!backgrounds.ready ? (
                  <p className="rounded-lg bg-gray-50 p-4 text-sm text-gray-500">Story photos are almost ready: CURRENT is finishing a database update. Until then stories use the plain design.</p>
                ) : (
                  <>
                    <div className="grid gap-3 md:grid-cols-2">
                      {(
                        [
                          { value: "PLAIN", label: "Plain", description: "The design above: your colour or a light background." },
                          { value: "PHOTO", label: "Your photo", description: "A photo behind the text. CURRENT darkens or lightens it so the text always reads." },
                        ] as const
                      ).map((option) => (
                        <button
                          key={option.value}
                          type="button"
                          disabled={backgroundBusy !== null || (option.value === "PHOTO" && storyPhotos.length === 0)}
                          onClick={() => saveBackgroundSettings({ mode: option.value })}
                          className={`rounded-lg border p-3 text-left transition-colors disabled:cursor-not-allowed ${
                            backgrounds.settings.mode === option.value ? "border-violet-600 bg-violet-50" : "border-gray-200 hover:border-gray-300"
                          }`}
                        >
                          <p className="text-sm font-medium text-gray-900">{option.label}</p>
                          <p className="mt-1 text-xs text-gray-500">{option.description}</p>
                        </button>
                      ))}
                    </div>

                    <div className="space-y-2">
                      <p className="text-xs font-medium text-gray-500">
                        Your story photos ({storyPhotos.length} of {backgrounds.limits.maxPhotos})
                      </p>
                      <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-6">
                        {storyPhotos.map((photo, index) => {
                          const isUsual = backgrounds.settings.mode === "PHOTO" && !(backgrounds.settings.rotate && storyPhotos.length > 1) && usualPhotoId === photo.id
                          return (
                            <div key={photo.id} className="space-y-1">
                              <div className={`relative aspect-[9/16] overflow-hidden rounded-lg border-2 ${isUsual ? "border-violet-600" : "border-transparent"}`}>
                                { }
                                <img src={photo.url} alt={`Story photo ${index + 1}`} className="h-full w-full object-cover" />
                                <button
                                  type="button"
                                  onClick={() => removeBackgroundPhoto(photo.id)}
                                  disabled={backgroundBusy !== null}
                                  aria-label={`Remove photo ${index + 1}`}
                                  className="absolute right-1 top-1 rounded-full bg-white/90 p-1 text-gray-600 shadow hover:text-red-600"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                              {isUsual ? (
                                <p className="flex items-center gap-1 text-xs font-medium text-violet-700">
                                  <Star className="h-3 w-3" /> Used
                                </p>
                              ) : (
                                <button
                                  type="button"
                                  disabled={backgroundBusy !== null}
                                  onClick={() => saveBackgroundSettings({ mode: "PHOTO", defaultPhotoId: photo.id, rotate: false })}
                                  className="text-xs text-violet-700 hover:underline disabled:opacity-50"
                                >
                                  Use this one
                                </button>
                              )}
                            </div>
                          )
                        })}
                        {storyPhotos.length < backgrounds.limits.maxPhotos && (
                          <label
                            className={`flex aspect-[9/16] cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-gray-200 text-center text-xs text-gray-500 hover:border-gray-300 ${
                              backgroundBusy !== null ? "pointer-events-none opacity-60" : ""
                            }`}
                          >
                            {backgroundBusy === "upload" ? <Loader2 className="h-5 w-5 animate-spin text-violet-600" /> : <ImagePlus className="h-5 w-5" />}
                            {backgroundBusy === "upload" ? "Adding..." : "Add photo"}
                            <input
                              type="file"
                              accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
                              className="sr-only"
                              onChange={(event) => {
                                const file = event.target.files?.[0]
                                event.target.value = ""
                                if (file) void addBackgroundPhoto(file)
                              }}
                            />
                          </label>
                        )}
                      </div>
                      <p className="text-xs text-gray-500">
                        Upright photos fill the story best; wide ones are cut to the middle. Camera details such as location are removed when a photo is added.
                      </p>
                    </div>

                    {storyPhotos.length > 1 && (
                      <div className="flex items-center justify-between gap-3 rounded-lg border border-gray-200 p-3">
                        <div>
                          <p className="text-sm font-medium text-gray-900">Take turns</p>
                          <p className="text-xs text-gray-500">Automatic stories use your photos one after another instead of always the same one.</p>
                        </div>
                        <Switch
                          checked={backgrounds.settings.rotate}
                          disabled={backgroundBusy !== null || backgrounds.settings.mode !== "PHOTO"}
                          onCheckedChange={(checked) => saveBackgroundSettings({ rotate: checked })}
                          aria-label="Take turns with the photos"
                        />
                      </div>
                    )}

                    {storyPhotos.length > 0 && (
                      <div className="space-y-2">
                        <p className="text-xs font-medium text-gray-500">Over the photo</p>
                        <div className="flex flex-wrap gap-2">
                          <Chip active={backgrounds.settings.overlay === "DARK"} onClick={() => saveBackgroundSettings({ overlay: "DARK" })}>
                            Darker, white text
                          </Chip>
                          <Chip active={backgrounds.settings.overlay === "LIGHT"} onClick={() => saveBackgroundSettings({ overlay: "LIGHT" })}>
                            Lighter, dark text
                          </Chip>
                        </div>
                      </div>
                    )}
                  </>
                )}
                {backgroundMessage && <p className={`text-sm ${backgroundMessage.tone === "good" ? "text-emerald-700" : "text-red-700"}`}>{backgroundMessage.text}</p>}
              </CardContent>
            </Card>
          )}
        </div>

        <div className="space-y-6">
          <Card className="border-0 shadow-sm">
            <CardContent className="space-y-3 p-5">
              <h3 className="font-semibold text-gray-900">Preview</h3>
              <div className="relative mx-auto aspect-[9/16] w-full max-w-[300px] overflow-hidden rounded-2xl bg-gray-100 shadow-inner">
                {debouncedPreviewUrl && (
                  <img
                    src={debouncedPreviewUrl}
                    alt="Preview of an auto story"
                    className="h-full w-full object-cover"
                    onLoad={() => setPreviewLoading(false)}
                    onError={() => setPreviewLoading(false)}
                  />
                )}
                {previewLoading && (
                  <div className="absolute inset-0 flex items-center justify-center bg-white/40">
                    <Loader2 className="h-5 w-5 animate-spin text-violet-600" />
                  </div>
                )}
              </div>
              <p className="text-xs text-gray-500">
                Drawn for{" "}
                {picked.length > 0
                  ? `the ${picked.length === 1 ? "class" : `${picked.length} classes`} you ticked`
                  : previewClassId
                    ? settings.classesPerStory > 1 ? "the class you picked and the ones after it" : "the class you picked"
                    : settings.classesPerStory > 1 ? "your next classes with space" : "your next class with space"}
                . Instagram adds its own bar at the top and reply box at the bottom.
              </p>
            </CardContent>
          </Card>

          <Card className="border-0 shadow-sm">
            <CardContent className="space-y-3 p-5">
              <h3 className="font-semibold text-gray-900">Coming up</h3>
              {overview.upcoming && overview.upcoming.length > 0 ? (
                <ul className="space-y-2">
                  {overview.upcoming.map((item) => (
                    <li key={item.classSessionId}>
                      <button
                        type="button"
                        onClick={() => setPreviewClassId(item.classSessionId)}
                        className={`w-full rounded-lg border p-3 text-left text-sm transition-colors ${previewClassId === item.classSessionId ? "border-violet-600 bg-violet-50" : "border-gray-200 hover:border-gray-300"}`}
                      >
                        <p className="font-medium text-gray-900">{item.name}</p>
                        <p className="text-xs text-gray-500">
                          {classWhen(item.startTime, item.timeZone)} · {item.booked} of {item.capacity} booked ({item.fill}%)
                        </p>
                        <p className="mt-1 flex items-center gap-1 text-xs text-violet-700">
                          <Clock className="h-3 w-3" />
                          {item.decision === "post" && (item.storySize ?? 1) > 1 ? `Posts on the next check, in one story with ${item.storySize} classes` : DECISION_LABELS[item.decision]}
                          {item.decision === "not_in_window_yet" && item.checkFrom ? ` ${classWhen(item.checkFrom, overview.timeZone)}` : ""}
                        </p>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-gray-500">No class in the next 3 days meets a rule that is on.</p>
              )}
              <p className="text-xs text-gray-500">Checked every 10 minutes. Tap a class to preview its story{picked.length > 0 ? " (untick the picked classes first)" : ""}.</p>
            </CardContent>
          </Card>
        </div>
      </div>

      <Card className="border-0 shadow-sm">
        <CardContent className="space-y-4 p-6">
          <div>
            <h3 className="font-semibold text-gray-900">Posted stories</h3>
            <p className="text-sm text-gray-500">Every story posted for you, and why, including the ones you posted yourself.</p>
          </div>
          {overview.posts && overview.posts.length > 0 ? (
            <div className="space-y-3">
              {overview.posts.map((post) => {
                const status = STATUS_LABELS[post.status] || { label: post.status, tone: "muted" as const }
                const filledSince = post.bookedNow !== null ? Math.max(0, post.bookedNow - post.bookedAtPost) : null
                return (
                  <div key={post.id} className="flex gap-4 rounded-lg border border-gray-200 p-3">
                    {post.imageUrl && (
                      <a href={post.imageUrl} target="_blank" rel="noreferrer" className="shrink-0">
                        <img src={post.imageUrl} alt={`Story for ${post.className}`} loading="lazy" className="h-32 w-[72px] rounded-md object-cover" />
                      </a>
                    )}
                    <div className="min-w-0 flex-1 space-y-1 text-sm">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-medium text-gray-900">{post.classes.length > 1 ? `${post.classes.length} classes` : post.className}</p>
                        {post.source === "OWNER" && <Badge variant="secondary" className="bg-violet-100 text-violet-800">Posted by you</Badge>}
                        <Badge
                          variant="secondary"
                          className={
                            status.tone === "good"
                              ? "bg-emerald-100 text-emerald-800"
                              : status.tone === "bad"
                                ? "bg-red-100 text-red-800"
                                : status.tone === "wait"
                                  ? "bg-amber-100 text-amber-800"
                                  : "bg-gray-100 text-gray-700"
                          }
                        >
                          {status.label}
                        </Badge>
                      </div>
                      <p className="text-xs text-gray-500">
                        {post.classes.length > 1
                          ? post.classes.map((item) => `${item.className} ${item.shortDateLabel} ${item.timeLabel}`).join(" · ")
                          : `Class ${post.dateLabel} at ${post.timeLabel}`}
                        {` · ${post.postedAt ? "posted" : "picked"} ${classWhen(post.postedAt || post.createdAt, overview.timeZone)}`}
                        {post.backgroundKind === "PHOTO" && " · on your photo"}
                      </p>
                      <p className="text-gray-700">{post.reason}</p>
                      {post.errorMessage && <p className="text-xs text-red-700">{post.errorMessage}</p>}
                      <p className="text-xs text-gray-500">
                        {post.bookedAtPost} of {post.capacityAtPost}{post.classes.length > 1 ? " places across the classes" : ""} booked when picked
                        {filledSince !== null && ` · ${filledSince} more booked since`}
                        {` · ${post.linkOpens} link ${post.linkOpens === 1 ? "open" : "opens"}`}
                        {post.callToAction === "REPLY" && ` · ${post.replyCount} ${post.replyCount === 1 ? "reply" : "replies"}`}
                      </p>
                      <a href={post.shortLink} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-violet-700 hover:underline">
                        {post.shortLink.replace(/^https?:\/\/(www\.)?/, "")}
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>
                  </div>
                )
              })}
            </div>
          ) : (
            <p className="rounded-lg bg-gray-50 p-6 text-center text-sm text-gray-500">Nothing posted yet.</p>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
