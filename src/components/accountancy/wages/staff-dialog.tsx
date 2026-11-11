"use client"

import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import type { AccountingBusiness } from "@/lib/accountancy/businesses"
import { PAY_TYPE_LABELS, STAFF_PAY_TYPES, type StaffPayType, defaultHolidayAccrualPercent, suggestPayFromTeacher } from "@/lib/accountancy/wages"
import type { StaffListView } from "@/lib/accountancy/wages-views"
import { FIELD_CLASS, WAGES_API, minorToInput, sendJson } from "./wages-format"

type Profile = StaffListView["profiles"][number]
type Teacher = StaffListView["teachers"][number]

type FormState = {
  displayName: string
  role: string
  teacherId: string
  currency: string
  payType: StaffPayType
  hourlyRate: string
  perClassRate: string
  annualSalary: string
  holidayAccrualPercent: string
  employerCostPercent: string
  countClassesAsHours: boolean
  startDate: string
  endDate: string
}

function initialState(profile: Profile | null, businesses: AccountingBusiness[]): FormState {
  if (profile) {
    return {
      displayName: profile.displayName,
      role: profile.role ?? "",
      teacherId: profile.teacherId ?? "",
      currency: profile.currency,
      payType: profile.payType,
      hourlyRate: minorToInput(profile.hourlyRateMinor, profile.currency),
      perClassRate: minorToInput(profile.perClassRateMinor, profile.currency),
      annualSalary: minorToInput(profile.annualSalaryMinor, profile.currency),
      holidayAccrualPercent: String(profile.holidayAccrualPercent),
      employerCostPercent: String(profile.employerCostPercent),
      countClassesAsHours: profile.countClassesAsHours,
      startDate: profile.startDate ?? "",
      endDate: profile.endDate ?? "",
    }
  }
  const currency = businesses[0]?.currency ?? "eur"
  return {
    displayName: "",
    role: "",
    teacherId: "",
    currency,
    payType: "HOURLY",
    hourlyRate: "",
    perClassRate: "",
    annualSalary: "",
    holidayAccrualPercent: String(defaultHolidayAccrualPercent(currency)),
    employerCostPercent: "0",
    countClassesAsHours: true,
    startDate: "",
    endDate: "",
  }
}

