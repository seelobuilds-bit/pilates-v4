"use client"

import { useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { ArrowLeft, Filter, Loader2, Plus, Save, Trash2, Users } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"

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
  { value: "location", label: "Preferred Location" },
  { value: "email_opened", label: "Email Engagement" },
  { value: "status", label: "Account Status" },
] as const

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

function createCondition(): SegmentCondition {
  return {
    id: crypto.randomUUID(),
    field: "",
    operator: "",
    value: "",
  }
}

function shouldHideValue(condition: SegmentCondition) {
  return (
    condition.operator === "current" ||
    condition.operator === "next"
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
    case "location":
      return "e.g. Fitzrovia"
    default:
      return "Value"
  }
}

export default function NewSegmentPage() {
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

    void loadClassTypes()
    return () => {
      cancelled = true
    }
  }, [])

  const normalizedRules = useMemo(
    () => ({
      operator: matchType === "all" ? "AND" : "OR",
      conditions: conditions.map(({ field, operator, value, valueLabel }) => {
        const hideValue = shouldHideValue({ id: "", field, operator, value })
        return {
          field,
          operator,
          value: hideValue ? null : value,
          ...(!hideValue && field === "class_type" && valueLabel ? { valueLabel } : {}),
        }
      }),
    }),
    [conditions, matchType]
  )

  const isValid =
    name.trim().length > 0 &&
    conditions.length > 0 &&
    conditions.every((condition) => {
      if (!condition.field || !condition.operator) return false
      if (shouldHideValue(condition)) return true
      return condition.value.trim().length > 0
    })

  const updateCondition = (conditionId: string, patch: Partial<SegmentCondition>) => {
    setConditions((prev) =>
      prev.map((condition) => {
        if (condition.id !== conditionId) return condition
        const next = { ...condition, ...patch }
        if (patch.field) {
          next.operator = ""
          next.value = ""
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

  const addCondition = () => {
    setConditions((prev) => [...prev, createCondition()])
  }

  const removeCondition = (conditionId: string) => {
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
      const res = await fetch("/api/studio/segments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          description: description.trim() || null,
          rules: normalizedRules,
        }),
      })

      const data = await res.json().catch(() => null)
      if (!res.ok) {
        setError(data?.error || "Failed to create segment")
        return
      }

      router.push(`/studio/marketing/segments/${data.segment.id}`)
    } catch (err) {
      console.error("Failed to create segment", err)
      setError("Failed to create segment")
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="min-h-screen bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:p-8">
      <div className="mb-8">
        <Link href="/studio/marketing?tab=segments" className="mb-4 inline-flex items-center gap-2 text-sm text-gray-500 hover:text-gray-900">
          <ArrowLeft className="h-4 w-4" />
          Back to Marketing
        </Link>
        <h1 className="text-2xl font-bold text-gray-900">Create Segment</h1>
        <p className="mt-1 text-gray-500">Build a dynamic audience segment from real client behaviour.</p>
      </div>

      <div className="max-w-4xl space-y-6">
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
              <Label>Segment Name</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. VIP clients" />
            </div>

            <div className="space-y-2">
              <Label>Description</Label>
              <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Optional internal note about who this segment is for" />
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
                <Select value={matchType} onValueChange={(value: "all" | "any") => setMatchType(value)}>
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
                <div key={condition.id} className="rounded-xl border border-gray-200 bg-white p-4">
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
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>

                  <div className="grid gap-3 md:grid-cols-3">
                    <div className="space-y-2">
                      <Label>Field</Label>
                      <Select
                        value={condition.field}
                        onValueChange={(value) => updateCondition(condition.id, { field: value })}
                      >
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
                                <SelectItem value={condition.value}>
                                  {`"${condition.value}" (typed by hand)`}
                                </SelectItem>
                              ) : null}
                            </SelectContent>
                          </Select>
                        )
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
              <p className="text-3xl font-bold text-violet-900">{previewCount ?? "--"}</p>
            </div>

            {previewClients.length > 0 ? (
              <div className="rounded-xl border border-gray-200 bg-white">
                <div className="border-b border-gray-100 px-4 py-3 text-sm font-medium text-gray-700">First 25 matching clients</div>
                <div className="divide-y divide-gray-100">
                  {previewClients.map((client) => (
                    <div key={client.id} className="flex items-center justify-between px-4 py-3 text-sm">
                      <div>
                        <p className="font-medium text-gray-900">{client.firstName} {client.lastName}</p>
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
          <Link href="/studio/marketing?tab=segments">
            <Button variant="outline" className="w-full sm:w-auto">Cancel</Button>
          </Link>
          <Button onClick={handleSave} disabled={saving || !isValid} className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto">
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Save Segment
          </Button>
        </div>
      </div>
    </div>
  )
}
