"use client"

import { useEffect, useId, useState } from "react"
import { useSession } from "next-auth/react"
import { Loader2, Send } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

const RECENT_KEY = "current:automation-test-recipients:v1"

function readRecent(): string[] {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(RECENT_KEY) || "[]")
    return Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === "string").slice(0, 5) : []
  } catch {
    return []
  }
}

function rememberRecent(value: string) {
  try {
    const next = [value, ...readRecent().filter((item) => item !== value)].slice(0, 5)
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(next))
  } catch {
    // Private windows can refuse storage; the test itself still works.
  }
}

/**
 * "Send a test" for one automation step. Sends exactly what a customer would
 * get (sample details, "[Test]" subject) to one address; it never enrols anyone
 * or switches the automation on, and works on unsaved changes.
 */
export function AutomationTestSend(props: {
  trigger: string
  channel: "EMAIL" | "SMS"
  subject: string
  body: string
  getHtmlBody: () => string | null
  triggerDays?: number | null
  segmentIds: string[]
  formTemplateId: string | null
  locationId: string | null
}) {
  const { data: session } = useSession()
  const ownerEmail = session?.user?.email || ""
  const listId = useId()
  // null until the person types, so the login email fills in without refilling a cleared box.
  const [typedRecipient, setTypedRecipient] = useState<string | null>(null)
  const [recent, setRecent] = useState<string[]>([])
  const [sending, setSending] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)
  const isEmail = props.channel === "EMAIL"

  useEffect(() => {
    setRecent(readRecent())
  }, [])

  const recipient = typedRecipient ?? (isEmail ? ownerEmail : "")

  const missing = !props.body.trim() || (isEmail && !props.subject.trim())

  const send = async () => {
    const to = recipient.trim()
    if (!to) {
      setResult({ ok: false, text: isEmail ? "Enter an email address for the test." : "Enter a phone number for the test." })
      return
    }
    setSending(true)
    setResult(null)
    try {
      const res = await fetch("/api/studio/automations/test-send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          trigger: props.trigger,
          channel: props.channel,
          to,
          subject: isEmail ? props.subject : null,
          body: props.body,
          htmlBody: isEmail ? props.getHtmlBody() : null,
          triggerDays: props.triggerDays ?? null,
          segmentIds: props.segmentIds,
          formTemplateId: props.formTemplateId,
          locationId: props.locationId,
        }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error || "The test could not be sent")
      const sentTo = typeof data?.to === "string" ? data.to : to
      rememberRecent(sentTo)
      setRecent(readRecent())
      setResult({
        ok: true,
        text: `Test sent to ${sentTo}. Only this ${isEmail ? "address" : "number"} gets it: no customers, and nothing is switched on.`,
      })
    } catch (error) {
      setResult({ ok: false, text: error instanceof Error ? error.message : "The test could not be sent" })
    } finally {
      setSending(false)
    }
  }

  const suggestions = [...new Set([...(isEmail && ownerEmail ? [ownerEmail] : []), ...recent])].filter((value) =>
    isEmail ? value.includes("@") : !value.includes("@")
  )

  return (
    <div className="mt-4 rounded-xl border border-gray-200 bg-gray-50 p-4" data-testid="automation-test-send">
      <p className="text-sm font-semibold text-gray-900">Send a test</p>
      <p className="mt-0.5 text-xs text-gray-500">
        {isEmail
          ? "See exactly what customers will get, with sample details. The subject starts with [Test]."
          : "See exactly what customers will get, with sample details."}
      </p>
      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <Input
          value={recipient}
          onChange={(event) => setTypedRecipient(event.target.value)}
          placeholder={isEmail ? "you@yourstudio.com" : "+353 87 123 4567"}
          type={isEmail ? "email" : "tel"}
          list={listId}
          className="bg-white"
          aria-label={isEmail ? "Test email address" : "Test phone number"}
        />
        <datalist id={listId}>
          {suggestions.map((value) => (
            <option key={value} value={value} />
          ))}
        </datalist>
        <Button type="button" variant="outline" onClick={send} disabled={sending || missing} className="shrink-0 bg-white">
          {sending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
          Send test
        </Button>
      </div>
      {missing ? (
        <p className="mt-2 text-xs text-gray-500">
          {isEmail ? "Add a subject and some content to send a test." : "Add a message to send a test."}
        </p>
      ) : null}
      {result ? (
        <p className={`mt-2 text-sm ${result.ok ? "text-emerald-700" : "text-red-600"}`} role="status">
          {result.text}
        </p>
      ) : null}
    </div>
  )
}
