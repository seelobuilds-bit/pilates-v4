"use client"

import { useEffect, useRef, useState } from "react"
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Code2,
  Copy,
  Eye,
  Image as ImageIcon,
  Loader2,
  Mail,
  MessageSquare,
  MousePointerClick,
  Plus,
  Rows3,
  Trash2,
  Type,
  Upload,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import {
  buildPlainTextFromMarketingEmailBuilder,
  buildMarketingEmailHtml,
  createMarketingEmailBuilderBlock,
  createMarketingEmailBuilderDocument,
  getMarketingEmailBuilderPreset,
  parseMarketingEmailBuilderDocument,
  renderMarketingPreviewVariables,
  type MarketingEmailBlockType,
  type MarketingEmailBuilderBlock,
  type MarketingEmailBuilderDocument,
  type MarketingEmailPresetKey,
  type MarketingEmailTextAlign,
  type MarketingPreviewBranding,
} from "@/lib/marketing-message-preview"

type EmailMode = "builder" | "plain" | "html"

export type MarketingMessageComposerProps = {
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
  availableVariables?: readonly string[]
  availableUrlVariables?: readonly string[]
  availablePresets?: readonly MarketingEmailPresetKey[]
}

const VARIABLES = ["{firstName}", "{lastName}", "{studioName}", "{bookingLink}", "{{reviewLink}}", "{className}", "{date}", "{time}"]
const URL_VARIABLES = ["{bookingLink}", "{{reviewLink}}"]
const PRESETS: Array<{ key: MarketingEmailPresetKey; label: string }> = [
  { key: "announcement", label: "Announcement" },
  { key: "winBack", label: "Win-back" },
  { key: "classReminder", label: "Class reminder" },
  { key: "promotion", label: "Offer" },
  { key: "newsletter", label: "Newsletter" },
]
const BLOCKS: Array<{ type: MarketingEmailBlockType; label: string }> = [
  { type: "heading", label: "Heading" },
  { type: "text", label: "Text" },
  { type: "button", label: "Button" },
  { type: "divider", label: "Divider" },
  { type: "spacer", label: "Spacer" },
  { type: "image", label: "Image" },
  { type: "footer", label: "Footer" },
]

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
  availableVariables = VARIABLES,
  availableUrlVariables = URL_VARIABLES,
  availablePresets = PRESETS.map((preset) => preset.key),
}: MarketingMessageComposerProps) {
  const isEmail = channel === "EMAIL"
  const lastGeneratedHtmlRef = useRef<string | null>(null)
  const [builder, setBuilder] = useState<MarketingEmailBuilderDocument>(() =>
    parseMarketingEmailBuilderDocument(htmlBody) || createMarketingEmailBuilderDocument({ body })
  )
  const [previewWidth, setPreviewWidth] = useState<"desktop" | "mobile">("desktop")

  useEffect(() => {
    if (!isEmail) return
    if (htmlBody && htmlBody === lastGeneratedHtmlRef.current) return
    const parsed = parseMarketingEmailBuilderDocument(htmlBody)
    if (parsed) {
      setBuilder(parsed)
      return
    }
    if (emailMode !== "builder") return
    setBuilder(createMarketingEmailBuilderDocument({ body }))
  }, [body, emailMode, htmlBody, isEmail])

  const persistBuilder = (nextBuilder: MarketingEmailBuilderDocument) => {
    setBuilder(nextBuilder)
    const nextBody = buildPlainTextFromMarketingEmailBuilder(nextBuilder)
    const nextHtml = buildMarketingEmailHtml({
      subject,
      preheader,
      body: nextBody,
      branding,
      builder: nextBuilder,
      renderMode: "template",
    })
    lastGeneratedHtmlRef.current = nextHtml
    onBodyChange(nextBody)
    onHtmlBodyChange?.(nextHtml)
  }

  useEffect(() => {
    if (!isEmail || emailMode !== "builder") return
    const nextBody = buildPlainTextFromMarketingEmailBuilder(builder)
    const nextHtml = buildMarketingEmailHtml({
      subject,
      preheader,
      body: nextBody,
      branding,
      builder,
      renderMode: "template",
    })
    if (nextHtml === htmlBody) return
    lastGeneratedHtmlRef.current = nextHtml
    onHtmlBodyChange?.(nextHtml)
  }, [branding, builder, emailMode, htmlBody, isEmail, onHtmlBodyChange, preheader, subject])

  const previewHtml =
    emailMode === "builder"
      ? buildMarketingEmailHtml({
          subject,
          preheader,
          body: buildPlainTextFromMarketingEmailBuilder(builder),
          branding,
          builder,
          renderMode: "preview",
        })
      : emailMode === "html" && htmlBody?.trim()
      ? renderMarketingPreviewVariables(htmlBody)
      : buildMarketingEmailHtml({ subject, preheader, body, branding, renderMode: "preview" })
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
          <VariableToolbar variables={availableVariables} onInsert={(variable) => onBodyChange(`${body}${variable}`)} />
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
            <TabsTrigger value="builder" className="gap-2">
              <Rows3 className="h-4 w-4" />
              Builder
            </TabsTrigger>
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
            <TabsContent value="builder" className="mt-0 space-y-4">
              <div className="rounded-xl border border-gray-200 bg-gray-50 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium text-gray-600">Presets</span>
                  {PRESETS.filter((preset) => availablePresets.includes(preset.key)).map((preset) => (
                    <Button
                      key={preset.key}
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 bg-white px-2 text-xs"
                      onClick={() => persistBuilder(getMarketingEmailBuilderPreset(preset.key))}
                    >
                      {preset.label}
                    </Button>
                  ))}
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-gray-200 pt-3">
                  <label className="flex items-center gap-2 text-xs text-gray-600">
                    <input
                      type="checkbox"
                      checked={builder.settings.showHeader}
                      onChange={(event) =>
                        persistBuilder({ ...builder, settings: { ...builder.settings, showHeader: event.target.checked } })
                      }
                    />
                    Header
                  </label>
                  <label className="flex items-center gap-2 text-xs text-gray-600">
                    <input
                      type="checkbox"
                      checked={builder.settings.showLogo}
                      onChange={(event) =>
                        persistBuilder({ ...builder, settings: { ...builder.settings, showLogo: event.target.checked } })
                      }
                    />
                    Logo
                  </label>
                  <label className="flex items-center gap-2 text-xs text-gray-600">
                    <input
                      type="checkbox"
                      checked={builder.settings.showFooter}
                      onChange={(event) =>
                        persistBuilder({ ...builder, settings: { ...builder.settings, showFooter: event.target.checked } })
                      }
                    />
                    Footer
                  </label>
                </div>
                <div className="mt-3 border-t border-gray-200 pt-3">
                  <AlignControl
                    label="Logo alignment"
                    value={builder.settings.headerAlign}
                    onChange={(value) =>
                      persistBuilder({ ...builder, settings: { ...builder.settings, headerAlign: value } })
                    }
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {BLOCKS.map((block) => (
                  <Button
                    key={block.type}
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 px-2 text-xs"
                    onClick={() => persistBuilder({ ...builder, blocks: [...builder.blocks, createMarketingEmailBuilderBlock(block.type)] })}
                  >
                    <Plus className="mr-1 h-3.5 w-3.5" />
                    {block.label}
                  </Button>
                ))}
              </div>

              <div className="space-y-3">
                {builder.blocks.map((block, index) => (
                  <BuilderBlockEditor
                    key={block.id}
                    block={block}
                    index={index}
                    canMoveUp={index > 0}
                    canMoveDown={index < builder.blocks.length - 1}
                    branding={branding}
                    variables={availableVariables}
                    urlVariables={availableUrlVariables}
                    onChange={(patch) => {
                      const blocks = builder.blocks.map((item) => (item.id === block.id ? { ...item, ...patch } : item))
                      persistBuilder({ ...builder, blocks })
                    }}
                    onDuplicate={() => {
                      const blocks = [...builder.blocks]
                      blocks.splice(index + 1, 0, { ...block, id: `${block.type}-${Date.now()}` })
                      persistBuilder({ ...builder, blocks })
                    }}
                    onRemove={() => persistBuilder({ ...builder, blocks: builder.blocks.filter((item) => item.id !== block.id) })}
                    onMove={(direction) => {
                      const nextIndex = direction === "up" ? index - 1 : index + 1
                      if (nextIndex < 0 || nextIndex >= builder.blocks.length) return
                      const blocks = [...builder.blocks]
                      const [moved] = blocks.splice(index, 1)
                      blocks.splice(nextIndex, 0, moved)
                      persistBuilder({ ...builder, blocks })
                    }}
                  />
                ))}
              </div>
            </TabsContent>

            <TabsContent value="plain" className="mt-0 space-y-3">
              <Label>Email Body</Label>
              <Textarea
                value={body}
                onChange={(event) => onBodyChange(event.target.value)}
                placeholder="Write your email message here..."
                rows={12}
                className="font-mono text-sm"
              />
              <VariableToolbar variables={availableVariables} onInsert={(variable) => onBodyChange(`${body}${variable}`)} />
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
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-medium text-gray-500">
                <Eye className="h-3.5 w-3.5" />
                Live preview
              </div>
              <div className="flex rounded-lg bg-gray-100 p-1">
                <Button
                  type="button"
                  variant={previewWidth === "desktop" ? "secondary" : "ghost"}
                  size="sm"
                  className="h-7 px-2 text-xs"
                  onClick={() => setPreviewWidth("desktop")}
                >
                  Desktop
                </Button>
                <Button
                  type="button"
                  variant={previewWidth === "mobile" ? "secondary" : "ghost"}
                  size="sm"
                  className="h-7 px-2 text-xs"
                  onClick={() => setPreviewWidth("mobile")}
                >
                  Mobile
                </Button>
              </div>
            </div>
            <iframe
              title="Email preview"
              sandbox=""
              srcDoc={previewHtml}
              className={`h-[430px] rounded-xl border border-gray-100 bg-white transition-all ${
                previewWidth === "mobile" ? "mx-auto w-[320px] max-w-full" : "w-full"
              }`}
            />
          </div>
        </div>
      </Tabs>
    </div>
  )
}

