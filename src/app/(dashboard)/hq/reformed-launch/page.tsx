"use client"

import { useEffect, useMemo, useState } from "react"
import { AlertTriangle, CheckCircle2, Mail, RefreshCw, Send, ShieldCheck } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Textarea } from "@/components/ui/textarea"
import { friendlyErrorMessage } from "@/lib/plain-words"
import { formatLocalDateTime } from "@/lib/date-locale"

type Audience = "CLIENT" | "TEACHER"

type Recipient = {
  id: string
  audience: Audience
  email: string
  name: string
  status: "PENDING" | "DRY_RUN" | "SENT" | "BLOCKED" | "FAILED"
  messageId: string | null
  error: string | null
  setupCompletedAt: string | null
  setupTokenExpiry: string | null
  resendCount: number
}

type Run = {
  id: string
  audience: Audience
  status: "DRY_RUN" | "TEST_SENT" | "CONFIRMED"
  subject: string
  body: string
  testRecipientEmail: string | null
  confirmationPhrase: string
  providerSend: boolean
  totalRecipients: number
  sentCount: number
  blockedCount: number
  failedCount: number
  setupCompletedCount: number
  createdAt: string
  confirmedAt: string | null
  recipients: Recipient[]
}

type Report = {
  providerSendEnabled: boolean
  providerSendEnv: string
  linkTtlHours: number
  studio: {
    id: string
    name: string
    subdomain: string
    clients: unknown[]
    teachers: unknown[]
  } | null
  runs: Run[]
}

const DEFAULTS: Record<Audience, { subject: string; body: string }> = {
  CLIENT: {
    subject: "Your Reformed account is ready",
    body: [
      "Hi {{firstName}},",
      "",
      "Your Reformed account is ready on Current.",
      "",
      "Set your password using this secure link within 30 days:",
      "{{setupUrl}}",
      "",
      "Once complete, you will be taken straight to your account dashboard.",
      "",
      "Reformed",
    ].join("\n"),
  },
  TEACHER: {
    subject: "Your Reformed teacher dashboard is ready",
    body: [
      "Hi {{firstName}},",
      "",
      "Your Reformed teacher dashboard is ready on Current.",
      "",
      "Set your password using this secure link within 30 days:",
      "{{setupUrl}}",
      "",
      "Once complete, you will be taken straight to your teacher dashboard.",
      "",
      "Reformed",
    ].join("\n"),
  },
}

