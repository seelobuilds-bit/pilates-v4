"use client"

import { useState, useEffect, useCallback } from "react"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent } from "@/components/ui/tabs"
import { SegmentedControl } from "@/components/ui/segmented-control"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { EmptyState } from "@/components/ui/empty-state"
import { CardGridSkeleton, PageHeaderSkeleton } from "@/components/ui/skeleton"
import { DirectUploadError, uploadFileDirect } from "@/lib/direct-upload"
import type { UploadProgressState } from "@/components/ui/upload-progress"
import { ClassFlowCategoryIcon } from "@/components/class-flows/category-icon"
import { ClassFlowCategoryDialog } from "@/components/class-flows/category-dialog"
import { ClassFlowContentFormDialog } from "@/components/class-flows/content-form-dialog"
import { ClassFlowLibrary } from "@/components/class-flows/library"
import { ClassFlowPlayer } from "@/components/class-flows/player"
import {
  SERVICE_TYPE_OPTIONS,
  TRAINING_TYPE_OPTIONS,
  difficultyDotClass,
  difficultyLabel,
  formatMinutes,
  requestStatusBadgeClass,
  requestStatusLabel,
} from "@/components/class-flows/labels"
import { cn } from "@/lib/utils"
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  Inbox,
  Loader2,
  Pencil,
  Plus,
  Send,
  Trash2,
  Video,
  X,
} from "lucide-react"
import { formatLocalDate } from "@/lib/date-locale"

interface Category {
  id: string
  name: string
  description: string | null
  icon: string | null
  color: string | null
  contents: Content[]
  _count: { contents: number }
}

interface Content {
  id: string
  title: string
  description: string | null
  type: "VIDEO" | "PDF" | "ARTICLE" | "QUIZ"
  difficulty: "BEGINNER" | "INTERMEDIATE" | "ADVANCED" | "EXPERT"
  videoUrl: string | null
  thumbnailUrl: string | null
  pdfUrl: string | null
  /** Signed storage links for playing uploaded files (the saved addresses stay for editing). */
  playbackVideoUrl?: string | null
  playbackPdfUrl?: string | null
  articleContent: string | null
  duration: number | null
  tags: string[]
  isPublished?: boolean
  isFeatured?: boolean
  inspirationTimestampSeconds?: number | null
  createdByTeacherId?: string | null
  createdByTeacher?: {
    user: {
      firstName: string
      lastName: string
    }
  } | null
  canEdit?: boolean
  category?: { name: string; icon: string | null }
}

interface Progress {
  [key: string]: { isCompleted: boolean; progressPercent: number }
}

type RequestKind = "TRAINING" | "SERVICE"

interface TeacherRequest {
  id: string
  title: string
  description: string
  requestRecordType?: "TRAINING_REQUEST" | "SERVICE_REQUEST"
  requestKind?: RequestKind
  requestSource?: "TEACHER" | "OWNER"
  trainingType: string
  trainingSubtype?: string | null
  serviceRequestType?: "PHYSIO" | "SERVICE" | "SOFTWARE_TRAINING" | null
  serviceLabel?: string | null
  status: "PENDING" | "APPROVED" | "SCHEDULED" | "COMPLETED" | "CANCELLED"
  preferredDate1: string | null
  preferredDate2: string | null
  preferredDate3: string | null
  scheduledDate?: string | null
  scheduledTime?: string | null
  contactName?: string
  contactEmail?: string
  moduleContent?: {
    id: string
    title: string
    categoryName?: string
  } | null
  createdAt: string
}


