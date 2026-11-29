"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { usePathname } from "next/navigation"
import { AlertTriangle, Ban, Check, Copy, ExternalLink, Link2, Loader2, RefreshCw } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { bookingPlanStatusLabel } from "@/lib/booking-plan-status-display"
import { toMajorCurrencyAmount, toMinorCurrencyAmount } from "@/lib/currency-minor-units"
import { membershipArrangementHistoricAmountForAction } from "@/lib/payments/membership-arrangement-checkout-access"
import {
  dateOnlyDaysFrom,
  MEMBERSHIP_ARRANGEMENT_MAX_BACKDATE_DAYS,
  MEMBERSHIP_ARRANGEMENT_MAX_FUTURE_START_DAYS,
  resolveMembershipArrangementPeriod,
} from "@/lib/payments/membership-arrangement-period"
import { friendlyErrorMessage } from "@/lib/plain-words"
import { formatLocalDate } from "@/lib/date-locale"

type CatalogueItem = {
  key: string
  offerId: string
  offerLabel: string
  offerDescription: string
  locationId: string
  locationName: string
  classTypeId: string
  classTypeName: string
  currency: string
  amountMinor: number
  creditsPerInterval: number
  billingInterval: "week" | "month"
  billingIntervalCount: number
}

type ExistingPlan = {
  id: string
  title: string
  status: string
  autoRenew: boolean
  pricePerCycle: number | null
  currency: string
  locationId: string | null
  locationName: string | null
  nextChargeAt: string | null
  stripeSubscriptionId: string | null
  stripeProcessor: string
  updatedAt: string
  providerBillingAgreements: Array<{ id: string; status: string; billingMode: string }>
}

type ArrangementRow = {
  id: string
  status: string
  action: string
  offerLabel: string
  currency: string
  membershipAmountMinor: number
  historicAmountMinor: number
  totalAmountMinor: number
  startsAt: string
  nextChargeAt: string
  expiresAt: string
  completedAt: string | null
  paymentId: string | null
  resultPlanId: string | null
  createdAt: string
}

type Payload = {
  catalogue: { items: CatalogueItem[]; warnings: string[] }
  plans: ExistingPlan[]
  arrangements: ArrangementRow[]
}

type Action = "RESTART_MEMBERSHIP" | "COLLECT_HISTORIC_AND_RESTART" | "COLLECT_HISTORIC_ONLY"
type CreditMode = "GRANT_ON_PAYMENT" | "ALREADY_APPLIED_NO_GRANT"
const POTENTIALLY_LIVE_PLAN_STATUSES = new Set([
  "active",
  "pending_payment",
  "billing",
  "past_due",
  "paused",
  "payment_method_required",
  "authentication_required",
  "manual_review",
])

function money(minor: number, currency: string) {
  return new Intl.NumberFormat("en", {
    style: "currency",
    currency: currency.toUpperCase(),
  }).format(toMajorCurrencyAmount(minor, currency))
}

