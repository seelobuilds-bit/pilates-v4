"use client"

import { useCallback, useEffect, useState } from "react"
import { AlertCircle, CheckCircle, Loader2, MessageSquare } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { friendlyErrorMessage } from "@/lib/plain-words"

// CURRENT admin > Studios > a studio > Communications: the studio's own Twilio account for texts.

type TextsView = {
  account: {
    state: "not_connected" | "token_unreadable" | "needs_test" | "verified"
    accountSid: string | null
    hasToken: boolean
    tokenStoredSafely: boolean | null
    sender: string | null
    senderKind: "number" | "name" | null
    monthlyLimit: number
    verifiedAt: string | null
    accountLabel: string | null
    accountType: string | null
    connectedAt: string | null
    lastTest: { at: string; to: string | null; status: string | null; error: string | null } | null
  }
  month: {
    month: string
    sent: number
    parts: number
    delivered: number
    failed: number
    byKind: { kind: string; label: string; count: number }[]
    skipped: { reason: string; label: string; count: number }[]
  }
  switches: {
    enabled: boolean
    bookingConfirmations: boolean
    classReminders: boolean
    reminderHoursBefore: number
    waitlistSpots: boolean
    classCancelled: boolean
    marketing: boolean
  }
  inboundUrl: string | null
  liveSending: boolean
  secureStorageReady: boolean
  warnings?: string[]
  error?: string
  schemaPending?: boolean
}

const dateTime = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
const monthName = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" })
const number = (value: number) => value.toLocaleString("en-GB")

function StatusBadge({ state }: { state: TextsView["account"]["state"] }) {
  if (state === "verified") {
    return <Badge className="bg-emerald-100 text-emerald-700"><CheckCircle className="mr-1 h-3 w-3" />Verified</Badge>
  }
  if (state === "needs_test") {
    return <Badge className="bg-amber-100 text-amber-700"><AlertCircle className="mr-1 h-3 w-3" />Connected, needs a test text</Badge>
  }
  if (state === "token_unreadable") {
    return <Badge className="bg-red-100 text-red-700"><AlertCircle className="mr-1 h-3 w-3" />Enter the Auth Token again</Badge>
  }
  return <Badge className="bg-gray-100 text-gray-600">Not connected</Badge>
}