export function StaffDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  businesses: AccountingBusiness[]
  teachers: Teacher[]
  /** Instructors already on the list (other than this person). */
  linkedTeacherIds: ReadonlySet<string>
  profile: Profile | null
  onSaved: () => void
}) {
  const { open, profile, businesses } = props
  const [form, setForm] = useState<FormState>(() => initialState(profile, businesses))
  const [prefillNote, setPrefillNote] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (open) {
      setForm(initialState(profile, businesses))
      setPrefillNote(null)
      setError(null)
    }
  }, [open, profile, businesses])

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((current) => ({ ...current, [key]: value }))

  const chooseTeacher = (teacherId: string) => {
    const teacher = props.teachers.find((item) => item.id === teacherId)
    const next = { ...form, teacherId, countClassesAsHours: teacherId ? true : form.countClassesAsHours }
    // Fill pay from the instructor's pay rate only when nothing has been typed yet.
    const nothingTyped = !form.hourlyRate.trim() && !form.perClassRate.trim() && !form.annualSalary.trim()
    const suggested = teacher && nothingTyped ? suggestPayFromTeacher(teacher, form.currency) : null
    if (teacher) {
      if (!form.displayName.trim()) next.displayName = teacher.name
      if (!form.role.trim()) next.role = "Instructor"
    }
    if (suggested) {
      next.payType = suggested.payType
      next.hourlyRate = minorToInput(suggested.hourlyRateMinor, form.currency)
      next.perClassRate = minorToInput(suggested.perClassRateMinor, form.currency)
      next.annualSalary = minorToInput(suggested.annualSalaryMinor, form.currency)
    }
    setForm(next)
    setPrefillNote(suggested ? "Pay filled in from their instructor pay rate. Check it's right." : null)
  }

  const chooseCurrency = (currency: string) => {
    setForm((current) => {
      const wasDefault = current.holidayAccrualPercent === String(defaultHolidayAccrualPercent(current.currency))
      return { ...current, currency, holidayAccrualPercent: wasDefault ? String(defaultHolidayAccrualPercent(currency)) : current.holidayAccrualPercent }
    })
  }

  const save = async () => {
    setSaving(true)
    setError(null)
    const payload = { ...form, teacherId: form.teacherId || null, startDate: form.startDate || null, endDate: form.endDate || null }
    const result = profile
      ? await sendJson(`${WAGES_API}/staff/${encodeURIComponent(profile.id)}`, "PATCH", payload)
      : await sendJson(`${WAGES_API}/staff`, "POST", payload)
    setSaving(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    props.onOpenChange(false)
    props.onSaved()
  }

  const currencyWord = form.currency === "gbp" ? "UK" : form.currency === "eur" ? "Ireland" : null
  const teacherChoices = props.teachers.filter((teacher) => teacher.id === form.teacherId || !props.linkedTeacherIds.has(teacher.id))

  return (
    <Dialog open={open} onOpenChange={props.onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{profile ? `Edit ${profile.displayName}` : "Add a person"}</DialogTitle>
          <DialogDescription>How they are paid, so wages follow the hours they work and the holidays they take.</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="wage-teacher">Instructor (optional)</Label>
            <select id="wage-teacher" className={FIELD_CLASS} value={form.teacherId} onChange={(event) => chooseTeacher(event.target.value)}>
              <option value="">Not an instructor</option>
              {teacherChoices.map((teacher) => (
                <option key={teacher.id} value={teacher.id}>
                  {teacher.name}
                  {teacher.isActive ? "" : " (not active)"}
                </option>
              ))}
            </select>
            <p className="text-xs text-gray-500">Link an instructor to count the classes they teach from your timetable.</p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="wage-name">Name</Label>
              <Input id="wage-name" value={form.displayName} onChange={(event) => set("displayName", event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="wage-role">Role</Label>
              <Input id="wage-role" placeholder="e.g. Instructor, Front desk" value={form.role} onChange={(event) => set("role", event.target.value)} />
            </div>
          </div>

          {businesses.length > 1 ? (
            <div className="space-y-1.5">
              <Label htmlFor="wage-business">Paid by</Label>
              <select id="wage-business" className={FIELD_CLASS} value={form.currency} onChange={(event) => chooseCurrency(event.target.value)}>
                {businesses.map((business) => (
                  <option key={business.key} value={business.currency}>
                    {business.name} ({business.currency.toUpperCase()})
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          <div className="space-y-1.5">
            <Label>How they are paid</Label>
            <div className="grid grid-cols-3 gap-2">
              {STAFF_PAY_TYPES.map((type) => (
                <button
                  key={type}
                  type="button"
                  onClick={() => set("payType", type)}
                  className={`rounded-md border px-2 py-2 text-sm ${form.payType === type ? "border-violet-500 bg-violet-50 font-medium text-violet-700" : "border-gray-200 text-gray-700"}`}
                >
                  {PAY_TYPE_LABELS[type]}
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {form.payType === "PER_CLASS" ? (
              <div className="space-y-1.5">
                <Label htmlFor="wage-per-class">Per class ({form.currency.toUpperCase()})</Label>
                <Input id="wage-per-class" inputMode="decimal" value={form.perClassRate} onChange={(event) => set("perClassRate", event.target.value)} />
              </div>
            ) : null}
            {form.payType === "SALARY" ? (
              <div className="space-y-1.5">
                <Label htmlFor="wage-salary">Yearly salary ({form.currency.toUpperCase()})</Label>
                <Input id="wage-salary" inputMode="decimal" value={form.annualSalary} onChange={(event) => set("annualSalary", event.target.value)} />
              </div>
            ) : null}
            <div className="space-y-1.5">
              <Label htmlFor="wage-hourly">
                {form.payType === "HOURLY" ? "Per hour" : "Per hour for other work (optional)"} ({form.currency.toUpperCase()})
              </Label>
              <Input id="wage-hourly" inputMode="decimal" value={form.hourlyRate} onChange={(event) => set("hourlyRate", event.target.value)} />
            </div>
          </div>
          {prefillNote ? <p className="text-xs text-violet-700">{prefillNote}</p> : null}

          {form.teacherId ? (
            <div className="flex items-start justify-between gap-3 rounded-md bg-gray-50 p-3">
              <div>
                <p className="text-sm font-medium text-gray-900">Count taught classes as hours</p>
                <p className="text-xs text-gray-500">Each class they teach adds its length to their hours worked.</p>
              </div>
              <Switch checked={form.countClassesAsHours} onCheckedChange={(checked) => set("countClassesAsHours", checked)} />
            </div>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="wage-accrual">Holiday pay builds up (%)</Label>
              <Input id="wage-accrual" inputMode="decimal" value={form.holidayAccrualPercent} onChange={(event) => set("holidayAccrualPercent", event.target.value)} />
              <p className="text-xs text-gray-500">
                {form.payType === "SALARY"
                  ? "Their salary already covers holidays. This is only used to show holiday built up on hours you add."
                  : `Paid holiday they earn on each hour worked${currencyWord ? ` (usually ${defaultHolidayAccrualPercent(form.currency)}% in ${currencyWord})` : ""}.`}
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="wage-employer">Employer costs on top (%)</Label>
              <Input id="wage-employer" inputMode="decimal" value={form.employerCostPercent} onChange={(event) => set("employerCostPercent", event.target.value)} />
              <p className="text-xs text-gray-500">
                {form.currency === "gbp" ? "National Insurance" : "PRSI"} and pension you pay on top of their pay. Ask your accountant.
              </p>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="wage-start">Start date{form.payType === "SALARY" ? "" : " (optional)"}</Label>
              <Input id="wage-start" type="date" value={form.startDate} onChange={(event) => set("startDate", event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="wage-end">Last day (optional)</Label>
              <Input id="wage-end" type="date" value={form.endDate} onChange={(event) => set("endDate", event.target.value)} />
            </div>
          </div>

          <details className="rounded-md bg-gray-50 p-3 text-xs text-gray-600">
            <summary className="cursor-pointer font-medium text-gray-700">Which holiday rule?</summary>
            <ul className="mt-2 list-disc space-y-1 pl-4">
              <li>Ireland: 8% of the hours they work, up to 4 working weeks a year.</li>
              <li>
                Northern Ireland and the rest of the UK: 5.6 weeks a year. For people on irregular or part-year hours this is usually
                worked out as 12.07% of the hours they work.
              </li>
              <li>If your accountant or payroll uses something else, type that in. It only changes this person.</li>
            </ul>
          </details>

          {error ? <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => props.onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button className="bg-violet-600 hover:bg-violet-700" onClick={save} disabled={saving}>
            {saving ? "Saving..." : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