function BuilderBlockEditor({
  block,
  index,
  canMoveUp,
  canMoveDown,
  branding,
  variables,
  urlVariables,
  onChange,
  onDuplicate,
  onRemove,
  onMove,
}: {
  block: MarketingEmailBuilderBlock
  index: number
  canMoveUp: boolean
  canMoveDown: boolean
  branding?: MarketingPreviewBranding | null
  variables: readonly string[]
  urlVariables: readonly string[]
  onChange: (patch: Partial<MarketingEmailBuilderBlock>) => void
  onDuplicate: () => void
  onRemove: () => void
  onMove: (direction: "up" | "down") => void
}) {
  const [uploadingImage, setUploadingImage] = useState(false)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const title = block.type[0].toUpperCase() + block.type.slice(1)
  const textValue = block.type === "button" ? block.label || "" : block.content || ""

  const insertIntoText = (variable: string) => {
    if (block.type === "button") {
      onChange({ label: `${block.label || ""}${variable}` })
      return
    }
    onChange({ content: `${block.content || ""}${variable}` })
  }

  const handleImageUpload = async (file: File | undefined) => {
    if (!file) return
    if (!file.type.startsWith("image/")) {
      setUploadError("Choose an image file.")
      return
    }

    setUploadingImage(true)
    setUploadError(null)
    try {
      const formData = new FormData()
      formData.append("file", file)
      formData.append("folder", "marketing/email-images")
      formData.append("visibility", "public")

      const res = await fetch("/api/upload", {
        method: "POST",
        body: formData,
      })
      const data = await res.json().catch(() => null)

      if (!res.ok || !data?.url) {
        throw new Error(data?.error || "Failed to upload image")
      }

      onChange({
        imageUrl: data.url,
        altText: block.altText || file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " "),
      })
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : "Failed to upload image")
    } finally {
      setUploadingImage(false)
    }
  }

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-gray-900">{title}</p>
          <p className="text-xs text-gray-500">Block {index + 1}</p>
        </div>
        <div className="flex items-center gap-1">
          <Button type="button" variant="ghost" size="sm" className="h-8 px-2" onClick={() => onMove("up")} disabled={!canMoveUp}>
            Up
          </Button>
          <Button type="button" variant="ghost" size="sm" className="h-8 px-2" onClick={() => onMove("down")} disabled={!canMoveDown}>
            Down
          </Button>
          <Button type="button" variant="ghost" size="sm" className="h-8 px-2" onClick={onDuplicate}>
            <Copy className="h-4 w-4" />
          </Button>
          <Button type="button" variant="ghost" size="sm" className="h-8 px-2 text-red-600 hover:text-red-700" onClick={onRemove}>
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {(block.type === "heading" || block.type === "text" || block.type === "footer") && (
        <div className="space-y-2">
          <Label>{block.type === "heading" ? "Heading text" : "Copy"}</Label>
          <Textarea
            value={textValue}
            rows={block.type === "heading" ? 2 : 4}
            onChange={(event) => onChange({ content: event.target.value })}
          />
        </div>
      )}

      {block.type === "button" && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-2">
            <Label>Button label</Label>
            <Input value={block.label || ""} onChange={(event) => onChange({ label: event.target.value })} />
          </div>
          <div className="space-y-2">
            <Label>Button URL</Label>
            <Input value={block.url || ""} onChange={(event) => onChange({ url: event.target.value })} placeholder="{bookingLink}" />
          </div>
        </div>
      )}

      {block.type === "image" && (
        <div className="space-y-3">
          <div className="rounded-xl border border-dashed border-gray-300 bg-gray-50 p-3">
            <Label className="mb-2 block">Upload image</Label>
            <label className="flex cursor-pointer items-center justify-center rounded-lg bg-white px-3 py-4 text-sm font-medium text-gray-700 ring-1 ring-gray-200 transition hover:bg-gray-50">
              {uploadingImage ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Uploading...
                </>
              ) : (
                <>
                  <Upload className="mr-2 h-4 w-4" />
                  Choose image
                </>
              )}
              <input
                type="file"
                accept="image/jpeg,image/png,image/gif,image/webp"
                className="sr-only"
                disabled={uploadingImage}
                onChange={(event) => {
                  void handleImageUpload(event.target.files?.[0])
                  event.target.value = ""
                }}
              />
            </label>
            <p className="mt-2 text-xs text-gray-500">Images upload to studio storage and are inserted into this email block.</p>
            {uploadError ? <p className="mt-2 text-xs text-red-600">{uploadError}</p> : null}
          </div>

          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_140px]">
            <div className="space-y-2">
              <Label>Image URL</Label>
              <Input value={block.imageUrl || ""} onChange={(event) => onChange({ imageUrl: event.target.value })} />
            </div>
            <div className="space-y-2">
              <Label>Width</Label>
              <Input
                type="number"
                min={96}
                max={640}
                value={block.width || 520}
                onChange={(event) => onChange({ width: Number(event.target.value || 520) })}
              />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
            <div className="space-y-2">
              <Label>Alt text</Label>
              <Input value={block.altText || ""} onChange={(event) => onChange({ altText: event.target.value })} />
            </div>
            {branding?.logoUrl ? (
              <Button type="button" variant="outline" className="self-end" onClick={() => onChange({ imageUrl: branding.logoUrl || "", altText: branding.studioName || "Studio logo" })}>
                <ImageIcon className="mr-2 h-4 w-4" />
                Use logo
              </Button>
            ) : null}
          </div>
        </div>
      )}

      {block.type === "divider" && (
        <div className="grid gap-3 sm:grid-cols-2">
          <ColorField label="Divider color" value={block.dividerColor || "#e5e7eb"} onChange={(value) => onChange({ dividerColor: value })} />
        </div>
      )}

      {block.type === "spacer" && (
        <div className="space-y-2">
          <Label>Spacer height</Label>
          <Input
            type="range"
            min={8}
            max={96}
            value={block.height || 24}
            onChange={(event) => onChange({ height: Number(event.target.value) })}
          />
        </div>
      )}

      <div className="mt-4 grid gap-3 border-t border-gray-100 pt-4 sm:grid-cols-2">
        {block.type !== "divider" && block.type !== "spacer" ? (
          <AlignControl label="Alignment" value={block.align || "left"} onChange={(value) => onChange({ align: value })} />
        ) : null}
        <div className="space-y-2">
          <Label>Spacing</Label>
          <Input
            type="range"
            min={0}
            max={56}
            value={block.spacingY ?? 18}
            onChange={(event) => onChange({ spacingY: Number(event.target.value) })}
          />
        </div>
        <ColorField label="Section background" value={block.backgroundColor || "#ffffff"} onChange={(value) => onChange({ backgroundColor: value })} />
        {block.type === "button" ? (
          <ColorField label="Button color" value={block.buttonColor || branding?.primaryColor || "#7c3aed"} onChange={(value) => onChange({ buttonColor: value })} />
        ) : null}
      </div>

      {(block.type === "heading" || block.type === "text" || block.type === "button" || block.type === "footer") && (
        <div className="mt-3">
          <VariableToolbar variables={variables} onInsert={insertIntoText} compact />
          {block.type === "button" ? (
            <div className="mt-2 flex flex-wrap gap-2">
              {urlVariables.map((variable) => (
                <Button
                  key={`url-${variable}`}
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 px-2 font-mono text-xs"
                  onClick={() => onChange({ url: `${block.url || ""}${variable}` })}
                >
                  <MousePointerClick className="mr-1 h-3 w-3" />
                  {variable}
                </Button>
              ))}
            </div>
          ) : null}
        </div>
      )}
    </div>
  )
}

