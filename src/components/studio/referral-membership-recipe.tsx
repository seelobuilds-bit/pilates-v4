"use client"

import { useEffect, useMemo, useState } from "react"
import { HeartHandshake, Loader2 } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  REFERRAL_MEMBERSHIP_TIMINGS,
  findChangedReferralMembershipGroup,
  findReferralMembershipGroup,
  offerBlocksGroup,
  referralMembershipCodeLink,
  referralMembershipTiming,
  type ReferralMembershipGroupOption,
  type ReferralMembershipTiming,
} from "@/lib/marketing/referral-membership-recipe"

type SegmentOption = { id: string; name: string; clientCount: number; rules?: ReferralMembershipGroupOption["rules"] }

type OfferOption = { id: string; name: string; url: string; state: string; audience?: string; segmentIds?: string[] }
type CodeOption = { id: string; code: string; name: string; active: boolean; appliesTo?: string[]; newClientsOnly?: boolean; endsAt?: string | null }

const NO_OFFER = "none"

/**
 * The set-up box on the automation builder for the ready-made "membership offer for friends and
 * affiliate sign-ups" email: when it sends (which ready-made group it watches) and which of the
 * studio's offer links or discount codes the button uses. Everything below it is the normal builder.
 */
export function ReferralMembershipRecipe({
  segments,
  selectedSegmentIds,
  timing,
  onTimingChange,
  onGroupCreated,
  onOfferUrlChange,
}: {
  segments: readonly SegmentOption[]
  selectedSegmentIds: readonly string[]
  timing: ReferralMembershipTiming
  onTimingChange: (timing: ReferralMembershipTiming) => void
  onGroupCreated: (segment: SegmentOption) => void
  onOfferUrlChange: (url: string | null) => void
}) {
  const [offers, setOffers] = useState<OfferOption[]>([])
  const [codes, setCodes] = useState<CodeOption[]>([])
  const [subdomain, setSubdomain] = useState("")
  const [choice, setChoice] = useState(NO_OFFER)
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const readJson = (url: string) =>
      fetch(url, { cache: "no-store" })
        .then((response) => (response.ok ? response.json() : null))
        .catch(() => null)
    void Promise.all([readJson("/api/studio/offers"), readJson("/api/studio/promotions"), readJson("/api/studio/settings")]).then(
      ([offerData, codeData, settings]) => {
        if (cancelled) return
        setOffers(
          (Array.isArray(offerData?.offers) ? (offerData.offers as OfferOption[]) : []).filter(
            (offer) => offer.state !== "ENDED" && typeof offer.url === "string"
          )
        )
        setCodes(
          (Array.isArray(codeData?.promotions) ? (codeData.promotions as CodeOption[]) : []).filter(
            (code) => code.active && (!code.endsAt || new Date(code.endsAt).getTime() > Date.now())
          )
        )
        setSubdomain(typeof settings?.subdomain === "string" ? settings.subdomain : "")
      }
    )
    return () => {
      cancelled = true
    }
  }, [])

  const selectedTiming = referralMembershipTiming(timing)
  // Only a group with every ready-made rule counts (see isReferralMembershipGroup), never a name match alone.
  const group = useMemo(() => findReferralMembershipGroup(segments, selectedTiming.value), [segments, selectedTiming])
  const changedGroup = useMemo(
    () => (group ? null : findChangedReferralMembershipGroup(segments, selectedTiming.value)),
    [group, segments, selectedTiming]
  )
  const watchingGroup = Boolean(group && selectedSegmentIds.includes(group.id))
  const chosenOffer = choice.startsWith("offer:") ? offers.find((offer) => `offer:${offer.id}` === choice) || null : null
  const chosenCode = choice.startsWith("code:") ? codes.find((code) => `code:${code.id}` === choice) || null : null

  const choose = (value: string) => {
    setChoice(value)
    if (value.startsWith("offer:")) {
      const offer = offers.find((item) => `offer:${item.id}` === value)
      onOfferUrlChange(offer?.url || null)
      return
    }
    if (value.startsWith("code:")) {
      const code = codes.find((item) => `code:${item.id}` === value)
      onOfferUrlChange(
        code && subdomain ? referralMembershipCodeLink({ origin: window.location.origin, subdomain, code: code.code }) : null
      )
      return
    }
    onOfferUrlChange(null)
  }

  const createGroup = async () => {
    setCreating(true)
    setCreateError(null)
    try {
      const preset = selectedTiming.group
      const response = await fetch("/api/studio/segments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: preset.name, description: preset.description, rules: preset.rules }),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok || !data?.segment?.id) {
        setCreateError(data?.error || "The group could not be added. Please try again.")
        return
      }
      onGroupCreated({
        id: data.segment.id,
        name: data.segment.name,
        clientCount: Number(data.segment.clientCount) || 0,
        rules: preset.rules,
      })
    } catch {
      setCreateError("The group could not be added. Please try again.")
    } finally {
      setCreating(false)
    }
  }

  return (
    <Card className="border-0 shadow-sm" data-testid="referral-membership-recipe">
      <CardContent className="space-y-5 p-6">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-rose-100">
            <HeartHandshake className="h-5 w-5 text-rose-600" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-gray-900">Membership offer for friends and affiliate sign-ups</h2>
            <p className="mt-1 text-sm text-gray-500">
              Emails people who came through a friend&apos;s refer-a-friend link or an affiliate link and don&apos;t have a membership
              yet. It stops by itself as soon as they buy a membership. It is saved switched off, so nothing sends until you switch it on.
            </p>
          </div>
        </div>

        <div className="space-y-2">
          <Label>When to send it</Label>
          <div className="grid gap-3 md:grid-cols-2">
            {REFERRAL_MEMBERSHIP_TIMINGS.map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => onTimingChange(option.value)}
                className={`rounded-xl border p-4 text-left transition-all ${
                  option.value === timing
                    ? "border-rose-300 bg-rose-50 shadow-sm"
                    : "border-gray-200 bg-white hover:border-rose-200 hover:bg-rose-50/40"
                }`}
              >
                <p className="text-sm font-semibold text-gray-900">{option.label}</p>
                <p className="mt-1 text-xs text-gray-500">{option.description}</p>
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-lg border border-gray-200 bg-gray-50 p-4 text-sm">
          <p className="font-medium text-gray-900">Group it watches: {selectedTiming.group.name}</p>
          {group ? (
            <p className="mt-1 text-gray-600">
              {group.clientCount === 1 ? "1 person is" : `${group.clientCount} people are`} in it right now. They are not emailed when you
              switch this on; only people who join the group after that are.
              {!watchingGroup ? " Choose it in the trigger settings below." : ""}
            </p>
          ) : (
            <div className="mt-2 space-y-2">
              <p className="text-gray-600">
                {changedGroup
                  ? "Your group with this name has different rules, so it could email people who already have a membership. Add the ready-made one and it is picked for you."
                  : "You don't have this ready-made group yet. Add it and it is picked for you."}
              </p>
              <Button type="button" variant="outline" onClick={() => void createGroup()} disabled={creating}>
                {creating ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                Add this group
              </Button>
              {createError ? <p className="text-xs text-red-600">{createError}</p> : null}
            </div>
          )}
        </div>

        <div className="space-y-2">
          <Label>Offer in the email</Label>
          <Select value={choice} onValueChange={choose}>
            <SelectTrigger aria-label="Offer in the email" className="bg-white">
              <SelectValue placeholder="Pick one of your offers" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_OFFER}>No offer, just a link to book</SelectItem>
              {offers.length > 0 ? (
                <SelectGroup>
                  <div className="px-2 py-1.5 text-xs font-semibold text-gray-500">Offer links</div>
                  {offers.map((offer) => (
                    <SelectItem key={offer.id} value={`offer:${offer.id}`}>
                      {offer.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              ) : null}
              {codes.length > 0 ? (
                <SelectGroup>
                  <div className="px-2 py-1.5 text-xs font-semibold text-gray-500">Discount codes</div>
                  {codes.map((code) => (
                    <SelectItem key={code.id} value={`code:${code.id}`}>
                      {code.code}
                      {code.name && code.name !== code.code ? ` (${code.name})` : ""}
                    </SelectItem>
                  ))}
                </SelectGroup>
              ) : null}
            </SelectContent>
          </Select>
          <p className="text-xs text-gray-500">
            The button in the email opens this offer. Purchases made with it count under &ldquo;Sales after this email&rdquo; and
            &ldquo;Booked from this email&rdquo;, like any other email. Make offers under Marketing, Offers.
          </p>
          {chosenOffer && offerBlocksGroup(chosenOffer, group?.id ?? null) ? (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              This offer is only for people you send it to in a campaign. Automatic emails don&apos;t count, so add the group
              &ldquo;{selectedTiming.group.name}&rdquo; to this offer under Marketing, Offers, or pick an offer open to anyone.
            </p>
          ) : null}
          {chosenCode && chosenCode.appliesTo && !chosenCode.appliesTo.includes("MEMBERSHIP") ? (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              This code doesn&apos;t work on memberships. Pick another code, or change what it works on under Marketing, Offers.
            </p>
          ) : null}
          {chosenCode && !subdomain ? (
            <p className="text-xs text-red-600">Your booking page address couldn&apos;t be loaded, so the code link can&apos;t be added yet.</p>
          ) : null}
        </div>
      </CardContent>
    </Card>
  )
}
