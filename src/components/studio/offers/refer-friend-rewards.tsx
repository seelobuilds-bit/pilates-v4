"use client"

import { FlaskConical, Loader2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { toMajorCurrencyAmount } from "@/lib/currency-minor-units"
import { formatCurrency } from "@/lib/utils"

// Refer a friend: the extra reward when a friend buys a class pack or membership, and the A/B split test.
// Used by refer-friend-section.tsx.

export type PurchaseType = "SINGLE" | "INTRO" | "PACK" | "MEMBERSHIP"

export const PURCHASE_TYPES: ReadonlyArray<{ value: PurchaseType; label: string }> = [
  { value: "SINGLE", label: "Drop-in classes" },
  { value: "INTRO", label: "Intro offer" },
  { value: "PACK", label: "Class packs" },
  { value: "MEMBERSHIP", label: "Memberships" },
]

type ChoiceView = { rewardType: "FREE_CLASS" | "PERCENT_OFF"; rewardPercentOff: number | null; rewardAppliesTo: PurchaseType[]; freeClasses: number; label: string }
type TiersView = { pack: ChoiceView | null; membership: ChoiceView | null } | null
type SideResults = {
  membersShared: number
  friendsJoined: number
  friendsBought: number
  friendsBoughtPackOrMembership: number
  money: Record<string, number>
  rewardsGiven: number
  rewardsUsed: number
}
export type RewardOptionsView = {
  ready: boolean
  /** The extra reward's own database update has run (until then it can't be switched on). */
  extraRewardsReady?: boolean
  baseFreeClasses: number
  tiers: TiersView
  versionB: { base: ChoiceView; tiers: TiersView } | null
  offerA: string
  offerB: string | null
  splitTest: { active: boolean; startedAt: string | null; endedAt: string | null; winner: "A" | "B" | null }
  results: { A: SideResults; B: SideResults; verdict: { ready: boolean; leader: "A" | "B" | null; text: string } } | null
}

/** One reward in the form. SAME = "nothing extra" (the extra reward only). */
export type ChoiceForm = { mode: "SAME" | "FREE_CLASS" | "PERCENT_OFF"; freeClasses: string; percentOff: string; appliesTo: PurchaseType[] }
export type TiersForm = { on: boolean; pack: ChoiceForm; membership: ChoiceForm }
export type VersionBForm = { on: boolean; base: ChoiceForm; tiers: TiersForm }

const SAME: ChoiceForm = { mode: "SAME", freeClasses: "1", percentOff: "25", appliesTo: ["SINGLE", "INTRO", "PACK", "MEMBERSHIP"] }

function choiceForm(view: ChoiceView | null, fallback: ChoiceForm = SAME): ChoiceForm {
  if (!view) return { ...fallback, appliesTo: [...fallback.appliesTo] }
  return {
    mode: view.rewardType,
    freeClasses: String(view.freeClasses || 1),
    percentOff: view.rewardPercentOff ? String(view.rewardPercentOff) : "25",
    appliesTo: view.rewardType === "PERCENT_OFF" ? [...view.rewardAppliesTo] : ["SINGLE", "INTRO", "PACK", "MEMBERSHIP"],
  }
}

// Pre-filled when Version B's extra reward is first turned on: 25% off for a pack, 2 free classes for a membership.
const SUGGESTED_PACK: ChoiceForm = { mode: "PERCENT_OFF", freeClasses: "1", percentOff: "25", appliesTo: ["SINGLE", "INTRO", "PACK", "MEMBERSHIP"] }
const SUGGESTED_MEMBERSHIP: ChoiceForm = { mode: "FREE_CLASS", freeClasses: "2", percentOff: "50", appliesTo: ["SINGLE", "INTRO", "PACK", "MEMBERSHIP"] }

export function tiersForm(view: TiersView): TiersForm {
  if (!view) return { on: false, pack: { ...SUGGESTED_PACK, appliesTo: [...SUGGESTED_PACK.appliesTo] }, membership: { ...SUGGESTED_MEMBERSHIP, appliesTo: [...SUGGESTED_MEMBERSHIP.appliesTo] } }
  return { on: true, pack: choiceForm(view.pack), membership: choiceForm(view.membership) }
}

export function versionBForm(view: RewardOptionsView["versionB"]): VersionBForm {
  return {
    on: Boolean(view),
    base: choiceForm(view?.base ?? null, { mode: "FREE_CLASS", freeClasses: "1", percentOff: "20", appliesTo: ["SINGLE", "INTRO", "PACK", "MEMBERSHIP"] }),
    // Version B starts with an extra reward for class packs and memberships.
    tiers: view ? tiersForm(view.tiers) : { ...tiersForm(null), on: true },
  }
}

function choiceBody(choice: ChoiceForm) {
  if (choice.mode === "SAME") return null
  return { rewardType: choice.mode, freeClasses: choice.freeClasses, rewardPercentOff: choice.percentOff, rewardAppliesTo: choice.appliesTo }
}

export function tiersBody(tiers: TiersForm) {
  return { on: tiers.on, pack: choiceBody(tiers.pack), membership: choiceBody(tiers.membership) }
}

export function versionBBody(form: VersionBForm) {
  return form.on ? { base: choiceBody(form.base), tiers: tiersBody(form.tiers) } : null
}

/** Free class(es) or a % off, with "nothing extra" for the extra reward. */
export function RewardChoiceEditor({ name, value, onChange, allowSame }: { name: string; value: ChoiceForm; onChange: (next: ChoiceForm) => void; allowSame?: boolean }) {
  const modes: Array<[ChoiceForm["mode"], string]> = [
    ...(allowSame ? ([["SAME", "Nothing extra"]] as Array<[ChoiceForm["mode"], string]>) : []),
    ["FREE_CLASS", "Free classes"],
    ["PERCENT_OFF", "Money off (%)"],
  ]
  const toggle = (type: PurchaseType) =>
    onChange({ ...value, appliesTo: value.appliesTo.includes(type) ? value.appliesTo.filter((item) => item !== type) : [...value.appliesTo, type] })
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-4">
        {modes.map(([mode, label]) => (
          <label key={mode} className="flex items-center gap-2 text-sm">
            <input type="radio" name={name} checked={value.mode === mode} onChange={() => onChange({ ...value, mode })} />
            {label}
          </label>
        ))}
      </div>
      {value.mode === "FREE_CLASS" ? (
        <div className="flex items-center gap-2 text-sm">
          <Input aria-label="How many free classes" className="w-20" type="number" min={1} max={5} value={value.freeClasses} onChange={(event) => onChange({ ...value, freeClasses: event.target.value })} />
          <span className="text-gray-600">free {value.freeClasses === "1" ? "class" : "classes"} (one code that works that many times)</span>
        </div>
      ) : null}
      {value.mode === "PERCENT_OFF" ? (
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <div className="flex items-center gap-2">
            <Input aria-label="% off" className="w-20" type="number" min={1} max={99} value={value.percentOff} onChange={(event) => onChange({ ...value, percentOff: event.target.value })} />
            <span className="text-gray-600">% off. They can use it on:</span>
          </div>
          {PURCHASE_TYPES.map((type) => (
            <label key={type.value} className="flex items-center gap-2">
              <input type="checkbox" checked={value.appliesTo.includes(type.value)} onChange={() => toggle(type.value)} />
              {type.label}
            </label>
          ))}
        </div>
      ) : null}
    </div>
  )
}