export function StudioTextsPanel({ studioId }: { studioId: string }) {
  const [view, setView] = useState<TextsView | null>(null)
  const [loadError, setLoadError] = useState("")
  const [accountSid, setAccountSid] = useState("")
  const [authToken, setAuthToken] = useState("")
  const [sender, setSender] = useState("")
  const [monthlyLimit, setMonthlyLimit] = useState("")
  const [testTo, setTestTo] = useState("")
  const [busy, setBusy] = useState<"" | "save" | "limit" | "test" | "disconnect">("")
  const [confirmingDisconnect, setConfirmingDisconnect] = useState(false)
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null)

  const apply = useCallback((next: TextsView) => {
    setView(next)
    setAccountSid(next.account.accountSid || "")
    setSender(next.account.sender || "")
    setMonthlyLimit(String(next.account.monthlyLimit))
    setAuthToken("")
  }, [])

  const load = useCallback(async () => {
    setLoadError("")
    try {
      const response = await fetch(`/api/hq/studios/${studioId}/texts`, { cache: "no-store" })
      const payload = await response.json()
      if (!response.ok) throw new Error(payload.error || "Could not load text messages.")
      apply(payload)
    } catch (error) {
      setLoadError(friendlyErrorMessage(error, "Could not load text messages."))
    }
  }, [apply, studioId])

  useEffect(() => {
    void load()
  }, [load])

  async function send(action: "save" | "limit" | "test" | "disconnect") {
    setBusy(action)
    setMessage(null)
    try {
      const request =
        action === "test"
          ? fetch(`/api/hq/studios/${studioId}/texts/test`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ to: testTo }),
            })
          : action === "disconnect"
            ? fetch(`/api/hq/studios/${studioId}/texts`, { method: "DELETE" })
            : fetch(`/api/hq/studios/${studioId}/texts`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(
                  action === "limit"
                    ? { limitOnly: true, monthlyLimit }
                    : { accountSid, authToken, sender, monthlyLimit }
                ),
              })
      const response = await request
      const payload = (await response.json()) as TextsView & { test?: { to: string; logOnly: boolean }; needsTest?: boolean }
      if (payload.account) apply(payload)
      if (!response.ok) throw new Error(payload.error || "That didn't work. Try again.")
      if (action === "test") {
        setMessage({
          type: "success",
          text: payload.test?.logOnly
            ? `Test text written to the log for ${payload.test.to}. This copy of the app never sends real texts, so the account can only be verified from the live site.`
            : `Test text sent to ${payload.test?.to}. The account is verified.`,
        })
      } else if (action === "disconnect") {
        setConfirmingDisconnect(false)
        setMessage({ type: "success", text: "Disconnected. This studio sends no texts until an account is connected again." })
      } else if (action === "limit") {
        setMessage({ type: "success", text: "Monthly limit saved." })
      } else {
        const warnings = payload.warnings?.length ? ` ${payload.warnings.join(" ")}` : ""
        setMessage({
          type: "success",
          text: payload.needsTest
            ? `Twilio accepted the details. Send a test text to finish.${warnings}`
            : `Saved.${warnings}`,
        })
      }
    } catch (error) {
      setMessage({ type: "error", text: friendlyErrorMessage(error, "That didn't work. Try again.") })
    } finally {
      setBusy("")
    }
  }

  if (!view) {
    return (
      <Card className="border-0 shadow-sm">
        <CardContent className="p-6 text-sm text-gray-600">
          {loadError ? (
            <span role="alert" className="text-red-700">{loadError} <button className="underline" onClick={() => void load()}>Try again</button></span>
          ) : (
            <span className="flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" />Loading text messages…</span>
          )}
        </CardContent>
      </Card>
    )
  }

  const { account, month, switches } = view
  const connected = account.state !== "not_connected"
  const limit = account.monthlyLimit || 1
  const used = Math.min(100, Math.round((month.sent / limit) * 100))
  const switchRows = [
    { label: "Booking confirmations", on: switches.bookingConfirmations },
    { label: `Class reminders (${switches.reminderHoursBefore} hours before)`, on: switches.classReminders },
    { label: "Waitlist places", on: switches.waitlistSpots },
    { label: "Class cancelled", on: switches.classCancelled },
    { label: "Marketing", on: switches.marketing },
  ]

  return (
    <Card className="border-0 shadow-sm" data-testid="studio-texts-panel">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-100">
              <MessageSquare className="h-5 w-5 text-emerald-600" />
            </div>
            <div>
              <CardTitle>Text messages</CardTitle>
              <CardDescription>Sent from this studio&apos;s own Twilio account. The studio pays Twilio directly.</CardDescription>
            </div>
          </div>
          <StatusBadge state={account.state} />
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        {!view.liveSending && (
          <div role="status" className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900">
            Test copy of the app: texts are written to the log here and never sent to anyone.
          </div>
        )}
        {!view.secureStorageReady && (
          <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
            Secure storage for texting passwords isn&apos;t set up on this server, so an account can&apos;t be connected here.
          </div>
        )}
        {message && (
          <div role={message.type === "error" ? "alert" : "status"} className={`rounded-lg border p-3 text-sm ${message.type === "error" ? "border-red-200 bg-red-50 text-red-800" : "border-green-200 bg-green-50 text-green-800"}`}>
            {message.text}
          </div>
        )}

        <section className="space-y-4" aria-labelledby="texts-account-heading">
          <h3 id="texts-account-heading" className="text-sm font-semibold text-gray-900">Twilio account</h3>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="texts-account-sid">Account SID</Label>
              <Input id="texts-account-sid" placeholder="AC…" value={accountSid} autoComplete="off" spellCheck={false} onChange={(event) => setAccountSid(event.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="texts-auth-token">Auth Token</Label>
              <Input
                id="texts-auth-token"
                type="password"
                autoComplete="new-password"
                placeholder={account.hasToken && account.state !== "token_unreadable" ? "Saved and locked. Type a new one to replace it" : "From the Twilio console"}
                value={authToken}
                onChange={(event) => setAuthToken(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="texts-sender">Sender</Label>
              <Input id="texts-sender" placeholder="+44 7700 900123 or Reformed" value={sender} onChange={(event) => setSender(event.target.value)} />
              <p className="text-xs text-gray-500">
                A Twilio number lets customers reply and text STOP. A name (up to 11 letters) can&apos;t take replies, and Irish networks need it registered in Twilio first.
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="texts-monthly-limit">Monthly limit (texts)</Label>
              <div className="flex gap-2">
                <Input id="texts-monthly-limit" type="number" inputMode="numeric" min={1} step={1} className="max-w-[10rem]" value={monthlyLimit} onChange={(event) => setMonthlyLimit(event.target.value)} />
                {connected && (
                  <Button variant="outline" size="sm" className="h-10" disabled={busy !== ""} onClick={() => void send("limit")}>
                    {busy === "limit" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}Save limit
                  </Button>
                )}
              </div>
              <p className="text-xs text-gray-500">Texts stop for the rest of the month once this many have gone.</p>
            </div>
          </div>
          {account.accountLabel && (
            <p className="text-sm text-gray-600">
              Connected to Twilio account &ldquo;{account.accountLabel}&rdquo;{account.accountType ? ` (${account.accountType === "Trial" ? "trial" : "full"} account)` : ""}
              {account.connectedAt ? ` on ${dateTime(account.connectedAt)}` : ""}.
            </p>
          )}
          {account.accountType === "Trial" && (
            <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              Twilio trial accounts can only text numbers verified in Twilio, and every text starts with &ldquo;Sent from your Twilio trial account&rdquo;. Upgrade the account before switching texts on.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy !== "" || !view.secureStorageReady} onClick={() => void send("save")}>
              {busy === "save" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              {connected ? "Save account" : "Connect"}
            </Button>
            {connected && !confirmingDisconnect && (
              <Button variant="outline" disabled={busy !== ""} onClick={() => setConfirmingDisconnect(true)}>Disconnect</Button>
            )}
            {confirmingDisconnect && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
                Stop all texts from this studio?
                <Button size="sm" variant="destructive" disabled={busy !== ""} onClick={() => void send("disconnect")}>
                  {busy === "disconnect" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}Yes, disconnect
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setConfirmingDisconnect(false)}>Keep</Button>
              </div>
            )}
          </div>
        </section>

        {connected && (
          <section className="space-y-3 border-t border-gray-100 pt-5" aria-labelledby="texts-test-heading">
            <h3 id="texts-test-heading" className="text-sm font-semibold text-gray-900">Send a test text</h3>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <div className="space-y-2">
                <Label htmlFor="texts-test-to">Mobile number</Label>
                <Input id="texts-test-to" inputMode="tel" placeholder="07700 900123" className="sm:w-64" value={testTo} onChange={(event) => setTestTo(event.target.value)} />
              </div>
              <Button variant="outline" disabled={busy !== "" || !testTo.trim() || account.state === "token_unreadable"} onClick={() => void send("test")}>
                {busy === "test" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}Send a test text
              </Button>
            </div>
            <p className="text-xs text-gray-500">The account shows Verified once Twilio accepts a test. Only then can texts go out.</p>
            {account.lastTest && (
              <p className="text-sm text-gray-600">
                Last test: {account.lastTest.status === "failed" ? "failed" : account.lastTest.status === "logged" ? "written to the log" : "sent"} to {account.lastTest.to} on {dateTime(account.lastTest.at)}
                {account.lastTest.error ? `. ${account.lastTest.error}` : "."}
              </p>
            )}
          </section>
        )}

        <section className="space-y-3 border-t border-gray-100 pt-5" aria-labelledby="texts-switches-heading">
          <h3 id="texts-switches-heading" className="text-sm font-semibold text-gray-900">Which texts go out</h3>
          <p className="text-sm text-gray-600">
            {switches.enabled
              ? account.state === "verified"
                ? "Text messages are switched on for this studio."
                : "Text messages are switched on, but nothing goes out until the account is verified."
              : "Text messages are switched off for this studio. Turn them on in Features & rules once the account is verified."}
          </p>
          <ul className="grid gap-2 sm:grid-cols-2">
            {switchRows.map((row) => (
              <li key={row.label} className="flex items-center justify-between rounded-lg border border-gray-100 px-3 py-2 text-sm">
                <span>{row.label}</span>
                <Badge className={row.on && switches.enabled ? "bg-emerald-100 text-emerald-700" : "bg-gray-100 text-gray-600"}>
                  {row.on ? (switches.enabled ? "On" : "On when texts are on") : "Off"}
                </Badge>
              </li>
            ))}
          </ul>
          <p className="text-xs text-gray-500">Change these on the Features &amp; rules tab.</p>
        </section>

        <section className="space-y-3 border-t border-gray-100 pt-5" aria-labelledby="texts-month-heading" data-testid="studio-texts-month">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 id="texts-month-heading" className="text-sm font-semibold text-gray-900">Texts this month</h3>
            <Badge variant="outline">{monthName(month.month)}</Badge>
          </div>
          <div>
            <p className="text-sm text-gray-700">
              <span className="text-lg font-semibold text-gray-900 tabular-nums">{number(month.sent)}</span> of {number(account.monthlyLimit)} sent
              {month.parts > month.sent ? ` (${number(month.parts)} billed parts)` : ""}
            </p>
            <div className="mt-2 h-2 w-full rounded-full bg-gray-200">
              <div className={`h-2 rounded-full ${used >= 100 ? "bg-red-500" : used >= 80 ? "bg-amber-500" : "bg-emerald-500"}`} style={{ width: `${used}%` }} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
            {month.byKind.map((row) => (
              <div key={row.kind} className="rounded-lg bg-gray-50 p-3">
                <p className="text-lg font-semibold text-gray-900 tabular-nums">{number(row.count)}</p>
                <p className="text-xs text-gray-500">{row.label}</p>
              </div>
            ))}
            <div className="rounded-lg bg-gray-50 p-3">
              <p className="text-lg font-semibold text-gray-900 tabular-nums">{number(month.delivered)}</p>
              <p className="text-xs text-gray-500">Delivered</p>
            </div>
            <div className="rounded-lg bg-gray-50 p-3">
              <p className="text-lg font-semibold text-gray-900 tabular-nums">{number(month.failed)}</p>
              <p className="text-xs text-gray-500">Failed or not delivered</p>
            </div>
          </div>
          {month.skipped.length > 0 ? (
            <div className="text-sm text-gray-600">
              <p className="font-medium text-gray-700">Not sent</p>
              <ul className="mt-1 space-y-1">
                {month.skipped.map((row) => (
                  <li key={row.reason} className="flex justify-between gap-4"><span>{row.label}</span><span className="tabular-nums">{number(row.count)}</span></li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="text-xs text-gray-500">No texts were held back this month.</p>
          )}
        </section>

        {account.senderKind === "number" && view.inboundUrl && (
          <section className="space-y-1 border-t border-gray-100 pt-5 text-sm text-gray-600">
            <h3 className="text-sm font-semibold text-gray-900">Replies</h3>
            <p>Replies to the studio&apos;s number arrive in its inbox, and STOP opts the customer out of marketing texts. Connecting sets this on the Twilio number automatically:</p>
            <p className="break-all rounded bg-gray-50 px-2 py-1 font-mono text-xs text-gray-700">{view.inboundUrl}</p>
          </section>
        )}
      </CardContent>
    </Card>
  )
}
