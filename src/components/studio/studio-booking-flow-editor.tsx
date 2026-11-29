"use client"

import { useEffect, useState } from "react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { type StudioBookingFlowConfig, parseStudioBookingFlowConfig } from "@/lib/booking-flow-config"
import * as editing from "@/lib/booking-flow-editing"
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
      className="max-w-32"
    />
  )
}

function commitFlow(next: StudioBookingFlowConfig, onChange: (value: StudioBookingFlowConfig) => void) {
  onChange(parseStudioBookingFlowConfig(next))
}

// Booking page settings ("how booking works"): what people see first, how far ahead they can book,
// what customers see, and the video library box. What a studio SELLS used to be edited here too; it
// now lives on Products (memberships, packs, single classes, prices per location, what's picked
// first) and in Marketing > Offers (the welcome offer). Same saved settings, fewer things per page.
export function StudioBookingFlowEditor(props: {
  value: StudioBookingFlowConfig
  disabled?: boolean
  classTypes?: VisibilityOption[]
  teachers?: VisibilityOption[]
  onChange: (value: StudioBookingFlowConfig) => void
}) {
  const { value, disabled, classTypes = [], teachers = [], onChange } = props

  const setNormal = (updater: (normal: StudioBookingFlowConfig["normal"]) => StudioBookingFlowConfig["normal"]) => {
    commitFlow({ ...value, normal: updater(value.normal) }, onChange)
  }

  const setVault = (updater: (vault: StudioBookingFlowConfig["vault"]) => StudioBookingFlowConfig["vault"]) => {
    commitFlow({ ...value, vault: updater(value.vault) }, onChange)
  }

  // Every change below is made by src/lib/booking-flow-editing.ts, shared with Products and Offers.
  const toggleHiddenClassType = (classTypeId: string, hidden: boolean) => {
    setNormal((normal) => editing.setClassTypeHidden(normal, classTypeId, hidden))
  }

  const toggleHiddenTeacher = (teacherId: string, hidden: boolean) => {
    setNormal((normal) => editing.setTeacherHidden(normal, teacherId, hidden))
  }

  const somethingHidden = value.normal.hiddenClassTypeIds.length > 0 || value.normal.hiddenTeacherIds.length > 0

  return (
    <div className="space-y-6">
      <Card className="border-0 shadow-sm" data-testid="booking-settings-first-screen">
        <CardHeader>
          <CardTitle>First screen</CardTitle>
          <CardDescription>What people land on when they open your booking page.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          <div className="space-y-2">
            <Label>What people see first</Label>
            <Select
              value={value.normal.defaultPublicView || "guided"}
              onValueChange={(defaultPublicView) => {
                if (defaultPublicView !== "guided" && defaultPublicView !== "schedule") return
                setNormal((normal) => ({
                  ...normal,
                  defaultPublicView,
                }))
              }}
              disabled={disabled}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="guided">Step by step (location, class, time)</SelectItem>
                <SelectItem value="schedule">The timetable</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-xs text-gray-500">
              {value.normal.publicViewToggleEnabled
                ? "People can switch between the two while booking."
                : "People only see the one you picked."}
            </p>
          </div>
          <div className="rounded-xl border border-gray-200 bg-white p-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-sm font-semibold text-gray-900">Let people switch between the two</p>
                <p className="mt-1 text-xs text-gray-500">
                  Off: everyone books the way you picked above.
                </p>
              </div>
              <Switch
                checked={value.normal.publicViewToggleEnabled}
                disabled={disabled}
                onCheckedChange={(publicViewToggleEnabled) => {
                  setNormal((normal) => ({
                    ...normal,
                    publicViewToggleEnabled,
                  }))
                }}
              />
            </div>
          </div>
          <div className="rounded-xl border border-gray-200 bg-white p-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-sm font-semibold text-gray-900">Buy without picking a class</p>
                <p className="mt-1 text-xs text-gray-500">
                  A button for buying credits, a pack or a membership without choosing a class first. Product links need this on.
                </p>
              </div>
              <Switch
                checked={value.normal.buyCreditsOnlyEnabled}
                disabled={disabled}
                onCheckedChange={(buyCreditsOnlyEnabled) => {
                  setNormal((normal) => ({
                    ...normal,
                    buyCreditsOnlyEnabled,
                  }))
                }}
              />
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className="border-0 shadow-sm" data-testid="booking-settings-how-far-ahead">
        <CardHeader>
          <CardTitle>How far ahead people can book</CardTitle>
          <CardDescription>Events are different: they can always be booked as far ahead as they&apos;re scheduled.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="maxAdvanceBookingDays">How far ahead</Label>
            <div className="grid gap-3 md:grid-cols-3">
              <div className="rounded-xl border border-gray-200 bg-white p-4">
                <Label htmlFor="bookingStartDate" className="text-sm font-semibold text-gray-900">
                  Nothing bookable before
                </Label>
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
                  className="mt-2"
                />
                <p className="mt-2 text-xs text-gray-500">
                  Leave empty unless you&apos;re opening on a set date: classes before it can&apos;t be booked.
                </p>
              </div>
              <div className="rounded-xl border border-gray-200 bg-white p-4">
                <Label htmlFor="maxAdvanceBookingDays" className="text-sm font-semibold text-gray-900">
                  Everyone
                </Label>
                <div className="mt-2 flex items-center gap-3">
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
                  <span className="text-sm text-gray-600">days</span>
                </div>
                <p className="mt-2 text-xs text-gray-500">
                  How many days ahead anyone can book.
                </p>
              </div>
              <div className="rounded-xl border border-gray-200 bg-white p-4">
                <Label htmlFor="memberMaxAdvanceBookingDays" className="text-sm font-semibold text-gray-900">
                  Members
                </Label>
                <div className="mt-2 flex items-center gap-3">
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
                  <span className="text-sm text-gray-600">days</span>
                </div>
                <p className="mt-2 text-xs text-gray-500">
                  People on a membership can book this far ahead, as a perk.
                </p>
              </div>
            </div>
          </div>
          <MoreOptions
            hint="Members booking against next month's classes"
            startOpen={!value.normal.nextPeriodMembershipCredits.enabled || value.normal.nextPeriodMembershipCredits.failedPaymentGraceDays > 0}
            testId="booking-settings-next-period"
          >
          <div className="space-y-2">
            <Label>Booking against next month&apos;s classes</Label>
            <div className="rounded-xl border border-gray-200 bg-white p-4">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-sm font-semibold text-gray-900">Let members book against next month&apos;s credits</p>
                  <p className="mt-1 text-xs text-gray-500">
                    When a member has used all of this period&apos;s credits, they can still book classes that fall in
                    their next billing period. The place is held and paid for from the new credits when the renewal
                    payment goes through. If the payment fails for good, the held bookings are released.
                  </p>
                </div>
                <Switch
                  checked={value.normal.nextPeriodMembershipCredits.enabled}
                  disabled={disabled}
                  onCheckedChange={(enabled) => {
                    setNormal((normal) => ({
                      ...normal,
                      nextPeriodMembershipCredits: { ...normal.nextPeriodMembershipCredits, enabled },
                    }))
                  }}
                />
              </div>
              {value.normal.nextPeriodMembershipCredits.enabled ? (
                <div className="mt-4 border-t border-gray-100 pt-4">
                  <Label htmlFor="failedPaymentGraceDays" className="text-sm font-semibold text-gray-900">
                    If the renewal payment fails, keep held classes for
                  </Label>
                  <div className="mt-2 flex items-center gap-3">
                    <Input
                      id="failedPaymentGraceDays"
                      type="number"
                      min={0}
                      max={30}
                      className="w-24"
                      value={value.normal.nextPeriodMembershipCredits.failedPaymentGraceDays}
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
                    <span className="text-sm text-gray-600">days after the first failed payment</span>
                  </div>
                  <p className="mt-2 text-xs text-gray-500">
                    0 releases every held booking as soon as the payment has failed for good (after the automatic
                    retries). With 7, the member keeps any held classes that start within 7 days of the first failed
                    payment and attends them without paying; only classes after that are released.
                  </p>
                </div>
              ) : null}
            </div>
          </div>
          </MoreOptions>
        </CardContent>
      </Card>

      <Card className="border-0 shadow-sm" data-testid="booking-settings-what-customers-see">
        <CardHeader>
          <CardTitle>What customers see</CardTitle>
          <CardDescription>Only your booking page, website and app change. Your own schedule and reports always show everything.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2 rounded-xl border border-gray-200 bg-white p-4 md:col-span-2">
            <Label>Spaces left</Label>
            <Select
              value={value.normal.publicAvailabilityDisplay}
              onValueChange={(publicAvailabilityDisplay) => {
                if (
                  publicAvailabilityDisplay !== "exact" &&
                  publicAvailabilityDisplay !== "low_only" &&
                  publicAvailabilityDisplay !== "hidden"
                ) return
                setNormal((normal) => ({
                  ...normal,
                  publicAvailabilityDisplay,
                }))
              }}
              disabled={disabled}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="exact">Show exactly how many spaces are left</SelectItem>
                <SelectItem value="low_only">Only show the number when a class is nearly full</SelectItem>
                <SelectItem value="hidden">Never show the number</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-xs text-gray-500">
              {value.normal.publicAvailabilityDisplay === "exact"
                ? "People see how many are left out of the total, for example 6/10 spots left."
                : value.normal.publicAvailabilityDisplay === "low_only"
                  ? "People see Available until only a few spaces are left."
                  : "People only ever see Available or Waitlist."}
            </p>
            {value.normal.publicAvailabilityDisplay === "low_only" ? (
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Label htmlFor="lowAvailabilityThreshold">Show the number at</Label>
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
                  className="w-24"
                />
                <span className="text-sm text-gray-600">spots remaining or fewer</span>
              </div>
            ) : null}
          </div>
          <div className="grid gap-3 md:grid-cols-2">
          <div className="flex items-start justify-between gap-4 rounded-xl border border-gray-200 bg-white p-4">
            <div>
              <p className="text-sm font-semibold text-gray-900">Hide class names</p>
              <p className="mt-1 text-xs text-gray-500">Customers see just &quot;Class&quot; on the booking page and app.</p>
            </div>
            <Switch
              checked={value.normal.hideClassTypeNames}
              disabled={disabled}
              onCheckedChange={(checked) => setNormal((normal) => ({ ...normal, hideClassTypeNames: checked }))}
            />
          </div>
          <div className="flex items-start justify-between gap-4 rounded-xl border border-gray-200 bg-white p-4">
            <div>
              <p className="text-sm font-semibold text-gray-900">Hide teacher names</p>
              <p className="mt-1 text-xs text-gray-500">Customers see &quot;Instructor&quot; instead of each name.</p>
            </div>
            <Switch
              checked={value.normal.hideTeacherNames}
              disabled={disabled}
              onCheckedChange={(checked) => setNormal((normal) => ({ ...normal, hideTeacherNames: checked }))}
            />
          </div>
          </div>

          <MoreOptions hint="Leave some classes or teachers off your booking page" startOpen={somethingHidden} testId="booking-settings-hidden">
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-gray-200 bg-white p-4">
              <div>
                <p className="text-sm font-semibold text-gray-900">Classes customers can see</p>
                <p className="mt-1 text-xs text-gray-500">Switch one off to leave it off your booking page and app.</p>
              </div>
              <div className="mt-4 space-y-3">
                {classTypes.length > 0 ? classTypes.map((classType) => {
                  const hidden = value.normal.hiddenClassTypeIds.includes(classType.id)
                  return (
                    <label key={classType.id} className="flex items-center justify-between gap-4 rounded-lg border border-gray-100 px-3 py-2">
                      <span>
                        <span className="block text-sm font-medium text-gray-900">{classType.name}</span>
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
                  <p className="rounded-lg border border-dashed border-gray-200 p-3 text-sm text-gray-500">No classes yet.</p>
                )}
              </div>
            </div>

            <div className="rounded-xl border border-gray-200 bg-white p-4">
              <div>
                <p className="text-sm font-semibold text-gray-900">Teachers customers can see</p>
                <p className="mt-1 text-xs text-gray-500">Switch one off to show their classes as &quot;Instructor&quot;.</p>
              </div>
              <div className="mt-4 space-y-3">
                {teachers.length > 0 ? teachers.map((teacher) => {
                  const hidden = value.normal.hiddenTeacherIds.includes(teacher.id)
                  return (
                    <label key={teacher.id} className="flex items-center justify-between gap-4 rounded-lg border border-gray-100 px-3 py-2">
                      <span>
                        <span className="block text-sm font-medium text-gray-900">{teacher.name}</span>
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
                  <p className="rounded-lg border border-dashed border-gray-200 p-3 text-sm text-gray-500">No teachers found.</p>
                )}
              </div>
            </div>
          </div>
          </MoreOptions>
        </CardContent>
      </Card>

      <Card className="border-0 shadow-sm" data-testid="booking-settings-video-box">
        <CardHeader>
          <CardTitle>Video library box</CardTitle>
          <CardDescription>What the video library box on your own website shows. Its code is with the other website codes below.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-start justify-between rounded-xl border border-gray-200 bg-gray-50 px-4 py-4">
            <div>
              <p className="text-sm font-semibold text-gray-900">Show the video library box</p>
              <p className="mt-1 text-xs text-gray-500">Off: the box on your website says the video library isn&apos;t available yet.</p>
            </div>
            <Switch checked={value.vault.enabled} disabled={disabled} onCheckedChange={(checked) => setVault((vault) => ({ ...vault, enabled: checked }))} />
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label>Headline</Label>
              <Input value={value.vault.headline} disabled={disabled} onChange={(e) => setVault((vault) => ({ ...vault, headline: e.target.value }))} />
            </div>
            <div className="space-y-2">
              <Label>Subheadline</Label>
              <Input value={value.vault.subheadline} disabled={disabled} onChange={(e) => setVault((vault) => ({ ...vault, subheadline: e.target.value }))} />
            </div>
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            {([
              ["showSubscriptionPlans", "Video subscriptions", "Show your monthly and yearly video plans."],
              ["showBundles", "Bundles", "Show bundles people can buy."],
              ["showCourses", "Courses", "Show courses alongside the plans."],
            ] as const).map(([key, title, subtitle]) => (
              <div key={key} className="rounded-xl border border-gray-200 bg-gray-50 p-4">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="text-sm font-semibold text-gray-900">{title}</p>
                    <p className="mt-1 text-xs text-gray-500">{subtitle}</p>
                  </div>
                  <Switch
                    checked={value.vault[key]}
                    disabled={disabled}
                    onCheckedChange={(checked) => setVault((vault) => ({ ...vault, [key]: checked }))}
                  />
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