export default function TeacherClassFlowsPage() {
  const [loading, setLoading] = useState(true)
  const [categories, setCategories] = useState<Category[]>([])
  const [featured, setFeatured] = useState<Content[]>([])
  const [progress, setProgress] = useState<Progress>({})
  const [selectedContent, setSelectedContent] = useState<(Content & { categoryColor?: string | null }) | null>(null)
  const [selectedCategory, setSelectedCategory] = useState<string>("")
  const [pageTab, setPageTab] = useState<"library" | "requests">("library")
  const [teacherRequests, setTeacherRequests] = useState<TeacherRequest[]>([])
  const [canContribute, setCanContribute] = useState(false)
  const [requestKind, setRequestKind] = useState<RequestKind>("TRAINING")
  const [requestForm, setRequestForm] = useState({
    title: "",
    description: "",
    trainingType: "custom",
    serviceRequestType: "SERVICE" as "PHYSIO" | "SERVICE" | "SOFTWARE_TRAINING",
    serviceLabel: "",
    moduleContentId: "",
    preferredDate1: "",
    preferredDate2: "",
    preferredDate3: "",
  })
  const [submittingRequest, setSubmittingRequest] = useState(false)
  const [requestError, setRequestError] = useState<string | null>(null)
  const [requestSuccess, setRequestSuccess] = useState<string | null>(null)
  const [savingContribution, setSavingContribution] = useState(false)
  const [contributionMessage, setContributionMessage] = useState<string | null>(null)
  const [editingContributionId, setEditingContributionId] = useState<string | null>(null)
  const [showCategoryCreator, setShowCategoryCreator] = useState(false)
  const [showContentEditor, setShowContentEditor] = useState(false)
  const [creatingCategory, setCreatingCategory] = useState(false)
  const [newCategory, setNewCategory] = useState({
    name: "",
    description: "",
    icon: "📚",
    color: "#e3120b",
  })
  const [contributionForm, setContributionForm] = useState({
    categoryId: "",
    title: "",
    description: "",
    type: "VIDEO" as "VIDEO" | "PDF" | "ARTICLE" | "QUIZ",
    difficulty: "BEGINNER" as "BEGINNER" | "INTERMEDIATE" | "ADVANCED" | "EXPERT",
    videoUrl: "",
    pdfUrl: "",
    articleContent: "",
    thumbnailUrl: "",
    duration: 0,
    tags: "",
    inspirationTimestampSeconds: "",
    isPublished: true,
    isFeatured: false,
  })
  const [uploadingVideo, setUploadingVideo] = useState(false)
  const [uploadingPdf, setUploadingPdf] = useState(false)
  const [uploadingThumbnail, setUploadingThumbnail] = useState(false)
  const [videoUpload, setVideoUpload] = useState<UploadProgressState | null>(null)
  const [uploadMode, setUploadMode] = useState<"upload" | "link">("upload")

  const fetchData = useCallback(async () => {
    try {
      const [classFlowsRes, requestsRes] = await Promise.all([
        fetch("/api/class-flows"),
        fetch("/api/class-flows/training-requests")
      ])

      if (classFlowsRes.ok) {
        const data = await classFlowsRes.json()
        const nextCategories = data.categories || []
        setCategories(nextCategories)
        setFeatured(data.featured || [])
        setProgress(data.progress || {})
        setCanContribute(data.permissions?.canContribute === true)
        // "" shows every category.
        setSelectedCategory((previous) =>
          previous && nextCategories.some((category: Category) => category.id === previous) ? previous : ""
        )
        setContributionForm((prev) =>
          prev.categoryId || nextCategories.length === 0
            ? prev
            : {
                ...prev,
                categoryId: nextCategories[0].id,
              }
        )
      }

      if (requestsRes.ok) {
        const data = await requestsRes.json()
        setTeacherRequests(data || [])
      }
    } catch (error) {
      console.error("Failed to fetch data:", error)
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    void fetchData()
  }, [fetchData])

  useEffect(() => {
    if (!canContribute) {
      setShowCategoryCreator(false)
      setShowContentEditor(false)
      setEditingContributionId(null)
    }
  }, [canContribute])

  function resetContributionForm(categoryId = categories[0]?.id || "") {
    setContributionForm({
      categoryId,
      title: "",
      description: "",
      type: "VIDEO",
      difficulty: "BEGINNER",
      videoUrl: "",
      pdfUrl: "",
      articleContent: "",
      thumbnailUrl: "",
      duration: 0,
      tags: "",
      inspirationTimestampSeconds: "",
      isPublished: true,
      isFeatured: false,
    })
    setUploadMode("upload")
    setVideoUpload(null)
  }

  // Files go straight from the browser to storage: Vercel refuses uploads over ~4.5MB,
  // and phone videos are usually 50MB to 1GB.
  async function handleFileUpload(
    file: File,
    type: "video" | "pdf" | "thumbnail",
    onProgress?: (fraction: number) => void
  ) {
    try {
      const data = await uploadFileDirect(file, { type, visibility: "private", onProgress })
      return data.url
    } catch (error) {
      console.error("Upload error:", error)
      setContributionMessage(error instanceof DirectUploadError || error instanceof Error ? error.message : "Upload failed")
      return null
    }
  }

  async function onVideoFile(file: File) {

    setContributionMessage(null)
    setUploadingVideo(true)
    const uploadState = { fileName: file.name, totalBytes: file.size, startedAt: Date.now() }
    setVideoUpload({ ...uploadState, progress: 0 })
    const url = await handleFileUpload(file, "video", (progress) =>
      setVideoUpload({ ...uploadState, progress, updatedAt: Date.now() })
    )
    if (url) {
      setContributionForm((prev) => ({ ...prev, videoUrl: url }))
      setVideoUpload(null)
    } else {
      setVideoUpload({ ...uploadState, progress: 0, error: "The video didn't upload. Please try again." })
    }
    setUploadingVideo(false)
  }

  async function onPdfFile(file: File) {

    setUploadingPdf(true)
    const url = await handleFileUpload(file, "pdf")
    if (url) {
      setContributionForm((prev) => ({ ...prev, pdfUrl: url }))
    }
    setUploadingPdf(false)
  }

  async function onThumbnailFile(file: File) {

    setUploadingThumbnail(true)
    const url = await handleFileUpload(file, "thumbnail")
    if (url) {
      setContributionForm((prev) => ({ ...prev, thumbnailUrl: url }))
    }
    setUploadingThumbnail(false)
  }

  async function markComplete(contentId: string) {
    try {
      await fetch(`/api/class-flows/${contentId}/progress`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isCompleted: true, progressPercent: 100 })
      })
      setProgress({
        ...progress,
        [contentId]: { isCompleted: true, progressPercent: 100 }
      })
    } catch (error) {
      console.error("Failed to update progress:", error)
    }
  }

  async function submitTeacherRequest() {
    setRequestError(null)
    setRequestSuccess(null)

    if (!requestForm.title.trim() || !requestForm.description.trim()) {
      setRequestError("Title and description are required.")
      return
    }

    setSubmittingRequest(true)
    try {
      const payload = {
        requestKind,
        requestSource: "TEACHER",
        title: requestForm.title.trim(),
        description: requestForm.description.trim(),
        trainingType: requestKind === "TRAINING" ? requestForm.trainingType : "",
        serviceRequestType: requestKind === "SERVICE" ? requestForm.serviceRequestType : undefined,
        serviceLabel:
          requestKind === "SERVICE" && requestForm.serviceRequestType !== "SOFTWARE_TRAINING"
            ? requestForm.serviceLabel.trim() || null
            : undefined,
        moduleContentId:
          requestKind === "SERVICE" && requestForm.serviceRequestType === "SOFTWARE_TRAINING"
            ? requestForm.moduleContentId || null
            : undefined,
        preferredDate1: requestForm.preferredDate1 || null,
        preferredDate2: requestForm.preferredDate2 || null,
        preferredDate3: requestForm.preferredDate3 || null,
      }

      const res = await fetch("/api/class-flows/training-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      })

      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error || "Failed to submit request")
      }

      setRequestForm({
        title: "",
        description: "",
        trainingType: "custom",
        serviceRequestType: "SERVICE",
        serviceLabel: "",
        moduleContentId: "",
        preferredDate1: "",
        preferredDate2: "",
        preferredDate3: "",
      })
      setRequestSuccess("Request sent to studio admin for approval.")
      void fetchData()
    } catch (error) {
      console.error("Failed to submit teacher request:", error)
      setRequestError(error instanceof Error ? error.message : "Failed to submit request")
    } finally {
      setSubmittingRequest(false)
    }
  }

  const getUnifiedRequestKindLabel = (request: TeacherRequest) => {
    if (request.requestKind === "SERVICE") {
      if (request.serviceRequestType === "PHYSIO") return "Physio Request"
      if (request.serviceRequestType === "SOFTWARE_TRAINING") return "Software Training Request"
      return request.serviceLabel?.trim() || "Service Request"
    }
    return "Training Request"
  }

  async function submitContribution() {
    setContributionMessage(null)

    if (!contributionForm.categoryId || !contributionForm.title.trim() || !contributionForm.description.trim()) {
      setContributionMessage("Category, title, and description are required.")
      return
    }

    setSavingContribution(true)
    try {
      const res = await fetch("/api/studio/class-flows/content", {
        method: editingContributionId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(editingContributionId ? { id: editingContributionId } : {}),
          categoryId: contributionForm.categoryId,
          title: contributionForm.title.trim(),
          description: contributionForm.description.trim(),
          type: contributionForm.type,
          difficulty: contributionForm.difficulty,
          videoUrl: contributionForm.type === "VIDEO" ? contributionForm.videoUrl.trim() || null : null,
          pdfUrl: contributionForm.type === "PDF" ? contributionForm.pdfUrl.trim() || null : null,
          thumbnailUrl: contributionForm.thumbnailUrl.trim() || null,
          articleContent: contributionForm.type === "ARTICLE" ? contributionForm.articleContent.trim() || null : null,
          duration: contributionForm.type === "VIDEO" ? Number(contributionForm.duration || 0) : null,
          tags: contributionForm.tags.split(",").map((tag) => tag.trim()).filter(Boolean),
          inspirationTimestampSeconds:
            contributionForm.inspirationTimestampSeconds.trim() === ""
              ? null
              : Number(contributionForm.inspirationTimestampSeconds),
          isPublished: contributionForm.isPublished,
          isFeatured: contributionForm.isFeatured,
        }),
      })

      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error || "Failed to save contribution")
      }

      resetContributionForm()
      setEditingContributionId(null)
      setShowContentEditor(false)
      setContributionMessage(editingContributionId ? "Content updated." : "Content saved.")
      void fetchData()
    } catch (error) {
      console.error("Failed to save contribution:", error)
      setContributionMessage(error instanceof Error ? error.message : "Failed to save contribution")
    } finally {
      setSavingContribution(false)
    }
  }

  async function createCategory() {
    if (!newCategory.name.trim()) {
      setContributionMessage("Give the category a name before creating it.")
      return
    }

    setCreatingCategory(true)
    setContributionMessage(null)
    try {
      const response = await fetch("/api/studio/class-flows/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(newCategory),
      })

      if (!response.ok) {
        const data = await response.json().catch(() => null)
        throw new Error(data?.error || "Failed to create category")
      }

      const created = await response.json()
      await fetchData()
      setSelectedCategory(created.id)
      setContributionForm((prev) => ({ ...prev, categoryId: created.id }))
      setNewCategory({
        name: "",
        description: "",
        icon: "📚",
        color: "#e3120b",
      })
      setShowCategoryCreator(false)
      setContributionMessage("Category created.")
    } catch (error) {
      console.error("Failed to create teacher category:", error)
      setContributionMessage(error instanceof Error ? error.message : "Failed to create category")
    } finally {
      setCreatingCategory(false)
    }
  }

  function startEditingContribution(content: Content & { categoryId?: string }) {
    setEditingContributionId(content.id)
    setContributionForm({
      categoryId: content.categoryId || categories[0]?.id || "",
      title: content.title,
      description: content.description || "",
      type: content.type,
      difficulty: content.difficulty,
      videoUrl: content.videoUrl || "",
      pdfUrl: content.pdfUrl || "",
      articleContent: content.articleContent || "",
      thumbnailUrl: content.thumbnailUrl || "",
      duration: content.duration || 0,
      tags: content.tags.join(", "),
      inspirationTimestampSeconds:
        typeof content.inspirationTimestampSeconds === "number" ? String(content.inspirationTimestampSeconds) : "",
      isPublished: content.isPublished ?? true,
      isFeatured: content.isFeatured ?? false,
    })
    setUploadMode("upload")
    setShowContentEditor(true)
  }

  async function deleteContribution(contentId: string) {
    if (!window.confirm("Delete this contribution?")) return

    setContributionMessage(null)
    try {
      const response = await fetch(`/api/studio/class-flows/content?id=${contentId}`, {
        method: "DELETE",
      })

      if (!response.ok) {
        const data = await response.json().catch(() => ({}))
        throw new Error(data.error || "Failed to delete contribution")
      }

      if (editingContributionId === contentId) {
        setEditingContributionId(null)
        resetContributionForm()
      }
      setContributionMessage("Content deleted.")
      await fetchData()
    } catch (error) {
      console.error("Failed to delete contribution:", error)
      setContributionMessage(error instanceof Error ? error.message : "Failed to delete contribution")
    }
  }

  const allContent = categories.flatMap(c => c.contents.map(content => ({
    ...content,
    categoryId: c.id,
    categoryName: c.name,
    categoryIcon: c.icon
  })))

  const completedCount = Object.values(progress).filter(p => p.isCompleted).length
  const totalContent = allContent.length
  const progressPercent = totalContent > 0 ? Math.round((completedCount / totalContent) * 100) : 0
  const activeCategory = categories.find((category) => category.id === selectedCategory) ?? categories[0] ?? null
  const featuredIds = new Set(featured.map((item) => item.id))
  const libraryCategories = categories.map((category) => ({
    ...category,
    count: category._count.contents,
    contents: category.contents.map((content) => ({
      ...content,
      isFeatured: Boolean(content.isFeatured) || featuredIds.has(content.id),
    })),
  }))
  const formatRequestDate = (value: string | null | undefined) => {
    if (!value) return null
    return formatLocalDate(new Date(value), {
      year: "numeric",
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    })
  }

  function closeContentEditor() {
    setShowContentEditor(false)
    setEditingContributionId(null)
    setContributionMessage(null)
    resetContributionForm(activeCategory?.id || categories[0]?.id || "")
  }

  function openNewContribution(categoryId?: string) {
    setEditingContributionId(null)
    setContributionMessage(null)
    resetContributionForm(categoryId || activeCategory?.id || categories[0]?.id || "")
    setShowContentEditor(true)
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50/50 p-4 sm:p-6 lg:p-8" role="status" aria-live="polite">
        <span className="sr-only">Loading class flows…</span>
        <PageHeaderSkeleton withAction={false} />
        <CardGridSkeleton />
      </div>
    )
  }

  // One class flow, opened
  if (selectedContent) {
    const isDone = Boolean(progress[selectedContent.id]?.isCompleted)
    return (
      <div className="min-h-screen bg-gray-50/50 p-4 sm:p-6 lg:p-8">
        <Button variant="ghost" size="sm" onClick={() => setSelectedContent(null)} className="-ml-2 mb-4 text-gray-600">
          <ArrowLeft className="mr-2 h-4 w-4" />
          Back to library
        </Button>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="space-y-5 lg:col-span-2">
            <ClassFlowPlayer content={selectedContent} pdfAction="download" />

            <div className="rounded-xl border border-gray-200 bg-white p-5 sm:p-6">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-gray-500">
                {selectedContent.category ? (
                  <span className="inline-flex items-center gap-1.5">
                    <ClassFlowCategoryIcon icon={selectedContent.category.icon} color={selectedContent.categoryColor} size="sm" />
                    {selectedContent.category.name}
                  </span>
                ) : null}
                <span className="inline-flex items-center gap-1.5">
                  <span className={cn("h-1.5 w-1.5 rounded-full", difficultyDotClass(selectedContent.difficulty))} aria-hidden="true" />
                  {difficultyLabel(selectedContent.difficulty)}
                </span>
                {formatMinutes(selectedContent.duration) ? (
                  <span className="inline-flex items-center gap-1.5">
                    <Clock className="h-3.5 w-3.5" />
                    {formatMinutes(selectedContent.duration)}
                  </span>
                ) : null}
              </div>
              <div className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <h1 className="text-xl font-bold leading-snug text-gray-900 sm:text-2xl">{selectedContent.title}</h1>
                {isDone ? (
                  <span className="inline-flex w-fit shrink-0 items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1.5 text-sm font-medium text-emerald-700 ring-1 ring-emerald-200">
                    <CheckCircle2 className="h-4 w-4" />
                    Done
                  </span>
                ) : (
                  <Button onClick={() => markComplete(selectedContent.id)} className="w-full shrink-0 bg-violet-600 hover:bg-violet-700 sm:w-auto">
                    <CheckCircle2 className="mr-2 h-4 w-4" />
                    Mark as done
                  </Button>
                )}
              </div>
              {selectedContent.description && selectedContent.type !== "ARTICLE" ? (
                <p className="mt-3 whitespace-pre-line leading-relaxed text-gray-600">{selectedContent.description}</p>
              ) : null}
            </div>
          </div>

          <aside className="space-y-4">
            <div className="rounded-xl border border-gray-200 bg-white p-5">
              <h2 className="text-sm font-semibold text-gray-900">Your progress</h2>
              <ProgressBar done={completedCount} total={totalContent} className="mt-3" />
            </div>
            {selectedContent.tags.length > 0 ? (
              <div className="rounded-xl border border-gray-200 bg-white p-5">
                <h2 className="text-sm font-semibold text-gray-900">Tags</h2>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {selectedContent.tags.map((tag, i) => (
                    <span key={i} className="rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-600">
                      {tag}
                    </span>
                  ))}
                </div>
              </div>
            ) : null}
          </aside>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-gray-50/50 p-4 sm:p-6 lg:p-8">
      {/* Header */}
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Class flows</h1>
          <p className="mt-1 text-gray-500">Learn new techniques and find ideas for your classes.</p>
        </div>
        {canContribute && categories.length > 0 ? (
          <Button onClick={() => openNewContribution()} className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto">
            <Plus className="mr-2 h-4 w-4" />
            Add class flow
          </Button>
        ) : null}
      </div>

      {/* Progress */}
      <div className="mb-6 flex flex-col gap-3 rounded-xl border border-gray-200 bg-white p-4 sm:flex-row sm:items-center sm:gap-6 sm:p-5">
        <div className="sm:w-56">
          <p className="text-sm font-semibold text-gray-900">Your progress</p>
          <p className="text-sm text-gray-500">
            {completedCount} of {totalContent} done
          </p>
        </div>
        <div className="flex flex-1 items-center gap-3">
          <div className="h-2 flex-1 overflow-hidden rounded-full bg-gray-100">
            <div className="h-full rounded-full bg-violet-600 transition-all" style={{ width: `${progressPercent}%` }} />
          </div>
          <span className="w-10 text-right text-sm font-medium tabular-nums text-gray-900">{progressPercent}%</span>
        </div>
      </div>

      {contributionMessage && !showContentEditor && !showCategoryCreator ? (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm text-gray-700" role="status">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            {contributionMessage}
          </span>
          <Button variant="ghost" size="sm" className="h-7 w-7 p-0 text-gray-500" onClick={() => setContributionMessage(null)} aria-label="Dismiss">
            <X className="h-4 w-4" />
          </Button>
        </div>
      ) : null}

      <Tabs value={pageTab} onValueChange={(value) => setPageTab(value as "library" | "requests")} className="space-y-5">
        <SegmentedControl
          look="tabs"
          label="Class flows section"
          value={pageTab}
          onChange={setPageTab}
          options={[
            { value: "library", label: "Library" },
            { value: "requests", label: "Requests" },
          ]}
        />

        {/* Library */}
        <TabsContent value="library" className="mt-0">
          {categories.length === 0 ? (
            <EmptyState
              variant="card"
              icon={<Video />}
              title="No class flows yet"
              description={
                canContribute
                  ? "Start with a category, for example Reformer basics, then add videos to it."
                  : "Your studio hasn't added any yet. Check back soon."
              }
              action={
                canContribute ? (
                  <Button onClick={() => setShowCategoryCreator(true)} className="bg-violet-600 hover:bg-violet-700">
                    <Plus className="mr-2 h-4 w-4" />
                    Create category
                  </Button>
                ) : null
              }
            />
          ) : (
            <ClassFlowLibrary
              categories={libraryCategories}
              selectedCategoryId={selectedCategory}
              onSelectCategory={setSelectedCategory}
              onNewCategory={canContribute ? () => setShowCategoryCreator(true) : undefined}
              onAddToCategory={canContribute ? (categoryId) => openNewContribution(categoryId) : undefined}
              isCompleted={(content) => Boolean(progress[content.id]?.isCompleted)}
              onOpen={(content, category) =>
                setSelectedContent({
                  ...content,
                  category: content.category ?? { name: category.name, icon: category.icon },
                  categoryColor: category.color,
                })
              }
              cardMenu={(content, category) =>
                canContribute && content.canEdit
                  ? [
                      {
                        label: "Edit",
                        icon: <Pencil className="h-4 w-4" />,
                        onSelect: () => {
                          startEditingContribution({ ...content, categoryId: category.id })
                        },
                      },
                      {
                        label: "Delete",
                        icon: <Trash2 className="h-4 w-4" />,
                        destructive: true,
                        onSelect: () => void deleteContribution(content.id),
                      },
                    ]
                  : []
              }
            />
          )}
        </TabsContent>

        {/* Requests */}
        <TabsContent value="requests" className="mt-0">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
            <section className="rounded-xl border border-gray-200 bg-white p-5 sm:p-6 lg:col-span-3">
              <h2 className="text-base font-semibold text-gray-900">Ask for training or support</h2>
              <p className="mt-0.5 text-sm text-gray-500">Your studio team sees it and gets back to you.</p>

              <div className="mt-5 space-y-4">
                <div className="space-y-2">
                  <Label>What do you need?</Label>
                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        { value: "TRAINING", label: "Training", hint: "Teacher training" },
                        { value: "SERVICE", label: "Support", hint: "Physio, service or software" },
                      ] as const
                    ).map((option) => {
                      const selected = requestKind === option.value
                      return (
                        <button
                          key={option.value}
                          type="button"
                          aria-pressed={selected}
                          onClick={() => setRequestKind(option.value)}
                          className={cn(
                            "rounded-xl border px-3 py-2.5 text-left transition",
                            selected ? "border-gray-900 bg-gray-900 text-white" : "border-gray-200 bg-white hover:border-gray-300"
                          )}
                        >
                          <span className="block text-sm font-medium">{option.label}</span>
                          <span className={cn("block text-xs", selected ? "text-white/70" : "text-gray-500")}>{option.hint}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>

                {requestKind === "TRAINING" ? (
                  <div className="space-y-2">
                    <Label>Training type</Label>
                    <Select
                      value={requestForm.trainingType}
                      onValueChange={(value) => setRequestForm((prev) => ({ ...prev, trainingType: value }))}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {TRAINING_TYPE_OPTIONS.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <Label>Service type</Label>
                    <Select
                      value={requestForm.serviceRequestType}
                      onValueChange={(value) =>
                        setRequestForm((prev) => ({
                          ...prev,
                          serviceRequestType: value as "PHYSIO" | "SERVICE" | "SOFTWARE_TRAINING",
                        }))
                      }
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {SERVICE_TYPE_OPTIONS.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}

                {requestKind === "SERVICE" && requestForm.serviceRequestType === "SERVICE" ? (
                  <div className="space-y-2">
                    <Label htmlFor="request-service-label">What service?</Label>
                    <Input
                      id="request-service-label"
                      value={requestForm.serviceLabel}
                      onChange={(e) => setRequestForm((prev) => ({ ...prev, serviceLabel: e.target.value }))}
                      placeholder="e.g. equipment service, movement screen, guest specialist"
                    />
                  </div>
                ) : null}

                {requestKind === "SERVICE" && requestForm.serviceRequestType === "SOFTWARE_TRAINING" ? (
                  <div className="space-y-2">
                    <Label>Which class flow?</Label>
                    <Select
                      value={requestForm.moduleContentId}
                      onValueChange={(value) => setRequestForm((prev) => ({ ...prev, moduleContentId: value }))}
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="Choose the class flow you want help with" />
                      </SelectTrigger>
                      <SelectContent>
                        {allContent.map((content) => (
                          <SelectItem key={content.id} value={content.id}>
                            {content.categoryName} • {content.title}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                ) : null}

                <div className="space-y-2">
                  <Label htmlFor="request-title">Title</Label>
                  <Input
                    id="request-title"
                    value={requestForm.title}
                    onChange={(e) => setRequestForm((prev) => ({ ...prev, title: e.target.value }))}
                    placeholder={requestKind === "TRAINING" ? "e.g. Prenatal teacher workshop" : "e.g. Software training follow-up"}
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="request-description">
                    {requestKind === "TRAINING" ? "What should this training cover?" : "What support do you need?"}
                  </Label>
                  <Textarea
                    id="request-description"
                    value={requestForm.description}
                    onChange={(e) => setRequestForm((prev) => ({ ...prev, description: e.target.value }))}
                    placeholder={
                      requestKind === "TRAINING"
                        ? "The skills, corrections or sequences you'd like to work on."
                        : "What you need booked, how you'd like it, and the result you want."
                    }
                    rows={4}
                  />
                </div>

                <div className="space-y-2">
                  <Label>Dates that suit you (optional)</Label>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    {(["preferredDate1", "preferredDate2", "preferredDate3"] as const).map((field, index) => (
                      <Input
                        key={field}
                        type="date"
                        aria-label={`Preferred date ${index + 1}`}
                        value={requestForm[field]}
                        onChange={(e) => setRequestForm((prev) => ({ ...prev, [field]: e.target.value }))}
                      />
                    ))}
                  </div>
                </div>

                {requestError ? <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{requestError}</p> : null}
                {requestSuccess ? <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{requestSuccess}</p> : null}

                <div className="flex justify-end">
                  <Button
                    onClick={submitTeacherRequest}
                    disabled={submittingRequest}
                    className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto"
                  >
                    {submittingRequest ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
                    Send request
                  </Button>
                </div>
              </div>
            </section>

            <section className="lg:col-span-2">
              <h2 className="mb-3 text-base font-semibold text-gray-900">Your requests</h2>
              {teacherRequests.length === 0 ? (
                <EmptyState
                  variant="card"
                  size="sm"
                  icon={<Inbox />}
                  title="No requests yet"
                  description="Requests you send appear here with their status."
                />
              ) : (
                <div className="divide-y divide-gray-100 overflow-hidden rounded-xl border border-gray-200 bg-white">
                  {teacherRequests.map((request) => {
                    const preferred = [request.preferredDate1, request.preferredDate2, request.preferredDate3]
                      .map(formatRequestDate)
                      .filter(Boolean)
                    return (
                      <div key={request.id} className="p-4">
                        <div className="flex items-start justify-between gap-3">
                          <p className="font-medium text-gray-900">{request.title}</p>
                          <span
                            className={cn(
                              "shrink-0 rounded-full border px-2 py-0.5 text-xs font-medium",
                              requestStatusBadgeClass(request.status)
                            )}
                          >
                            {requestStatusLabel(request.status)}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-gray-500">
                          {getUnifiedRequestKindLabel(request)} · Sent {formatLocalDate(new Date(request.createdAt))}
                        </p>
                        <p className="mt-2 line-clamp-3 text-sm text-gray-600">{request.description}</p>
                        <div className="mt-2 space-y-0.5 text-xs text-gray-500">
                          {request.moduleContent ? (
                            <p>
                              Class flow: {request.moduleContent.categoryName ? `${request.moduleContent.categoryName} • ` : ""}
                              {request.moduleContent.title}
                            </p>
                          ) : null}
                          {request.scheduledDate || request.scheduledTime ? (
                            <p>
                              Scheduled: {formatRequestDate(request.scheduledDate) || "Date to be confirmed"}
                              {request.scheduledTime ? ` • ${request.scheduledTime}` : ""}
                            </p>
                          ) : null}
                          {preferred.length > 0 ? <p>Dates that suit: {preferred.join(", ")}</p> : null}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </section>
          </div>
        </TabsContent>
      </Tabs>

      <ClassFlowCategoryDialog
        open={showCategoryCreator}
        onClose={() => setShowCategoryCreator(false)}
        values={newCategory}
        onChange={setNewCategory}
        onSubmit={() => void createCategory()}
        saving={creatingCategory}
        message={contributionMessage}
      />

      <ClassFlowContentFormDialog
        open={showContentEditor}
        onClose={closeContentEditor}
        editing={Boolean(editingContributionId)}
        categories={categories}
        values={contributionForm}
        onChange={(patch) => setContributionForm((prev) => ({ ...prev, ...patch }))}
        uploads={{
          mode: uploadMode,
          onModeChange: setUploadMode,
          uploadingVideo,
          uploadingPdf,
          uploadingThumbnail,
          videoProgress: videoUpload,
          onVideoFile: (file) => void onVideoFile(file),
          onPdfFile: (file) => void onPdfFile(file),
          onThumbnailFile: (file) => void onThumbnailFile(file),
        }}
        onSubmit={() => void submitContribution()}
        saving={savingContribution}
        canSubmit
        message={contributionMessage}
      />
    </div>
  )
}

function ProgressBar({ done, total, className }: { done: number; total: number; className?: string }) {
  const percent = total > 0 ? Math.round((done / total) * 100) : 0
  return (
    <div className={className}>
      <div className="mb-2 flex justify-between text-sm">
        <span className="text-gray-500">
          {done} of {total} done
        </span>
        <span className="font-medium tabular-nums text-gray-900">{percent}%</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-gray-100">
        <div className="h-full rounded-full bg-violet-600 transition-all" style={{ width: `${percent}%` }} />
      </div>
    </div>
  )
}
