"use client"

import { useEffect, useState, type ReactNode } from "react"
import { Check } from "lucide-react"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { type StudioBookingFlowConfig, parseStudioBookingFlowConfig } from "@/lib/booking-flow-config"
import * as editing from "@/lib/booking-flow-editing"
import { availabilityExamples, bookingWindowPreview, previewNames } from "@/lib/booking-settings-preview"
import { MoreOptions } from "@/components/studio/offers/more-options"

type VisibilityOption = {
  id: string
  name: string
  isActive?: boolean
}

function optionalPositiveIntInput(value: string) {
  const trimmed = value.trim()
  if (!trimmed) return null
  const parsed = Number(trimmed)
  if (!Number.isFinite(parsed) || parsed <= 0) return undefined
  return Math.round(parsed)
}

function bookingWindowInput(value: string) {
  const parsed = optionalPositiveIntInput(value)
  if (parsed === undefined) return undefined
  if (parsed === null) return 14
  return Math.max(1, Math.min(365, parsed))
}

function BookingWindowInput(props: {
  id: string
  value: number
  minValue?: number
  disabled?: boolean
  onCommit: (value: number) => void
}) {
  const { id, value, minValue = 1, disabled, onCommit } = props
  const [draft, setDraft] = useState(String(value))

  useEffect(() => {
    setDraft(String(value))
  }, [value])

  return (
    <Input
      id={id}
      type="number"
      min={minValue}
      max={365}
      step="1"
      value={draft}
      disabled={disabled}
      onChange={(event) => {
        const nextDraft = event.target.value
        if (!/^\d*$/.test(nextDraft)) return
        setDraft(nextDraft)
        if (!nextDraft.trim()) return

        const parsed = bookingWindowInput(nextDraft)
        if (parsed === undefined) return
        onCommit(Math.max(minValue, parsed))
      }}
      onBlur={() => {
        if (!draft.trim()) {
          setDraft(String(value))
          return
        }

        const parsed = bookingWindowInput(draft)
        if (parsed === undefined) {
          setDraft(String(value))
          return
        }
        const nextValue = Math.max(minValue, parsed)
        setDraft(String(nextValue))
        onCommit(nextValue)
      }}
      className="h-9 w-20 bg-white text-center"
    />
  )
}

function commitFlow(next: StudioBookingFlowConfig, onChange: (value: StudioBookingFlowConfig) => void) {
  onChange(parseStudioBookingFlowConfig(next))
}

// ---------------------------------------------------------------------------------------------
// Small shared pieces of the Booking page settings: one calm panel, one switch row, one way to
// pick between a few choices (never radio buttons).
// ---------------------------------------------------------------------------------------------

export function SettingsPanel({ title, hint, children, testId }: { title: string; hint?: string; children: ReactNode; testId?: string }) {
  return (
    <section className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm sm:p-6" data-testid={testId}>
      <h2 className="text-base font-semibold text-gray-900">{title}</h2>
      {hint ? <p className="mt-1 text-sm text-gray-500">{hint}</p> : null}
      <div className="mt-5 space-y-5">{children}</div>
    </section>
  )
}

export function SwitchRow({
  title,
  hint,
  checked,
  disabled,
  onCheckedChange,
  testId,
}: {
  title: string
  hint?: string
  checked: boolean
  disabled?: boolean
  onCheckedChange: (checked: boolean) => void
  testId?: string
}) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-4" data-testid={testId}>
      <span className="min-w-0">
        <span className="block text-sm font-medium text-gray-900">{title}</span>
        {hint ? <span className="mt-0.5 block text-sm text-gray-500">{hint}</span> : null}
      </span>
      <Switch checked={checked} disabled={disabled} onCheckedChange={onCheckedChange} className="mt-0.5 shrink-0" />
    </label>
  )
}