const ALL_PURCHASES: PurchaseType[] = ["SINGLE", "INTRO", "PACK", "MEMBERSHIP"]

// The ready-made extra rewards in the owner's one drop-down. Each gives the same reward for a class
// pack and for a membership.
const EXTRA_REWARD_PRESETS: ReadonlyArray<{ value: string; label: string; choice: ChoiceForm }> = [
  { value: "free:1", label: "a free class", choice: { mode: "FREE_CLASS", freeClasses: "1", percentOff: "25", appliesTo: ALL_PURCHASES } },
  { value: "free:2", label: "2 free classes", choice: { mode: "FREE_CLASS", freeClasses: "2", percentOff: "25", appliesTo: ALL_PURCHASES } },
  { value: "percent:25", label: "25% off", choice: { mode: "PERCENT_OFF", freeClasses: "1", percentOff: "25", appliesTo: ALL_PURCHASES } },
  { value: "percent:50", label: "50% off", choice: { mode: "PERCENT_OFF", freeClasses: "1", percentOff: "50", appliesTo: ALL_PURCHASES } },
]

function sameChoice(left: ChoiceForm, right: ChoiceForm) {
  if (left.mode !== right.mode) return false
  if (left.mode === "FREE_CLASS") return Number(left.freeClasses) === Number(right.freeClasses)
  if (left.mode === "PERCENT_OFF") {
    return Number(left.percentOff) === Number(right.percentOff) && ALL_PURCHASES.every((type) => left.appliesTo.includes(type) === right.appliesTo.includes(type))
  }
  return true
}

