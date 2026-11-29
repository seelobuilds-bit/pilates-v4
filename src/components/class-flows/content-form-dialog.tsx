"use client"

import type { ReactNode } from "react"
import { FileText, ListChecks, Loader2, Newspaper, Video } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import type { UploadProgressState } from "@/components/ui/upload-progress"
import { cn } from "@/lib/utils"
import { ClassFlowCategoryIcon } from "./category-icon"
import { DIFFICULTY_OPTIONS, type ClassFlowContentType, type ClassFlowDifficulty } from "./labels"
import { ClassFlowMediaField, ClassFlowThumbnailField } from "./media-field"

/** The fields both pages keep. The instructor page also has the article text and timestamp. */
export type ContentFormValues = {
  title: string
  description: string
  type: ClassFlowContentType
  difficulty: ClassFlowDifficulty
  categoryId: string
  videoUrl: string
  pdfUrl: string
  thumbnailUrl: string
  duration: number
  tags: string
  isPublished: boolean
  isFeatured: boolean
  articleContent?: string
  inspirationTimestampSeconds?: string
}

export type ContentFormUploads = {
  mode: "upload" | "link"
  onModeChange: (mode: "upload" | "link") => void
  uploadingVideo: boolean
  uploadingPdf: boolean
  uploadingThumbnail: boolean
  videoProgress: UploadProgressState | null
  onVideoFile: (file: File) => void
  onPdfFile: (file: File) => void
  onThumbnailFile: (file: File) => void
}

const TYPE_CHOICES: { value: ClassFlowContentType; label: string; Icon: typeof Video }[] = [
  { value: "VIDEO", label: "Video", Icon: Video },
  { value: "PDF", label: "PDF", Icon: FileText },
  { value: "ARTICLE", label: "Article", Icon: Newspaper },
  { value: "QUIZ", label: "Quiz", Icon: ListChecks },
]

function FormSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-gray-400">{title}</p>
      {children}
    </section>
  )
}