function AlignControl({
  label,
  value,
  onChange,
}: {
  label: string
  value: MarketingEmailTextAlign
  onChange: (value: MarketingEmailTextAlign) => void
}) {
  return (
    <div className="space-y-2">
      <Label>{label}</Label>
      <div className="flex gap-1 rounded-lg bg-gray-100 p-1">
        {[
          { value: "left", icon: AlignLeft },
          { value: "center", icon: AlignCenter },
          { value: "right", icon: AlignRight },
        ].map((option) => {
          const Icon = option.icon
          return (
            <Button
              key={option.value}
              type="button"
              variant={value === option.value ? "secondary" : "ghost"}
              size="sm"
              className="h-8 flex-1"
              onClick={() => onChange(option.value as MarketingEmailTextAlign)}
            >
              <Icon className="h-4 w-4" />
            </Button>
          )
        })}
      </div>
    </div>
  )
}

function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <div className="space-y-2">
      <Label>{label}</Label>
      <div className="grid grid-cols-[42px_minmax(0,1fr)] gap-2">
        <Input type="color" value={value} onChange={(event) => onChange(event.target.value)} className="h-10 p-1" />
        <Input value={value} onChange={(event) => onChange(event.target.value)} className="font-mono text-xs" />
      </div>
    </div>
  )
}

function VariableToolbar({
  variables,
  onInsert,
  compact = false,
}: {
  variables: readonly string[]
  onInsert: (value: string) => void
  compact?: boolean
}) {
  return (
    <div className="rounded-xl bg-gray-50 p-3">
      <p className="mb-2 text-xs font-medium text-gray-600">{compact ? "Insert variable" : "Variables"}</p>
      <div className="flex flex-wrap gap-2">
        {variables.map((variable) => (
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