/** Which drop-down choice the saved extra reward is: "none", a ready-made one, or "custom". */
export function extraRewardValue(tiers: TiersForm) {
  if (!tiers.on) return "none"
  const preset = EXTRA_REWARD_PRESETS.find((item) => sameChoice(item.choice, tiers.pack) && sameChoice(item.choice, tiers.membership))
  return preset ? preset.value : "custom"
}

/** The extra reward for a drop-down choice. "custom" keeps what is saved. */
export function extraRewardTiers(value: string, current: TiersForm): TiersForm {
  if (value === "none") return { ...current, on: false }
  const preset = EXTRA_REWARD_PRESETS.find((item) => item.value === value)
  if (!preset) return current
  const copy = (): ChoiceForm => ({ ...preset.choice, appliesTo: [...preset.choice.appliesTo] })
  return { on: true, pack: copy(), membership: copy() }
}

/** One sentence: "The first time the friend buys a class pack or membership, the member also gets [nothing extra]." */
export function ExtraRewardSentence({ id, value, onChange }: { id: string; value: TiersForm; onChange: (next: TiersForm) => void }) {
  const selected = extraRewardValue(value)
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="flex flex-wrap items-center gap-x-2 gap-y-2 text-sm text-gray-900">
        <span>The first time the friend buys a class pack or membership, the member also gets</span>
        <select
          id={id}
          className="h-9 rounded-md border border-gray-200 bg-white px-2 text-sm"
          value={selected}
          onChange={(event) => onChange(extraRewardTiers(event.target.value, value))}
        >
          <option value="none">nothing extra</option>
          {EXTRA_REWARD_PRESETS.map((preset) => (
            <option key={preset.value} value={preset.value}>{preset.label}</option>
          ))}
          {selected === "custom" ? <option value="custom">your own set-up (kept as it is)</option> : null}
        </select>
      </label>
      <p className="text-xs text-gray-500">Once per friend. Special offers don&apos;t count.</p>
    </div>
  )
}

/** "Also give an extra reward when a friend buys a class pack or membership" (Version B). */
export function RewardTiersEditor({ name, value, onChange, disabled }: { name: string; value: TiersForm; onChange: (next: TiersForm) => void; disabled?: boolean }) {
  return (
    <div className="space-y-3 rounded-xl border border-gray-200 p-4">
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" disabled={disabled} checked={value.on} onChange={(event) => onChange({ ...value, on: event.target.checked })} />
        <span>
          <span className="block font-semibold text-gray-900">Also give an extra reward when a friend buys a class pack or membership</span>
          <span className="block text-xs text-gray-500">Once per friend, on top of the normal reward. Special offers don&apos;t count.</span>
        </span>
      </label>
      {value.on ? (
        <div className="space-y-4 pl-6">
          <div className="space-y-2">
            <p className="text-sm font-medium text-gray-800">If the friend buys a class pack, the member also gets</p>
            <RewardChoiceEditor name={`${name}-pack`} allowSame value={value.pack} onChange={(pack) => onChange({ ...value, pack })} />
          </div>
          <div className="space-y-2">
            <p className="text-sm font-medium text-gray-800">If the friend buys a membership, the member also gets</p>
            <RewardChoiceEditor name={`${name}-membership`} allowSame value={value.membership} onChange={(membership) => onChange({ ...value, membership })} />
          </div>
          <p className="text-xs text-gray-500">If they have bought both by the time it is sent, the membership one is given.</p>
        </div>
      ) : null}
    </div>
  )
}

function money(values: Record<string, number>) {
  const entries = Object.entries(values).filter(([, amount]) => amount > 0)
  return entries.length ? entries.map(([currency, amount]) => formatCurrency(toMajorCurrencyAmount(amount, currency), currency, "en-IE")).join(" · ") : "Nothing yet"
}

function day(value: string | null) {
  return value ? new Date(value).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : ""
}