export function ClassFlowContentFormDialog<V extends ContentFormValues>({
  open,
  onClose,
  editing,
  categories,
  values,
  onChange,
  uploads,
  onSubmit,
  saving,
  canSubmit,
  message,
  notice,
}: {
  open: boolean
  onClose: () => void
  editing: boolean
  categories: { id: string; name: string; icon: string | null; color: string | null }[]
  values: V
  onChange: (patch: Partial<V>) => void
  uploads: ContentFormUploads
  onSubmit: () => void
  saving: boolean
  canSubmit: boolean
  message?: string | null
  /** Shown at the top, e.g. when this comes from an instructor's request. */
  notice?: ReactNode
}) {
  const busy = uploads.uploadingVideo || uploads.uploadingPdf || uploads.uploadingThumbnail
  const set = (patch: Partial<ContentFormValues>) => onChange(patch as Partial<V>)

  return (
    <Dialog open={open} onOpenChange={(next) => (!next ? onClose() : null)}>
      <DialogContent
        className="app-ui-scope gap-0 p-0 sm:max-w-2xl"
        onInteractOutside={(event) => {
          // Don't lose a video that is still uploading by tapping next to the box.
          if (busy) event.preventDefault()
        }}
      >
        <DialogHeader className="border-b border-gray-100 px-5 py-4 pr-12 sm:px-6">
          <DialogTitle>{editing ? "Edit class flow" : "Add a class flow"}</DialogTitle>
          <DialogDescription>
            {editing ? "Change the details, file or cover picture." : "A video, PDF or article for your instructors."}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-7 px-5 py-5 sm:px-6">
          {notice}

          <FormSection title="What it is">
            <div className="grid grid-cols-4 gap-2" role="radiogroup" aria-label="Type">
              {TYPE_CHOICES.map(({ value, label, Icon }) => {
                const selected = values.type === value
                return (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => set({ type: value })}
                    className={cn(
                      "flex flex-col items-center gap-1.5 rounded-xl border px-2 py-3 text-sm font-medium transition",
                      selected
                        ? "border-gray-900 bg-gray-900 text-white"
                        : "border-gray-200 bg-white text-gray-600 hover:border-gray-300 hover:text-gray-900"
                    )}
                  >
                    <Icon className="h-[18px] w-[18px]" strokeWidth={1.75} />
                    {label}
                  </button>
                )
              })}
            </div>

            <div className="space-y-2">
              <Label htmlFor="class-flow-title">Title</Label>
              <Input
                id="class-flow-title"
                value={values.title}
                onChange={(event) => set({ title: event.target.value })}
                placeholder="e.g. Intermediate jumpboard layering"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="class-flow-description">Description</Label>
              <Textarea
                id="class-flow-description"
                value={values.description}
                onChange={(event) => set({ description: event.target.value })}
                placeholder="What it covers and when to use it"
                rows={3}
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="space-y-2 sm:col-span-1">
                <Label>Category</Label>
                <Select value={values.categoryId} onValueChange={(value) => set({ categoryId: value })}>
                  <SelectTrigger>
                    <SelectValue placeholder="Choose a category" />
                  </SelectTrigger>
                  <SelectContent>
                    {categories.map((category) => (
                      <SelectItem key={category.id} value={category.id}>
                        <span className="flex items-center gap-2">
                          <ClassFlowCategoryIcon icon={category.icon} color={category.color} size="sm" />
                          {category.name}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Level</Label>
                <Select value={values.difficulty} onValueChange={(value) => set({ difficulty: value as ClassFlowDifficulty })}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {DIFFICULTY_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {values.type === "VIDEO" ? (
                <div className="space-y-2">
                  <Label htmlFor="class-flow-duration">Length (minutes)</Label>
                  <Input
                    id="class-flow-duration"
                    type="number"
                    inputMode="numeric"
                    min={0}
                    value={values.duration}
                    onChange={(event) => set({ duration: parseInt(event.target.value, 10) || 0 })}
                    placeholder="30"
                  />
                </div>
              ) : null}
            </div>
          </FormSection>

          {values.type === "VIDEO" || values.type === "PDF" || (values.type === "ARTICLE" && values.articleContent !== undefined) ? (
            <FormSection title={values.type === "ARTICLE" ? "Article" : "File"}>
              {values.type === "VIDEO" ? (
                <ClassFlowMediaField
                  kind="video"
                  value={values.videoUrl}
                  mode={uploads.mode}
                  onModeChange={uploads.onModeChange}
                  uploading={uploads.uploadingVideo}
                  progress={uploads.videoProgress}
                  onFile={uploads.onVideoFile}
                  onChange={(url) => set({ videoUrl: url })}
                />
              ) : null}
              {values.type === "PDF" ? (
                <ClassFlowMediaField
                  kind="pdf"
                  value={values.pdfUrl}
                  mode={uploads.mode}
                  onModeChange={uploads.onModeChange}
                  uploading={uploads.uploadingPdf}
                  onFile={uploads.onPdfFile}
                  onChange={(url) => set({ pdfUrl: url })}
                />
              ) : null}
              {values.type === "ARTICLE" && values.articleContent !== undefined ? (
                <div className="space-y-2">
                  <Label htmlFor="class-flow-article">Article text</Label>
                  <Textarea
                    id="class-flow-article"
                    value={values.articleContent}
                    onChange={(event) => set({ articleContent: event.target.value })}
                    rows={6}
                  />
                </div>
              ) : null}
            </FormSection>
          ) : null}

          <FormSection title="Extras">
            <ClassFlowThumbnailField
              value={values.thumbnailUrl}
              uploading={uploads.uploadingThumbnail}
              onFile={uploads.onThumbnailFile}
              onChange={(url) => set({ thumbnailUrl: url })}
            />
            <div className={cn("grid grid-cols-1 gap-4", values.inspirationTimestampSeconds !== undefined && "sm:grid-cols-2")}>
              <div className="space-y-2">
                <Label htmlFor="class-flow-tags">Tags</Label>
                <Input
                  id="class-flow-tags"
                  value={values.tags}
                  onChange={(event) => set({ tags: event.target.value })}
                  placeholder="reformer, core, beginners"
                />
                <p className="text-xs text-gray-500">Separate with commas. Tags help with search.</p>
              </div>
              {values.inspirationTimestampSeconds !== undefined ? (
                <div className="space-y-2">
                  <Label htmlFor="class-flow-timestamp">Start the video at (seconds)</Label>
                  <Input
                    id="class-flow-timestamp"
                    inputMode="numeric"
                    value={values.inspirationTimestampSeconds}
                    onChange={(event) => set({ inspirationTimestampSeconds: event.target.value })}
                    placeholder="Optional"
                  />
                </div>
              ) : null}
            </div>
          </FormSection>

          <div className="divide-y divide-gray-100 rounded-xl border border-gray-200">
            <label className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3">
              <span>
                <span className="block text-sm font-medium text-gray-900">Published</span>
                <span className="block text-xs text-gray-500">Instructors can see it. Off keeps it as a draft.</span>
              </span>
              <Switch checked={values.isPublished} onCheckedChange={(checked) => set({ isPublished: checked })} />
            </label>
            <label className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3">
              <span>
                <span className="block text-sm font-medium text-gray-900">Featured</span>
                <span className="block text-xs text-gray-500">Marked as featured with a star.</span>
              </span>
              <Switch checked={values.isFeatured} onCheckedChange={(checked) => set({ isFeatured: checked })} />
            </label>
          </div>

          {message ? <p className="rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-700">{message}</p> : null}
        </div>

        <DialogFooter className="sticky bottom-0 border-t border-gray-100 bg-white px-5 py-4 sm:px-6">
          <Button variant="outline" onClick={onClose} className="w-full sm:w-auto">
            Cancel
          </Button>
          <Button
            onClick={onSubmit}
            disabled={saving || busy || !canSubmit}
            className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto"
          >
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            {busy ? "Waiting for upload..." : editing ? "Save changes" : "Add class flow"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
