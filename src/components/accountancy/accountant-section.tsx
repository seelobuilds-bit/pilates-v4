"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import type { AccountantSettingsValue, AccountantTabData } from "@/lib/accountancy/accountant-settings"
import { type AccountantDraft, AccountantForm } from "./accountant/accountant-form"
import { type SendMode, SendButtons } from "./accountant/send-buttons"
import { SendHistory } from "./accountant/send-history"
import { SendingStatus } from "./accountant/sending-status"
import { ACCOUNTANCY_API, type AccountancySectionProps } from "./types"
import { friendlyErrorMessage } from "@/lib/plain-words"

// Reports > Accountancy > Accountant. The monthly email to your accountant: last month's figures,
// statements, spreadsheets and receipts, on the day you choose. Off until the owner switches it on.

const API = `${ACCOUNTANCY_API}/accountant`

function toDraft(settings: AccountantSettingsValue): AccountantDraft {
  return {
    accountantName: settings.accountantName ?? "",
    accountantEmails: settings.accountantEmails,
    sendDay: settings.sendDay,
    includeReceipts: settings.includeReceipts,
    copyOwner: settings.copyOwner,
  }
}

/** What Save sends. Never includes the on/off switch, which has its own button. */
function toSaved(draft: AccountantDraft) {
  return {
    accountantName: draft.accountantName,
    accountantEmails: draft.accountantEmails.map((email) => email.trim()).filter(Boolean),
    sendDay: draft.sendDay,
    includeReceipts: draft.includeReceipts,
    copyOwner: draft.copyOwner,
  }
}

function sameDraft(a: AccountantDraft, b: AccountantDraft) {
  return JSON.stringify(toSaved(a)) === JSON.stringify(toSaved(b))
}

async function readError(response: Response, fallback: string) {
  const body = (await response.json().catch(() => null)) as { error?: string } | null
  return body?.error || fallback
}

type Message = { tone: "ok" | "error"; text: string }

function StatusLine({ message }: { message: Message | null }) {
  if (!message) return null
  return (
    <p role="status" className={message.tone === "ok" ? "text-sm text-emerald-700" : "text-sm text-red-700"}>
      {message.text}
    </p>
  )
}

