"use client"

import { useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import * as SelectPrimitive from "@radix-ui/react-select"
import { ArrowLeft, Check, Filter, Loader2, Plus, Save, Sparkles, Trash2, Users } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  EMAIL_ACTIVITY_FIELD,
  EMAIL_ACTIVITY_OPERATORS,
  encodeEmailActivityValue,
  isEmailActivityOperator,
  parseEmailActivityValue,
} from "@/lib/segment-email-activity"
import {
  FINISHED_INTRO_PRESET,
  INTRO_NOT_MOVED_ON_PRESET,
  SEGMENT_PURCHASE_KIND_OPTIONS,
  describePurchaseKind,
  encodeProductRuleValue,
  findMatchingProductOption,
  parseProductRuleValue,
  parsePurchaseRecentValue,
  segmentProductKey,
  type SegmentProduct,
} from "@/lib/segment-purchases"
import {
  CAME_THROUGH_FIELD,
  CAME_THROUGH_OPERATORS,
  CAME_THROUGH_OPTIONS,
  CAME_THROUGH_PRESETS,
  NO_MEMBERSHIP_AT_ALL_LABEL,
  NO_MEMBERSHIP_AT_ALL_OPERATOR,
} from "@/lib/segment-came-through"

type SegmentCondition = {
  id: string
  field: string
  operator: string
  value: string
  valueLabel?: string
}

type ClassTypeOption = {
  id: string
  name: string
  isActive: boolean
}

type LocationOption = {
  id: string
  name: string
  isActive: boolean
}

type ProductOption = {
  value: string
  product: SegmentProduct
  label: string
  group: string
  detail: string | null
}

type EmailSourceOptions = {
  campaigns: Array<{ id: string; name: string; sentAt: string | null; recipients: number }>
  automations: Array<{ id: string; name: string; status: string; sent: number }>
}

type StoredCondition = {
  field?: string
  operator?: string
  value?: string | number | null
  valueLabel?: string | null
}

// Keep in sync with SEGMENT_ANY_CLASS_TYPE_VALUE in src/lib/segments.ts (server-only module, not importable here).
const ANY_CLASS_TYPE_VALUE = "__any__"
const ANY_CLASS_TYPE_LABEL = "any class"

type PreviewClient = {
  id: string
  firstName: string
  lastName: string
  email: string
  totalBookings: number
}

const fieldOptions = [
  { value: "last_booking", label: "Last Booking Date" },
  { value: "total_bookings", label: "Total Bookings" },
  { value: "signup_date", label: "Signup Date" },
  { value: "credits", label: "Credits Balance" },
  { value: "birthday_month", label: "Birthday Month" },
  { value: "class_type", label: "Class Type Attended" },
  { value: "location", label: "Location they book most" },
  { value: "email_opened", label: "Email Engagement" },
  { value: "status", label: "Account Status" },
  { value: "purchased_product", label: "Bought a product" },
  { value: "intro_purchase", label: "Intro offer" },
  { value: "bought_since_intro", label: "Bought since their intro" },
  { value: "purchase_recent", label: "Recent purchase" },
  { value: "active_membership", label: "Membership" },
  { value: "used_up_product", label: "Used up a product" },
  { value: EMAIL_ACTIVITY_FIELD, label: "Email results" },
  { value: "vault_videos_finished", label: "Videos watched to the end" },
  { value: "vault_videos_started", label: "Videos started" },
  { value: CAME_THROUGH_FIELD, label: "How they found you" },
] as const

/** Fields whose value is picked from the product list. */
const PRODUCT_FIELDS: ReadonlySet<string> = new Set(["purchased_product", "used_up_product"])

const operatorOptions: Record<string, { value: string; label: string }[]> = {
  last_booking: [
    { value: "within_days", label: "Within last X days" },
    { value: "not_within_days", label: "Not within last X days" },
    { value: "before", label: "Before date" },
    { value: "after", label: "After date" },
  ],
  total_bookings: [
    { value: "gte", label: "Greater than or equal to" },
    { value: "lte", label: "Less than or equal to" },
    { value: "eq", label: "Equal to" },
    { value: "between", label: "Between" },
  ],
  signup_date: [
    { value: "within_days", label: "Within last X days" },
    { value: "before", label: "Before date" },
    { value: "after", label: "After date" },
  ],
  credits: [
    { value: "gte", label: "Greater than or equal to" },
    { value: "lte", label: "Less than or equal to" },
    { value: "eq", label: "Equal to" },
  ],
  vault_videos_finished: [
    { value: "gte", label: "At least" },
    { value: "lte", label: "At most" },
    { value: "eq", label: "Exactly" },
  ],
  vault_videos_started: [
    { value: "gte", label: "At least" },
    { value: "lte", label: "At most" },
    { value: "eq", label: "Exactly" },
  ],
  birthday_month: [
    { value: "eq", label: "Is month" },
    { value: "current", label: "Current month" },
    { value: "next", label: "Next month" },
  ],
  class_type: [
    { value: "attended", label: "Has attended" },
    { value: "not_attended", label: "Has not attended" },
    { value: "only_attended", label: "Has only attended (nothing else)" },
  ],
  location: [
    { value: "eq", label: "Is" },
    { value: "neq", label: "Is not" },
  ],
  email_opened: [
    { value: "opened_recent", label: "Opened email in last X days" },
    { value: "not_opened_recent", label: "Has not opened email in last X days" },
  ],
  status: [{ value: "eq", label: "Is" }],
  purchased_product: [
    { value: "ever", label: "At any time" },
    { value: "within_days", label: "In the last X days" },
    { value: "never", label: "Never" },
  ],
  intro_purchase: [
    { value: "ever", label: "Bought it" },
    { value: "never", label: "Never bought it" },
    { value: "within_days", label: "Bought it in the last X days" },
    { value: "before_days", label: "Bought it more than X days ago" },
  ],
  bought_since_intro: [
    { value: "has_not", label: "Has not bought" },
    { value: "has", label: "Has bought" },
  ],
  purchase_recent: [
    { value: "within_days", label: "Bought in the last X days" },
    { value: "not_within_days", label: "Has not bought in the last X days" },
  ],
  active_membership: [
    { value: "has", label: "Has an active membership" },
    { value: "has_not", label: "Does not have an active membership" },
    { value: NO_MEMBERSHIP_AT_ALL_OPERATOR, label: NO_MEMBERSHIP_AT_ALL_LABEL },
  ],
  used_up_product: [
    { value: "within_days", label: "Finished it in the last X days" },
    { value: "ever", label: "Finished it at any time" },
  ],
  [CAME_THROUGH_FIELD]: CAME_THROUGH_OPERATORS.map((operator) => ({ value: operator.value, label: operator.label })),
  [EMAIL_ACTIVITY_FIELD]: EMAIL_ACTIVITY_OPERATORS.map((operator) => ({
    value: operator.value,
    label: {
      received: "Was sent it",
      opened: "Opened it",
      not_opened: "Didn't open it",
      clicked: "Clicked a link in it",
      not_clicked: "Didn't click a link",
      booked: "Booked from it",
      not_booked: "Didn't book from it",
    }[operator.value],
  })),
}

