"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { ChevronDown, Gift, Loader2, Save, Users } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { toMajorCurrencyAmount } from "@/lib/currency-minor-units"
import { formatCurrency } from "@/lib/utils"
import {
  ExtraRewardSentence,
  PURCHASE_TYPES,
  SplitTestCard,
  tiersBody,
  tiersForm,
  versionBBody,
  versionBForm,
  type PurchaseType,
  type RewardOptionsView,
  type TiersForm,
  type VersionBForm,
} from "./refer-friend-rewards"

type Program = {
  isActive: boolean
  rewardType: "FREE_CLASS" | "PERCENT_OFF"
  rewardPercentOff: number | null
  rewardAppliesTo: PurchaseType[]
  rewardValidDays: number
  friendsPerReward: number
  maxRewardsPerMember: number | null
  qualifyOn: "FIRST_BOOKING_OR_PURCHASE" | "FIRST_PAYMENT" | "FIRST_CLASS"
  friendPromotionId: string | null
  friendOfferId?: string | null
  emailFriendCode: boolean
  shareMessage: string
  emailSubject: string
  emailBody: string
}
type Overview = {
  program: Program
  offer: string
  friendPromotions: Array<{ id: string; code: string; name: string; value: string; newClientsOnly: boolean }>
  /** Live offers anyone can use, e.g. "2 weeks unlimited". */
  friendOffers?: Array<{ id: string; name: string; terms: string }>
  totals: { links: number; opens: number; joined: number; counted: number; rewards: number; used: number; money: Record<string, number> }
  members: Array<{ id: string; name: string; email: string; opens: number; joined: number; counted: number; rewards: number; used: number }>
  referrals: Array<{ id: string; joinedAt: string; referrer: { id: string; name: string }; friend: { id: string; name: string }; status: string; statusLabel: string }>
  rewardOptions: RewardOptionsView
}
type ProgramForm = Omit<Program, "rewardPercentOff" | "maxRewardsPerMember" | "rewardValidDays" | "friendsPerReward" | "friendPromotionId" | "friendOfferId"> & {
  friendOfferId: string
  rewardPercentOff: string
  maxRewardsPerMember: string
  rewardValidDays: string
  friendsPerReward: string
  friendPromotionId: string
  baseFreeClasses: string
  tiers: TiersForm
  versionB: VersionBForm
}

const QUALIFY_OPTIONS: ReadonlyArray<{ value: Program["qualifyOn"]; title: string }> = [
  { value: "FIRST_PAYMENT", title: "have paid for something" },
  { value: "FIRST_BOOKING_OR_PURCHASE", title: "have booked or paid" },
  { value: "FIRST_CLASS", title: "have come to a class" },
]

function toForm(program: Program, options: RewardOptionsView): ProgramForm {
  return {
    ...program,
    rewardPercentOff: program.rewardPercentOff ? String(program.rewardPercentOff) : "20",
    maxRewardsPerMember: program.maxRewardsPerMember ? String(program.maxRewardsPerMember) : "",
    rewardValidDays: String(program.rewardValidDays),
    friendsPerReward: String(program.friendsPerReward),
    friendPromotionId: program.friendPromotionId || "",
    friendOfferId: program.friendOfferId || "",
    baseFreeClasses: String(options.baseFreeClasses || 1),
    tiers: tiersForm(options.tiers),
    versionB: versionBForm(options.versionB),
  }
}

function moneySummary(values: Record<string, number>) {
  const entries = Object.entries(values).filter(([, amount]) => amount > 0)
  return entries.length
    ? entries.map(([currency, amount]) => formatCurrency(toMajorCurrencyAmount(amount, currency), currency, "en-IE")).join(" · ")
    : "Nothing yet"
}