function todayDateOnly() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`
}

function dateLabel(value: Date) {
  return value.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  })
}

function planMayStillCharge(plan: ExistingPlan | null) {
  return Boolean(
    plan &&
      (plan.autoRenew ||
        plan.stripeSubscriptionId ||
        plan.providerBillingAgreements.length > 0)
  )
}

export function ClientMembershipArrangementPanel({ clientId }: { clientId: string }) {
  const pathname = usePathname()
  const isDemoMode = pathname.startsWith("/demo/")
  const endpoint = `/api/studio/clients/${encodeURIComponent(clientId)}/membership-arrangements`
  const [data, setData] = useState<Payload | null>(null)
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState("")
  const [catalogueKey, setCatalogueKey] = useState("")
  const [existingPlanId, setExistingPlanId] = useState("none")
  const [action, setAction] = useState<Action>("RESTART_MEMBERSHIP")
  const [creditMode, setCreditMode] = useState<CreditMode>("GRANT_ON_PAYMENT")
  const [historicAmount, setHistoricAmount] = useState("")
  const [historicReason, setHistoricReason] = useState("")
  const [startsOn, setStartsOn] = useState(todayDateOnly())
  const [backdatedPeriodConfirmed, setBackdatedPeriodConfirmed] = useState(false)
  const [oldBillingConfirmedStopped, setOldBillingConfirmedStopped] = useState(false)
  const [createdLink, setCreatedLink] = useState("")
  const [copied, setCopied] = useState(false)

  const load = useCallback(async () => {
    if (isDemoMode) {
      setLoading(false)
      return
    }
    setLoading(true)
    setError("")
    try {
      const response = await fetch(endpoint, { cache: "no-store" })
      const body = (await response.json().catch(() => ({}))) as Payload & { error?: string }
      if (!response.ok) throw new Error(body.error || "Membership options could not be loaded")
      setData(body)
      setCatalogueKey((current) => current || body.catalogue.items[0]?.key || "")
      setCreatedLink("")
    } catch (loadError) {
      setError(friendlyErrorMessage(loadError, "Membership options could not be loaded"))
    } finally {
      setLoading(false)
    }
  }, [endpoint, isDemoMode])

  useEffect(() => { void load() }, [load])

  const selected = useMemo(
    () => data?.catalogue.items.find((item) => item.key === catalogueKey) || null,
    [catalogueKey, data]
  )
  const selectedPlan = useMemo(
    () => data?.plans.find((plan) => plan.id === existingPlanId) || null,
    [data, existingPlanId]
  )
  const locationPlansThatMayBeLive = useMemo(
    () =>
      selected
        ? (data?.plans || []).filter(
            (plan) =>
              POTENTIALLY_LIVE_PLAN_STATUSES.has(plan.status) &&
              (plan.locationId === selected.locationId || plan.locationId === null)
          )
        : [],
    [data?.plans, selected]
  )
  useEffect(() => {
    if (action === "COLLECT_HISTORIC_ONLY" || !selected) return
    const current = data?.plans.find((plan) => plan.id === existingPlanId)
    if (
      current &&
      (current.locationId === selected.locationId || current.locationId === null)
    ) {
      return
    }
    setExistingPlanId(
      locationPlansThatMayBeLive.length === 1
        ? locationPlansThatMayBeLive[0].id
        : "none"
    )
    setOldBillingConfirmedStopped(false)
  }, [action, data?.plans, existingPlanId, locationPlansThatMayBeLive, selected])
  const historicMinor = membershipArrangementHistoricAmountForAction({
    action,
    enteredAmountMinor: toMinorCurrencyAmount(
      Number(historicAmount || 0),
      selected?.currency
    ),
  })
  const membershipMinor = action === "COLLECT_HISTORIC_ONLY" ? 0 : selected?.amountMinor || 0
  const totalMinor = Math.max(0, membershipMinor) + Math.max(0, historicMinor)
  const periodPreview = useMemo(() => {
    if (action === "COLLECT_HISTORIC_ONLY" || !selected) {
      return { period: null, error: "" }
    }
    try {
      return {
        period: resolveMembershipArrangementPeriod({
          startsOn,
          preparedAt: new Date(),
          billingInterval: selected.billingInterval,
          billingIntervalCount: selected.billingIntervalCount,
        }),
        error: "",
      }
    } catch (previewError) {
      return {
        period: null,
        error:
          previewError instanceof Error
            ? previewError.message
            : "Membership period is invalid",
      }
    }
  }, [action, selected, startsOn])
  const period = periodPreview.period
  const backdatedConfirmationRequired = Boolean(period?.isBackdated)
  const dateInputMinimum = dateOnlyDaysFrom(
    new Date(),
    -MEMBERSHIP_ARRANGEMENT_MAX_BACKDATE_DAYS
  )
  const dateInputMaximum = dateOnlyDaysFrom(
    new Date(),
    MEMBERSHIP_ARRANGEMENT_MAX_FUTURE_START_DAYS
  )

  const create = async () => {
    if (!selected) {
      setError("Choose one of the studio's existing memberships")
      return
    }
    setCreating(true)
    setError("")
    setCreatedLink("")
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          catalogueKey: selected.key,
          existingPlanId: existingPlanId === "none" ? null : existingPlanId,
          action,
          creditMode,
          historicAmountMinor: Math.max(0, historicMinor),
          historicReason,
          startsOn,
          backdatedPeriodConfirmed,
          oldBillingConfirmedStopped,
        }),
      })
      const body = (await response.json().catch(() => ({}))) as {
        publicUrl?: string
        error?: string
      }
      if (!response.ok || !body.publicUrl) {
        throw new Error(body.error || "Membership link could not be created")
      }
      await load()
      setCreatedLink(body.publicUrl)
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : "Membership link could not be created")
    } finally {
      setCreating(false)
    }
  }

  const copy = async () => {
    if (!createdLink) return
    await navigator.clipboard.writeText(createdLink)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1_500)
  }

  const cancelLink = async (arrangementId: string) => {
    setError("")
    const response = await fetch(endpoint, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ arrangementId }),
    })
    const body = (await response.json().catch(() => ({}))) as { error?: string }
    if (!response.ok) {
      setError(body.error || "Membership link could not be cancelled")
      return
    }
    setCreatedLink("")
    await load()
  }

  // The demo client page is generated from the studio page at build time, but
  // this tool is intentionally owner-only and must never call live studio APIs
  // from the public demo.
  if (isDemoMode) return null

  return <Card className="border-0 shadow-sm">
    <CardContent className="p-6">
      <div className="mb-5 flex items-start justify-between gap-4">
        <div>
          <h3 className="flex items-center gap-2 font-semibold text-gray-900"><Link2 className="h-4 w-4" /> Membership payment link</h3>
          <p className="mt-1 text-sm text-gray-500">Choose an existing membership, confirm exactly what today&apos;s payment covers, then copy one secure link.</p>
        </div>
        <Button type="button" size="sm" variant="outline" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={`mr-2 h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh
        </Button>
      </div>

      {loading && !data ? <div className="flex items-center gap-2 py-8 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading membership catalogue…</div> : null}

      {data ? <div className="grid gap-6 xl:grid-cols-[minmax(0,1.3fr)_minmax(300px,.7fr)]">
        <div className="space-y-5">
          {data.catalogue.warnings.map((warning) => <div key={warning} className="flex gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{warning}</div>)}

          <div className="space-y-2">
            <Label>Membership</Label>
            <Select value={catalogueKey} onValueChange={setCatalogueKey}>
              <SelectTrigger><SelectValue placeholder="Choose an existing membership" /></SelectTrigger>
              <SelectContent>
                {data.catalogue.items.map((item) => <SelectItem key={item.key} value={item.key}>
                  {item.locationName} — {item.classTypeName} — {item.offerLabel} — {money(item.amountMinor, item.currency)}
                </SelectItem>)}
              </SelectContent>
            </Select>
            {selected ? <p className="text-xs text-gray-500">{selected.creditsPerInterval} credit{selected.creditsPerInterval === 1 ? "" : "s"} every {selected.billingIntervalCount === 1 ? selected.billingInterval : `${selected.billingIntervalCount} ${selected.billingInterval}s`} • {selected.locationName} • {selected.classTypeName}</p> : null}
          </div>

          <div className="space-y-2">
            <Label>Existing membership being replaced {action === "COLLECT_HISTORIC_ONLY" ? "(optional)" : ""}</Label>
            <Select value={existingPlanId} onValueChange={(value) => { setExistingPlanId(value); setOldBillingConfirmedStopped(false) }}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No existing membership</SelectItem>
                {data.plans.map((plan) => <SelectItem key={plan.id} value={plan.id}>{plan.title} — {plan.locationName || "All locations"} — {bookingPlanStatusLabel(plan.status)}</SelectItem>)}
              </SelectContent>
            </Select>
            {action !== "COLLECT_HISTORIC_ONLY" && locationPlansThatMayBeLive.length > 1 ? <p className="flex items-start gap-2 text-xs text-red-700"><AlertTriangle className="h-4 w-4 shrink-0" />More than one membership may still be live for this location. Review those plans before sending a new payment link.</p> : null}
          </div>

          <div className="space-y-2">
            <Label>What should this payment do?</Label>
            <Select value={action} onValueChange={(value) => {
              const nextAction = value as Action
              setAction(nextAction)
              if (nextAction === "RESTART_MEMBERSHIP") {
                setHistoricAmount("")
                setHistoricReason("")
              }
            }}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="RESTART_MEMBERSHIP">Collect one membership period and start/restart it</SelectItem>
                <SelectItem value="COLLECT_HISTORIC_AND_RESTART">Collect an older amount and start/restart membership</SelectItem>
                <SelectItem value="COLLECT_HISTORIC_ONLY">Collect an older amount only — do not change membership</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {action !== "RESTART_MEMBERSHIP" ? <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label>Older amount ({selected?.currency.toUpperCase() || "currency"})</Label>
              <Input inputMode="decimal" placeholder="0.00" value={historicAmount} onChange={(event) => setHistoricAmount(event.target.value)} />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label>What the older amount covers</Label>
              <Textarea rows={2} placeholder="For example: membership period 15 July–11 August" value={historicReason} onChange={(event) => setHistoricReason(event.target.value)} />
            </div>
          </div> : null}

          {action !== "COLLECT_HISTORIC_ONLY" ? <>
            <div className="space-y-2">
              <Label>Membership period started / starts</Label>
              <Input
                type="date"
                value={startsOn}
                onChange={(event) => {
                  setStartsOn(event.target.value)
                  setBackdatedPeriodConfirmed(false)
                }}
                min={dateInputMinimum}
                max={dateInputMaximum}
              />
              <p className="text-xs text-gray-500">Use the date the customer actually received this period&apos;s credits or membership access, even if payment is being collected later.</p>
            </div>
            <div className="space-y-2">
              <Label>Credits for this new period</Label>
              <Select value={creditMode} onValueChange={(value) => setCreditMode(value as CreditMode)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="GRANT_ON_PAYMENT">Add the membership credits after payment</SelectItem>
                  <SelectItem value="ALREADY_APPLIED_NO_GRANT">Credits were already added — do not add them again</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </> : null}

          {action !== "COLLECT_HISTORIC_ONLY" && period ? <div className={`rounded-xl border p-4 text-sm ${period.isBackdated ? "border-amber-300 bg-amber-50 text-amber-950" : "border-blue-200 bg-blue-50 text-blue-950"}`}>
            <p className="font-semibold">Membership timing</p>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              <div><span className="text-current/70">Current period:</span> {dateLabel(period.startsAt)} – {dateLabel(period.intervalEndsAt)}</div>
              <div><span className="text-current/70">Next automatic payment:</span> {dateLabel(period.nextChargeAt)}</div>
              <div><span className="text-current/70">Payment collected:</span> when the customer completes this link</div>
              <div><span className="text-current/70">Credits:</span> {creditMode === "GRANT_ON_PAYMENT" ? `add ${selected?.creditsPerInterval || 0} after payment` : "already applied — add none"}</div>
            </div>
            {period.isBackdated ? <p className="mt-3 flex items-start gap-2 font-medium"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />This membership period began before today. Payment today will not move the next payment date.</p> : null}
          </div> : null}

          {action !== "COLLECT_HISTORIC_ONLY" && periodPreview.error ? <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{periodPreview.error}</div> : null}

          {action !== "COLLECT_HISTORIC_ONLY" && period?.isBackdated ? <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
            <input type="checkbox" className="mt-0.5 h-4 w-4 rounded border-amber-400 accent-amber-700" checked={backdatedPeriodConfirmed} onChange={(event) => setBackdatedPeriodConfirmed(event.target.checked)} />
            <span><strong>Backdated-period check:</strong> I have confirmed the customer&apos;s credits or membership access began on {dateLabel(period.startsAt)}. Their next payment should remain {dateLabel(period.nextChargeAt)}.</span>
          </label> : null}

          {action !== "COLLECT_HISTORIC_ONLY" && planMayStillCharge(selectedPlan) ? <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">
            <input type="checkbox" className="mt-0.5 h-4 w-4 rounded border-red-300 accent-red-700" checked={oldBillingConfirmedStopped} onChange={(event) => setOldBillingConfirmedStopped(event.target.checked)} />
            <span><strong>Double-charge check:</strong> I have confirmed the old membership cannot charge again. Creating a new recurring link is blocked until this is checked.</span>
          </label> : null}

          <div className="rounded-xl border border-gray-200 bg-gray-50 p-4 text-sm">
            <div className="flex justify-between"><span>Membership-period payment</span><span>{selected ? money(membershipMinor, selected.currency) : "—"}</span></div>
            {historicMinor > 0 && selected ? <div className="mt-2 flex justify-between"><span>Older amount</span><span>{money(historicMinor, selected.currency)}</span></div> : null}
            <div className="mt-3 flex justify-between border-t pt-3 text-base font-semibold"><span>Total today</span><span>{selected ? money(totalMinor, selected.currency) : "—"}</span></div>
          </div>

          <Button className="w-full" onClick={() => void create()} disabled={creating || !selected || (action !== "COLLECT_HISTORIC_ONLY" && (!period || Boolean(periodPreview.error))) || (backdatedConfirmationRequired && !backdatedPeriodConfirmed) || (action !== "COLLECT_HISTORIC_ONLY" && planMayStillCharge(selectedPlan) && !oldBillingConfirmedStopped)}>
            {creating ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Link2 className="mr-2 h-4 w-4" />} Create secure link
          </Button>

          {createdLink ? <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
            <p className="mb-2 flex items-center gap-2 text-sm font-medium text-emerald-900"><Check className="h-4 w-4" /> Link ready</p>
            <div className="flex gap-2">
              <Input readOnly value={createdLink} className="bg-white" />
              <Button type="button" variant="outline" onClick={() => void copy()}>{copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}</Button>
              <Button type="button" variant="outline" onClick={() => window.open(createdLink, "_blank", "noopener,noreferrer")}><ExternalLink className="h-4 w-4" /></Button>
            </div>
            <p className="mt-2 text-xs text-emerald-800">Copy this into WhatsApp. The link expires in 7 days and any older unused link for this client is cancelled.</p>
          </div> : null}
          {error ? <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div> : null}
        </div>

        <div>
          <h4 className="mb-3 text-sm font-semibold text-gray-900">Recent links</h4>
          <div className="space-y-2">
            {data.arrangements.length === 0 ? <p className="rounded-xl border border-dashed p-5 text-center text-sm text-gray-500">No membership links created yet.</p> : data.arrangements.map((item) => {
              // An unused link past its expiry date is expired, even if nobody has opened it since.
              const expired = ["READY", "OPENED"].includes(item.status) && new Date(item.expiresAt).getTime() <= Date.now()
              const label = expired ? "expired" : item.status === "COMPLETED" ? "paid" : item.status.toLowerCase().replaceAll("_", " ")
              return <div key={item.id} className="rounded-xl border border-gray-100 p-3 text-sm">
              <div className="flex items-start justify-between gap-2"><span className="font-medium">{item.offerLabel}</span><Badge variant={item.status === "COMPLETED" ? "success" : "secondary"}>{label}</Badge></div>
              <p className="mt-1 text-gray-500">{money(item.totalAmountMinor, item.currency)} • {formatLocalDate(new Date(item.createdAt))}{expired ? "" : ["READY", "OPENED"].includes(item.status) ? ` • expires ${formatLocalDate(new Date(item.expiresAt))}` : ""}</p>
              {["READY", "OPENED"].includes(item.status) && !expired ? <Button type="button" size="sm" variant="ghost" className="mt-2 h-7 px-2 text-xs text-red-700 hover:text-red-800" onClick={() => void cancelLink(item.id)}><Ban className="mr-1 h-3 w-3" /> Cancel unused link</Button> : null}
              {item.status === "MANUAL_REVIEW" ? <p className="mt-2 text-xs text-amber-700">Payment is recorded, but future billing needs review. Do not send another link or charge again.</p> : null}
              {item.status === "PROCESSING" ? <p className="mt-2 text-xs text-gray-600">The member is paying or has paid; the page shows them any step left. Do not send another link.</p> : null}
            </div>
            })}
          </div>
        </div>
      </div> : null}
    </CardContent>
  </Card>
}
