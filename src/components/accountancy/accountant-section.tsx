"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { CalendarClock, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import type { AccountantSettingsValue, AccountantTabData } from "@/lib/accountancy/accountant-settings"
import { type AccountantDraft, AccountantForm } from "./accountant/accountant-form"
import { SendButtons } from "./accountant/send-buttons"
import { SendHistory } from "./accountant/send-history"
import { ACCOUNTANCY_API, type AccountancySectionProps } from "./types"

// Reports > Accountancy > Accountant. The monthly email to your accountant: last month's figures,
// statements, spreadsheets and receipts, on the day you choose.

const API = `${ACCOUNTANCY_API}/accountant`

function toDraft(settings: AccountantSettingsValue): AccountantDraft {
  return { ...settings, accountantName: settings.accountantName ?? "" }
}

function toSaved(draft: AccountantDraft) {
  return { ...draft, accountantEmails: draft.accountantEmails.map((email) => email.trim()).filter(Boolean) }
}

function sameDraft(a: AccountantDraft, b: AccountantDraft) {
  return JSON.stringify(toSaved(a)) === JSON.stringify(toSaved(b))
}

async function readError(response: Response, fallback: string) {
  const body = (await response.json().catch(() => null)) as { error?: string } | null
  return body?.error || fallback
}

export function AccountantSection({ businesses }: AccountancySectionProps) {
  const [data, setData] = useState<AccountantTabData | null>(null)
  const [draft, setDraft] = useState<AccountantDraft | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [sending, setSending] = useState<"test" | "now" | null>(null)
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null)

  const apply = useCallback((next: AccountantTabData) => {
    setData(next)
    setDraft(toDraft(next.settings))
  }, [])

  const load = useCallback(async () => {
    setLoadError(null)
    try {
      const response = await fetch(API, { cache: "no-store" })
      if (!response.ok) throw new Error(await readError(response, "Your accountant settings could not be loaded."))
      apply((await response.json()) as AccountantTabData)
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Your accountant settings could not be loaded.")
    }
  }, [apply])

  useEffect(() => {
    void load()
  }, [load])

  const saved = useMemo(() => (data ? toDraft(data.settings) : null), [data])
  const hasUnsavedChanges = Boolean(draft && saved && !sameDraft(draft, saved))

  const save = async () => {
    if (!draft) return
    setSaving(true)
    setMessage(null)
    try {
      const response = await fetch(API, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(toSaved(draft)),
      })
      if (!response.ok) throw new Error(await readError(response, "Your changes could not be saved."))
      apply((await response.json()) as AccountantTabData)
      setMessage({ tone: "ok", text: "Saved." })
    } catch (error) {
      setMessage({ tone: "error", text: error instanceof Error ? error.message : "Your changes could not be saved." })
    } finally {
      setSaving(false)
    }
  }

  const send = async (mode: "test" | "now") => {
    setSending(mode)
    setMessage(null)
    try {
      const response = await fetch(`${API}/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode }),
      })
      if (!response.ok) throw new Error(await readError(response, "The email could not be sent."))
      const body = (await response.json()) as { sentTo?: string[] }
      setMessage({
        tone: "ok",
        text: mode === "test" ? `Test sent to ${body.sentTo?.join(", ") ?? "you"}.` : `Sent to ${body.sentTo?.join(", ") ?? "your accountant"}.`,
      })
      return true
    } catch (error) {
      setMessage({ tone: "error", text: error instanceof Error ? error.message : "The email could not be sent." })
      return false
    } finally {
      setSending(null)
      void load()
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
        Once a month we email your accountant last month&apos;s figures, statements, spreadsheets and receipts
        {businesses.length > 1 ? `, with each of your ${businesses.length} businesses kept separate` : ""}.
      </p>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card className="border-0 shadow-sm">
          <CardContent className="space-y-5 p-5 sm:p-6">
            <div className="flex items-start gap-2 rounded-lg bg-violet-50 px-3 py-2.5 text-sm text-violet-900">
              <CalendarClock className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{data.nextSendText}</span>
            </div>
            <AccountantForm draft={draft} ownerEmail={data.ownerEmail} disabled={locked || saving} onChange={setDraft} />
            <div className="flex flex-wrap items-center gap-3 border-t border-gray-100 pt-4">
              <Button disabled={locked || saving || !hasUnsavedChanges} onClick={() => void save()}>
                {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                Save
              </Button>
              {hasUnsavedChanges ? (
                <Button variant="ghost" disabled={saving} onClick={() => saved && setDraft(saved)}>
                  Undo changes
                </Button>
              ) : null}
            </div>
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card className="border-0 shadow-sm">
            <CardContent className="space-y-3 p-5 sm:p-6">
              <h3 className="font-semibold text-gray-900">Send {data.lastMonthLabel}&apos;s pack</h3>
              <SendButtons
                lastMonthLabel={data.lastMonthLabel}
                ownerEmail={data.ownerEmail}
                recipients={recipients}
                hasUnsavedChanges={hasUnsavedChanges}
                disabled={locked}
                sending={sending}
                onSend={send}
              />
            </CardContent>
          </Card>

          {message ? (
            <p role="status" className={message.tone === "ok" ? "text-sm text-emerald-700" : "text-sm text-red-700"}>
              {message.text}
            </p>
          ) : null}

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