// Marketing > Offers > Refer a friend: the studio builds its own programme and sees who shares.
export function ReferFriendSection() {
  const [overview, setOverview] = useState<Overview | null>(null)
  const [form, setForm] = useState<ProgramForm | null>(null)
  const [pageError, setPageError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [testBusy, setTestBusy] = useState(false)
  const [testError, setTestError] = useState<string | null>(null)
  // The screen opens on three questions; everything else sits under "More options".
  const [moreOpen, setMoreOpen] = useState(false)
  const [wordingOpen, setWordingOpen] = useState(false)
  const [splitOpen, setSplitOpen] = useState(false)

  function show(data: Overview) {
    setOverview(data)
    setForm(toForm(data.program, data.rewardOptions))
  }

  useEffect(() => {
    void fetch("/api/studio/referrals", { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(data.error || "Refer a friend could not be loaded.")
        show(data)
      })
      .catch((reason) => setPageError(reason instanceof Error ? reason.message : "Refer a friend could not be loaded."))
  }, [])

  async function save(next: ProgramForm) {
    setSaving(true)
    setSaveError(null)
    setSaved(false)
    try {
      const { baseFreeClasses, tiers, versionB, ...program } = next
      const response = await fetch("/api/studio/referrals", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...program,
          rewardPercentOff: next.rewardType === "PERCENT_OFF" ? next.rewardPercentOff : null,
          maxRewardsPerMember: next.maxRewardsPerMember || null,
          // The extra reward and Version B only once the database update has run.
          ...(overview?.rewardOptions.ready ? { rewardOptions: { baseFreeClasses, tiers: tiersBody(tiers), versionB: versionBBody(versionB) } } : {}),
        }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || "The programme could not be saved.")
      show(data)
      setSaved(true)
      return true
    } catch (reason) {
      setSaveError(reason instanceof Error ? reason.message : "The programme could not be saved.")
      // The field to fix may be one of the tucked-away ones.
      setMoreOpen(true)
      return false
    } finally {
      setSaving(false)
    }
  }

  async function changeTest(body: { action: "startSplitTest" } | { action: "endSplitTest"; winner: "A" | "B" }) {
    setTestBusy(true)
    setTestError(null)
    try {
      const response = await fetch("/api/studio/referrals", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || "The split test could not be changed.")
      show(data)
    } catch (reason) {
      setTestError(reason instanceof Error ? reason.message : "The split test could not be changed.")
    } finally {
      setTestBusy(false)
    }
  }

  async function startTest() {
    if (!form) return
    setTestError(null)
    if (await save(form)) await changeTest({ action: "startSplitTest" })
    else setTestError("Fix the programme above first, then start the test.")
  }

  function endTest(winner: "A" | "B") {
    const message =
      winner === "B"
        ? "End the test and give everyone Version B's reward from now on? Rewards already sent stay as they are."
        : "End the test and give everyone Version A's reward from now on? Rewards already sent stay as they are."
    if (window.confirm(message)) void changeTest({ action: "endSplitTest", winner })
  }

  if (pageError) return <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{pageError}</p>
  if (!overview || !form) {
    return <div className="py-8 text-center text-gray-500"><Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin" />Loading refer a friend…</div>
  }

  const set = (patch: Partial<ProgramForm>) => {
    setSaved(false)
    setForm({ ...form, ...patch })
  }
  const toggleType = (type: PurchaseType) =>
    set({ rewardAppliesTo: form.rewardAppliesTo.includes(type) ? form.rewardAppliesTo.filter((item) => item !== type) : [...form.rewardAppliesTo, type] })
  const totals = overview.totals

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold text-gray-900">Refer a friend</h2>
          <p className="mt-1 max-w-2xl text-sm text-gray-500">
            Members share their own link. When a friend joins through it, the member gets a reward by email.
          </p>
          <p className="mt-1 max-w-2xl text-sm text-gray-500">
            Members means anyone with an account at your studio, not only people with a membership.
          </p>
        </div>
        <Badge variant={overview.program.isActive ? "default" : "outline"} className="w-fit rounded-full">
          {overview.program.isActive ? "On for members" : "Off"}
        </Badge>
      </div>

      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[
          ["Members sharing", totals.links],
          ["Link opens", totals.opens],
          ["Friends joined", totals.joined],
          ["Friends counted", totals.counted],
          ["Rewards sent", totals.rewards],
          ["Rewards used", totals.used],
        ].map(([label, value]) => (
          <Card key={label} className="border-0 shadow-sm">
            <CardContent className="p-4">
              <p className="text-2xl font-bold tabular-nums text-gray-900">{value}</p>
              <p className="text-xs text-gray-500">{label}</p>
            </CardContent>
          </Card>
        ))}
      </div>
      <p className="text-sm text-gray-500">Spent by friends who joined: <span className="font-medium text-gray-900">{moneySummary(totals.money)}</span></p>

      <Card className="border-0 shadow-sm">
        <CardContent className="space-y-6 p-5 sm:p-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-violet-100">
              <Gift className="h-5 w-5 text-violet-700" />
            </div>
            <div>
              <h3 className="font-semibold text-gray-900">Your programme</h3>
              <p className="text-sm text-gray-500">{overview.rewardOptions.splitTest.active ? "Version A members" : "Members"} will read: &quot;{overview.offer}&quot;</p>
            </div>
          </div>

          <div>
            <Label className="text-base font-semibold text-gray-900">1. What does the member get?</Label>
            <div className="mt-2 grid gap-3 md:grid-cols-2">
              {([
                ["FREE_CLASS", "A free class", "A code for one free class."],
                ["PERCENT_OFF", "Money off (%)", "A code for money off their next purchase."],
              ] as const).map(([value, title, detail]) => (
                <label key={value} className={`flex cursor-pointer gap-3 rounded-xl border p-4 ${form.rewardType === value ? "border-violet-500 bg-violet-50" : "border-gray-200 bg-white"}`}>
                  <input type="radio" name="referral-reward" className="mt-1" checked={form.rewardType === value} onChange={() => set({ rewardType: value })} />
                  <span>
                    <span className="block text-sm font-semibold text-gray-900">{title}</span>
                    <span className="block text-xs text-gray-500">{detail}</span>
                  </span>
                </label>
              ))}
            </div>
          </div>

          {form.rewardType === "FREE_CLASS" && overview.rewardOptions.ready ? (
            <div className="max-w-[160px] space-y-2">
              <Label htmlFor="referral-free-classes">Free classes</Label>
              <Input id="referral-free-classes" type="number" min={1} max={5} value={form.baseFreeClasses} onChange={(event) => set({ baseFreeClasses: event.target.value })} />
            </div>
          ) : null}

          {form.rewardType === "PERCENT_OFF" ? (
            <div className="grid gap-4 md:grid-cols-[160px_1fr]">
              <div className="space-y-2">
                <Label htmlFor="referral-percent">% off</Label>
                <Input id="referral-percent" type="number" min={1} max={99} value={form.rewardPercentOff} onChange={(event) => set({ rewardPercentOff: event.target.value })} />
              </div>
              <div className="space-y-2">
                <Label>Can be used on</Label>
                <div className="flex flex-wrap gap-4 pt-2">
                  {PURCHASE_TYPES.map((type) => (
                    <label key={type.value} className="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={form.rewardAppliesTo.includes(type.value)} onChange={() => toggleType(type.value)} />
                      {type.label}
                    </label>
                  ))}
                </div>
              </div>
            </div>
          ) : null}

          <div className="space-y-2">
            <Label htmlFor="referral-friend-code" className="text-base font-semibold text-gray-900">2. What does their friend get?</Label>
            <select
              id="referral-friend-code"
              className="h-10 w-full rounded-md border border-gray-200 bg-white px-3 text-sm"
              value={form.friendOfferId ? `offer:${form.friendOfferId}` : form.friendPromotionId ? `code:${form.friendPromotionId}` : ""}
              onChange={(event) => {
                const value = event.target.value
                const kind = value.slice(0, value.indexOf(":"))
                const id = value.slice(value.indexOf(":") + 1)
                set({ friendOfferId: kind === "offer" ? id : "", friendPromotionId: kind === "code" ? id : "" })
              }}
            >
              <option value="">Nothing extra</option>
              {(overview.friendOffers?.length ?? 0) > 0 ? (
                <optgroup label="A special offer (their link opens it)">
                  {overview.friendOffers!.map((offer) => (
                    <option key={offer.id} value={`offer:${offer.id}`}>
                      {offer.name} · {offer.terms}
                    </option>
                  ))}
                </optgroup>
              ) : null}
              {form.friendOfferId && !overview.friendOffers?.some((offer) => offer.id === form.friendOfferId) ? (
                <option value={`offer:${form.friendOfferId}`}>The offer already set (ended, or only for people it was sent to)</option>
              ) : null}
              {form.friendPromotionId && !overview.friendPromotions.some((promotion) => promotion.id === form.friendPromotionId) ? (
                <option value={`code:${form.friendPromotionId}`}>The code already set (no longer active)</option>
              ) : null}
              <optgroup label="A discount code">
                {overview.friendPromotions.map((promotion) => (
                  <option key={promotion.id} value={`code:${promotion.id}`}>
                    {promotion.code} · {promotion.value}{promotion.newClientsOnly ? " · new customers only" : ""}
                  </option>
                ))}
              </optgroup>
            </select>
            <p className="text-xs text-gray-500">
              This is what a friend sees when they open a member&apos;s link. Make offers in Special offer links and codes in Discount codes.
            </p>
            {form.friendPromotionId ? (
              <label className="flex items-start gap-2 text-sm text-gray-700">
                <input type="checkbox" className="mt-1" checked={form.emailFriendCode} onChange={(event) => set({ emailFriendCode: event.target.checked })} />
                <span>Also email the friend their code when they sign up.</span>
              </label>
            ) : null}
          </div>

          <div className="space-y-2">
            <p className="text-base font-semibold text-gray-900">3. Switch it on</p>
            <label className="flex items-start gap-3 rounded-xl border border-gray-200 bg-gray-50 p-4">
              <input type="checkbox" className="mt-1" checked={form.isActive} onChange={(event) => set({ isActive: event.target.checked })} />
              <span>
                <span className="block text-sm font-semibold text-gray-900">On for members</span>
                <span className="block text-xs text-gray-500">Members see their link in their account. Turning it off hides it and stops new rewards. Codes already sent still work.</span>
              </span>
            </label>
          </div>

          <div className="border-t border-gray-100 pt-4">
            <button
              type="button"
              className="flex w-full items-center justify-between gap-3 text-left"
              aria-expanded={moreOpen}
              aria-controls="referral-more-options"
              onClick={() => setMoreOpen((open) => !open)}
            >
              <span className="flex items-center gap-2 text-sm font-semibold text-gray-900">
                <ChevronDown className={`h-4 w-4 transition-transform ${moreOpen ? "rotate-180" : ""}`} />
                More options
              </span>
              <span className="text-xs text-gray-500">When a friend counts, how long rewards last, extra reward, wording</span>
            </button>
            {moreOpen ? (
              <div id="referral-more-options" className="mt-4 divide-y divide-gray-100">
                <div className="space-y-1 py-4">
                  <label htmlFor="referral-qualify" className="flex flex-wrap items-center gap-x-2 gap-y-2 text-sm text-gray-900">
                    <span>A friend counts once they</span>
                    <select
                      id="referral-qualify"
                      className="h-9 rounded-md border border-gray-200 bg-white px-2 text-sm"
                      value={form.qualifyOn}
                      onChange={(event) => set({ qualifyOn: event.target.value as Program["qualifyOn"] })}
                    >
                      {QUALIFY_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>{option.title}</option>
                      ))}
                    </select>
                  </label>
                  <p className="text-xs text-gray-500">Only new customers count. Rewards are checked every 10 minutes.</p>
                </div>

                <div className="py-4">
                  <label htmlFor="referral-days" className="flex flex-wrap items-center gap-x-2 gap-y-2 text-sm text-gray-900">
                    <span>The member&apos;s reward lasts</span>
                    <Input id="referral-days" className="h-9 w-20" type="number" min={7} max={365} value={form.rewardValidDays} onChange={(event) => set({ rewardValidDays: event.target.value })} />
                    <span>days</span>
                  </label>
                </div>

                {overview.rewardOptions.ready && (overview.rewardOptions.extraRewardsReady || form.tiers.on) ? (
                  <div className="py-4">
                    <ExtraRewardSentence id="referral-extra-reward" value={form.tiers} onChange={(tiers) => set({ tiers })} />
                  </div>
                ) : overview.rewardOptions.ready ? (
                  <p className="py-4 text-xs text-gray-500">An extra reward when a friend buys a class pack or membership needs a database update first. Please contact CURRENT.</p>
                ) : null}

                <div className="py-4">
                  <button type="button" className="flex items-center gap-2 text-sm text-gray-700" aria-expanded={wordingOpen} aria-controls="referral-wording" onClick={() => setWordingOpen((open) => !open)}>
                    <ChevronDown className={`h-4 w-4 transition-transform ${wordingOpen ? "rotate-180" : ""}`} />
                    Change the wording of the messages
                  </button>
                  {wordingOpen ? (
                    <div id="referral-wording" className="mt-4 space-y-5">
                      <div className="space-y-2">
                        <Label htmlFor="referral-share">What members send with their link</Label>
                        <Textarea id="referral-share" rows={2} maxLength={300} value={form.shareMessage} onChange={(event) => set({ shareMessage: event.target.value })} />
                        <p className="text-xs text-gray-500">You can use {"{{studioName}}"} and {"{{reward}}"}.</p>
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="referral-subject">The reward email: subject</Label>
                        <Input id="referral-subject" maxLength={150} value={form.emailSubject} onChange={(event) => set({ emailSubject: event.target.value })} />
                        <Label htmlFor="referral-body">The reward email: message</Label>
                        <Textarea id="referral-body" rows={6} maxLength={2000} value={form.emailBody} onChange={(event) => set({ emailBody: event.target.value })} />
                        <p className="text-xs text-gray-500">
                          You can use {"{{firstName}}"}, {"{{friendName}}"}, {"{{reward}}"}, {"{{code}}"}, {"{{expiryDate}}"} and {"{{studioName}}"}. The code and a Book button are always added underneath.
                        </p>
                      </div>
                    </div>
                  ) : null}
                </div>

                <div className="pt-4">
                  <button type="button" className="flex items-center gap-2 text-sm text-gray-700" aria-expanded={splitOpen || overview.rewardOptions.splitTest.active} onClick={() => setSplitOpen((open) => !open)}>
                    <ChevronDown className={`h-4 w-4 transition-transform ${splitOpen || overview.rewardOptions.splitTest.active ? "rotate-180" : ""}`} />
                    Try two rewards against each other
                  </button>
                  {splitOpen && !overview.rewardOptions.splitTest.active ? <p className="mt-2 text-xs text-gray-500">The split test is below this box.</p> : null}
                </div>
              </div>
            ) : null}
          </div>

          {saveError ? <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{saveError}</p> : null}
          <div className="flex items-center gap-3">
            <Button type="button" disabled={saving} onClick={() => void save(form)}>
              {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
              Save programme
            </Button>
            {saved ? <span className="text-sm text-green-700">Saved</span> : null}
          </div>
        </CardContent>
      </Card>

      {(moreOpen && splitOpen) || overview.rewardOptions.splitTest.active ? (
        <SplitTestCard
          options={overview.rewardOptions}
          versionB={form.versionB}
          onVersionBChange={(versionB) => set({ versionB })}
          busy={testBusy || saving}
          error={testError}
          onStart={() => void startTest()}
          onEnd={endTest}
        />
      ) : null}

      <Card className="border-0 shadow-sm">
        <CardContent className="p-5 sm:p-6">
          <div className="mb-4 flex items-center gap-2">
            <Users className="h-4 w-4 text-gray-500" />
            <h3 className="font-semibold text-gray-900">Members who shared</h3>
          </div>
          {overview.members.length === 0 ? (
            <p className="text-sm text-gray-500">No friends have joined through a link yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs uppercase tracking-wide text-gray-500">
                    <th className="py-2 pr-3">Member</th><th className="py-2 pr-3 text-right">Link opens</th><th className="py-2 pr-3 text-right">Joined</th><th className="py-2 pr-3 text-right">Counted</th><th className="py-2 pr-3 text-right">Rewards</th><th className="py-2 text-right">Used</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.members.map((member) => (
                    <tr key={member.id} className="border-b last:border-0">
                      <td className="py-2 pr-3">
                        <Link href={`/studio/clients/${member.id}`} className="font-medium text-gray-900 hover:underline">{member.name}</Link>
                        <span className="block text-xs text-gray-500">{member.email}</span>
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">{member.opens}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{member.joined}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{member.counted}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{member.rewards}</td>
                      <td className="py-2 text-right tabular-nums">{member.used}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="border-0 shadow-sm">
        <CardContent className="p-5 sm:p-6">
          <h3 className="mb-4 font-semibold text-gray-900">Friends who joined</h3>
          {overview.referrals.length === 0 ? (
            <p className="text-sm text-gray-500">Nobody has joined through a member&apos;s link yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs uppercase tracking-wide text-gray-500">
                    <th className="py-2 pr-3">Friend</th><th className="py-2 pr-3">Shared by</th><th className="py-2 pr-3">Joined</th><th className="py-2">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.referrals.map((referral) => (
                    <tr key={referral.id} className="border-b last:border-0">
                      <td className="py-2 pr-3"><Link href={`/studio/clients/${referral.friend.id}`} className="font-medium text-gray-900 hover:underline">{referral.friend.name}</Link></td>
                      <td className="py-2 pr-3"><Link href={`/studio/clients/${referral.referrer.id}`} className="text-gray-700 hover:underline">{referral.referrer.name}</Link></td>
                      <td className="py-2 pr-3 text-gray-600">{new Date(referral.joinedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</td>
                      <td className="py-2">
                        <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${referral.status === "REWARDED" ? "bg-green-50 text-green-700" : referral.status === "QUALIFIED" ? "bg-violet-50 text-violet-700" : "bg-gray-100 text-gray-600"}`}>
                          {referral.statusLabel}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
