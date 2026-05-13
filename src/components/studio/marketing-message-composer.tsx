"use client"

import { Code2, Eye, Mail, MessageSquare, Type } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import {
  buildMarketingEmailHtml,
  renderMarketingPreviewVariables,
  type MarketingPreviewBranding,
} from "@/lib/marketing-message-preview"

type EmailMode = "plain" | "html"

type MarketingMessageComposerProps = {
  channel: "EMAIL" | "SMS"
  subject?: string
  body: string
  htmlBody?: string | null
  preheader?: string
  emailMode?: EmailMode
  branding?: MarketingPreviewBranding | null
  onSubjectChange?: (value: string) => void
  onBodyChange: (value: string) => void
  onHtmlBodyChange?: (value: string) => void
  onPreheaderChange?: (value: string) => void
  onEmailModeChange?: (value: EmailMode) => void
}

const VARIABLES = ["{firstName}", "{lastName}", "{studioName}", "{bookingLink}", "{className}", "{date}", "{time}"]

export function MarketingMessageComposer({
  channel,
  subject = "",
  body,
  htmlBody = "",
  preheader = "",
  emailMode = "plain",
  branding,
  onSubjectChange,
  onBodyChange,
  onHtmlBodyChange,
  onPreheaderChange,
  onEmailModeChange,
}: MarketingMessageComposerProps) {
  const isEmail = channel === "EMAIL"
  const previewHtml =
    emailMode === "html" && htmlBody?.trim()
      ? renderMarketingPreviewVariables(htmlBody)
      : buildMarketingEmailHtml({ subject, preheader, body, branding })
  const smsPreview = renderMarketingPreviewVariables(body || "Your SMS preview will appear here.")

  if (!isEmail) {
    return (
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <Label>Message</Label>
            <span className={`text-xs ${body.length > 160 ? "text-amber-600" : "text-gray-500"}`}>
              {body.length}/160 characters
            </span>
          </div>
          <Textarea
            value={body}
            onChange={(event) => onBodyChange(event.target.value)}
            placeholder="Write your SMS message here..."
            rows={5}
            maxLength={320}
          />
          <VariableToolbar onInsert={(variable) => onBodyChange(`${body}${variable}`)} />
        </div>

        <div className="rounded-2xl border border-gray-200 bg-gray-950 p-4">
          <div className="mb-3 flex items-center gap-2 text-xs font-medium text-gray-300">
            <MessageSquare className="h-3.5 w-3.5" />
            SMS preview
          </div>
          <div className="rounded-[1.4rem] rounded-bl-md bg-blue-500 p-3 text-sm leading-relaxed text-white">
            {smsPreview}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-5">
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-2">
          <Label>Subject Line</Label>
          <Input
            value={subject}
            onChange={(event) => onSubjectChange?.(event.target.value)}
            placeholder="Enter a compelling subject line"
          />
        </div>
        <div className="space-y-2">
          <Label>Preview Text</Label>
          <Input
            value={preheader}
            onChange={(event) => onPreheaderChange?.(event.target.value)}
            placeholder="Inbox preview text after the subject"
          />
        </div>
      </div>

      <Tabs value={emailMode} onValueChange={(value) => onEmailModeChange?.(value as EmailMode)}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <TabsList className="w-fit">
            <TabsTrigger value="plain" className="gap-2">
              <Type className="h-4 w-4" />
              Text
            </TabsTrigger>
            <TabsTrigger value="html" className="gap-2">
              <Code2 className="h-4 w-4" />
              HTML
            </TabsTrigger>
          </TabsList>
          <div className="flex items-center gap-2 text-xs text-gray-500">
            <Mail className="h-3.5 w-3.5" />
            Preview uses studio colors and fonts
          </div>
        </div>

        <div className="mt-4 grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
          <div className="min-w-0">
            <TabsContent value="plain" className="mt-0 space-y-3">
              <Label>Email Body</Label>
              <Textarea
                value={body}
                onChange={(event) => onBodyChange(event.target.value)}
                placeholder="Write your email message here..."
                rows={12}
                className="font-mono text-sm"
              />
              <VariableToolbar onInsert={(variable) => onBodyChange(`${body}${variable}`)} />
            </TabsContent>

            <TabsContent value="html" className="mt-0 space-y-3">
              <Label>Raw HTML</Label>
              <Textarea
                value={htmlBody || ""}
                onChange={(event) => onHtmlBodyChange?.(event.target.value)}
                placeholder="Paste or write custom HTML for this email."
                rows={12}
                className="font-mono text-sm"
              />
              <p className="text-xs text-gray-500">
                Raw HTML is sent as the email HTML body. Keep the plain text body filled for deliverability and fallback clients.
              </p>
            </TabsContent>
          </div>

          <div className="min-w-0 rounded-2xl border border-gray-200 bg-white p-3 shadow-sm">
            <div className="mb-3 flex items-center gap-2 text-xs font-medium text-gray-500">
              <Eye className="h-3.5 w-3.5" />
              Live preview
            </div>
            <iframe
              title="Email preview"
              sandbox=""
              srcDoc={previewHtml}
              className="h-[430px] w-full rounded-xl border border-gray-100 bg-white"
            />
          </div>
        </div>
      </Tabs>
    </div>
  )
}

function VariableToolbar({ onInsert }: { onInsert: (value: string) => void }) {
  return (
    <div className="rounded-xl bg-gray-50 p-3">
      <p className="mb-2 text-xs font-medium text-gray-600">Variables</p>
      <div className="flex flex-wrap gap-2">
        {VARIABLES.map((variable) => (
          <Button
            key={variable}
            type="button"
            variant="outline"
            size="sm"
            className="h-7 px-2 font-mono text-xs"
            onClick={() => onInsert(variable)}
          >
            {variable}
          </Button>
        ))}
      </div>
    </div>
  )
}
