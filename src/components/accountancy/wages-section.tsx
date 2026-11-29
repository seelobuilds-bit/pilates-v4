"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { ChevronLeft, ChevronRight, Download, Plus, UserPlus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { HOLIDAY_AVERAGE_WEEKS, lastDayOf, profileInMonth, shiftMonth } from "@/lib/accountancy/wages"
import type { StaffListView, WageEntryView, WagesMonthView } from "@/lib/accountancy/wages-views"
import { useConfirm } from "./confirm-dialog"
import type { AccountancySectionProps } from "./types"
import { WagesMonthPanel } from "./wages/month-view"
import { StaffDialog } from "./wages/staff-dialog"
import { StaffList } from "./wages/staff-list"
import { StopDialog } from "./wages/stop-dialog"
import { TimeEntryDialog } from "./wages/time-entry-dialog"
import { WAGES_API, formatMonthLabel, sendJson } from "./wages/wages-format"
import { friendlyErrorMessage } from "@/lib/plain-words"

// Reports > Accountancy > Wages. Who is paid and how, then each month: classes taught (from the
// timetable), other hours, holidays and time off, and what wages cost each business.

type Profile = StaffListView["profiles"][number]

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: "no-store" })
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error((body && typeof body.error === "string" && body.error) || "Couldn't load wages. Please try again.")
  return body as T
}

function HowItWorks() {
  return (
    <Card className="border-0 shadow-sm">
      <CardContent className="p-4">
        <details className="text-sm text-gray-600">
          <summary className="cursor-pointer font-semibold text-gray-900">How wages are worked out</summary>
          <ul className="mt-3 list-disc space-y-2 pl-5">
            <li>
              <span className="font-medium text-gray-800">Classes</span> come from your timetable once they have started. Classes you
              cancelled are left out. If one is wrong, fix it on the timetable.
            </li>
            <li>
              <span className="font-medium text-gray-800">By the hour:</span> hours worked (classes plus any other hours you add) times their
              hourly rate.
            </li>
            <li>
              <span className="font-medium text-gray-800">Per class:</span> classes taught times their class rate, plus other hours at their
              hourly rate if they have one.
            </li>
            <li>
              <span className="font-medium text-gray-800">Yearly salary:</span> a twelfth each month, less any days before they started or
              after their last day. Holidays are already in the salary.
            </li>
            <li>
              <span className="font-medium text-gray-800">Holiday pay</span> is paid at their hourly rate for the holiday hours you add.
              Per-class staff without an hourly rate get what they earned per class hour over the last {HOLIDAY_AVERAGE_WEEKS} weeks.
            </li>
            <li>
              <span className="font-medium text-gray-800">Holiday built up:</span> in Ireland 8% of hours worked (up to 4 working weeks a
              year); in the UK 5.6 weeks a year, usually 12.07% of hours for irregular hours. You can change it for each person. The
              holiday year runs from 1 January.
            </li>
            <li>
              <span className="font-medium text-gray-800">Sick days</span> are recorded but sick pay isn&apos;t added.{" "}
              <span className="font-medium text-gray-800">Unpaid leave</span> is taken off a salary at their hourly rate, if set.
            </li>
            <li>
              <span className="font-medium text-gray-800">Employer costs</span> (PRSI or National Insurance, pension) are added on top at
              the percent you set. Your accountant can tell you the right figure.
            </li>
            <li>These figures are a guide for your accountant or payroll. They aren&apos;t payslips and don&apos;t work out tax.</li>
          </ul>
        </details>
      </CardContent>
    </Card>
  )
}

