"use client"

import { Pencil, Trash2, UserPlus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import type { AccountingBusiness } from "@/lib/accountancy/businesses"
import { formatMoneyMinor } from "@/lib/accountancy/money"
import { PAY_TYPE_LABELS } from "@/lib/accountancy/wages"
import type { StaffListView } from "@/lib/accountancy/wages-views"
import { formatDayLabel } from "./wages-format"

type Profile = StaffListView["profiles"][number]

function payLine(profile: Profile) {
  const money = (minor: number | null) => (minor ? formatMoneyMinor(minor, profile.currency) : null)
  if (profile.payType === "SALARY") return `${money(profile.annualSalaryMinor) ?? "No salary set"} a year`
  if (profile.payType === "PER_CLASS") {
    const extra = money(profile.hourlyRateMinor)
    return `${money(profile.perClassRateMinor) ?? "No rate set"} a class${extra ? `, ${extra} an hour for other work` : ""}`
  }
  return `${money(profile.hourlyRateMinor) ?? "No rate set"} an hour`
}

function detailsLine(profile: Profile) {
  const parts = [profile.payType === "SALARY" ? "Holiday in salary" : `Holiday builds up at ${profile.holidayAccrualPercent}%`]
  if (profile.employerCostPercent > 0) parts.push(`Employer costs ${profile.employerCostPercent}%`)
  if (profile.teacherId) {
    parts.push(`Classes from ${profile.teacherName ? `${profile.teacherName}'s` : "their"} timetable${profile.countClassesAsHours ? "" : " (not counted as hours)"}`)
  }
  if (profile.startDate) parts.push(`Started ${formatDayLabel(profile.startDate)}`)
  if (profile.endDate) parts.push(`Last day ${formatDayLabel(profile.endDate)}`)
  return parts.join(" · ")
}

export function StaffList(props: {
  staff: StaffListView | null
  businesses: AccountingBusiness[]
  busyId: string | null
  onAdd: () => void
  onEdit: (profile: Profile) => void
  onStop: (profile: Profile) => void
  onRestart: (profile: Profile) => void
  onRemove: (profile: Profile) => void
}) {
  const businessName = new Map(props.businesses.map((business) => [business.currency, business.name]))
  const profiles = props.staff?.profiles ?? []
  const current = profiles.filter((profile) => profile.isActive)
  const stopped = profiles.filter((profile) => !profile.isActive)

  const row = (profile: Profile) => (
    <li key={profile.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="font-medium text-gray-900">
          {profile.displayName}
          {profile.role ? <span className="font-normal text-gray-500"> · {profile.role}</span> : null}
        </p>
        <p className="text-xs text-gray-500">
          {PAY_TYPE_LABELS[profile.payType]}: {payLine(profile)}
          {props.businesses.length > 1 ? ` · ${businessName.get(profile.currency) ?? profile.currency.toUpperCase()}` : ""}
        </p>
        <p className="text-xs text-gray-500">{detailsLine(profile)}</p>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={() => props.onEdit(profile)}>
          <Pencil className="mr-1.5 h-3.5 w-3.5" />
          Edit
        </Button>
        {profile.isActive ? (
          <Button variant="outline" size="sm" disabled={props.busyId === profile.id} onClick={() => props.onStop(profile)}>
            Stop
          </Button>
        ) : (
          <Button variant="outline" size="sm" disabled={props.busyId === profile.id} onClick={() => props.onRestart(profile)}>
            Start again
          </Button>
        )}
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Take ${profile.displayName} off the wages list`}
          disabled={props.busyId === profile.id}
          onClick={() => props.onRemove(profile)}
        >
          <Trash2 className="h-4 w-4 text-gray-500" />
        </Button>
      </div>
    </li>
  )

  return (
    <Card className="border-0 shadow-sm">
      <CardContent className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-semibold text-gray-900">Staff</h3>
            <p className="text-xs text-gray-500">Everyone you pay, and how. When someone leaves, use Stop so past months still add up.</p>
          </div>
          <Button size="sm" className="bg-violet-600 hover:bg-violet-700" onClick={props.onAdd}>
            <UserPlus className="mr-1.5 h-4 w-4" />
            Add a person
          </Button>
        </div>
        {props.staff === null ? (
          <p className="text-sm text-gray-500">Loading...</p>
        ) : profiles.length === 0 ? (
          <p className="text-sm text-gray-500">
            No one yet. Add your instructors and other staff to see what wages cost each month. Link an instructor and their classes are
            counted from your timetable for you.
          </p>
        ) : (
          <>
            {current.length > 0 ? <ul className="divide-y divide-gray-100">{current.map(row)}</ul> : null}
            {stopped.length > 0 ? (
              <details className="text-sm" open={current.length === 0}>
                <summary className="cursor-pointer py-2 text-gray-600">Stopped ({stopped.length})</summary>
                <ul className="divide-y divide-gray-100">{stopped.map(row)}</ul>
              </details>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  )
}