function ChoicePills<T extends string>({
  label,
  value,
  options,
  disabled,
  onChange,
  testId,
}: {
  label: string
  value: T
  options: ReadonlyArray<{ value: T; label: string }>
  disabled?: boolean
  onChange: (value: T) => void
  testId?: string
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex max-w-full flex-wrap gap-1 rounded-lg bg-gray-100 p-1" data-testid={testId}>
      {options.map((option) => {
        const active = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            disabled={disabled}
            onClick={() => onChange(option.value)}
            className={`rounded-md px-3 py-1.5 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 ${
              active ? "bg-white text-gray-900 shadow-sm" : "text-gray-600 hover:text-gray-900"
            }`}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}

// A big tappable choice with a small picture of what it means.
function PictureChoice({
  title,
  hint,
  selected,
  disabled,
  onSelect,
  children,
  testId,
}: {
  title: string
  hint: string
  selected: boolean
  disabled?: boolean
  onSelect: () => void
  children: ReactNode
  testId?: string
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      disabled={disabled}
      onClick={onSelect}
      data-testid={testId}
      className={`relative flex w-full flex-col gap-3 rounded-xl border-2 p-4 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 ${
        selected ? "border-violet-600 bg-violet-50" : "border-gray-200 bg-white hover:border-gray-300"
      }`}
    >
      {selected ? (
        <span className="absolute right-3 top-3 flex h-5 w-5 items-center justify-center rounded-full bg-gray-900 text-white">
          <Check className="h-3 w-3" aria-hidden="true" />
        </span>
      ) : null}
      <div className="rounded-lg border border-gray-200 bg-white p-3" aria-hidden="true">{children}</div>
      <span>
        <span className="block text-sm font-semibold text-gray-900">{title}</span>
        <span className="mt-0.5 block text-sm text-gray-500">{hint}</span>
      </span>
    </button>
  )
}

function StepByStepPicture() {
  return (
    <div className="flex items-center gap-1.5 text-[11px] font-medium text-gray-600">
      {["Location", "Class", "Time"].map((step, index) => (
        <span key={step} className="flex items-center gap-1.5">
          {index > 0 ? <span className="h-px w-2 bg-gray-300" /> : null}
          <span className="flex items-center gap-1 rounded-full bg-gray-100 px-2 py-1">
            <span className="flex h-4 w-4 items-center justify-center rounded-full bg-gray-900 text-[10px] text-white">{index + 1}</span>
            {step}
          </span>
        </span>
      ))}
    </div>
  )
}

function TimetablePicture() {
  return (
    <div className="space-y-1.5">
      {[
        ["9:30", "w-24"],
        ["12:00", "w-16"],
        ["18:15", "w-20"],
      ].map(([time, width]) => (
        <div key={time} className="flex items-center gap-2 text-[11px] text-gray-500">
          <span className="w-8 tabular-nums">{time}</span>
          <span className={`h-2 rounded-full bg-gray-200 ${width}`} />
          <span className="ml-auto rounded bg-gray-900 px-1.5 py-0.5 text-[10px] font-medium text-white">Book</span>
        </div>
      ))}
    </div>
  )
}

const DAY_FORMAT = new Intl.DateTimeFormat("en-IE", { weekday: "short", day: "numeric", month: "short" })

// A bar from today to the last bookable day: who can book how far, in one look.
function BookingWindowBar({ normal }: { normal: StudioBookingFlowConfig["normal"] }) {
  // The date is only read in the browser, so the page never disagrees with the server about "today".
  const [today, setToday] = useState<Date | null>(null)
  useEffect(() => {
    setToday(new Date())
  }, [])
  if (!today) return null
  const preview = bookingWindowPreview({
    today,
    maxAdvanceBookingDays: normal.maxAdvanceBookingDays,
    memberMaxAdvanceBookingDays: normal.memberMaxAdvanceBookingDays,
    bookingStartDate: normal.bookingStartDate,
  })
  return (
    <div className="rounded-lg bg-gray-50 p-4" data-testid="booking-window-preview">
      <div className="flex h-2.5 overflow-hidden rounded-full bg-gray-200" aria-hidden="true">
        <span className="bg-gray-900" style={{ width: `${preview.everyoneShare}%` }} />
        {preview.membersGetLonger ? <span className="flex-1 bg-gray-400" /> : null}
      </div>
      <div className="mt-2 flex flex-wrap justify-between gap-x-4 gap-y-1 text-xs text-gray-600">
        <span>Today</span>
        <span>
          Everyone: up to <span className="font-medium text-gray-900">{DAY_FORMAT.format(preview.everyoneUntil)}</span>
        </span>
        {preview.membersGetLonger ? (
          <span>
            Members: up to <span className="font-medium text-gray-900">{DAY_FORMAT.format(preview.membersUntil)}</span>
          </span>
        ) : null}
      </div>
      {preview.opensOn ? (
        <p className="mt-2 text-xs text-gray-600">Nothing before {DAY_FORMAT.format(preview.opensOn)} can be booked.</p>
      ) : null}
    </div>
  )
}

// What a class looks like to a customer with the settings as they are now.
function CustomerViewPreview({
  normal,
  classTypes,
  teachers,
}: {
  normal: StudioBookingFlowConfig["normal"]
  classTypes: VisibilityOption[]
  teachers: VisibilityOption[]
}) {
  const shownClass = classTypes.find((item) => item.isActive !== false && !normal.hiddenClassTypeIds.includes(item.id))
  const shownTeacher = teachers.find((item) => item.isActive !== false && !normal.hiddenTeacherIds.includes(item.id))
  const names = previewNames({
    hideClassTypeNames: normal.hideClassTypeNames,
    hideTeacherNames: normal.hideTeacherNames,
    className: shownClass?.name,
    teacherName: shownTeacher?.name,
  })
  const examples = availabilityExamples(normal.publicAvailabilityDisplay, normal.lowAvailabilityThreshold)
  const times = { plenty: "9:30am", nearlyFull: "12:00pm", full: "6:15pm" } as const
  const notes = { plenty: "Plenty of room", nearlyFull: "Nearly full", full: "Full" } as const
  return (
    <aside className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm lg:sticky lg:top-6" data-testid="booking-customer-preview">
      <p className="text-xs font-medium uppercase tracking-wide text-gray-500">What customers see</p>
      <p className="mt-1 text-sm text-gray-500">An example. It changes as you change the settings.</p>
      <div className="mt-4 space-y-2">
        {examples.map((example) => (
          <div key={example.kind} className="rounded-lg border border-gray-200 p-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-gray-900">{names.className}</p>
                <p className="truncate text-xs text-gray-500">
                  {times[example.kind]} · {names.teacherName}
                </p>
              </div>
              <span
                className={`shrink-0 rounded-full px-2 py-1 text-xs font-medium ${
                  example.kind === "full" ? "bg-gray-100 text-gray-600" : "bg-gray-900 text-white"
                }`}
              >
                {example.kind === "full" ? "Join waitlist" : "Book"}
              </span>
            </div>
            <div className="mt-2 flex items-center justify-between gap-3 text-xs">
              <span className="font-medium text-gray-900" data-testid={`booking-preview-spaces-${example.kind}`}>{example.label}</span>
              <span className="text-gray-400">{notes[example.kind]} class</span>
            </div>
          </div>
        ))}
      </div>
    </aside>
  )
}

// Booking page settings ("how booking works"), shown one tab at a time by the Booking page:
//   view="booking"   what people land on, and how far ahead they can book
//   view="customers" what customers see (spaces left, names, hidden classes and teachers)
// The video library box settings are their own small form (VideoBoxSettings), shown beside its code.
// What a studio SELLS lives on Products; the welcome offer in Offers. Same saved settings.
export function StudioBookingFlowEditor(props: {
  value: StudioBookingFlowConfig
  view: "booking" | "customers"
  disabled?: boolean
  classTypes?: VisibilityOption[]
  teachers?: VisibilityOption[]
  onChange: (value: StudioBookingFlowConfig) => void
}) {
  const { value, view, disabled, classTypes = [], teachers = [], onChange } = props

  const setNormal = (updater: (normal: StudioBookingFlowConfig["normal"]) => StudioBookingFlowConfig["normal"]) => {
    commitFlow({ ...value, normal: updater(value.normal) }, onChange)
  }

  // Every change below is made by src/lib/booking-flow-editing.ts, shared with Products and Offers.
  const toggleHiddenClassType = (classTypeId: string, hidden: boolean) => {
    setNormal((normal) => editing.setClassTypeHidden(normal, classTypeId, hidden))
  }

  const toggleHiddenTeacher = (teacherId: string, hidden: boolean) => {
    setNormal((normal) => editing.setTeacherHidden(normal, teacherId, hidden))
  }

  const hiddenCount = value.normal.hiddenClassTypeIds.length + value.normal.hiddenTeacherIds.length
  const firstScreen = value.normal.defaultPublicView || "guided"
  const nextPeriod = value.normal.nextPeriodMembershipCredits

  if (view === "booking") {
    return (
      <div className="grid gap-6 xl:grid-cols-2">
        <SettingsPanel title="First screen" hint="What people land on when they open your booking page." testId="booking-settings-first-screen">
          <div className="grid gap-3 sm:grid-cols-2">
            <PictureChoice
              title="Step by step"
              hint="Pick a location, then a class, then a time."
              selected={firstScreen === "guided"}
              disabled={disabled}
              onSelect={() => setNormal((normal) => ({ ...normal, defaultPublicView: "guided" }))}
              testId="booking-first-screen-guided"
            >
              <StepByStepPicture />
            </PictureChoice>
            <PictureChoice
              title="Timetable"
              hint="Every class by day, ready to book."
              selected={firstScreen === "schedule"}
              disabled={disabled}
              onSelect={() => setNormal((normal) => ({ ...normal, defaultPublicView: "schedule" }))}
              testId="booking-first-screen-schedule"
            >
              <TimetablePicture />
            </PictureChoice>
          </div>
          <SwitchRow
            title="Let people switch between the two"
            hint="Off: everyone books the way you picked."
            checked={value.normal.publicViewToggleEnabled}
            disabled={disabled}
            onCheckedChange={(publicViewToggleEnabled) => setNormal((normal) => ({ ...normal, publicViewToggleEnabled }))}
          />
          <SwitchRow
            title="Buy without picking a class"
            hint="A button to buy a pack or membership on its own. Product links need this on."
            checked={value.normal.buyCreditsOnlyEnabled}
            disabled={disabled}
            onCheckedChange={(buyCreditsOnlyEnabled) => setNormal((normal) => ({ ...normal, buyCreditsOnlyEnabled }))}
          />
        </SettingsPanel>

        <SettingsPanel title="How far ahead" hint="How many days ahead people can book a class." testId="booking-settings-how-far-ahead">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-sm text-gray-900">
              <Label htmlFor="maxAdvanceBookingDays" className="text-sm font-medium text-gray-900">Everyone can book</Label>
              <BookingWindowInput
                id="maxAdvanceBookingDays"
                value={value.normal.maxAdvanceBookingDays}
                minValue={1}
                disabled={disabled}
                onCommit={(maxAdvanceBookingDays) => {
                  setNormal((normal) => ({
                    ...normal,
                    maxAdvanceBookingDays,
                    memberMaxAdvanceBookingDays: Math.max(
                      normal.memberMaxAdvanceBookingDays || maxAdvanceBookingDays,
                      maxAdvanceBookingDays
                    ),
                  }))
                }}
              />
              <span>days ahead</span>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-sm text-gray-900">
              <Label htmlFor="memberMaxAdvanceBookingDays" className="text-sm font-medium text-gray-900">Members can book</Label>
              <BookingWindowInput
                id="memberMaxAdvanceBookingDays"
                value={value.normal.memberMaxAdvanceBookingDays}
                minValue={value.normal.maxAdvanceBookingDays}
                disabled={disabled}
                onCommit={(memberMaxAdvanceBookingDays) => {
                  setNormal((normal) => ({
                    ...normal,
                    memberMaxAdvanceBookingDays: Math.max(
                      memberMaxAdvanceBookingDays,
                      normal.maxAdvanceBookingDays
                    ),
                  }))
                }}
              />
              <span>days ahead</span>
            </div>
          </div>
          <BookingWindowBar normal={value.normal} />
          <p className="text-sm text-gray-500">Events can always be booked as soon as they&apos;re on your schedule.</p>

          <MoreOptions
            label="Opening on a set date?"
            hint={value.normal.bookingStartDate ? "A first bookable date is set" : "Stop anything earlier being booked"}
            startOpen={Boolean(value.normal.bookingStartDate)}
            testId="booking-settings-opening-date"
          >
            <div>
              <Label htmlFor="bookingStartDate" className="text-sm font-medium text-gray-900">First day people can book a class on</Label>
              <Input
                id="bookingStartDate"
                type="date"
                value={value.normal.bookingStartDate || ""}
                disabled={disabled}
                onChange={(event) => {
                  setNormal((normal) => ({
                    ...normal,
                    bookingStartDate: event.target.value || null,
                  }))
                }}
                className="mt-2 max-w-48 bg-white"
              />
              <p className="mt-2 text-sm text-gray-500">Leave empty unless you&apos;re opening on a set date.</p>
            </div>
          </MoreOptions>

          <MoreOptions
            label="Members who've used this month's classes"
            hint={nextPeriod.enabled ? "They can book into next month" : "They can't book into next month"}
            startOpen={!nextPeriod.enabled || nextPeriod.failedPaymentGraceDays > 0}
            testId="booking-settings-next-period"
          >
            <SwitchRow
              title="Let them book next month's classes now"
              hint="The place is held, and paid from next month's credits when their renewal goes through."
              checked={nextPeriod.enabled}
              disabled={disabled}
              onCheckedChange={(enabled) => {
                setNormal((normal) => ({
                  ...normal,
                  nextPeriodMembershipCredits: { ...normal.nextPeriodMembershipCredits, enabled },
                }))
              }}
            />
            {nextPeriod.enabled ? (
              <div>
                <div className="flex flex-wrap items-center gap-2 text-sm text-gray-900">
                  <Label htmlFor="failedPaymentGraceDays" className="text-sm font-medium text-gray-900">If the renewal payment fails, keep held classes for</Label>
                  <Input
                    id="failedPaymentGraceDays"
                    type="number"
                    min={0}
                    max={30}
                    className="h-9 w-20 bg-white text-center"
                    value={nextPeriod.failedPaymentGraceDays}
                    disabled={disabled}
                    onChange={(event) => {
                      const parsed = Number.parseInt(event.target.value, 10)
                      setNormal((normal) => ({
                        ...normal,
                        nextPeriodMembershipCredits: {
                          ...normal.nextPeriodMembershipCredits,
                          failedPaymentGraceDays: Number.isFinite(parsed) ? Math.max(0, Math.min(30, parsed)) : 0,
                        },
                      }))
                    }}
                  />
                  <span>days</span>
                </div>
                <p className="mt-2 text-sm text-gray-500">
                  {nextPeriod.failedPaymentGraceDays > 0
                    ? `Held classes in the ${nextPeriod.failedPaymentGraceDays} days after the first failed payment are kept and attended without paying. Later ones are released.`
                    : "0 = every held class is released once the payment has failed for good."}
                </p>
              </div>
            ) : null}
          </MoreOptions>
        </SettingsPanel>
      </div>
    )
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      <SettingsPanel
        title="What customers see"
        hint="Changes your booking page, website and app. Your own schedule always shows everything."
        testId="booking-settings-what-customers-see"
      >
        <div className="space-y-2">
          <p className="text-sm font-medium text-gray-900">Spaces left</p>
          <ChoicePills
            label="Spaces left"
            value={value.normal.publicAvailabilityDisplay}
            disabled={disabled}
            testId="booking-settings-spaces-left"
            options={[
              { value: "exact", label: "Always show the number" },
              { value: "low_only", label: "Only when nearly full" },
              { value: "hidden", label: "Never" },
            ]}
            onChange={(publicAvailabilityDisplay) => setNormal((normal) => ({ ...normal, publicAvailabilityDisplay }))}
          />
          {value.normal.publicAvailabilityDisplay === "low_only" ? (
            <div className="flex flex-wrap items-center gap-2 pt-1 text-sm text-gray-900">
              <Label htmlFor="lowAvailabilityThreshold" className="text-sm text-gray-900">Show the number when there are</Label>
              <Input
                id="lowAvailabilityThreshold"
                type="number"
                min={1}
                max={99}
                step={1}
                value={value.normal.lowAvailabilityThreshold}
                disabled={disabled}
                onChange={(event) => {
                  const parsed = Number(event.target.value)
                  if (!Number.isFinite(parsed)) return
                  setNormal((normal) => ({
                    ...normal,
                    lowAvailabilityThreshold: Math.max(1, Math.min(99, Math.round(parsed))),
                  }))
                }}
                className="h-9 w-20 bg-white text-center"
              />
              <span>spaces left or fewer</span>
            </div>
          ) : null}
        </div>

        <div className="space-y-4 border-t border-gray-100 pt-5">
          <SwitchRow
            title="Show class names"
            hint='Off: customers just see "Class".'
            checked={!value.normal.hideClassTypeNames}
            disabled={disabled}
            onCheckedChange={(shown) => setNormal((normal) => ({ ...normal, hideClassTypeNames: !shown }))}
            testId="booking-settings-class-names"
          />
          <SwitchRow
            title="Show teacher names"
            hint='Off: customers see "Instructor" instead of each name.'
            checked={!value.normal.hideTeacherNames}
            disabled={disabled}
            onCheckedChange={(shown) => setNormal((normal) => ({ ...normal, hideTeacherNames: !shown }))}
            testId="booking-settings-teacher-names"
          />
        </div>

        <MoreOptions
          label="Leave a class or a teacher off"
          hint={hiddenCount > 0 ? `${hiddenCount} left off your booking page` : "Everything is showing"}
          startOpen={hiddenCount > 0}
          testId="booking-settings-hidden"
        >
          <div className="grid gap-6 md:grid-cols-2">
            <div>
              <p className="text-sm font-medium text-gray-900">Classes</p>
              <p className="mt-0.5 text-sm text-gray-500">Off: not on your booking page or app.</p>
              <div className="mt-3 divide-y divide-gray-100">
                {classTypes.length > 0 ? classTypes.map((classType) => {
                  const hidden = value.normal.hiddenClassTypeIds.includes(classType.id)
                  return (
                    <label key={classType.id} className="flex cursor-pointer items-center justify-between gap-4 py-2.5">
                      <span className="min-w-0">
                        <span className="block truncate text-sm text-gray-900">{classType.name}</span>
                        {classType.isActive === false ? <span className="text-xs text-gray-400">Archived</span> : null}
                      </span>
                      <Switch
                        checked={!hidden}
                        disabled={disabled}
                        onCheckedChange={(checked) => toggleHiddenClassType(classType.id, !checked)}
                      />
                    </label>
                  )
                }) : (
                  <p className="py-2 text-sm text-gray-500">No classes yet.</p>
                )}
              </div>
            </div>

            <div>
              <p className="text-sm font-medium text-gray-900">Teachers</p>
              <p className="mt-0.5 text-sm text-gray-500">Off: their classes show &quot;Instructor&quot;.</p>
              <div className="mt-3 divide-y divide-gray-100">
                {teachers.length > 0 ? teachers.map((teacher) => {
                  const hidden = value.normal.hiddenTeacherIds.includes(teacher.id)
                  return (
                    <label key={teacher.id} className="flex cursor-pointer items-center justify-between gap-4 py-2.5">
                      <span className="min-w-0">
                        <span className="block truncate text-sm text-gray-900">{teacher.name}</span>
                        {teacher.isActive === false ? <span className="text-xs text-gray-400">Archived</span> : null}
                      </span>
                      <Switch
                        checked={!hidden}
                        disabled={disabled}
                        onCheckedChange={(checked) => toggleHiddenTeacher(teacher.id, !checked)}
                      />
                    </label>
                  )
                }) : (
                  <p className="py-2 text-sm text-gray-500">No teachers found.</p>
                )}
              </div>
            </div>
          </div>
        </MoreOptions>
      </SettingsPanel>

      <CustomerViewPreview normal={value.normal} classTypes={classTypes} teachers={teachers} />
    </div>
  )
}

// What the video library box on a studio's own website shows. Sits beside that box's code.
export function VideoBoxSettings(props: {
  value: StudioBookingFlowConfig
  disabled?: boolean
  onChange: (value: StudioBookingFlowConfig) => void
}) {
  const { value, disabled, onChange } = props
  const setVault = (updater: (vault: StudioBookingFlowConfig["vault"]) => StudioBookingFlowConfig["vault"]) => {
    commitFlow({ ...value, vault: updater(value.vault) }, onChange)
  }
  return (
    <div className="space-y-5" data-testid="booking-settings-video-box">
      <SwitchRow
        title="Show the video library box"
        hint="Off: the box says the video library isn't available yet."
        checked={value.vault.enabled}
        disabled={disabled}
        onCheckedChange={(checked) => setVault((vault) => ({ ...vault, enabled: checked }))}
      />
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-2">
          <Label>Headline</Label>
          <Input value={value.vault.headline} disabled={disabled} onChange={(e) => setVault((vault) => ({ ...vault, headline: e.target.value }))} className="bg-white" />
        </div>
        <div className="space-y-2">
          <Label>Line under the headline</Label>
          <Input value={value.vault.subheadline} disabled={disabled} onChange={(e) => setVault((vault) => ({ ...vault, subheadline: e.target.value }))} className="bg-white" />
        </div>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        {([
          ["showSubscriptionPlans", "Video subscriptions"],
          ["showBundles", "Bundles"],
          ["showCourses", "Courses"],
        ] as const).map(([key, title]) => (
          <SwitchRow
            key={key}
            title={title}
            checked={value.vault[key]}
            disabled={disabled}
            onCheckedChange={(checked) => setVault((vault) => ({ ...vault, [key]: checked }))}
          />
        ))}
      </div>
    </div>
  )
}