const FIELD_HELP: Record<string, string> = {
  purchased_product:
    "Pick anything you sell. Only purchases paid through CURRENT count: gifts they received, credits added by staff, renewals and refunded purchases don't, and nor do packs or memberships sold at the desk outside CURRENT or brought over from an older system. To leave out people who already have a membership, add the rule \u201cMembership: Does not have an active membership\u201d.",
  intro_purchase: "Counts intro offers the customer paid for. An intro that has expired still counts.",
  bought_since_intro:
    "Only customers who bought the intro offer. Gifts they received, credits added by staff and refunded purchases don't count.",
  purchase_recent: "Counts purchases the customer paid for. Automatic renewals, staff-added credits and refunds don't count.",
  location: "The location each customer books most.",
  active_membership:
    "An active membership is one that is running or set to end. A paused membership is not active, so “Does not have an active membership” includes people who paused theirs. Pick “Has no membership, not even a paused one” to leave them out (it also leaves out anyone whose membership is waiting on a renewal payment).",
  vault_videos_finished:
    "Vault videos this customer watched at least 90% of, across all folders. For example \u201cat least 3\u201d for people keen enough for a class or subscription offer.",
  vault_videos_started:
    "Vault videos this customer has pressed play on. Pair \u201cat least 1\u201d with \u201cVideos watched to the end: exactly 0\u201d to find people who dipped in but didn\u2019t finish.",
  used_up_product:
    "Finished means every credit from that purchase is used and the last class booked with it has happened. Add \u201cCredits Balance: Less than or equal to 0\u201d to leave out people who still have other credits.",
  [CAME_THROUGH_FIELD]:
    "A friend's link is a member's refer-a-friend link. An affiliate link is a teacher's link to one of your online courses. A QR code counts when they made their account after scanning it. Add \u201cMembership: Has no membership, not even a paused one\u201d to leave out people who already have one.",
  [EMAIL_ACTIVITY_FIELD]:
    "Only people who were sent that email can match. \u201cBooked from it\u201d means they used its offer or discount code, or clicked a link in it and booked within 7 days. Opening alone doesn\u2019t count. Opens and clicks are counted from 21 September 2026, when tracking started.",
}

const monthOptions = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
]

function createCondition(partial: Partial<SegmentCondition> = {}): SegmentCondition {
  return {
    id: crypto.randomUUID(),
    field: "",
    operator: "",
    value: "",
    ...partial,
  }
}

function shouldHideValue(condition: Pick<SegmentCondition, "field" | "operator">) {
  return (
    condition.operator === "current" ||
    condition.operator === "next" ||
    (condition.field === "intro_purchase" && (condition.operator === "ever" || condition.operator === "never")) ||
    condition.field === "active_membership"
  )
}

function getValuePlaceholder(condition: SegmentCondition) {
  switch (condition.field) {
    case "last_booking":
    case "signup_date":
      return condition.operator === "before" || condition.operator === "after" ? "YYYY-MM-DD" : "e.g. 30"
    case "total_bookings":
    case "credits":
    case "email_opened":
      return condition.operator === "between" ? "e.g. 5-10" : "e.g. 5"
    case "vault_videos_finished":
    case "vault_videos_started":
      return "e.g. 3"
    case "intro_purchase":
      return "Days, e.g. 30"
    default:
      return "Value"
  }
}

function isConditionComplete(condition: SegmentCondition) {
  if (!condition.field || !condition.operator) return false
  if (PRODUCT_FIELDS.has(condition.field)) {
    const rule = parseProductRuleValue(condition.value)
    return Boolean(rule.product) && (condition.operator !== "within_days" || rule.days != null)
  }
  if (condition.field === EMAIL_ACTIVITY_FIELD) {
    return isEmailActivityOperator(condition.operator) && Boolean(parseEmailActivityValue(condition.value))
  }
  if (shouldHideValue(condition)) return true
  if (condition.field === "purchase_recent") return parsePurchaseRecentValue(condition.value).days != null
  return condition.value.trim().length > 0
}

/** A product in the picker: the name is what shows once chosen; where it is sold only shows in the list. */
function ProductSelectItem({ value, detail, children }: { value: string; detail: string | null; children: string }) {
  return (
    <SelectPrimitive.Item
      value={value}
      className="relative flex w-full cursor-default select-none items-center rounded-sm py-1.5 pl-8 pr-2 text-sm outline-none focus:bg-muted focus:text-foreground data-[state=checked]:bg-muted"
    >
      <span className="absolute left-2 flex h-3.5 w-3.5 items-center justify-center">
        <SelectPrimitive.ItemIndicator>
          <Check className="h-4 w-4" />
        </SelectPrimitive.ItemIndicator>
      </span>
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
      {detail ? <span className="ml-2 text-xs text-gray-400">{detail}</span> : null}
    </SelectPrimitive.Item>
  )
}

/**
 * The customer group builder, used to create a group and to edit a saved one.
 * Editing replaces the rules; the group's member list is always worked out
 * live, so the new count shows straight away.
 */