export function WagesSection({ businesses }: AccountancySectionProps) {
  const { confirm, confirmDialog } = useConfirm()
  const [month, setMonth] = useState<string | null>(null)
  const [view, setView] = useState<WagesMonthView | null>(null)
  const [staff, setStaff] = useState<StaffListView | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [staffDialog, setStaffDialog] = useState<{ profile: Profile | null } | null>(null)
  const [entryDialog, setEntryDialog] = useState<{ entry: WageEntryView | null } | null>(null)
  const [stopping, setStopping] = useState<Profile | null>(null)
  // The month on screen, for loads that finish after the owner has moved to another month.
  const monthRef = useRef<string | null>(null)

  const loadStaff = useCallback(async () => {
    try {
      setStaff(await getJson<StaffListView>(`${WAGES_API}/staff`))
    } catch (error) {
      setLoadError(friendlyErrorMessage(error, "Couldn't load your staff."))
    }
  }, [])

  // No month yet = the studio's current month, which the server works out in the studio's time zone.
  const loadMonth = useCallback(async (which: string | null) => {
    try {
      const next = await getJson<WagesMonthView>(which ? `${WAGES_API}/month?month=${which}` : `${WAGES_API}/month`)
      if (monthRef.current !== which && monthRef.current !== null) return
      monthRef.current = next.month
      setView(next)
      setMonth(next.month)
      setLoadError(null)
    } catch (error) {
      setLoadError(friendlyErrorMessage(error, "Couldn't work out wages."))
    }
  }, [])

  const refresh = useCallback(() => Promise.all([loadStaff(), loadMonth(monthRef.current)]), [loadStaff, loadMonth])

  useEffect(() => {
    void loadStaff()
    void loadMonth(null)
  }, [loadStaff, loadMonth])

  const goToMonth = (next: string) => {
    setMonth(next)
    monthRef.current = next
    setView(null)
    setNotice(null)
    void loadMonth(next)
  }

  const today = view?.today ?? staff?.today ?? ""
  const thisMonth = today.slice(0, 7)
  const profiles = useMemo(() => staff?.profiles ?? [], [staff])
  const linkedTeacherIds = useMemo(
    () => new Set(profiles.filter((profile) => profile.teacherId && profile.id !== staffDialog?.profile?.id).map((profile) => profile.teacherId as string)),
    [profiles, staffDialog]
  )
  // People who can have time added in the month shown: on the books that month.
  const entryPeople = useMemo(
    () =>
      profiles
        .filter((profile) => (month ? profileInMonth(profile, month) : profile.isActive))
        .map((profile) => ({ id: profile.id, name: profile.displayName })),
    [profiles, month]
  )
  const entryDefaultDate = month && month !== thisMonth ? (month < thisMonth ? lastDayOf(month) : `${month}-01`) : today

  const run = async (id: string, task: () => Promise<{ ok: boolean; error?: string }>, done?: string) => {
    setBusyId(id)
    setNotice(null)
    const result = await task()
    setBusyId(null)
    if (!result.ok) {
      setNotice(result.error ?? "Something went wrong. Please try again.")
      return
    }
    if (done) setNotice(done)
    await refresh()
  }

  const deleteEntry = async (entry: WageEntryView) => {
    if (!(await confirm(`Remove ${entry.personName}'s entry for ${entry.date}?`, "Remove"))) return
    void run(entry.id, () => sendJson(`${WAGES_API}/entries/${encodeURIComponent(entry.id)}`, "DELETE"))
  }

  const restart = (profile: Profile) =>
    void run(profile.id, () => sendJson(`${WAGES_API}/staff/${encodeURIComponent(profile.id)}`, "PATCH", { action: "restart" }), `${profile.displayName} is back on the wages list.`)

  const remove = async (profile: Profile) => {
    const ok = await confirm(
      `Take ${profile.displayName} off the wages list for good? Their hours, holidays and sick days are deleted too, and past months will no longer include them.\n\nIf they've just left, press Cancel and use Stop instead.`,
      "Take off the list"
    )
    if (!ok) return
    void run(profile.id, () => sendJson(`${WAGES_API}/staff/${encodeURIComponent(profile.id)}`, "DELETE"), `${profile.displayName} is off the wages list.`)
  }

  const csvUrl = (from: string, to: string) => `${WAGES_API}/csv?from=${from}&to=${to}`
  const noStaff = staff !== null && profiles.length === 0

  return (
    <div className="space-y-5">
      {loadError ? <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{loadError}</p> : null}

      {noStaff ? (
        <Card className="border-0 shadow-sm">
          <CardContent className="space-y-3 p-6">
            <h3 className="text-lg font-semibold text-gray-900">See what wages cost each month</h3>
            <ol className="list-decimal space-y-1 pl-5 text-sm text-gray-600">
              <li>Add the people you pay and how: by the hour, per class or a yearly salary.</li>
              <li>Link your instructors, and the classes they teach are counted from your timetable.</li>
              <li>Each month, add any other hours, holidays, sick days or unpaid leave, and check the total.</li>
            </ol>
            <p className="text-sm text-gray-600">Download the month as a spreadsheet for your accountant or payroll.</p>
            <Button className="bg-violet-600 hover:bg-violet-700" onClick={() => setStaffDialog({ profile: null })}>
              <UserPlus className="mr-2 h-4 w-4" />
              Add your first person
            </Button>
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-1">
              <Button variant="outline" size="icon" aria-label="Month before" disabled={!month} onClick={() => month && goToMonth(shiftMonth(month, -1))}>
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <span className="min-w-[9.5rem] text-center font-semibold text-gray-900">{month ? formatMonthLabel(month) : "Loading..."}</span>
              <Button
                variant="outline"
                size="icon"
                aria-label="Month after"
                disabled={!month || !thisMonth || month >= thisMonth}
                onClick={() => month && goToMonth(shiftMonth(month, 1))}
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
              {month && thisMonth && month !== thisMonth ? (
                <Button variant="ghost" size="sm" className="text-violet-700" onClick={() => goToMonth(thisMonth)}>
                  This month
                </Button>
              ) : null}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                className="bg-violet-600 hover:bg-violet-700"
                disabled={entryPeople.length === 0}
                onClick={() => setEntryDialog({ entry: null })}
              >
                <Plus className="mr-1.5 h-4 w-4" />
                Add hours or holiday
              </Button>
              {month ? (
                <Button asChild size="sm" variant="outline">
                  <a href={csvUrl(month, month)} download>
                    <Download className="mr-1.5 h-4 w-4" />
                    Spreadsheet
                  </a>
                </Button>
              ) : null}
            </div>
          </div>

          {notice ? <p className="rounded-md bg-violet-50 px-3 py-2 text-sm text-violet-800">{notice}</p> : null}

          {view ? (
            <WagesMonthPanel
              view={view}
              businesses={businesses}
              busyId={busyId}
              onEditEntry={(entry) => setEntryDialog({ entry })}
              onDeleteEntry={deleteEntry}
            />
          ) : !loadError ? (
            <Card className="border-0 shadow-sm">
              <CardContent className="p-6 text-sm text-gray-500">Working out wages...</CardContent>
            </Card>
          ) : null}

          {month ? (
            <p className="text-xs text-gray-500">
              For your accountant:{" "}
              <a className="font-medium text-violet-700 hover:text-violet-800" href={csvUrl(`${month.slice(0, 4)}-01`, month)} download>
                download January to {formatMonthLabel(month)} in one spreadsheet
              </a>
              . Each line shows the business, so euro and sterling are never added together.
            </p>
          ) : null}
        </>
      )}

      <StaffList
        staff={staff}
        businesses={businesses}
        busyId={busyId}
        onAdd={() => setStaffDialog({ profile: null })}
        onEdit={(profile) => setStaffDialog({ profile })}
        onStop={(profile) => setStopping(profile)}
        onRestart={restart}
        onRemove={remove}
      />

      <HowItWorks />

      <StaffDialog
        open={staffDialog !== null}
        onOpenChange={(open) => !open && setStaffDialog(null)}
        businesses={businesses}
        teachers={staff?.teachers ?? []}
        linkedTeacherIds={linkedTeacherIds}
        profile={staffDialog?.profile ?? null}
        onSaved={() => void refresh()}
      />
      <TimeEntryDialog
        open={entryDialog !== null}
        onOpenChange={(open) => !open && setEntryDialog(null)}
        people={entryPeople}
        defaultDate={entryDefaultDate}
        entry={entryDialog?.entry ?? null}
        onSaved={() => void refresh()}
      />
      <StopDialog person={stopping} today={today} onOpenChange={(open) => !open && setStopping(null)} onSaved={() => void refresh()} />
      {confirmDialog}
    </div>
  )
}
