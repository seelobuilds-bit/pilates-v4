"use client"

import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react"
import {
  AlertCircle,
  CheckCircle,
  ClipboardList,
  FileText,
  Image as ImageIcon,
  ExternalLink,
  Loader2,
  Mail,
  MapPin,
  Plus,
  Send,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"

type Stat = {
  number: string
  label: string
}

type ValuePoint = {
  title: string
  detail: string
}

type ClassService = {
  name: string
  tag: string
  duration: string
  level: string
  description: string
}

type StudioLocation = {
  name: string
  region: string
  address: string
  landmark: string
  mapsLink: string
}

type PricePlan = {
  name: string
  price: string
  cadence: string
  description: string
  features: string
  buttonText: string
  mostPopular: string
}

type PriceLocation = {
  name: string
  currency: string
  plans: PricePlan[]
}

type Instructor = {
  name: string
  role: string
  bio: string
  teaches: string
  photo: string
}

type Testimonial = {
  quote: string
  name: string
  source: string
}

type BrandAssetCategory =
  | "logos"
  | "brand-colours"
  | "fonts"
  | "studio-photos"
  | "instructor-headshots"
  | "brand-guidelines"
  | "other"

type BrandAsset = {
  id: string
  category: BrandAssetCategory
  filename: string
  url: string
  path: string
  bucket: string
  size: number
  type: string
  uploadedAt: string
}

type WebsiteCopyPayload = {
  basics: {
    studioName: string
    legalName: string
    tagline: string
    offerSentence: string
    town: string
    locationCount: string
    contactEmail: string
    phone: string
    instagram: string
    bookingSystem: string
    bookingLink: string
  }
  hero: {
    eyebrow: string
    headline: string
    supportingLine1: string
    supportingLine2: string
    buttonText: string
  }
  quickFacts: string[]
  stats: Stat[]
  story: {
    openingLine: string
    origin: string
    difference: string
    values: ValuePoint[]
  }
  classesIntro: string
  classes: ClassService[]
  locations: StudioLocation[]
  pricing: {
    intro: string
    introOffer: {
      name: string
      price: string
      whatYouGet: string
      line: string
    }
    locations: PriceLocation[]
    notes: {
      bookings: string
      credits: string
      cancellations: string
    }
  }
  team: {
    intro: string
    instructors: Instructor[]
  }
  testimonials: Testimonial[]
  contact: {
    headline: string
    intro: string
    bestEmail: string
    instagram: string
    scheduleNote: string
    subjects: string
  }
  brand: {
    assetDraftId: string
    assets: BrandAsset[]
    notes: string
  }
  anythingElse: string
}

const emptyPlan = (): PricePlan => ({
  name: "",
  price: "",
  cadence: "",
  description: "",
  features: "",
  buttonText: "",
  mostPopular: "",
})

const emptyPayload = (): WebsiteCopyPayload => ({
  basics: {
    studioName: "",
    legalName: "",
    tagline: "",
    offerSentence: "",
    town: "",
    locationCount: "",
    contactEmail: "",
    phone: "",
    instagram: "",
    bookingSystem: "",
    bookingLink: "",
  },
  hero: {
    eyebrow: "",
    headline: "",
    supportingLine1: "",
    supportingLine2: "",
    buttonText: "Book a class",
  },
  quickFacts: ["", "", "", ""],
  stats: [
    { number: "", label: "" },
    { number: "", label: "" },
    { number: "", label: "" },
    { number: "", label: "" },
  ],
  story: {
    openingLine: "",
    origin: "",
    difference: "",
    values: [
      { title: "", detail: "" },
      { title: "", detail: "" },
      { title: "", detail: "" },
    ],
  },
  classesIntro: "",
  classes: [
    { name: "", tag: "", duration: "", level: "", description: "" },
    { name: "", tag: "", duration: "", level: "", description: "" },
  ],
  locations: [{ name: "", region: "", address: "", landmark: "", mapsLink: "" }],
  pricing: {
    intro: "",
    introOffer: {
      name: "",
      price: "",
      whatYouGet: "",
      line: "",
    },
    locations: [{ name: "", currency: "", plans: [emptyPlan(), emptyPlan()] }],
    notes: {
      bookings: "",
      credits: "",
      cancellations: "",
    },
  },
  team: {
    intro: "",
    instructors: [{ name: "", role: "", bio: "", teaches: "", photo: "" }],
  },
  testimonials: [
    { quote: "", name: "", source: "" },
    { quote: "", name: "", source: "" },
  ],
  contact: {
    headline: "",
    intro: "",
    bestEmail: "",
    instagram: "",
    scheduleNote: "",
    subjects: "",
  },
  brand: {
    assetDraftId: "",
    assets: [],
    notes: "",
  },
  anythingElse: "",
})

const brandAssetBuckets: Array<{
  category: BrandAssetCategory
  title: string
  description: string
  accept: string
}> = [
  {
    category: "logos",
    title: "Logo files",
    description: "PNG or JPG logo files. For SVG or other source files, upload them in a ZIP.",
    accept: "image/png,image/jpeg,image/gif,image/webp,.zip",
  },
  {
    category: "brand-colours",
    title: "Brand colours",
    description: "Screenshots, PDFs, palettes, or brand notes.",
    accept: "image/*,.pdf,.doc,.docx,.ppt,.pptx",
  },
  {
    category: "fonts",
    title: "Fonts",
    description: "Font files, font names in a doc, or brand guideline files.",
    accept: ".zip,.pdf,.doc,.docx,.ppt,.pptx",
  },
  {
    category: "studio-photos",
    title: "Studio, equipment, and class photos",
    description: "Photos we can use across the website.",
    accept: "image/*,.zip",
  },
  {
    category: "instructor-headshots",
    title: "Instructor headshots",
    description: "Headshots or a ZIP of team photos.",
    accept: "image/*,.zip",
  },
  {
    category: "brand-guidelines",
    title: "Brand guidelines",
    description: "PDFs, decks, docs, or existing guideline files.",
    accept: ".pdf,.doc,.docx,.ppt,.pptx,.zip,image/*",
  },
  {
    category: "other",
    title: "Other helpful files",
    description: "Anything else we should have for the build.",
    accept: ".pdf,.doc,.docx,.ppt,.pptx,.zip,image/*",
  },
]

const sections = [
  { id: "basics", label: "Basics", icon: ClipboardList },
  { id: "hero", label: "Homepage", icon: Sparkles },
  { id: "story", label: "Story", icon: FileText },
  { id: "classes", label: "Classes", icon: ClipboardList },
  { id: "locations", label: "Locations", icon: MapPin },
  { id: "pricing", label: "Pricing", icon: FileText },
  { id: "team", label: "Team", icon: ClipboardList },
  { id: "reviews", label: "Reviews", icon: Sparkles },
  { id: "contact", label: "Contact", icon: Mail },
  { id: "brand", label: "Images & brand", icon: ImageIcon },
]

function hasText(value: unknown): boolean {
  if (typeof value === "string") return value.trim().length > 0
  if (typeof value === "boolean") return value
  if (Array.isArray(value)) return value.some(hasText)
  if (value && typeof value === "object") return Object.values(value).some(hasText)
  return false
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

function mergeDraftValue<T>(fallback: T, saved: unknown): T {
  if (typeof fallback === "string") return (typeof saved === "string" ? saved : fallback) as T
  if (typeof fallback === "boolean") return (typeof saved === "boolean" ? saved : fallback) as T

  if (Array.isArray(fallback)) {
    if (!Array.isArray(saved)) return fallback
    if (fallback.length === 0) return saved.filter(isRecord) as T
    return saved.map((item) => mergeDraftValue(fallback[0], item)) as T
  }

  if (isRecord(fallback)) {
    const savedRecord = isRecord(saved) ? saved : {}
    return Object.fromEntries(
      Object.entries(fallback).map(([key, fallbackValue]) => [
        key,
        mergeDraftValue(fallbackValue, savedRecord[key]),
      ])
    ) as T
  }

  return fallback
}

function restoreSavedDraft(saved: string) {
  try {
    return mergeDraftValue(emptyPayload(), JSON.parse(saved))
  } catch {
    return null
  }
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  type = "text",
  required,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  placeholder?: string
  type?: string
  required?: boolean
}) {
  return (
    <div className="space-y-2">
      <Label className="text-sm font-medium text-zinc-800">
        {label}
        {required ? <span className="text-red-600"> *</span> : null}
      </Label>
      <Input
        type={type}
        required={required}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className="border-zinc-200 bg-white/90"
      />
    </div>
  )
}

function Area({
  label,
  value,
  onChange,
  placeholder,
  rows = 4,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  placeholder?: string
  rows?: number
}) {
  return (
    <div className="space-y-2">
      <Label className="text-sm font-medium text-zinc-800">{label}</Label>
      <Textarea
        rows={rows}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className="border-zinc-200 bg-white/90"
      />
    </div>
  )
}

function SectionCard({
  id,
  eyebrow,
  title,
  children,
}: {
  id: string
  eyebrow: string
  title: string
  children: ReactNode
}) {
  return (
    <section id={id} className="rounded-lg border border-zinc-200 bg-white/80 p-5 shadow-sm sm:p-6">
      <div className="mb-5">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-red-600">{eyebrow}</p>
        <h2 className="mt-2 text-2xl text-zinc-950">{title}</h2>
      </div>
      <div className="space-y-5">{children}</div>
    </section>
  )
}

export default function WebsiteCopyPage() {
  const [form, setForm] = useState<WebsiteCopyPayload>(() => emptyPayload())
  const [loading, setLoading] = useState(false)
  const [submittedId, setSubmittedId] = useState("")
  const [error, setError] = useState("")
  const [hydrated, setHydrated] = useState(false)
  const [assetError, setAssetError] = useState("")
  const [uploadingAsset, setUploadingAsset] = useState<BrandAssetCategory | null>(null)

  useEffect(() => {
    const saved = window.localStorage.getItem("current-website-copy")
    if (saved) {
      const restored = restoreSavedDraft(saved)
      if (restored) {
        setForm(restored)
      } else {
        window.localStorage.removeItem("current-website-copy")
      }
    }
    setHydrated(true)
  }, [])

  useEffect(() => {
    if (!hydrated || form.brand.assetDraftId) return
    const draftId =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`
    setForm((current) => ({
      ...current,
      brand: {
        ...current.brand,
        assetDraftId: current.brand.assetDraftId || draftId,
      },
    }))
  }, [form.brand.assetDraftId, hydrated])

  useEffect(() => {
    if (!hydrated || submittedId) return
    window.localStorage.setItem("current-website-copy", JSON.stringify(form))
  }, [form, hydrated, submittedId])

  const completedSections = useMemo(() => {
    const checks = [
      hasText(form.basics),
      hasText(form.hero) || hasText(form.quickFacts) || hasText(form.stats),
      hasText(form.story),
      hasText(form.classesIntro) || hasText(form.classes),
      hasText(form.locations),
      hasText(form.pricing),
      hasText(form.team),
      hasText(form.testimonials),
      hasText(form.contact),
      hasText(form.brand) || hasText(form.anythingElse),
    ]
    return checks.filter(Boolean).length
  }, [form])

  const updateBasic = (key: keyof WebsiteCopyPayload["basics"], value: string) => {
    setForm((current) => ({ ...current, basics: { ...current.basics, [key]: value } }))
  }

  const updateHero = (key: keyof WebsiteCopyPayload["hero"], value: string) => {
    setForm((current) => ({ ...current, hero: { ...current.hero, [key]: value } }))
  }

  const uploadBrandAsset = async (category: BrandAssetCategory, files: FileList | null) => {
    const file = files?.[0]
    if (!file) return

    setUploadingAsset(category)
    setAssetError("")

    try {
      const draftId =
        form.brand.assetDraftId ||
        (typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`)
      const formData = new FormData()
      formData.append("file", file)
      formData.append("category", category)
      formData.append("draftId", draftId)
      formData.append("studioName", form.basics.studioName || "unknown-studio")

      const response = await fetch("/api/website-copy/upload", {
        method: "POST",
        body: formData,
      })
      const data = await response.json().catch(() => ({}))

      if (!response.ok) {
        throw new Error(data.error || "Failed to upload file.")
      }

      setForm((current) => ({
        ...current,
        brand: {
          ...current.brand,
          assetDraftId: draftId,
          assets: [...current.brand.assets, data as BrandAsset],
        },
      }))
    } catch (caught) {
      setAssetError(caught instanceof Error ? caught.message : "Failed to upload file.")
    } finally {
      setUploadingAsset(null)
    }
  }

  const removeBrandAsset = (assetId: string) => {
    setForm((current) => ({
      ...current,
      brand: {
        ...current.brand,
        assets: current.brand.assets.filter((asset) => asset.id !== assetId),
      },
    }))
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setLoading(true)
    setError("")

    try {
      const response = await fetch("/api/website-copy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ payload: form }),
      })
      const data = await response.json().catch(() => ({}))

      if (!response.ok) {
        throw new Error(data.error || "Something went wrong. Please try again.")
      }

      setSubmittedId(data.submissionId || "submitted")
      window.localStorage.removeItem("current-website-copy")
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Something went wrong. Please try again.")
    } finally {
      setLoading(false)
    }
  }

  if (submittedId) {
    return (
      <main className="min-h-screen bg-[#faf8f5] px-4 py-10 text-zinc-950">
        <div className="mx-auto flex min-h-[70vh] max-w-xl items-center">
          <div className="rounded-lg border border-zinc-200 bg-white p-8 text-center shadow-sm">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-red-50">
              <CheckCircle className="h-7 w-7 text-red-600" />
            </div>
            <h1 className="mt-5 text-3xl">Website copy received</h1>
            <p className="mt-3 text-zinc-600">
              Thanks. We have everything saved and can use this directly when building your website.
            </p>
            <p className="mt-5 rounded-md bg-zinc-50 px-3 py-2 text-xs text-zinc-500">
              Submission ID: {submittedId}
            </p>
          </div>
        </div>
      </main>
    )
  }

  return (
    <main className="min-h-screen bg-[#faf8f5] text-zinc-950">
      <div className="border-b border-zinc-200 bg-[#f5f2ed]">
        <div className="mx-auto grid max-w-7xl gap-8 px-4 py-8 sm:px-6 lg:grid-cols-[1fr_360px] lg:px-8">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-red-100 bg-white px-3 py-1 text-xs font-medium text-red-700">
              <Sparkles className="h-3.5 w-3.5" />
              Current onboarding
            </div>
            <h1 className="mt-5 max-w-3xl text-4xl sm:text-5xl">Studio website copy</h1>
            <p className="mt-4 max-w-2xl text-base leading-7 text-zinc-600">
              Fill in what you can. Skip anything that does not apply. This maps directly to the free website we build
              for your studio when you join Current.
            </p>
          </div>
          <div className="rounded-lg border border-zinc-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium text-zinc-900">Completion</p>
              <p className="text-sm text-zinc-500">{completedSections} / {sections.length}</p>
            </div>
            <div className="mt-3 h-2 rounded-full bg-zinc-100">
              <div
                className="h-2 rounded-full bg-red-600 transition-all"
                style={{ width: `${(completedSections / sections.length) * 100}%` }}
              />
            </div>
            <p className="mt-4 text-sm text-zinc-600">
              Your draft is saved on this device until you submit.
            </p>
          </div>
        </div>
      </div>

      <form onSubmit={submit} className="mx-auto grid max-w-7xl gap-8 px-4 py-8 sm:px-6 lg:grid-cols-[220px_1fr] lg:px-8">
        <aside className="hidden lg:block">
          <div className="sticky top-6 space-y-1">
            {sections.map((section) => {
              const Icon = section.icon
              return (
                <a
                  key={section.id}
                  href={`#${section.id}`}
                  className="flex items-center gap-2 rounded-md px-3 py-2 text-sm text-zinc-600 hover:bg-white hover:text-zinc-950"
                >
                  <Icon className="h-4 w-4" />
                  {section.label}
                </a>
              )
            })}
          </div>
        </aside>

        <div className="space-y-6">
          <SectionCard id="basics" eyebrow="01" title="The basics">
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Studio name" required value={form.basics.studioName} onChange={(value) => updateBasic("studioName", value)} placeholder="Reformed." />
              <Field label="Full / legal name" value={form.basics.legalName} onChange={(value) => updateBasic("legalName", value)} placeholder="Reformed. Pilates" />
              <Field label="One-line tagline" value={form.basics.tagline} onChange={(value) => updateBasic("tagline", value)} placeholder="Move with intention." />
              <Field label="What you offer, in one sentence" value={form.basics.offerSentence} onChange={(value) => updateBasic("offerSentence", value)} placeholder="Dedicated reformer pilates" />
              <Field label="Town / city / region" value={form.basics.town} onChange={(value) => updateBasic("town", value)} />
              <Field label="Number of locations" value={form.basics.locationCount} onChange={(value) => updateBasic("locationCount", value)} />
              <Field label="Contact email" required type="email" value={form.basics.contactEmail} onChange={(value) => updateBasic("contactEmail", value)} />
              <Field label="Phone" value={form.basics.phone} onChange={(value) => updateBasic("phone", value)} />
              <Field label="Instagram handle + link" value={form.basics.instagram} onChange={(value) => updateBasic("instagram", value)} placeholder="@yourstudio" />
              <Field label="Booking system" value={form.basics.bookingSystem} onChange={(value) => updateBasic("bookingSystem", value)} placeholder="Current, Legitfit, Glofox, Mindbody" />
              <Field label="Booking link" value={form.basics.bookingLink} onChange={(value) => updateBasic("bookingLink", value)} />
            </div>
          </SectionCard>

          <SectionCard id="hero" eyebrow="02" title="Hero / homepage headline">
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Eyebrow" value={form.hero.eyebrow} onChange={(value) => updateHero("eyebrow", value)} placeholder="Enniskillen · Donegal Town" />
              <Field label="Headline" value={form.hero.headline} onChange={(value) => updateHero("headline", value)} placeholder="Move with intention." />
              <Field label="Supporting line 1" value={form.hero.supportingLine1} onChange={(value) => updateHero("supportingLine1", value)} />
              <Field label="Supporting line 2" value={form.hero.supportingLine2} onChange={(value) => updateHero("supportingLine2", value)} />
              <Field label="Button text" value={form.hero.buttonText} onChange={(value) => updateHero("buttonText", value)} placeholder="Book a class" />
            </div>
            <div className="rounded-lg bg-zinc-50 p-4">
              <h3 className="text-lg">Quick facts strip</h3>
              <div className="mt-4 grid gap-3 md:grid-cols-2">
                {form.quickFacts.map((fact, index) => (
                  <Field
                    key={index}
                    label={`Fact ${index + 1}`}
                    value={fact}
                    onChange={(value) => {
                      const quickFacts = [...form.quickFacts]
                      quickFacts[index] = value
                      setForm((current) => ({ ...current, quickFacts }))
                    }}
                    placeholder="40+ weekly classes"
                  />
                ))}
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-3"
                onClick={() => setForm((current) => ({ ...current, quickFacts: [...current.quickFacts, ""] }))}
              >
                <Plus className="mr-2 h-4 w-4" />
                Add fact
              </Button>
            </div>
            <div className="rounded-lg bg-zinc-50 p-4">
              <h3 className="text-lg">Headline stats</h3>
              <div className="mt-4 grid gap-3 md:grid-cols-2">
                {form.stats.map((stat, index) => (
                  <div key={index} className="grid grid-cols-[120px_1fr] gap-3">
                    <Input
                      value={stat.number}
                      onChange={(event) => {
                        const stats = [...form.stats]
                        stats[index] = { ...stat, number: event.target.value }
                        setForm((current) => ({ ...current, stats }))
                      }}
                      placeholder="2024"
                      className="border-zinc-200 bg-white"
                    />
                    <Input
                      value={stat.label}
                      onChange={(event) => {
                        const stats = [...form.stats]
                        stats[index] = { ...stat, label: event.target.value }
                        setForm((current) => ({ ...current, stats }))
                      }}
                      placeholder="Studio launched"
                      className="border-zinc-200 bg-white"
                    />
                  </div>
                ))}
              </div>
            </div>
          </SectionCard>

          <SectionCard id="story" eyebrow="03" title="The studio / your story">
            <Area label="Bold opening line" value={form.story.openingLine} onChange={(value) => setForm((current) => ({ ...current, story: { ...current.story, openingLine: value } }))} rows={2} />
            <Area label="Paragraph 1 - the origin" value={form.story.origin} onChange={(value) => setForm((current) => ({ ...current, story: { ...current.story, origin: value } }))} />
            <Area label="Paragraph 2 - what makes it different" value={form.story.difference} onChange={(value) => setForm((current) => ({ ...current, story: { ...current.story, difference: value } }))} />
            <div className="grid gap-4">
              {form.story.values.map((point, index) => (
                <div key={index} className="rounded-lg border border-zinc-200 bg-zinc-50 p-4">
                  <div className="grid gap-3 md:grid-cols-2">
                    <Field
                      label={`Point ${index + 1} title`}
                      value={point.title}
                      onChange={(value) => {
                        const values = [...form.story.values]
                        values[index] = { ...point, title: value }
                        setForm((current) => ({ ...current, story: { ...current.story, values } }))
                      }}
                    />
                    <Field
                      label="Detail"
                      value={point.detail}
                      onChange={(value) => {
                        const values = [...form.story.values]
                        values[index] = { ...point, detail: value }
                        setForm((current) => ({ ...current, story: { ...current.story, values } }))
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </SectionCard>

          <SectionCard id="classes" eyebrow="04" title="Classes / services">
            <Area label="Section intro" value={form.classesIntro} onChange={(value) => setForm((current) => ({ ...current, classesIntro: value }))} />
            {form.classes.map((classItem, index) => (
              <div key={index} className="rounded-lg border border-zinc-200 bg-zinc-50 p-4">
                <div className="mb-4 flex items-center justify-between gap-3">
                  <h3 className="text-lg">Class / service {index + 1}</h3>
                  {form.classes.length > 1 ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label="Remove class"
                      onClick={() => setForm((current) => ({ ...current, classes: current.classes.filter((_, itemIndex) => itemIndex !== index) }))}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  ) : null}
                </div>
                <div className="grid gap-4 md:grid-cols-2">
                  {(["name", "tag", "duration", "level"] as const).map((key) => (
                    <Field
                      key={key}
                      label={{ name: "Name", tag: "Short tag / eyebrow", duration: "Duration", level: "Level" }[key]}
                      value={classItem[key]}
                      onChange={(value) => {
                        const classes = [...form.classes]
                        classes[index] = { ...classItem, [key]: value }
                        setForm((current) => ({ ...current, classes }))
                      }}
                    />
                  ))}
                </div>
                <div className="mt-4">
                  <Area
                    label="Description"
                    value={classItem.description}
                    onChange={(value) => {
                      const classes = [...form.classes]
                      classes[index] = { ...classItem, description: value }
                      setForm((current) => ({ ...current, classes }))
                    }}
                  />
                </div>
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              onClick={() => setForm((current) => ({ ...current, classes: [...current.classes, { name: "", tag: "", duration: "", level: "", description: "" }] }))}
            >
              <Plus className="mr-2 h-4 w-4" />
              Add class or service
            </Button>
          </SectionCard>

          <SectionCard id="locations" eyebrow="05" title="Locations">
            {form.locations.map((location, index) => (
              <div key={index} className="rounded-lg border border-zinc-200 bg-zinc-50 p-4">
                <div className="mb-4 flex items-center justify-between gap-3">
                  <h3 className="text-lg">Location {index + 1}</h3>
                  {form.locations.length > 1 ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label="Remove location"
                      onClick={() => setForm((current) => ({ ...current, locations: current.locations.filter((_, itemIndex) => itemIndex !== index) }))}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  ) : null}
                </div>
                <div className="grid gap-4 md:grid-cols-2">
                  <Field label="Name / nickname" value={location.name} onChange={(value) => {
                    const locations = [...form.locations]
                    locations[index] = { ...location, name: value }
                    setForm((current) => ({ ...current, locations }))
                  }} />
                  <Field label="Region" value={location.region} onChange={(value) => {
                    const locations = [...form.locations]
                    locations[index] = { ...location, region: value }
                    setForm((current) => ({ ...current, locations }))
                  }} />
                </div>
                <div className="mt-4 grid gap-4">
                  <Area label="Full address" value={location.address} onChange={(value) => {
                    const locations = [...form.locations]
                    locations[index] = { ...location, address: value }
                    setForm((current) => ({ ...current, locations }))
                  }} rows={3} />
                  <Field label="Landmark / finding-us note" value={location.landmark} onChange={(value) => {
                    const locations = [...form.locations]
                    locations[index] = { ...location, landmark: value }
                    setForm((current) => ({ ...current, locations }))
                  }} />
                  <Field label="Google Maps link" value={location.mapsLink} onChange={(value) => {
                    const locations = [...form.locations]
                    locations[index] = { ...location, mapsLink: value }
                    setForm((current) => ({ ...current, locations }))
                  }} />
                </div>
              </div>
            ))}
            <Button type="button" variant="outline" onClick={() => setForm((current) => ({ ...current, locations: [...current.locations, { name: "", region: "", address: "", landmark: "", mapsLink: "" }] }))}>
              <Plus className="mr-2 h-4 w-4" />
              Add location
            </Button>
          </SectionCard>

          <SectionCard id="pricing" eyebrow="06" title="Pricing">
            <Area label="Pricing page intro" value={form.pricing.intro} onChange={(value) => setForm((current) => ({ ...current, pricing: { ...current.pricing, intro: value } }))} />
            <div className="rounded-lg border border-zinc-200 bg-zinc-50 p-4">
              <h3 className="mb-4 text-lg">Intro offer for new clients</h3>
              <div className="grid gap-4 md:grid-cols-2">
                {(["name", "price", "whatYouGet", "line"] as const).map((key) => (
                  <Field
                    key={key}
                    label={{ name: "Name", price: "Price", whatYouGet: "What you get", line: "One line about it" }[key]}
                    value={form.pricing.introOffer[key]}
                    onChange={(value) => setForm((current) => ({
                      ...current,
                      pricing: { ...current.pricing, introOffer: { ...current.pricing.introOffer, [key]: value } },
                    }))}
                  />
                ))}
              </div>
            </div>
            {form.pricing.locations.map((location, locationIndex) => (
              <div key={locationIndex} className="rounded-lg border border-zinc-200 bg-zinc-50 p-4">
                <div className="mb-4 flex items-center justify-between gap-3">
                  <h3 className="text-lg">Pricing location {locationIndex + 1}</h3>
                  {form.pricing.locations.length > 1 ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label="Remove pricing location"
                      onClick={() => setForm((current) => ({
                        ...current,
                        pricing: {
                          ...current.pricing,
                          locations: current.pricing.locations.filter((_, itemIndex) => itemIndex !== locationIndex),
                        },
                      }))}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  ) : null}
                </div>
                <div className="grid gap-4 md:grid-cols-2">
                  <Field label="Location name" value={location.name} onChange={(value) => {
                    const locations = [...form.pricing.locations]
                    locations[locationIndex] = { ...location, name: value }
                    setForm((current) => ({ ...current, pricing: { ...current.pricing, locations } }))
                  }} />
                  <Field label="Currency" value={location.currency} onChange={(value) => {
                    const locations = [...form.pricing.locations]
                    locations[locationIndex] = { ...location, currency: value }
                    setForm((current) => ({ ...current, pricing: { ...current.pricing, locations } }))
                  }} placeholder="£ / € / $" />
                </div>
                <div className="mt-4 space-y-4">
                  {location.plans.map((plan, planIndex) => (
                    <div key={planIndex} className="rounded-md border border-zinc-200 bg-white p-4">
                      <div className="mb-4 flex items-center justify-between gap-3">
                        <p className="text-sm font-semibold text-zinc-900">Plan {planIndex + 1}</p>
                        {location.plans.length > 1 ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label="Remove pricing plan"
                            onClick={() => {
                              const locations = [...form.pricing.locations]
                              locations[locationIndex] = {
                                ...location,
                                plans: location.plans.filter((_, itemIndex) => itemIndex !== planIndex),
                              }
                              setForm((current) => ({ ...current, pricing: { ...current.pricing, locations } }))
                            }}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        ) : null}
                      </div>
                      <div className="grid gap-4 md:grid-cols-2">
                        {(["name", "price", "cadence", "description", "features", "buttonText", "mostPopular"] as const).map((key) => (
                          <Field
                            key={key}
                            label={{
                              name: "Name",
                              price: "Price",
                              cadence: "Cadence / what it is",
                              description: "One-line description",
                              features: "2-3 bullet features",
                              buttonText: "Button text",
                              mostPopular: "Most popular?",
                            }[key]}
                            value={plan[key]}
                            onChange={(value) => {
                              const locations = [...form.pricing.locations]
                              const plans = [...location.plans]
                              plans[planIndex] = { ...plan, [key]: value }
                              locations[locationIndex] = { ...location, plans }
                              setForm((current) => ({ ...current, pricing: { ...current.pricing, locations } }))
                            }}
                          />
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
                <Button type="button" variant="outline" size="sm" className="mt-4" onClick={() => {
                  const locations = [...form.pricing.locations]
                  locations[locationIndex] = { ...location, plans: [...location.plans, emptyPlan()] }
                  setForm((current) => ({ ...current, pricing: { ...current.pricing, locations } }))
                }}>
                  <Plus className="mr-2 h-4 w-4" />
                  Add plan
                </Button>
              </div>
            ))}
            <div className="flex flex-wrap gap-3">
              <Button type="button" variant="outline" onClick={() => setForm((current) => ({
                ...current,
                pricing: {
                  ...current.pricing,
                  locations: [...current.pricing.locations, { name: "", currency: "", plans: [emptyPlan()] }],
                },
              }))}>
                <Plus className="mr-2 h-4 w-4" />
                Add pricing location
              </Button>
            </div>
            <div className="grid gap-4 md:grid-cols-3">
              <Field label="Bookings" value={form.pricing.notes.bookings} onChange={(value) => setForm((current) => ({ ...current, pricing: { ...current.pricing, notes: { ...current.pricing.notes, bookings: value } } }))} />
              <Field label="Credits / validity" value={form.pricing.notes.credits} onChange={(value) => setForm((current) => ({ ...current, pricing: { ...current.pricing, notes: { ...current.pricing.notes, credits: value } } }))} />
              <Field label="Cancellations" value={form.pricing.notes.cancellations} onChange={(value) => setForm((current) => ({ ...current, pricing: { ...current.pricing, notes: { ...current.pricing.notes, cancellations: value } } }))} />
            </div>
          </SectionCard>

          <SectionCard id="team" eyebrow="07" title="The team / instructors">
            <Area label="Intro line" value={form.team.intro} onChange={(value) => setForm((current) => ({ ...current, team: { ...current.team, intro: value } }))} rows={2} />
            {form.team.instructors.map((instructor, index) => (
              <div key={index} className="rounded-lg border border-zinc-200 bg-zinc-50 p-4">
                <div className="mb-4 flex items-center justify-between gap-3">
                  <h3 className="text-lg">Instructor {index + 1}</h3>
                  {form.team.instructors.length > 1 ? (
                    <Button type="button" variant="ghost" size="icon" aria-label="Remove instructor" onClick={() => setForm((current) => ({ ...current, team: { ...current.team, instructors: current.team.instructors.filter((_, itemIndex) => itemIndex !== index) } }))}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  ) : null}
                </div>
                <div className="grid gap-4 md:grid-cols-2">
                  {(["name", "role", "teaches", "photo"] as const).map((key) => (
                    <Field key={key} label={{ name: "Name", role: "Role", teaches: "What they teach", photo: "Photo?" }[key]} value={instructor[key]} onChange={(value) => {
                      const instructors = [...form.team.instructors]
                      instructors[index] = { ...instructor, [key]: value }
                      setForm((current) => ({ ...current, team: { ...current.team, instructors } }))
                    }} />
                  ))}
                </div>
                <div className="mt-4">
                  <Area label="Bio" value={instructor.bio} onChange={(value) => {
                    const instructors = [...form.team.instructors]
                    instructors[index] = { ...instructor, bio: value }
                    setForm((current) => ({ ...current, team: { ...current.team, instructors } }))
                  }} />
                </div>
              </div>
            ))}
            <Button type="button" variant="outline" onClick={() => setForm((current) => ({ ...current, team: { ...current.team, instructors: [...current.team.instructors, { name: "", role: "", bio: "", teaches: "", photo: "" }] } }))}>
              <Plus className="mr-2 h-4 w-4" />
              Add instructor
            </Button>
          </SectionCard>

          <SectionCard id="reviews" eyebrow="08" title="Testimonials / reviews">
            {form.testimonials.map((testimonial, index) => (
              <div key={index} className="rounded-lg border border-zinc-200 bg-zinc-50 p-4">
                <div className="mb-4 flex items-center justify-between gap-3">
                  <h3 className="text-lg">Review {index + 1}</h3>
                  {form.testimonials.length > 1 ? (
                    <Button type="button" variant="ghost" size="icon" aria-label="Remove review" onClick={() => setForm((current) => ({ ...current, testimonials: current.testimonials.filter((_, itemIndex) => itemIndex !== index) }))}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  ) : null}
                </div>
                <Area label="Quote" value={testimonial.quote} onChange={(value) => {
                  const testimonials = [...form.testimonials]
                  testimonials[index] = { ...testimonial, quote: value }
                  setForm((current) => ({ ...current, testimonials }))
                }} rows={3} />
                <div className="mt-4 grid gap-4 md:grid-cols-2">
                  <Field label="Name" value={testimonial.name} onChange={(value) => {
                    const testimonials = [...form.testimonials]
                    testimonials[index] = { ...testimonial, name: value }
                    setForm((current) => ({ ...current, testimonials }))
                  }} />
                  <Field label="Source / detail" value={testimonial.source} onChange={(value) => {
                    const testimonials = [...form.testimonials]
                    testimonials[index] = { ...testimonial, source: value }
                    setForm((current) => ({ ...current, testimonials }))
                  }} />
                </div>
              </div>
            ))}
            <Button type="button" variant="outline" onClick={() => setForm((current) => ({ ...current, testimonials: [...current.testimonials, { quote: "", name: "", source: "" }] }))}>
              <Plus className="mr-2 h-4 w-4" />
              Add review
            </Button>
          </SectionCard>

          <SectionCard id="contact" eyebrow="09" title="Contact page">
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Headline" value={form.contact.headline} onChange={(value) => setForm((current) => ({ ...current, contact: { ...current.contact, headline: value } }))} />
              <Field label="Best email for enquiries" type="email" value={form.contact.bestEmail} onChange={(value) => setForm((current) => ({ ...current, contact: { ...current.contact, bestEmail: value } }))} />
              <Field label="Instagram" value={form.contact.instagram} onChange={(value) => setForm((current) => ({ ...current, contact: { ...current.contact, instagram: value } }))} />
              <Field label="Class times / schedule note" value={form.contact.scheduleNote} onChange={(value) => setForm((current) => ({ ...current, contact: { ...current.contact, scheduleNote: value } }))} />
            </div>
            <Area label="Intro line" value={form.contact.intro} onChange={(value) => setForm((current) => ({ ...current, contact: { ...current.contact, intro: value } }))} rows={3} />
            <Area label="Contact form subjects" value={form.contact.subjects} onChange={(value) => setForm((current) => ({ ...current, contact: { ...current.contact, subjects: value } }))} placeholder="New to pilates · Class enquiry · Membership · Events / collaborations · Other" rows={3} />
          </SectionCard>

          <SectionCard id="brand" eyebrow="10" title="Images, brand, and anything else">
            <div className="grid gap-4 lg:grid-cols-2">
              {brandAssetBuckets.map((bucket) => {
                const assets = form.brand.assets.filter((asset) => asset.category === bucket.category)
                const inputId = `brand-upload-${bucket.category}`
                const isUploading = uploadingAsset === bucket.category

                return (
                  <div key={bucket.category} className="rounded-lg border border-zinc-200 bg-zinc-50 p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h3 className="text-lg">{bucket.title}</h3>
                        <p className="mt-1 text-sm text-zinc-600">{bucket.description}</p>
                      </div>
                      <span className="rounded-full bg-white px-2.5 py-1 text-xs font-medium text-zinc-500">
                        {assets.length}
                      </span>
                    </div>

                    <input
                      id={inputId}
                      type="file"
                      accept={bucket.accept}
                      className="sr-only"
                      onChange={(event) => {
                        void uploadBrandAsset(bucket.category, event.target.files)
                        event.target.value = ""
                      }}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      className="mt-4 w-full border-dashed bg-white"
                      disabled={Boolean(uploadingAsset)}
                      onClick={() => document.getElementById(inputId)?.click()}
                    >
                      {isUploading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Upload className="mr-2 h-4 w-4" />}
                      {isUploading ? "Uploading..." : "Upload file"}
                    </Button>

                    {assets.length > 0 ? (
                      <div className="mt-4 space-y-2">
                        {assets.map((asset) => (
                          <div
                            key={asset.id}
                            className="flex items-center justify-between gap-3 rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm"
                          >
                            <div className="min-w-0">
                              <p className="truncate font-medium text-zinc-800">{asset.filename}</p>
                              <p className="text-xs text-zinc-500">{Math.ceil(asset.size / 1024)} KB</p>
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              <a
                                href={asset.url}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex h-9 w-9 items-center justify-center rounded-md text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900"
                                aria-label={`Open ${asset.filename}`}
                              >
                                <ExternalLink className="h-4 w-4" />
                              </a>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                aria-label={`Remove ${asset.filename}`}
                                onClick={() => removeBrandAsset(asset.id)}
                              >
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                )
              })}
            </div>
            {assetError ? (
              <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
                {assetError}
              </div>
            ) : null}
            <Area label="Brand notes" value={form.brand.notes} onChange={(value) => setForm((current) => ({ ...current, brand: { ...current.brand, notes: value } }))} placeholder="Colours, fonts, links to shared folders, image notes..." />
            <Area label="Anything else" value={form.anythingElse} onChange={(value) => setForm((current) => ({ ...current, anythingElse: value }))} placeholder="Voice/tone preferences, sites you like, things to avoid, special offers, partnerships..." />
          </SectionCard>

          {error ? (
            <div className="flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              {error}
            </div>
          ) : null}

          <div className="sticky bottom-0 -mx-4 border-t border-zinc-200 bg-[#faf8f5]/95 px-4 py-4 backdrop-blur sm:mx-0 sm:rounded-lg sm:border sm:bg-white">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-zinc-600">
                Required before submitting: studio name and contact email.
              </p>
              <Button type="submit" disabled={loading} className="bg-red-600 hover:bg-red-700">
                {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
                Submit website copy
              </Button>
            </div>
          </div>
        </div>
      </form>
    </main>
  )
}