export function AccountantSection({ businesses }: AccountancySectionProps) {
  const [data, setData] = useState<AccountantTabData | null>(null)
  const [draft, setDraft] = useState<AccountantDraft | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [sending, setSending] = useState<SendMode | null>(null)
  const [saveMessage, setSaveMessage] = useState<Message | null>(null)
  const [sendMessage, setSendMessage] = useState<Message | null>(null)

  const apply = useCallback((next: AccountantTabData, keepDraft = false) => {
    setData(next)
    if (!keepDraft) setDraft(toDraft(next.settings))
  }, [])

  const load = useCallback(
    async (keepDraft = false) => {
      setLoadError(null)
      try {
        const response = await fetch(API, { cache: "no-store" })
        if (!response.ok) throw new Error(await readError(response, "Your accountant settings could not be loaded."))
        apply((await response.json()) as AccountantTabData, keepDraft)
      } catch (error) {
        if (!keepDraft) setLoadError(friendlyErrorMessage(error, "Your accountant settings could not be loaded."))
      }
    },
    [apply]
  )

  useEffect(() => {
    void load()
  }, [load])

  const saved = useMemo(() => (data ? toDraft(data.settings) : null), [data])
  const hasUnsavedChanges = Boolean(draft && saved && !sameDraft(draft, saved))

  const put = async (body: Record<string, unknown>, fallback: string) => {
    const response = await fetch(API, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    if (!response.ok) throw new Error(await readError(response, fallback))
    return (await response.json()) as AccountantTabData
  }

  const save = async () => {
    if (!draft) return
    setSaving(true)
    setSaveMessage(null)
    try {
      apply(await put(toSaved(draft), "Your changes could not be saved."))
      setSaveMessage({ tone: "ok", text: "Saved." })
    } catch (error) {
      setSaveMessage({ tone: "error", text: friendlyErrorMessage(error, "Your changes could not be saved.") })
    } finally {
      setSaving(false)
    }
  }

  const switchSending = async (isEnabled: boolean) => {
    setSwitching(true)
    setSaveMessage(null)
    try {
      // Only the switch is sent, so unsaved edits in the form stay as they are.
      apply(await put({ isEnabled }, "That didn't work. Please try again."), true)
      setSaveMessage({ tone: "ok", text: isEnabled ? "Switched on." : "Switched off. Nothing will be sent to your accountant." })
      return true
    } catch (error) {
      setSaveMessage({ tone: "error", text: friendlyErrorMessage(error, "That didn't work. Please try again.") })
      return false
    } finally {
      setSwitching(false)
    }
  }

  const send = async (mode: SendMode, month: string) => {
    setSending(mode)
    setSendMessage(null)
    try {
      const response = await fetch(`${API}/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, month }),
      })
      if (!response.ok) throw new Error(await readError(response, "The email could not be sent."))
      const body = (await response.json()) as { sentTo?: string[] }
      const to = body.sentTo?.join(", ")
      setSendMessage({ tone: "ok", text: mode === "test" ? `Test sent to ${to ?? "you"}.` : `Sent to ${to ?? "your accountant"}.` })
      return true
    } catch (error) {
      setSendMessage({ tone: "error", text: friendlyErrorMessage(error, "The email could not be sent.") })
      return false
    } finally {
      setSending(null)
      void load(true)
    }
  }

  if (loadError) {
    return (
      <Card className="border-0 shadow-sm">
        <CardContent className="space-y-3 p-6 text-sm text-gray-700">
          <p>{loadError}</p>
          <Button variant="outline" size="sm" onClick={() => void load()}>
            Try again
          </Button>
        </CardContent>
      </Card>
    )
  }
  if (!data || !draft) {
    return (
      <Card className="border-0 shadow-sm">
        <CardContent className="flex items-center gap-2 p-6 text-sm text-gray-500">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading
        </CardContent>
      </Card>
    )
  }

  const recipients = [...data.settings.accountantEmails]
  if (data.settings.copyOwner && data.ownerEmail && !recipients.includes(data.ownerEmail)) recipients.push(data.ownerEmail)
  const locked = !data.schemaReady

  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-600">
        Once a month CURRENT can email your accountant last month&apos;s figures, sales statements, spreadsheets and receipts
        {businesses.length > 1 ? `, with each of your ${businesses.length} businesses kept separate` : ""}.
      </p>

      {locked ? (
        <p className="rounded-xl border border-gray-200 bg-white p-4 text-sm text-gray-700">{data.nextSendText}</p>
      ) : (
        <SendingStatus
          isEnabled={data.settings.isEnabled}
          recipients={recipients}
          hasSavedEmails={data.settings.accountantEmails.length > 0}
          sendDay={data.settings.sendDay}
          nextSendText={data.nextSendText}
          nextSendTextIfOn={data.nextSendTextIfOn}
          hasUnsavedChanges={hasUnsavedChanges}
          disabled={locked || saving}
          switching={switching}
          onSwitch={switchSending}
        />
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card className="border-0 shadow-sm">
          <CardContent className="space-y-5 p-5 sm:p-6">
            <h3 className="font-semibold text-gray-900">Your accountant</h3>
            <AccountantForm draft={draft} ownerEmail={data.ownerEmail} disabled={locked || saving || switching} onChange={setDraft} />
            <div className="flex flex-wrap items-center gap-3 border-t border-gray-100 pt-4">
              <Button disabled={locked || saving || switching || !hasUnsavedChanges} onClick={() => void save()}>
                {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                Save
              </Button>
              {hasUnsavedChanges ? (
                <Button variant="ghost" disabled={saving} onClick={() => saved && setDraft(saved)}>
                  Undo changes
                </Button>
              ) : null}
              <StatusLine message={saveMessage} />
            </div>
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card className="border-0 shadow-sm">
            <CardContent className="space-y-3 p-5 sm:p-6">
              <h3 className="font-semibold text-gray-900">Send a month by hand</h3>
              <SendButtons
                months={data.months}
                testEmail={data.testEmail}
                recipients={recipients}
                isEnabled={data.settings.isEnabled}
                hasUnsavedChanges={hasUnsavedChanges}
                busy={data.sending && sending === null}
                disabled={locked}
                sending={sending}
                history={data.history}
                onSend={send}
              />
              <StatusLine message={sendMessage} />
            </CardContent>
          </Card>

          <Card className="border-0 shadow-sm">
            <CardContent className="space-y-2 p-5 sm:p-6">
              <h3 className="font-semibold text-gray-900">Sent so far</h3>
              <SendHistory items={data.history} />
            </CardContent>
          </Card>
        </div>
      </div>
      <p className="text-xs text-gray-500">Card fees are not in the pack; they are on your Stripe statement.</p>
    </div>
  )
}