/** Version B, starting and ending the test, and the A vs B results box. */
export function SplitTestCard({
  options,
  versionB,
  onVersionBChange,
  busy,
  error,
  onStart,
  onEnd,
}: {
  options: RewardOptionsView
  versionB: VersionBForm
  onVersionBChange: (next: VersionBForm) => void
  busy: boolean
  error: string | null
  onStart: () => void
  onEnd: (winner: "A" | "B") => void
}) {
  const test = options.splitTest
  const results = options.results
  const rows: Array<[string, (side: SideResults) => string | number]> = [
    ["Members whose link was opened", (side) => side.membersShared],
    ["Friends who joined", (side) => side.friendsJoined],
    ["Friends who bought anything", (side) => side.friendsBought],
    ["Friends who bought a pack or membership", (side) => side.friendsBoughtPackOrMembership],
    ["Money friends spent", (side) => money(side.money)],
    ["Rewards given (normal and extra)", (side) => side.rewardsGiven],
    ["Rewards used", (side) => side.rewardsUsed],
  ]
  return (
    <Card className="border-0 shadow-sm" data-testid="referral-split-test">
      <CardContent className="space-y-5 p-5 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-amber-100">
              <FlaskConical className="h-5 w-5 text-amber-700" />
            </div>
            <div>
              <h3 className="font-semibold text-gray-900">Split test</h3>
              <p className="text-sm text-gray-500">Try two rewards side by side. Half your members get Version A (your programme above), half get Version B.</p>
            </div>
          </div>
          <Badge variant={test.active ? "default" : "outline"} className="w-fit rounded-full">
            {test.active ? `Running since ${day(test.startedAt)}` : "Off"}
          </Badge>
        </div>

        {!options.ready ? (
          <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">Extra rewards and split tests need a database update before they can be used. Please contact CURRENT.</p>
        ) : (
          <>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" disabled={test.active} checked={versionB.on} onChange={(event) => onVersionBChange({ ...versionB, on: event.target.checked })} />
              <span>
                <span className="block font-semibold text-gray-900">Set up Version B</span>
                <span className="block text-xs text-gray-500">Only the reward changes. Who counts, how many friends, how long rewards last and your messages stay the same for both.</span>
              </span>
            </label>
            {versionB.on ? (
              <div className="space-y-4 pl-6">
                <div className="space-y-2">
                  <Label>Version B: what the member gets</Label>
                  <RewardChoiceEditor name="referral-b-base" value={versionB.base} onChange={(base) => onVersionBChange({ ...versionB, base })} />
                </div>
                <RewardTiersEditor name="referral-b-tiers" value={versionB.tiers} onChange={(tiers) => onVersionBChange({ ...versionB, tiers })} />
                {options.offerB ? <p className="text-sm text-gray-500">Version B members read: &quot;{options.offerB}&quot;</p> : null}
              </div>
            ) : null}

            {error ? <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
            {test.active ? (
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-sm text-gray-700">End the test and move everyone to:</span>
                <Button type="button" variant="outline" disabled={busy} onClick={() => onEnd("A")}>Version A wins</Button>
                <Button type="button" variant="outline" disabled={busy} onClick={() => onEnd("B")}>Version B wins</Button>
                {busy ? <Loader2 className="h-4 w-4 animate-spin text-gray-500" /> : null}
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-3">
                <Button type="button" disabled={busy || !versionB.on} onClick={onStart}>
                  {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FlaskConical className="mr-2 h-4 w-4" />}
                  Save and start the test
                </Button>
                <span className="text-xs text-gray-500">Members are split 50/50 and stay in their version until the test ends.</span>
              </div>
            )}
            {!test.active && test.endedAt && test.winner ? (
              <p className="text-sm text-gray-600">The last test ended on {day(test.endedAt)}. Version {test.winner} won, so everyone now gets it.</p>
            ) : null}

            {results ? (
              <div className="space-y-3">
                <h4 className="text-sm font-semibold text-gray-900">{test.active ? "Results so far" : "Results of the last test"} (friends who joined since {day(test.startedAt)})</h4>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left text-xs uppercase tracking-wide text-gray-500">
                        <th className="py-2 pr-3"></th><th className="py-2 pr-3 text-right">Version A</th><th className="py-2 text-right">Version B</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map(([label, value]) => (
                        <tr key={label} className="border-b last:border-0">
                          <td className="py-2 pr-3 text-gray-700">{label}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{value(results.A)}</td>
                          <td className="py-2 text-right tabular-nums">{value(results.B)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className={`rounded-lg p-3 text-sm ${results.verdict.ready ? "bg-violet-50 text-violet-800" : "bg-gray-50 text-gray-700"}`}>{results.verdict.text}</p>
              </div>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  )
}