export default function ReformedLaunchPage() {
  const [report, setReport] = useState<Report | null>(null)
  const [audience, setAudience] = useState<Audience>("CLIENT")
  const [subject, setSubject] = useState(DEFAULTS.CLIENT.subject)
  const [body, setBody] = useState(DEFAULTS.CLIENT.body)
  const [testRecipientEmail, setTestRecipientEmail] = useState("")
  const [confirmationPhrase, setConfirmationPhrase] = useState("")
  const [resendPhrases, setResendPhrases] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null)

  const activeRun = useMemo(
    () => report?.runs.find((run) => run.audience === audience) || null,
    [audience, report?.runs]
  )
  const recipientCount =
    audience === "CLIENT" ? report?.studio?.clients.length || 0 : report?.studio?.teachers.length || 0
  const preview = useMemo(() => {
    const setupUrl =
      audience === "CLIENT"
        ? "https://www.thecurrent.app/reformed/reset-password?token=preview"
        : "https://www.thecurrent.app/reset-password?token=preview&mode=setup&launch=reformed"
    const dashboardUrl =
      audience === "CLIENT"
        ? "https://www.thecurrent.app/reformed/account"
        : "https://www.thecurrent.app/teacher"
    const values: Record<string, string> = {
      firstName: audience === "CLIENT" ? "Sarah" : "Ultan",
      fullName: audience === "CLIENT" ? "Sarah Example" : "Ultan Kelm",
      email: audience === "CLIENT" ? "seelobuilds@gmail.com" : "seelocurrent@gmail.com",
      setupUrl,
      dashboardUrl,
      studioName: "Reformed",
    }
    const replaceTokens = (value: string) =>
      Object.entries(values).reduce(
        (next, [key, replacement]) => next.replace(new RegExp(`{{${key}}}`, "g"), replacement),
        value
      )
    return {
      subject: replaceTokens(subject),
      body: replaceTokens(body),
    }
  }, [audience, body, subject])

  useEffect(() => {
    void loadReport()
  }, [])

  function switchAudience(nextAudience: Audience) {
    setAudience(nextAudience)
    setSubject(DEFAULTS[nextAudience].subject)
    setBody(DEFAULTS[nextAudience].body)
    setConfirmationPhrase("")
    setFeedback(null)
  }

  async function loadReport() {
    const response = await fetch("/api/hq/reformed-launch-emails", { cache: "no-store" })
    const data = await response.json()
    if (response.ok) {
      setReport(data)
    } else {
      setFeedback({ type: "error", text: data.error || "Failed to load launch audit report" })
    }
  }

  async function runAction(action: string, payload: Record<string, unknown>) {
    setBusy(action)
    setFeedback(null)
    try {
      const response = await fetch("/api/hq/reformed-launch-emails", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...payload }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || "Launch action failed")
      await loadReport()
      setFeedback({ type: "success", text: "Launch audit updated." })
      return data
    } catch (error) {
      setFeedback({ type: "error", text: friendlyErrorMessage(error, "Launch action failed") })
      return null
    } finally {
      setBusy(null)
    }
  }

  async function createDryRun() {
    await runAction("dry-run", { audience, subject, body, testRecipientEmail })
  }

  async function testSend() {
    const run = activeRun || (await runAction("dry-run", { audience, subject, body, testRecipientEmail }))?.run
    if (!run?.id) return
    await runAction("test-send", { runId: run.id, testRecipientEmail })
  }

  async function confirmSend() {
    if (!activeRun) return
    await runAction("confirm-send", { runId: activeRun.id, confirmationPhrase })
  }

  async function resend(recipient: Recipient) {
    await runAction("resend", {
      recipientId: recipient.id,
      confirmationPhrase: resendPhrases[recipient.id] || "",
    })
  }

  return (
    <div className="min-h-screen bg-gray-50/50 p-4 sm:p-6 lg:p-8">
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 sm:text-3xl">Reformed Launch Emails</h1>
          <p className="mt-1 text-sm text-gray-500">
            Guarded password setup blasts for customers and teachers.
          </p>
        </div>
        <Badge variant={report?.providerSendEnabled ? "warning" : "success"} className="w-fit">
          {report?.providerSendEnabled ? "Provider send env enabled" : "Provider send env disabled"}
        </Badge>
      </div>

      {feedback ? (
        <div
          className={`mb-4 rounded-md border p-3 text-sm ${
            feedback.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-700"
              : "border-red-200 bg-red-50 text-red-700"
          }`}
        >
          {feedback.text}
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <ShieldCheck className="h-4 w-4" />
                Guard Rails
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm text-gray-600">
              <p>Reformed remains under the outbound communications lock.</p>
              <p>
                Provider sends also require <code>{report?.providerSendEnv || "REFORMED_LAUNCH_EMAILS_PROVIDER_SEND_ENABLED"}</code>
                {" "}to be set to <code>true</code>.
              </p>
              <p>Setup links expire after {report?.linkTtlHours || 72} hours.</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Blast Setup</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <Tabs value={audience} onValueChange={(value) => switchAudience(value as Audience)}>
                <TabsList className="grid w-full grid-cols-2">
                  <TabsTrigger value="CLIENT">Customers</TabsTrigger>
                  <TabsTrigger value="TEACHER">Teachers</TabsTrigger>
                </TabsList>
                <TabsContent value="CLIENT" />
                <TabsContent value="TEACHER" />
              </Tabs>

              <div className="rounded-md bg-gray-50 p-3 text-sm text-gray-600">
                {recipientCount} {audience === "CLIENT" ? "customer" : "teacher"} recipients in scope.
              </div>

              <div className="space-y-2">
                <Label htmlFor="subject">Subject</Label>
                <Input id="subject" value={subject} onChange={(event) => setSubject(event.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="body">Body</Label>
                <Textarea id="body" value={body} onChange={(event) => setBody(event.target.value)} rows={10} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="testRecipientEmail">Test recipient</Label>
                <Input
                  id="testRecipientEmail"
                  type="email"
                  value={testRecipientEmail}
                  onChange={(event) => setTestRecipientEmail(event.target.value)}
                  placeholder="approved-test@example.com"
                />
              </div>

              <div className="grid gap-2">
                <Button onClick={createDryRun} variant="outline" disabled={Boolean(busy)}>
                  <Mail className="mr-2 h-4 w-4" />
                  Build Preview Run
                </Button>
                <Button onClick={testSend} disabled={Boolean(busy) || !testRecipientEmail.trim()}>
                  <Send className="mr-2 h-4 w-4" />
                  Send Test Email
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base">
                <span>Latest {audience === "CLIENT" ? "Customer" : "Teacher"} Run</span>
                {activeRun ? <RunStatusBadge run={activeRun} /> : null}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {activeRun ? (
                <>
                  <div className="grid gap-3 sm:grid-cols-5">
                    <Metric label="Recipients" value={activeRun.totalRecipients} />
                    <Metric label="Sent" value={activeRun.sentCount} />
                    <Metric label="Blocked" value={activeRun.blockedCount} />
                    <Metric label="Failed" value={activeRun.failedCount} />
                    <Metric label="Setup Done" value={activeRun.setupCompletedCount} />
                  </div>

                  <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                    <div className="flex gap-2">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      <p>
                        Final confirmation requires a recorded test-send and the exact phrase:
                        {" "}
                        <code>{activeRun.confirmationPhrase}</code>
                      </p>
                    </div>
                  </div>

                  <div className="rounded-md border border-gray-200 bg-white p-4">
                    <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Current preview</p>
                    <p className="mt-2 text-sm font-semibold text-gray-900">{preview.subject}</p>
                    <div className="mt-3 whitespace-pre-wrap rounded-md bg-gray-50 p-3 text-sm leading-6 text-gray-700">
                      {preview.body}
                    </div>
                  </div>

                  <div className="flex flex-col gap-2 sm:flex-row">
                    <Input
                      value={confirmationPhrase}
                      onChange={(event) => setConfirmationPhrase(event.target.value)}
                      placeholder={activeRun.confirmationPhrase}
                    />
                    <Button
                      onClick={confirmSend}
                      disabled={Boolean(busy) || activeRun.status !== "TEST_SENT"}
                      className="sm:w-48"
                    >
                      <CheckCircle2 className="mr-2 h-4 w-4" />
                      Final Confirm
                    </Button>
                  </div>

                  <RecipientTable
                    recipients={activeRun.recipients}
                    audience={audience}
                    resendPhrases={resendPhrases}
                    setResendPhrases={setResendPhrases}
                    onResend={resend}
                    busy={Boolean(busy)}
                  />
                </>
              ) : (
                <div className="rounded-md bg-gray-50 p-6 text-center text-sm text-gray-500">
                  Build a dry run to preview the recipient audit.
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-md border bg-white p-3">
      <p className="text-xs text-gray-500">{label}</p>
      <p className="mt-1 text-xl font-semibold text-gray-900">{value}</p>
    </div>
  )
}

function RunStatusBadge({ run }: { run: Run }) {
  if (run.status === "CONFIRMED") return <Badge variant="success">Confirmed</Badge>
  if (run.status === "TEST_SENT") return <Badge variant="warning">Test sent</Badge>
  return <Badge variant="outline">Dry run</Badge>
}

function RecipientStatusBadge({ status }: { status: Recipient["status"] }) {
  if (status === "SENT") return <Badge variant="success">Sent</Badge>
  if (status === "FAILED") return <Badge variant="destructive">Failed</Badge>
  if (status === "BLOCKED") return <Badge variant="warning">Blocked</Badge>
  return <Badge variant="outline">{status === "DRY_RUN" ? "Dry run" : "Pending"}</Badge>
}

function RecipientTable({
  recipients,
  audience,
  resendPhrases,
  setResendPhrases,
  onResend,
  busy,
}: {
  recipients: Recipient[]
  audience: Audience
  resendPhrases: Record<string, string>
  setResendPhrases: (value: Record<string, string>) => void
  onResend: (recipient: Recipient) => void
  busy: boolean
}) {
  const phrase = audience === "CLIENT" ? "RESEND REFORMED CLIENT" : "RESEND REFORMED TEACHER"

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Recipient</TableHead>
          <TableHead>Status</TableHead>
          <TableHead>Setup</TableHead>
          <TableHead>Resend</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {recipients.map((recipient) => (
          <TableRow key={recipient.id}>
            <TableCell>
              <div className="font-medium text-gray-900">{recipient.name}</div>
              <div className="break-all text-xs text-gray-500">{recipient.email}</div>
              {recipient.error ? <div className="mt-1 text-xs text-red-600">{recipient.error}</div> : null}
            </TableCell>
            <TableCell>
              <RecipientStatusBadge status={recipient.status} />
            </TableCell>
            <TableCell className="text-sm text-gray-600">
              {recipient.setupCompletedAt ? (
                <span>Completed</span>
              ) : recipient.setupTokenExpiry ? (
                <span>Expires {formatLocalDateTime(new Date(recipient.setupTokenExpiry))}</span>
              ) : (
                <span>Not issued</span>
              )}
            </TableCell>
            <TableCell>
              <div className="flex min-w-64 gap-2">
                <Input
                  value={resendPhrases[recipient.id] || ""}
                  onChange={(event) =>
                    setResendPhrases({ ...resendPhrases, [recipient.id]: event.target.value })
                  }
                  placeholder={phrase}
                  className="h-9"
                />
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => onResend(recipient)}
                  title="Resend setup link"
                >
                  <RefreshCw className="h-4 w-4" />
                </Button>
              </div>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
