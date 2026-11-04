"use client"

import { Plus, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import {
  ACCOUNTANT_MAX_EMAILS,
  ACCOUNTANT_SEND_DAY_MAX,
  ACCOUNTANT_SEND_DAY_MIN,
  type AccountantSettingsValue,
  ordinalDay,
} from "@/lib/accountancy/accountant-settings"

// Who the accountant is, when the pack goes and what is in it. Editing only changes the draft;
// the section saves it.

export type AccountantDraft = Omit<AccountantSettingsValue, "accountantName"> & { accountantName: string }

const DAYS = Array.from({ length: ACCOUNTANT_SEND_DAY_MAX - ACCOUNTANT_SEND_DAY_MIN + 1 }, (_, index) => index + ACCOUNTANT_SEND_DAY_MIN)

function SwitchRow(props: { id: string; label: string; hint: string; checked: boolean; disabled?: boolean; onChange: (value: boolean) => void }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="space-y-0.5">
        <Label htmlFor={props.id} className="text-sm font-medium text-gray-900">
          {props.label}
        </Label>
        <p className="text-xs text-gray-500">{props.hint}</p>
      </div>
      <Switch id={props.id} checked={props.checked} disabled={props.disabled} onCheckedChange={props.onChange} />
    </div>
  )
}

export function AccountantForm(props: {
  draft: AccountantDraft
  ownerEmail: string | null
  disabled: boolean
  onChange: (next: AccountantDraft) => void
}) {
  const { draft, onChange } = props
  const set = <K extends keyof AccountantDraft>(key: K, value: AccountantDraft[K]) => onChange({ ...draft, [key]: value })
  const emails = draft.accountantEmails.length > 0 ? draft.accountantEmails : [""]

  const setEmail = (index: number, value: string) => {
    const next = [...emails]
    next[index] = value
    set("accountantEmails", next)
  }
  const removeEmail = (index: number) => set("accountantEmails", emails.filter((_, position) => position !== index))

  return (
    <div className="space-y-5">
      <SwitchRow
        id="accountant-enabled"
        label="Send it every month"
        hint="Off until you switch it on. Nothing goes to your accountant while it's off."
        checked={draft.isEnabled}
        disabled={props.disabled}
        onChange={(value) => set("isEnabled", value)}
      />

      <div className="space-y-1.5">
        <Label htmlFor="accountant-name">Accountant&apos;s name</Label>
        <Input
          id="accountant-name"
          value={draft.accountantName}
          placeholder="e.g. Sinead Byrne"
          maxLength={120}
          disabled={props.disabled}
          onChange={(event) => set("accountantName", event.target.value)}
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="accountant-email-0">Email {emails.length > 1 ? "addresses" : "address"}</Label>
        <div className="space-y-2">
          {emails.map((email, index) => (
            <div key={index} className="flex gap-2">
              <Input
                id={`accountant-email-${index}`}
                type="email"
                inputMode="email"
                autoComplete="off"
                value={email}
                placeholder="accounts@example.com"
                disabled={props.disabled}
                onChange={(event) => setEmail(index, event.target.value)}
              />
              {emails.length > 1 ? (
                <Button type="button" variant="ghost" size="icon" aria-label="Remove this address" disabled={props.disabled} onClick={() => removeEmail(index)}>
                  <X className="h-4 w-4" />
                </Button>
              ) : null}
            </div>
          ))}
        </div>
        {emails.length < ACCOUNTANT_MAX_EMAILS ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="px-2 text-violet-700 hover:text-violet-800"
            disabled={props.disabled}
            onClick={() => set("accountantEmails", [...emails, ""])}
          >
            <Plus className="mr-1 h-4 w-4" />
            Add another address
          </Button>
        ) : null}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="accountant-day">Day of the month</Label>
        <Select value={String(draft.sendDay)} disabled={props.disabled} onValueChange={(value) => set("sendDay", Number(value))}>
          <SelectTrigger id="accountant-day" className="w-full sm:w-48">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {DAYS.map((day) => (
              <SelectItem key={day} value={String(day)}>
                The {ordinalDay(day)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-gray-500">On the {ordinalDay(draft.sendDay)} we send last month&apos;s pack.</p>
      </div>

      <SwitchRow
        id="accountant-receipts"
        label="Attach receipts"
        hint="The month's receipts go in the email. Very large ones are listed by name instead."
        checked={draft.includeReceipts}
        disabled={props.disabled}
        onChange={(value) => set("includeReceipts", value)}
      />
      <SwitchRow
        id="accountant-copy"
        label="Send a copy to me"
        hint={props.ownerEmail ? `You get the same email at ${props.ownerEmail}.` : "You get the same email."}
        checked={draft.copyOwner}
        disabled={props.disabled}
        onChange={(value) => set("copyOwner", value)}
      />
    </div>
  )
}