export function SegmentForm({ mode, segmentId }: { mode: "create" | "edit"; segmentId?: string }) {
  const router = useRouter()
  const [name, setName] = useState("")
  const [description, setDescription] = useState("")
  const [matchType, setMatchType] = useState<"all" | "any">("all")
  const [conditions, setConditions] = useState<SegmentCondition[]>([createCondition()])
  const [previewCount, setPreviewCount] = useState<number | null>(null)
  const [previewClients, setPreviewClients] = useState<PreviewClient[]>([])
  const [previewing, setPreviewing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [classTypes, setClassTypes] = useState<ClassTypeOption[]>([])
  const [classTypesStatus, setClassTypesStatus] = useState<"loading" | "ready" | "error">("loading")
  const [locations, setLocations] = useState<LocationOption[]>([])
  const [locationsStatus, setLocationsStatus] = useState<"loading" | "ready" | "error">("loading")
  const [loadingSegment, setLoadingSegment] = useState(mode === "edit")
  const [storedConditions, setStoredConditions] = useState<StoredCondition[] | null>(null)
  const [watchingAutomations, setWatchingAutomations] = useState<Array<{ id: string; name: string }>>([])
  const [products, setProducts] = useState<ProductOption[]>([])
  const [productsStatus, setProductsStatus] = useState<"idle" | "loading" | "ready" | "error">("idle")
  const needsProducts = conditions.some((condition) => PRODUCT_FIELDS.has(condition.field))
  const [emailSources, setEmailSources] = useState<EmailSourceOptions>({ campaigns: [], automations: [] })
  const [emailSourcesStatus, setEmailSourcesStatus] = useState<"idle" | "loading" | "ready" | "error">("idle")
  const needsEmailSources = conditions.some((condition) => condition.field === EMAIL_ACTIVITY_FIELD)

  // The campaign and automation list is only fetched once an "Email results" rule is on screen.
  useEffect(() => {
    if (!needsEmailSources || emailSourcesStatus !== "idle") return
    setEmailSourcesStatus("loading")
    fetch("/api/studio/segments/emails")
      .then(async (res) => {
        if (!res.ok) throw new Error(`Email list request failed with ${res.status}`)
        const data = await res.json()
        setEmailSources({
          campaigns: Array.isArray(data?.campaigns) ? data.campaigns : [],
          automations: Array.isArray(data?.automations) ? data.automations : [],
        })
        setEmailSourcesStatus("ready")
      })
      .catch((err) => {
        console.error("Failed to load emails for segment rules", err)
        setEmailSourcesStatus("error")
      })
  }, [needsEmailSources, emailSourcesStatus])

  // "Make a group from this list" on a campaign or automation page opens this form filled in.
  useEffect(() => {
    if (mode !== "create" || typeof window === "undefined") return
    const params = new URLSearchParams(window.location.search)
    const kind = params.get("emailKind")
    const id = params.get("emailId")
    const activity = params.get("activity")
    if ((kind !== "campaign" && kind !== "automation") || !id || !isEmailActivityOperator(activity)) return
    const emailName = params.get("emailName")?.slice(0, 120) || ""
    const operatorLabel = operatorOptions[EMAIL_ACTIVITY_FIELD].find((option) => option.value === activity)?.label || ""
    setName(emailName ? `${operatorLabel}: ${emailName}`.slice(0, 120) : operatorLabel)
    setConditions([
      createCondition({
        field: EMAIL_ACTIVITY_FIELD,
        operator: activity,
        value: encodeEmailActivityValue({ kind, id }),
        valueLabel: emailName || undefined,
      }),
    ])
  }, [mode])

  // The product list is only fetched once a "Bought a product" rule is on screen.
  useEffect(() => {
    if (!needsProducts || productsStatus !== "idle") return
    setProductsStatus("loading")
    fetch("/api/studio/segments/products")
      .then(async (res) => {
        if (!res.ok) throw new Error(`Products request failed with ${res.status}`)
        const data = await res.json()
        setProducts(Array.isArray(data?.products) ? data.products : [])
        setProductsStatus("ready")
      })
      .catch((err) => {
        console.error("Failed to load products for segment rules", err)
        setProductsStatus("error")
      })
  }, [needsProducts, productsStatus])

  useEffect(() => {
    let cancelled = false

    const loadClassTypes = async () => {
      try {
        const res = await fetch("/api/studio/class-types?includeInactive=true")
        if (!res.ok) throw new Error(`Class types request failed with ${res.status}`)
        const data: unknown = await res.json()
        if (cancelled) return
        const rows = Array.isArray(data) ? data : []
        const options = rows
          .flatMap((row): ClassTypeOption[] => {
            if (!row || typeof row !== "object") return []
            const { id, name, isActive } = row as { id?: unknown; name?: unknown; isActive?: unknown }
            if (typeof id !== "string" || !id || typeof name !== "string") return []
            return [{ id, name: name.trim() || "Untitled class type", isActive: isActive !== false }]
          })
          .sort((left, right) => left.name.localeCompare(right.name, undefined, { sensitivity: "base" }))
        setClassTypes(options)
        setClassTypesStatus("ready")
      } catch (err) {
        if (cancelled) return
        console.error("Failed to load class types for segment rules", err)
        setClassTypesStatus("error")
      }
    }

    const loadLocations = async () => {
      try {
        const res = await fetch("/api/studio/locations")
        if (!res.ok) throw new Error(`Locations request failed with ${res.status}`)
        const data: unknown = await res.json()
        if (cancelled) return
        const rows = Array.isArray(data) ? data : []
        setLocations(
          rows.flatMap((row): LocationOption[] => {
            if (!row || typeof row !== "object") return []
            const { id, name, isActive } = row as { id?: unknown; name?: unknown; isActive?: unknown }
            if (typeof id !== "string" || !id || typeof name !== "string") return []
            return [{ id, name: name.trim() || "Untitled location", isActive: isActive !== false }]
          })
        )
        setLocationsStatus("ready")
      } catch (err) {
        if (cancelled) return
        console.error("Failed to load locations for segment rules", err)
        setLocationsStatus("error")
      }
    }

    void loadClassTypes()
    void loadLocations()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (mode !== "edit" || !segmentId) return
    let cancelled = false
    const loadSegment = async () => {
      try {
        const res = await fetch(`/api/studio/segments/${segmentId}?view=summary`, { cache: "no-store" })
        const data = await res.json().catch(() => null)
        if (cancelled) return
        if (!res.ok || !data?.segment) {
          setError(data?.error || "Failed to load segment")
          return
        }
        setName(data.segment.name || "")
        setDescription(data.segment.description || "")
        setMatchType(data.segment.rawRules?.operator === "OR" ? "any" : "all")
        setStoredConditions(Array.isArray(data.segment.rawRules?.conditions) ? data.segment.rawRules.conditions : [])
        setWatchingAutomations(Array.isArray(data.segment.watchingAutomations) ? data.segment.watchingAutomations : [])
        setPreviewCount(typeof data.segment.clientCount === "number" ? data.segment.clientCount : null)
      } catch (err) {
        if (cancelled) return
        console.error("Failed to load segment", err)
        setError("Failed to load segment")
      } finally {
        if (!cancelled) setLoadingSegment(false)
      }
    }
    void loadSegment()
    return () => {
      cancelled = true
    }
  }, [mode, segmentId])

  // Saved rules become editable rows once the locations are known, so a location
  // typed by hand in an older group shows as the matching location in the list.
  useEffect(() => {
    if (!storedConditions || locationsStatus === "loading") return
    const rows = storedConditions.map((stored) => {
      const field = String(stored.field || "")
      let value = stored.value == null ? "" : String(stored.value)
      let valueLabel = stored.valueLabel ? String(stored.valueLabel) : undefined
      if (field === "location" && value && !locations.some((location) => location.id === value)) {
        const sameName = locations.filter((location) => location.name.toLowerCase() === value.trim().toLowerCase())
        if (sameName.length === 1) {
          value = sameName[0].id
          valueLabel = sameName[0].name
        }
      }
      return createCondition({ field, operator: String(stored.operator || ""), value, valueLabel })
    })
    setConditions(rows.length > 0 ? rows : [createCondition()])
    setStoredConditions(null)
  }, [storedConditions, locations, locationsStatus])

  const normalizedRules = useMemo(
    () => ({
      operator: matchType === "all" ? "AND" : "OR",
      conditions: conditions.map(({ field, operator, value, valueLabel }) => {
        const hideValue = shouldHideValue({ field, operator })
        return {
          field,
          operator,
          value: hideValue ? null : value,
          ...(!hideValue &&
          (field === "class_type" || field === "location" || PRODUCT_FIELDS.has(field) || field === EMAIL_ACTIVITY_FIELD) &&
          valueLabel
            ? { valueLabel }
            : {}),
        }
      }),
    }),
    [conditions, matchType]
  )

  const isValid = name.trim().length > 0 && conditions.length > 0 && conditions.every(isConditionComplete)

  const updateCondition = (conditionId: string, patch: Partial<SegmentCondition>) => {
    setPreviewCount(null)
    setConditions((prev) =>
      prev.map((condition) => {
        if (condition.id !== conditionId) return condition
        const next = { ...condition, ...patch }
        if (patch.field) {
          next.operator =
            patch.field === "purchased_product"
              ? "ever"
              : patch.field === "used_up_product"
                ? "within_days"
                : patch.field === EMAIL_ACTIVITY_FIELD
                  ? "opened"
                  : operatorOptions[patch.field]?.length === 1
                ? operatorOptions[patch.field][0].value
                : ""
          next.value =
            patch.field === "bought_since_intro"
              ? "pack_or_membership"
              : patch.field === "purchase_recent"
                ? "pack_or_membership:30"
                : patch.field === CAME_THROUGH_FIELD
                  ? "friend"
                  : ""
          next.valueLabel = undefined
        }
        if (patch.operator && shouldHideValue(next)) {
          next.value = ""
          next.valueLabel = undefined
        }
        return next
      })
    )
  }

  const updateClassTypeValue = (conditionId: string, value: string) => {
    const valueLabel =
      value === ANY_CLASS_TYPE_VALUE
        ? ANY_CLASS_TYPE_LABEL
        : // A value that is not a known id is a legacy class type name typed by hand; it is its own label.
          classTypes.find((classType) => classType.id === value)?.name ?? value
    updateCondition(conditionId, { value, valueLabel })
  }

  const updateLocationValue = (conditionId: string, value: string) => {
    // A value that is not a known id is a location name typed by hand in an older group.
    const valueLabel = locations.find((location) => location.id === value)?.name ?? value
    updateCondition(conditionId, { value, valueLabel })
  }

  const updateProductRule = (
    condition: SegmentCondition,
    patch: { product?: SegmentProduct; label?: string; days?: number | null; nothingSince?: boolean }
  ) => {
    const current = parseProductRuleValue(condition.value)
    const product = patch.product ?? current.product
    if (!product) return
    updateCondition(condition.id, {
      value: encodeProductRuleValue({
        product,
        days: patch.days !== undefined ? patch.days : current.days,
        nothingSince: patch.nothingSince ?? current.nothingSince,
      }),
      valueLabel: patch.label ?? condition.valueLabel,
    })
  }

  const updatePurchaseRecent = (condition: SegmentCondition, patch: { kind?: string; days?: string }) => {
    const current = parsePurchaseRecentValue(condition.value)
    const kind = patch.kind ?? current.kind
    const days = patch.days ?? (current.days == null ? "" : String(current.days))
    updateCondition(condition.id, { value: `${kind}:${days}` })
  }

  const applyPreset = (preset: {
    name: string
    description: string
    rules: { conditions: ReadonlyArray<{ field: string; operator: string; value?: string | null }> }
  }) => {
    setName(preset.name)
    setDescription(preset.description)
    setMatchType("all")
    setPreviewCount(null)
    setConditions(
      preset.rules.conditions.map((condition) =>
        createCondition({
          field: condition.field,
          operator: condition.operator,
          value: condition.value ?? "",
          valueLabel: PRODUCT_FIELDS.has(condition.field)
            ? "Any intro offer"
            : condition.field === "class_type" && condition.value === ANY_CLASS_TYPE_VALUE
              ? ANY_CLASS_TYPE_LABEL
              : undefined,
        })
      )
    )
  }

  const updateEmailActivitySource = (condition: SegmentCondition, choice: string) => {
    const [kind, ...rest] = choice.split(":")
    const id = rest.join(":")
    if ((kind !== "campaign" && kind !== "automation") || !id) return
    const list = kind === "campaign" ? emailSources.campaigns : emailSources.automations
    updateCondition(condition.id, {
      value: encodeEmailActivityValue({ kind, id }),
      valueLabel: list.find((item) => item.id === id)?.name || condition.valueLabel,
    })
  }


  const addCondition = () => {
    setConditions((prev) => [...prev, createCondition()])
  }

  const removeCondition = (conditionId: string) => {
    setPreviewCount(null)
    setConditions((prev) => (prev.length <= 1 ? prev : prev.filter((condition) => condition.id !== conditionId)))
  }

  const handlePreview = async () => {
    if (!isValid) {
      setError("Complete the segment rules before previewing the audience")
      return
    }

    setPreviewing(true)
    setError(null)

    try {
      const res = await fetch("/api/studio/segments/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rules: normalizedRules }),
      })

      const data = await res.json().catch(() => null)
      if (!res.ok) {
        setError(data?.error || "Failed to preview segment")
        return
      }

      setPreviewCount(data.count ?? 0)
      setPreviewClients(data.clients || [])
    } catch (err) {
      console.error("Failed to preview segment", err)
      setError("Failed to preview segment")
    } finally {
      setPreviewing(false)
    }
  }

  const handleSave = async () => {
    if (!isValid) {
      setError("Complete the segment details before saving")
      return
    }

    setSaving(true)
    setError(null)

    try {
      const res = await fetch(mode === "edit" ? `/api/studio/segments/${segmentId}` : "/api/studio/segments", {
        method: mode === "edit" ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          description: description.trim() || (mode === "edit" ? "" : null),
          rules: normalizedRules,
        }),
      })

      const data = await res.json().catch(() => null)
      if (!res.ok) {
        setError(data?.error || (mode === "edit" ? "Failed to save segment" : "Failed to create segment"))
        return
      }

      router.push(`/studio/marketing/segments/${data.segment.id}`)
    } catch (err) {
      console.error("Failed to save segment", err)
      setError(mode === "edit" ? "Failed to save segment" : "Failed to create segment")
    } finally {
      setSaving(false)
    }
  }

  const backHref = mode === "edit" && segmentId ? `/studio/marketing/segments/${segmentId}` : "/studio/marketing?tab=segments"

  if (loadingSegment) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50/50">
        <Loader2 className="h-8 w-8 animate-spin text-violet-600" />
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:p-8">
      <div className="mb-8">
        <Link href={backHref} className="mb-4 inline-flex items-center gap-2 text-sm text-gray-500 hover:text-gray-900">
          <ArrowLeft className="h-4 w-4" />
          {mode === "edit" ? "Back to Segment" : "Back to Marketing"}
        </Link>
        <h1 className="text-2xl font-bold text-gray-900">{mode === "edit" ? "Edit Segment" : "Create Segment"}</h1>
        <p className="mt-1 text-gray-500">
          {mode === "edit"
            ? "Change the rules. Who is in the segment is worked out again straight away."
            : "Build a dynamic audience segment from real client behaviour."}
        </p>
      </div>

      <div className="max-w-4xl space-y-6">
        {mode === "create" ? (
          <Card className="border-0 shadow-sm" data-testid="segment-presets">
            <CardContent className="space-y-4 p-6">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-amber-100">
                  <Sparkles className="h-5 w-5 text-amber-600" />
                </div>
                <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Start from a ready-made segment</p>
              </div>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="font-semibold text-gray-900">{INTRO_NOT_MOVED_ON_PRESET.name}</p>
                  <p className="text-sm text-gray-500">
                    Bought the intro offer · has not bought {describePurchaseKind("pack_or_membership")} since. They drop out as
                    soon as they buy one.
                  </p>
                </div>
                <Button type="button" variant="outline" onClick={() => applyPreset(INTRO_NOT_MOVED_ON_PRESET)} className="shrink-0">
                  Use this segment
                </Button>
              </div>
              <div className="flex flex-col gap-3 border-t border-gray-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="font-semibold text-gray-900">{FINISHED_INTRO_PRESET.name}</p>
                  <p className="text-sm text-gray-500">
                    Used their last intro offer class in the last 7 days · no credits left · bought nothing since. Pair it with a
                    &ldquo;Joins a group&rdquo; automatic email to send them the next offer.
                  </p>
                </div>
                <Button type="button" variant="outline" onClick={() => applyPreset(FINISHED_INTRO_PRESET)} className="shrink-0">
                  Use this segment
                </Button>
              </div>
              <p className="border-t border-gray-100 pt-4 text-xs font-semibold uppercase tracking-wide text-gray-500">
                How they found you
              </p>
              {CAME_THROUGH_PRESETS.map((preset) => (
                <div
                  key={preset.key}
                  className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
                  data-testid={`segment-preset-${preset.key}`}
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-gray-900">{preset.name}</p>
                    <p className="text-sm text-gray-500">{preset.description}</p>
                  </div>
                  <Button type="button" variant="outline" onClick={() => applyPreset(preset)} className="shrink-0">
                    Use this segment
                  </Button>
                </div>
              ))}
            </CardContent>
          </Card>
        ) : null}

        {mode === "edit" && watchingAutomations.length > 0 ? (
          <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900" data-testid="segment-watchers">
            <p className="font-semibold">
              {watchingAutomations.length === 1
                ? `The automatic email “${watchingAutomations[0].name}” goes to people who join this segment.`
                : `${watchingAutomations.length} automatic emails go to people who join this segment: ${watchingAutomations.map((automation) => automation.name).join(", ")}.`}
            </p>
            <p className="mt-1 text-sky-800">
              Changing the rules won&apos;t email the people who suddenly match. Only people who join after the change get it.
            </p>
          </div>
        ) : null}

        <Card className="border-0 shadow-sm">
          <CardContent className="p-6 space-y-5">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-violet-100">
                <Users className="h-5 w-5 text-violet-600" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-gray-900">Segment Details</h2>
                <p className="text-sm text-gray-500">Give this audience a clear name so it is easy to reuse in campaigns and automations.</p>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="segment-name">Segment Name</Label>
              <Input id="segment-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. VIP clients" />
            </div>

            <div className="space-y-2">
              <Label htmlFor="segment-description">Description</Label>
              <Input
                id="segment-description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Optional internal note about who this segment is for"
              />
            </div>
          </CardContent>
        </Card>

        <Card className="border-0 shadow-sm">
          <CardContent className="p-6 space-y-5">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-teal-100">
                <Filter className="h-5 w-5 text-teal-600" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-gray-900">Rules</h2>
                <p className="text-sm text-gray-500">Set the conditions clients must match to belong to this segment.</p>
              </div>
            </div>

            <div className="rounded-lg border border-gray-200 bg-gray-50 p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <span className="text-sm text-gray-600">Include clients who match</span>
                <Select
                  value={matchType}
                  onValueChange={(value: "all" | "any") => {
                    setMatchType(value)
                    setPreviewCount(null)
                  }}
                >
                  <SelectTrigger className="w-full sm:w-32 bg-white">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All</SelectItem>
                    <SelectItem value="any">Any</SelectItem>
                  </SelectContent>
                </Select>
                <span className="text-sm text-gray-600">of these rules</span>
              </div>
            </div>

            <div className="space-y-4">
              {conditions.map((condition, index) => (
                <div key={condition.id} className="rounded-xl border border-gray-200 bg-white p-4" data-testid="segment-rule">
                  <div className="mb-3 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      {index > 0 ? (
                        <span className="rounded-full bg-violet-50 px-2 py-1 text-xs font-medium text-violet-700">
                          {matchType === "all" ? "AND" : "OR"}
                        </span>
                      ) : null}
                      <p className="text-sm font-medium text-gray-900">Rule {index + 1}</p>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => removeCondition(condition.id)}
                      disabled={conditions.length <= 1}
                      className="text-red-600 hover:bg-red-50 hover:text-red-700"
                      aria-label={`Remove rule ${index + 1}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>

                  <div className="grid gap-3 md:grid-cols-3">
                    <div className="space-y-2">
                      <Label>Field</Label>
                      <Select value={condition.field} onValueChange={(value) => updateCondition(condition.id, { field: value })}>
                        <SelectTrigger>
                          <SelectValue placeholder="Select field" />
                        </SelectTrigger>
                        <SelectContent>
                          {fieldOptions.map((field) => (
                            <SelectItem key={field.value} value={field.value}>
                              {field.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-2">
                      <Label>Operator</Label>
                      <Select
                        value={condition.operator}
                        onValueChange={(value) => updateCondition(condition.id, { operator: value })}
                        disabled={!condition.field}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Select operator" />
                        </SelectTrigger>
                        <SelectContent>
                          {(operatorOptions[condition.field] || []).map((operator) => (
                            <SelectItem key={operator.value} value={operator.value}>
                              {operator.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-2">
                      <Label>Value</Label>
                      {condition.field === "birthday_month" && condition.operator === "eq" ? (
                        <Select value={condition.value} onValueChange={(value) => updateCondition(condition.id, { value })}>
                          <SelectTrigger>
                            <SelectValue placeholder="Select month" />
                          </SelectTrigger>
                          <SelectContent>
                            {monthOptions.map((month) => (
                              <SelectItem key={month} value={month}>
                                {month}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      ) : condition.field === "status" ? (
                        <Select value={condition.value} onValueChange={(value) => updateCondition(condition.id, { value })}>
                          <SelectTrigger>
                            <SelectValue placeholder="Select status" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="active">Active</SelectItem>
                            <SelectItem value="inactive">Inactive</SelectItem>
                          </SelectContent>
                        </Select>
                      ) : condition.field === "location" ? (
                        locationsStatus !== "ready" || (locations.length === 0 && !condition.value) ? (
                          <Select disabled>
                            <SelectTrigger>
                              <SelectValue
                                placeholder={
                                  locationsStatus === "loading"
                                    ? "Loading locations…"
                                    : locationsStatus === "error"
                                      ? "Couldn't load locations"
                                      : "No locations yet"
                                }
                              />
                            </SelectTrigger>
                            <SelectContent />
                          </Select>
                        ) : (
                          <Select value={condition.value} onValueChange={(value) => updateLocationValue(condition.id, value)}>
                            <SelectTrigger aria-label="Location">
                              <SelectValue placeholder="Select location" />
                            </SelectTrigger>
                            <SelectContent>
                              {locations.map((location) => (
                                <SelectItem key={location.id} value={location.id}>
                                  {location.isActive ? location.name : `${location.name} (inactive)`}
                                </SelectItem>
                              ))}
                              {condition.value && !locations.some((location) => location.id === condition.value) ? (
                                <SelectItem value={condition.value}>{`"${condition.valueLabel || condition.value}" (typed by hand)`}</SelectItem>
                              ) : null}
                            </SelectContent>
                          </Select>
                        )
                      ) : condition.field === "class_type" ? (
                        classTypesStatus !== "ready" || classTypes.length === 0 ? (
                          <Select disabled>
                            <SelectTrigger>
                              <SelectValue
                                placeholder={
                                  classTypesStatus === "loading"
                                    ? "Loading class types…"
                                    : classTypesStatus === "error"
                                      ? "Couldn't load class types"
                                      : "No class types yet"
                                }
                              />
                            </SelectTrigger>
                            <SelectContent />
                          </Select>
                        ) : (
                          <Select value={condition.value} onValueChange={(value) => updateClassTypeValue(condition.id, value)}>
                            <SelectTrigger>
                              <SelectValue placeholder="Select class type" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value={ANY_CLASS_TYPE_VALUE}>Any class</SelectItem>
                              {classTypes.map((classType) => (
                                <SelectItem key={classType.id} value={classType.id}>
                                  {classType.isActive ? classType.name : `${classType.name} (inactive)`}
                                </SelectItem>
                              ))}
                              {condition.value &&
                              condition.value !== ANY_CLASS_TYPE_VALUE &&
                              !classTypes.some((classType) => classType.id === condition.value) ? (
                                <SelectItem value={condition.value}>{`"${condition.value}" (typed by hand)`}</SelectItem>
                              ) : null}
                            </SelectContent>
                          </Select>
                        )
                      ) : PRODUCT_FIELDS.has(condition.field) ? (
                        productsStatus === "error" ? (
                          <div className="flex h-10 items-center justify-between gap-2 rounded-md border border-red-200 bg-red-50 px-3 text-sm text-red-700">
                            <span>Couldn&apos;t load products</span>
                            <button type="button" className="font-semibold underline" onClick={() => setProductsStatus("idle")}>
                              Try again
                            </button>
                          </div>
                        ) : productsStatus !== "ready" ? (
                          <Select disabled>
                            <SelectTrigger>
                              <SelectValue placeholder="Loading products…" />
                            </SelectTrigger>
                            <SelectContent />
                          </Select>
                        ) : (
                          (() => {
                            const rule = parseProductRuleValue(condition.value)
                            // A saved rule is a snapshot: find its option by any shared id or name.
                            const matched = rule.product ? findMatchingProductOption(rule.product, products) : null
                            const selectedKey = matched?.value ?? (rule.product ? segmentProductKey(rule.product) : "")
                            const listed = Boolean(matched)
                            const groups = [...new Set(products.map((option) => option.group))]
                            return (
                              <Select
                                value={selectedKey}
                                onValueChange={(value) => {
                                  const option = products.find((item) => item.value === value)
                                  if (!option) return
                                  updateProductRule(condition, {
                                    product: option.product,
                                    label: option.label,
                                    // "Finished in the last X days" starts at a week.
                                    ...(condition.field === "used_up_product" && rule.days == null ? { days: 7 } : {}),
                                  })
                                }}
                              >
                                <SelectTrigger aria-label="Product">
                                  <SelectValue placeholder="Select a product" />
                                </SelectTrigger>
                                <SelectContent className="max-h-80">
                                  {groups.map((group) => (
                                    <SelectGroup key={group}>
                                      <SelectPrimitive.Label className="px-2 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-gray-500">
                                        {group}
                                      </SelectPrimitive.Label>
                                      {products
                                        .filter((option) => option.group === group)
                                        .map((option) => (
                                          <ProductSelectItem key={option.value} value={option.value} detail={option.detail}>
                                            {option.label}
                                          </ProductSelectItem>
                                        ))}
                                    </SelectGroup>
                                  ))}
                                  {selectedKey && !listed ? (
                                    <SelectItem value={selectedKey}>{`${condition.valueLabel || rule.product?.n || "Product"} (no longer listed)`}</SelectItem>
                                  ) : null}
                                </SelectContent>
                              </Select>
                            )
                          })()
                        )
                      ) : condition.field === EMAIL_ACTIVITY_FIELD ? (
                        emailSourcesStatus === "error" ? (
                          <div className="flex h-10 items-center justify-between gap-2 rounded-md border border-red-200 bg-red-50 px-3 text-sm text-red-700">
                            <span>Couldn&apos;t load emails</span>
                            <button type="button" className="font-semibold underline" onClick={() => setEmailSourcesStatus("idle")}>
                              Try again
                            </button>
                          </div>
                        ) : emailSourcesStatus !== "ready" ? (
                          <Select disabled>
                            <SelectTrigger>
                              <SelectValue placeholder="Loading emails…" />
                            </SelectTrigger>
                            <SelectContent />
                          </Select>
                        ) : (
                          (() => {
                            const source = parseEmailActivityValue(condition.value)
                            const selected = source ? `${source.kind}:${source.id}` : ""
                            const listed =
                              !source ||
                              (source.kind === "campaign" ? emailSources.campaigns : emailSources.automations).some(
                                (item) => item.id === source.id
                              )
                            return (
                              <Select value={selected} onValueChange={(value) => updateEmailActivitySource(condition, value)}>
                                <SelectTrigger aria-label="Email">
                                  <SelectValue placeholder="Select a campaign or automatic email" />
                                </SelectTrigger>
                                <SelectContent className="max-h-80">
                                  {emailSources.campaigns.length > 0 ? (
                                    <SelectGroup>
                                      <SelectPrimitive.Label className="px-2 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-gray-500">
                                        Campaigns
                                      </SelectPrimitive.Label>
                                      {emailSources.campaigns.map((campaign) => (
                                        <ProductSelectItem
                                          key={campaign.id}
                                          value={`campaign:${campaign.id}`}
                                          detail={campaign.sentAt ? new Date(campaign.sentAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : null}
                                        >
                                          {campaign.name}
                                        </ProductSelectItem>
                                      ))}
                                    </SelectGroup>
                                  ) : null}
                                  {emailSources.automations.length > 0 ? (
                                    <SelectGroup>
                                      <SelectPrimitive.Label className="px-2 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-gray-500">
                                        Automatic emails
                                      </SelectPrimitive.Label>
                                      {emailSources.automations.map((automation) => (
                                        <ProductSelectItem
                                          key={automation.id}
                                          value={`automation:${automation.id}`}
                                          detail={automation.status === "ACTIVE" ? "On" : "Off"}
                                        >
                                          {automation.name}
                                        </ProductSelectItem>
                                      ))}
                                    </SelectGroup>
                                  ) : null}
                                  {emailSources.campaigns.length === 0 && emailSources.automations.length === 0 ? (
                                    <div className="px-3 py-2 text-sm text-gray-500">No sent campaigns or automatic emails yet</div>
                                  ) : null}
                                  {source && !listed ? (
                                    <SelectItem value={selected}>{`${condition.valueLabel || "Email"} (no longer listed)`}</SelectItem>
                                  ) : null}
                                </SelectContent>
                              </Select>
                            )
                          })()
                        )
                      ) : condition.field === CAME_THROUGH_FIELD ? (
                        <Select value={condition.value} onValueChange={(value) => updateCondition(condition.id, { value })}>
                          <SelectTrigger aria-label="Which link">
                            <SelectValue placeholder="Select a link" />
                          </SelectTrigger>
                          <SelectContent>
                            {CAME_THROUGH_OPTIONS.map((option) => (
                              <SelectItem key={option.value} value={option.value}>
                                {option.label[0].toUpperCase() + option.label.slice(1)}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      ) : condition.field === "bought_since_intro" ? (
                        <Select value={condition.value} onValueChange={(value) => updateCondition(condition.id, { value })}>
                          <SelectTrigger aria-label="What counts as buying again">
                            <SelectValue placeholder="Select what counts" />
                          </SelectTrigger>
                          <SelectContent>
                            {SEGMENT_PURCHASE_KIND_OPTIONS.map((option) => (
                              <SelectItem key={option.value} value={option.value}>
                                {option.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      ) : condition.field === "purchase_recent" ? (
                        <div className="grid grid-cols-[minmax(0,1fr)_88px] gap-2">
                          <Select
                            value={parsePurchaseRecentValue(condition.value).kind}
                            onValueChange={(kind) => updatePurchaseRecent(condition, { kind })}
                          >
                            <SelectTrigger aria-label="What was bought">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {SEGMENT_PURCHASE_KIND_OPTIONS.map((option) => (
                                <SelectItem key={option.value} value={option.value}>
                                  {option.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          <Input
                            inputMode="numeric"
                            aria-label="Days"
                            placeholder="Days"
                            value={parsePurchaseRecentValue(condition.value).days ?? ""}
                            onChange={(e) => updatePurchaseRecent(condition, { days: e.target.value.replace(/[^0-9]/g, "") })}
                            disabled={!condition.operator}
                          />
                        </div>
                      ) : shouldHideValue(condition) ? (
                        <div className="flex h-10 items-center rounded-md border border-dashed border-gray-200 px-3 text-sm text-gray-500">
                          No extra value needed
                        </div>
                      ) : (
                        <Input
                          value={condition.value}
                          onChange={(e) => updateCondition(condition.id, { value: e.target.value })}
                          placeholder={getValuePlaceholder(condition)}
                          disabled={!condition.operator}
                        />
                      )}
                    </div>
                  </div>
                  {PRODUCT_FIELDS.has(condition.field) && condition.operator !== "never" ? (
                    <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-3">
                      {condition.operator === "within_days" ? (
                        <div className="flex items-center gap-2 whitespace-nowrap text-sm text-gray-700">
                          <span>In the last</span>
                          <Input
                            inputMode="numeric"
                            aria-label="Days"
                            className="w-20"
                            placeholder={condition.field === "used_up_product" ? "7" : "60"}
                            value={parseProductRuleValue(condition.value).days ?? ""}
                            onChange={(e) => {
                              const digits = e.target.value.replace(/[^0-9]/g, "")
                              updateProductRule(condition, { days: digits ? Number(digits) : null })
                            }}
                            disabled={!parseProductRuleValue(condition.value).product}
                          />
                          <span>days</span>
                        </div>
                      ) : null}
                      <label className="flex items-center gap-2 whitespace-nowrap text-sm text-gray-700">
                        <input
                          type="checkbox"
                          className="h-4 w-4 rounded border-gray-300 accent-violet-600"
                          checked={parseProductRuleValue(condition.value).nothingSince}
                          onChange={(e) => updateProductRule(condition, { nothingSince: e.target.checked })}
                          disabled={!parseProductRuleValue(condition.value).product}
                        />
                        {condition.field === "used_up_product" ? "and bought nothing since" : "and nothing since"}
                      </label>
                      <p className="basis-full text-xs text-gray-500">
                        &ldquo;And nothing since&rdquo; means nothing bought after their latest purchase of it. A drop-in or a special offer
                        counts as buying again.
                      </p>
                    </div>
                  ) : null}
                  {FIELD_HELP[condition.field] ? <p className="mt-2 text-xs text-gray-500">{FIELD_HELP[condition.field]}</p> : null}
                </div>
              ))}
            </div>

            <Button type="button" variant="outline" onClick={addCondition}>
              <Plus className="mr-2 h-4 w-4" />
              Add Rule
            </Button>
          </CardContent>
        </Card>

        <Card className="border-0 shadow-sm">
          <CardContent className="p-6 space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-lg font-semibold text-gray-900">Audience Preview</h2>
                <p className="text-sm text-gray-500">Calculate how many clients currently match these rules.</p>
              </div>
              <Button type="button" variant="outline" onClick={handlePreview} disabled={previewing || !isValid}>
                {previewing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                Calculate Size
              </Button>
            </div>

            <div className="rounded-xl border border-violet-100 bg-violet-50 p-4">
              <p className="text-sm text-violet-700">Matching clients</p>
              <p className="text-3xl font-bold text-violet-900" data-testid="segment-preview-count">{previewCount ?? "--"}</p>
            </div>

            {previewClients.length > 0 ? (
              <div className="rounded-xl border border-gray-200 bg-white">
                <div className="border-b border-gray-100 px-4 py-3 text-sm font-medium text-gray-700">First 25 matching clients</div>
                <div className="divide-y divide-gray-100">
                  {previewClients.map((client) => (
                    <div key={client.id} className="flex items-center justify-between px-4 py-3 text-sm">
                      <div>
                        <p className="font-medium text-gray-900">
                          {client.firstName} {client.lastName}
                        </p>
                        <p className="text-gray-500">{client.email}</p>
                      </div>
                      <span className="text-gray-500">{client.totalBookings} bookings</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </CardContent>
        </Card>

        {error ? <p className="text-sm text-red-600">{error}</p> : null}

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <Link href={backHref}>
            <Button variant="outline" className="w-full sm:w-auto">
              Cancel
            </Button>
          </Link>
          <Button onClick={handleSave} disabled={saving || !isValid} className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto">
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            {mode === "edit" ? "Save changes" : "Save Segment"}
          </Button>
        </div>
      </div>
    </div>
  )
}
