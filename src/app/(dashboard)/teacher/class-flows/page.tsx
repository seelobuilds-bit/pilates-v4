"use client"

import { useState, useEffect, useCallback, useRef } from "react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { getClassFlowDisplayIcon } from "@/lib/class-flows/presentation"
import { DirectUploadError, uploadFileDirect } from "@/lib/direct-upload"
import { UploadProgress, type UploadProgressState } from "@/components/ui/upload-progress"
import { 
  FileText, 
  Video, 
  BookOpen,
  Loader2,
  CheckCircle,
  Clock,
  Star,
  Download,
  ArrowLeft,
  GraduationCap,
  Send,
  ChevronRight,
  Plus,
  Trash2,
  X,
  Upload,
  Link as LinkIcon,
  File,
  Image as ImageIcon,
} from "lucide-react"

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

const CATEGORY_EMOJI_OPTIONS = ["📚", "🎥", "🧘", "🏃", "💪", "🎯", "🌀", "🩺", "🧠", "🪑", "🔥", "⭐"]

export default function TeacherClassFlowsPage() {
  const [loading, setLoading] = useState(true)
  const [categories, setCategories] = useState<Category[]>([])
  const [featured, setFeatured] = useState<Content[]>([])
  const [progress, setProgress] = useState<Progress>({})
  const [selectedContent, setSelectedContent] = useState<Content | null>(null)
  const [selectedCategory, setSelectedCategory] = useState<string>("")
  const [difficultyFilter, setDifficultyFilter] = useState<string>("all")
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
  const videoInputRef = useRef<HTMLInputElement>(null)
  const pdfInputRef = useRef<HTMLInputElement>(null)
  const thumbnailInputRef = useRef<HTMLInputElement>(null)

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
        setSelectedCategory((previous) => {
          if (nextCategories.length === 0) return ""
          if (previous && nextCategories.some((category: Category) => category.id === previous)) {
            return previous
          }
          return nextCategories[0].id
        })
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

  function isUploadedAsset(url: string | null | undefined): boolean {
    if (!url) return false
    return url.startsWith("/uploads") || url.startsWith("/api/media") || url.startsWith("http://") || url.startsWith("https://")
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

  async function onVideoFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ""
    if (!file) return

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

  async function onPdfFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ""
    if (!file) return

    setUploadingPdf(true)
    const url = await handleFileUpload(file, "pdf")
    if (url) {
      setContributionForm((prev) => ({ ...prev, pdfUrl: url }))
    }
    setUploadingPdf(false)
  }

  async function onThumbnailFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ""
    if (!file) return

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

  const getDifficultyColor = (difficulty: string) => {
    switch (difficulty) {
      case "BEGINNER": return "bg-emerald-100 text-emerald-700"
      case "INTERMEDIATE": return "bg-blue-100 text-blue-700"
      case "ADVANCED": return "bg-amber-100 text-amber-700"
      case "EXPERT": return "bg-red-100 text-red-700"
      default: return "bg-gray-100 text-gray-700"
    }
  }

  const getRequestStatusColor = (status: TeacherRequest["status"]) => {
    switch (status) {
      case "PENDING": return "bg-amber-100 text-amber-700"
      case "APPROVED": return "bg-blue-100 text-blue-700"
      case "SCHEDULED": return "bg-violet-100 text-violet-700"
      case "COMPLETED": return "bg-emerald-100 text-emerald-700"
      case "CANCELLED": return "bg-gray-100 text-gray-600"
      default: return "bg-gray-100 text-gray-600"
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

  const filteredContent = allContent.filter(c => {
    if (selectedCategory && c.categoryId !== selectedCategory) return false
    if (difficultyFilter !== "all" && c.difficulty !== difficultyFilter) return false
    return true
  })

  const completedCount = Object.values(progress).filter(p => p.isCompleted).length
  const totalContent = allContent.length
  const activeCategory = categories.find((category) => category.id === selectedCategory) ?? categories[0] ?? null
  const activeCategoryContents = filteredContent.filter((content) => content.categoryId === activeCategory?.id)
  const formatRequestDate = (value: string | null | undefined) => {
    if (!value) return null
    return new Intl.DateTimeFormat(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    }).format(new Date(value))
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50/50 p-4 sm:p-6 lg:p-8 flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-violet-600" />
      </div>
    )
  }

  // Content Detail View
  if (selectedContent) {
    return (
      <div className="min-h-screen bg-gray-50/50 p-4 sm:p-6 lg:p-8">
        <Button 
          variant="ghost" 
          onClick={() => setSelectedContent(null)}
          className="mb-6 w-full sm:w-auto"
        >
          <ArrowLeft className="h-4 w-4 mr-2" />
          Back to Library
        </Button>

        <div className="grid grid-cols-1 gap-8 lg:grid-cols-3">
          {/* Main Content */}
          <div className="lg:col-span-2 space-y-6">
            {/* Video/PDF Viewer */}
            <Card className="border-0 shadow-sm overflow-hidden">
              {selectedContent.type === "VIDEO" && selectedContent.videoUrl && (
                <div className="aspect-video bg-black">
                  {selectedContent.videoUrl.includes("youtube") ? (
                    <iframe
                      src={selectedContent.videoUrl.replace("watch?v=", "embed/")}
                      className="w-full h-full"
                      allowFullScreen
                    />
                  ) : selectedContent.videoUrl.includes("vimeo") ? (
                    <iframe
                      src={`https://player.vimeo.com/video/${selectedContent.videoUrl.split("/").pop()}`}
                      className="w-full h-full"
                      allowFullScreen
                    />
                  ) : (
                    <video
                      src={selectedContent.playbackVideoUrl || selectedContent.videoUrl}
                      controls
                      playsInline
                      preload="metadata"
                      className="w-full h-full"
                    />
                  )}
                </div>
              )}
              {selectedContent.type === "PDF" && selectedContent.pdfUrl && (
                <div className="p-6 text-center sm:p-8">
                  <FileText className="h-16 w-16 text-red-500 mx-auto mb-4" />
                  <h3 className="font-semibold text-gray-900 mb-2">PDF Document</h3>
                  <Button asChild>
                    <a href={selectedContent.playbackPdfUrl || selectedContent.pdfUrl} target="_blank" rel="noopener noreferrer">
                      <Download className="h-4 w-4 mr-2" />
                      Download PDF
                    </a>
                  </Button>
                </div>
              )}
              {selectedContent.type === "ARTICLE" && (
                <div className="p-6 prose max-w-none">
                  {selectedContent.articleContent || "Article content will appear here."}
                </div>
              )}
            </Card>

            {/* Content Info */}
            <Card className="border-0 shadow-sm">
              <CardContent className="p-6">
                <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      {selectedContent.category && (
                        <Badge variant="secondary">
                          {getClassFlowDisplayIcon(selectedContent.category.icon)} {selectedContent.category.name}
                        </Badge>
                      )}
                      <Badge className={getDifficultyColor(selectedContent.difficulty)}>
                        {selectedContent.difficulty}
                      </Badge>
                    </div>
                    <h1 className="text-2xl font-bold text-gray-900">{selectedContent.title}</h1>
                  </div>
                  {progress[selectedContent.id]?.isCompleted ? (
                    <Badge className="w-fit bg-emerald-100 text-emerald-700">
                      <CheckCircle className="h-4 w-4 mr-1" />
                      Completed
                    </Badge>
                  ) : (
                    <Button onClick={() => markComplete(selectedContent.id)} className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto">
                      <CheckCircle className="h-4 w-4 mr-2" />
                      Mark Complete
                    </Button>
                  )}
                </div>
                <p className="text-gray-600 mb-4">{selectedContent.description}</p>
                {selectedContent.duration ? (
                  <div className="flex items-center gap-2 text-sm text-gray-500">
                    <Clock className="h-4 w-4" />
                    {selectedContent.duration} minutes
                  </div>
                ) : null}
              </CardContent>
            </Card>
          </div>

          {/* Sidebar */}
          <div className="space-y-6">
            {/* Progress */}
            <Card className="border-0 shadow-sm">
              <CardContent className="p-6">
                <h3 className="font-semibold text-gray-900 mb-4">Your Progress</h3>
                <div className="space-y-4">
                  <div>
                    <div className="flex justify-between text-sm mb-2">
                      <span className="text-gray-500">Overall Completion</span>
                      <span className="font-medium">{completedCount}/{totalContent}</span>
                    </div>
                    <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
                      <div 
                        className="h-full bg-violet-500 rounded-full transition-all"
                        style={{ width: `${totalContent > 0 ? (completedCount / totalContent) * 100 : 0}%` }}
                      />
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Tags */}
            {selectedContent.tags.length > 0 && (
              <Card className="border-0 shadow-sm">
                <CardContent className="p-6">
                  <h3 className="font-semibold text-gray-900 mb-3">Tags</h3>
                  <div className="flex flex-wrap gap-2">
                    {selectedContent.tags.map((tag, i) => (
                      <Badge key={i} variant="secondary">{tag}</Badge>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-gray-50/50 p-4 sm:p-6 lg:p-8">
      {/* Header */}
      <div className="mb-8 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Class Flows</h1>
          <p className="text-gray-500">Learn new techniques, build out your library, and organise class flow content.</p>
        </div>
      </div>

      {/* Progress Banner */}
      <Card className="border-0 shadow-sm bg-gradient-to-r from-violet-600 to-violet-500 text-white mb-8">
        <CardContent className="p-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-xl font-semibold mb-1">Your Learning Journey</h2>
              <p className="text-violet-100">
                {completedCount} of {totalContent} modules completed
              </p>
            </div>
            <div className="w-full sm:w-48">
              <div className="flex justify-between text-sm mb-2">
                <span className="text-violet-200">Progress</span>
                <span className="font-medium">
                  {totalContent > 0 ? Math.round((completedCount / totalContent) * 100) : 0}%
                </span>
              </div>
              <div className="h-3 bg-white/30 rounded-full overflow-hidden">
                <div 
                  className="h-full bg-white rounded-full transition-all"
                  style={{ width: `${totalContent > 0 ? (completedCount / totalContent) * 100 : 0}%` }}
                />
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <Tabs defaultValue="library" className="space-y-6">
        <TabsList className="h-auto w-fit max-w-full justify-start gap-1 overflow-x-auto border-0 bg-white p-1 shadow-sm">
          <TabsTrigger value="library" className="shrink-0 data-[state=active]:bg-violet-50 data-[state=active]:text-violet-700">
            <BookOpen className="h-4 w-4 mr-2" />
            Content Library
          </TabsTrigger>
          <TabsTrigger value="requests" className="shrink-0 data-[state=active]:bg-violet-50 data-[state=active]:text-violet-700">
            <GraduationCap className="h-4 w-4 mr-2" />
            Requests
          </TabsTrigger>
        </TabsList>

        {/* Content Library */}
        <TabsContent value="library" className="space-y-6">
          {categories.length === 0 ? (
            <Card className="border-0 shadow-sm">
              <CardContent className="p-12 text-center">
                <BookOpen className="h-12 w-12 text-gray-300 mx-auto mb-4" />
                <h3 className="font-semibold text-gray-900 mb-2">No content available</h3>
                <p className="text-gray-500">Check back soon for new training materials</p>
              </CardContent>
            </Card>
          ) : (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
              <Card className="border-0 shadow-sm lg:col-span-1">
                <CardContent className="p-4">
                  <div className="mb-4 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <h3 className="font-semibold">Categories</h3>
                      <Badge variant="secondary">{categories.length}</Badge>
                    </div>
                    {canContribute ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setShowCategoryCreator(true)}
                      >
                        <Plus className="mr-2 h-4 w-4" />
                        Create Category
                      </Button>
                    ) : null}
                  </div>
                  <div className="space-y-2">
                    {categories.map((category) => (
                      <button
                        key={category.id}
                        onClick={() => setSelectedCategory(category.id)}
                        className={`w-full rounded-lg p-3 text-left transition-colors ${
                          activeCategory?.id === category.id
                            ? "border-2 border-violet-200 bg-violet-50"
                            : "bg-gray-50 hover:bg-gray-100"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-center gap-3">
                            <span className="text-2xl">{getClassFlowDisplayIcon(category.icon)}</span>
                            <div>
                              <p className="font-medium text-gray-900">{category.name}</p>
                              <p className="text-xs text-gray-500">{category._count.contents} items</p>
                            </div>
                          </div>
                          <ChevronRight className="h-4 w-4 shrink-0 text-gray-400" />
                        </div>
                      </button>
                    ))}
                  </div>
                </CardContent>
              </Card>

              <Card className="border-0 shadow-sm lg:col-span-2">
                <CardContent className="p-4">
                  <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <h3 className="font-semibold">{activeCategory?.name || "Select a category"}</h3>
                      {activeCategory?.description ? (
                        <p className="text-sm text-gray-500">{activeCategory.description}</p>
                      ) : null}
                    </div>
                    <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row sm:items-center">
                      <div className="w-full sm:w-[210px]">
                        <Select value={difficultyFilter} onValueChange={setDifficultyFilter}>
                          <SelectTrigger className="bg-white">
                            <SelectValue placeholder="All Levels" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="all">All Levels</SelectItem>
                            <SelectItem value="BEGINNER">Beginner</SelectItem>
                            <SelectItem value="INTERMEDIATE">Intermediate</SelectItem>
                            <SelectItem value="ADVANCED">Advanced</SelectItem>
                            <SelectItem value="EXPERT">Expert</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      {canContribute ? (
                        <div className="flex flex-col gap-2 sm:flex-row">
                          <Button
                            type="button"
                            onClick={() => {
                              setEditingContributionId(null)
                              setContributionMessage(null)
                              resetContributionForm(activeCategory?.id || categories[0]?.id || "")
                              setShowContentEditor(true)
                            }}
                            className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto"
                          >
                            <Plus className="mr-2 h-4 w-4" />
                            Add Content
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  </div>

                  {activeCategoryContents.length === 0 ? (
                    <div className="rounded-lg bg-gray-50 py-8 text-center">
                      <p className="text-gray-500">No content in this category yet</p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {activeCategoryContents.map((content) => (
                        <button
                          key={content.id}
                          className="w-full rounded-lg bg-gray-50 p-4 text-left transition-colors hover:bg-gray-100"
                          onClick={() => setSelectedContent(content)}
                        >
                          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                            <div className="flex items-start gap-4 sm:items-center">
                              <div className={`rounded-lg p-2 ${content.type === "VIDEO" ? "bg-blue-100" : "bg-amber-100"}`}>
                                {content.type === "VIDEO" ? (
                                  <Video className="h-5 w-5 text-blue-600" />
                                ) : (
                                  <FileText className="h-5 w-5 text-amber-600" />
                                )}
                              </div>
                              <div>
                                <div className="flex items-center gap-2">
                                  <p className="font-medium text-gray-900">{content.title}</p>
                                  {featured.some((item) => item.id === content.id) ? (
                                    <Star className="h-4 w-4 fill-amber-500 text-amber-500" />
                                  ) : null}
                                  {progress[content.id]?.isCompleted ? (
                                    <Badge className="bg-emerald-100 text-emerald-700">Completed</Badge>
                                  ) : null}
                                </div>
                                <div className="mt-1 flex flex-wrap items-center gap-2 sm:gap-3">
                                  <Badge variant="outline" className={`text-xs ${getDifficultyColor(content.difficulty)}`}>
                                    {content.difficulty}
                                  </Badge>
                                  {content.duration ? (
                                    <span className="text-xs text-gray-500">{content.duration} min</span>
                                  ) : null}
                                </div>
                                {content.description ? (
                                  <p className="mt-2 line-clamp-2 text-sm text-gray-500">{content.description}</p>
                                ) : null}
                              </div>
                            </div>
                            <div className="flex items-center gap-2">
                              {canContribute && content.canEdit ? (
                                <>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={(event) => {
                                      event.stopPropagation()
                                      startEditingContribution(content)
                                      setSelectedCategory(content.categoryId)
                                    }}
                                  >
                                    Edit
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={(event) => {
                                      event.stopPropagation()
                                      void deleteContribution(content.id)
                                    }}
                                  >
                                    <Trash2 className="h-4 w-4" />
                                  </Button>
                                </>
                              ) : null}
                              <ChevronRight className="hidden h-4 w-4 shrink-0 text-gray-400 sm:block" />
                            </div>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          )}

        </TabsContent>

        <TabsContent value="requests" className="space-y-6">
          <Card className="border-0 shadow-sm">
            <CardContent className="p-6 space-y-4">
              <div>
                <h3 className="text-lg font-semibold text-gray-900">Request Support</h3>
                <p className="text-sm text-gray-500">
                  Request training or service support from the studio team.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label>Request Type</Label>
                  <Select value={requestKind} onValueChange={(value) => setRequestKind(value as RequestKind)}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="TRAINING">Teacher Training</SelectItem>
                        <SelectItem value="SERVICE">Physio / Service / Software Support</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                {requestKind === "TRAINING" && (
                  <div className="space-y-2">
                    <Label>Training Type</Label>
                    <Select
                      value={requestForm.trainingType}
                      onValueChange={(value) => setRequestForm((prev) => ({ ...prev, trainingType: value }))}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="reformer-basics">Reformer Basics</SelectItem>
                        <SelectItem value="reformer-advanced">Reformer Advanced</SelectItem>
                        <SelectItem value="mat-certification">Mat Certification</SelectItem>
                        <SelectItem value="tower-training">Tower Training</SelectItem>
                        <SelectItem value="prenatal">Prenatal Pilates</SelectItem>
                        <SelectItem value="rehabilitation">Rehabilitation Focus</SelectItem>
                        <SelectItem value="custom">Custom Training</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                )}
                {requestKind === "SERVICE" && (
                  <div className="space-y-2">
                    <Label>Service Type</Label>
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
                        <SelectItem value="PHYSIO">Physio Session</SelectItem>
                        <SelectItem value="SERVICE">General Service Session</SelectItem>
                        <SelectItem value="SOFTWARE_TRAINING">Software Training on a Module</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>

              {requestKind === "SERVICE" && requestForm.serviceRequestType === "SERVICE" && (
                <div className="space-y-2">
                  <Label>Service Label</Label>
                  <Input
                    value={requestForm.serviceLabel}
                    onChange={(e) => setRequestForm((prev) => ({ ...prev, serviceLabel: e.target.value }))}
                    placeholder="e.g., Equipment service, movement screen, guest specialist session"
                  />
                </div>
              )}

              {requestKind === "SERVICE" && requestForm.serviceRequestType === "SOFTWARE_TRAINING" && (
                <div className="space-y-2">
                  <Label>Module</Label>
                  <Select
                    value={requestForm.moduleContentId}
                    onValueChange={(value) => setRequestForm((prev) => ({ ...prev, moduleContentId: value }))}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Select the module you want training on" />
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
              )}

              <div className="space-y-2">
                <Label>Title</Label>
                <Input
                  value={requestForm.title}
                  onChange={(e) => setRequestForm((prev) => ({ ...prev, title: e.target.value }))}
                  placeholder={requestKind === "TRAINING" ? "e.g., Prenatal Teacher Workshop" : "e.g., Software Training Follow-up"}
                />
              </div>

              <div className="space-y-2">
                <Label>{requestKind === "TRAINING" ? "What should this training cover?" : "What support do you need?"}</Label>
                <Textarea
                  value={requestForm.description}
                  onChange={(e) => setRequestForm((prev) => ({ ...prev, description: e.target.value }))}
                  placeholder={
                    requestKind === "TRAINING"
                      ? "Be specific about the skills, corrections, sequences, or teaching gaps you want this training to focus on."
                      : "Explain what you need booked, any preferred support format, and the outcome you want."
                  }
                  rows={4}
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="space-y-2">
                  <Label>Preferred Date 1</Label>
                  <Input
                    type="date"
                    value={requestForm.preferredDate1}
                    onChange={(e) => setRequestForm((prev) => ({ ...prev, preferredDate1: e.target.value }))}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Preferred Date 2</Label>
                  <Input
                    type="date"
                    value={requestForm.preferredDate2}
                    onChange={(e) => setRequestForm((prev) => ({ ...prev, preferredDate2: e.target.value }))}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Preferred Date 3</Label>
                  <Input
                    type="date"
                    value={requestForm.preferredDate3}
                    onChange={(e) => setRequestForm((prev) => ({ ...prev, preferredDate3: e.target.value }))}
                  />
                </div>
              </div>

              {requestError && <p className="text-sm text-red-600">{requestError}</p>}
              {requestSuccess && <p className="text-sm text-emerald-600">{requestSuccess}</p>}

              <div className="flex justify-end">
                <Button
                  onClick={submitTeacherRequest}
                  disabled={submittingRequest}
                  className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto"
                >
                  {submittingRequest ? (
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4 mr-2" />
                  )}
                  Send Request
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card className="border-0 shadow-sm">
            <CardContent className="p-6">
              <h3 className="text-lg font-semibold text-gray-900 mb-4">Your Requests</h3>
              {teacherRequests.length === 0 ? (
                <p className="text-sm text-gray-500">No requests yet.</p>
              ) : (
                <div className="space-y-3">
                  {teacherRequests.map((request) => (
                    <div key={request.id} className="rounded-lg border border-gray-200 bg-gray-50 p-4">
                      <div className="mb-1 flex flex-wrap items-center gap-2">
                        <p className="font-medium text-gray-900">{request.title}</p>
                        <Badge className={getRequestStatusColor(request.status)}>{request.status}</Badge>
                        <Badge variant="outline">{getUnifiedRequestKindLabel(request)}</Badge>
                      </div>
                      <p className="text-sm text-gray-600">{request.description}</p>
                      {request.moduleContent ? (
                        <p className="mt-2 text-xs text-gray-500">
                          Module: {request.moduleContent.categoryName ? `${request.moduleContent.categoryName} • ` : ""}
                          {request.moduleContent.title}
                        </p>
                      ) : null}
                      {request.scheduledDate || request.scheduledTime ? (
                        <p className="mt-2 text-xs text-gray-500">
                          Scheduled: {formatRequestDate(request.scheduledDate) || "Date pending"}
                          {request.scheduledTime ? ` • ${request.scheduledTime}` : ""}
                        </p>
                      ) : null}
                      {[request.preferredDate1, request.preferredDate2, request.preferredDate3].some(Boolean) ? (
                        <p className="mt-2 text-xs text-gray-500">
                          Preferred dates: {[request.preferredDate1, request.preferredDate2, request.preferredDate3]
                            .map(formatRequestDate)
                            .filter(Boolean)
                            .join(", ")}
                        </p>
                      ) : null}
                      <p className="mt-2 text-xs text-gray-500">
                        Submitted {new Date(request.createdAt).toLocaleDateString()}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

      </Tabs>

      {showCategoryCreator ? (
        <>
          <div className="fixed inset-0 z-50 bg-black/50" onClick={() => setShowCategoryCreator(false)} />
          <div className="fixed left-1/2 top-1/2 z-50 w-full max-w-md -translate-x-1/2 -translate-y-1/2 px-4">
            <Card className="border-0 shadow-xl">
              <CardContent className="p-6">
                <div className="mb-6 flex items-center justify-between">
                  <h3 className="font-semibold text-gray-900">New Category</h3>
                  <Button variant="ghost" size="sm" onClick={() => setShowCategoryCreator(false)}>
                    <X className="h-4 w-4" />
                  </Button>
                </div>
                <div className="space-y-4">
                  <div className="space-y-2">
                    <Label>Name</Label>
                    <Input
                      value={newCategory.name}
                      onChange={(e) => setNewCategory((prev) => ({ ...prev, name: e.target.value }))}
                      placeholder="e.g., Reformer Basics"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Description</Label>
                    <Textarea
                      value={newCategory.description}
                      onChange={(e) => setNewCategory((prev) => ({ ...prev, description: e.target.value }))}
                      placeholder="Brief description of this category..."
                    />
                  </div>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label>Icon</Label>
                      <Select
                        value={newCategory.icon}
                        onValueChange={(value) => setNewCategory((prev) => ({ ...prev, icon: value }))}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Choose an icon" />
                        </SelectTrigger>
                        <SelectContent>
                          {CATEGORY_EMOJI_OPTIONS.map((emoji) => (
                            <SelectItem key={emoji} value={emoji}>
                              {emoji}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <Label>Color</Label>
                      <Input
                        type="color"
                        value={newCategory.color}
                        onChange={(e) => setNewCategory((prev) => ({ ...prev, color: e.target.value }))}
                      />
                    </div>
                  </div>
                </div>
                <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
                  <Button variant="outline" onClick={() => setShowCategoryCreator(false)} className="w-full sm:w-auto">
                    Cancel
                  </Button>
                  <Button onClick={() => void createCategory()} disabled={creatingCategory || !newCategory.name} className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto">
                    {creatingCategory ? <Loader2 className="h-4 w-4 animate-spin" /> : "Create Category"}
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>
        </>
      ) : null}

      {showContentEditor ? (
        <>
          <div
            className="fixed inset-0 z-50 bg-black/50"
            onClick={() => {
              setShowContentEditor(false)
              setEditingContributionId(null)
              setContributionMessage(null)
              resetContributionForm(activeCategory?.id || categories[0]?.id || "")
            }}
          />
          <div className="fixed left-1/2 top-1/2 z-50 max-h-[88vh] w-full max-w-2xl -translate-x-1/2 -translate-y-1/2 overflow-y-auto px-4">
            <Card className="border-0 shadow-xl">
              <CardContent className="p-6">
                <div className="mb-6 flex items-center justify-between">
                  <h3 className="font-semibold text-gray-900">{editingContributionId ? "Edit Content" : "Add Content"}</h3>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setShowContentEditor(false)
                      setEditingContributionId(null)
                      setContributionMessage(null)
                      resetContributionForm(activeCategory?.id || categories[0]?.id || "")
                    }}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </div>
                <div className="space-y-4">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label>Category</Label>
                      <Select
                        value={contributionForm.categoryId}
                        onValueChange={(value) => setContributionForm((prev) => ({ ...prev, categoryId: value }))}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Select category" />
                        </SelectTrigger>
                        <SelectContent>
                          {categories.map((category) => (
                            <SelectItem key={category.id} value={category.id}>
                              {category.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <Label>Content Type</Label>
                      <Select
                        value={contributionForm.type}
                        onValueChange={(value) =>
                          setContributionForm((prev) => ({
                            ...prev,
                            type: value as "VIDEO" | "PDF" | "ARTICLE" | "QUIZ",
                          }))
                        }
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="VIDEO">Video</SelectItem>
                          <SelectItem value="PDF">PDF Document</SelectItem>
                          <SelectItem value="ARTICLE">Article</SelectItem>
                          <SelectItem value="QUIZ">Quiz</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label>Title</Label>
                    <Input
                      value={contributionForm.title}
                      onChange={(e) => setContributionForm((prev) => ({ ...prev, title: e.target.value }))}
                      placeholder="e.g., Intermediate Jumpboard Layering"
                    />
                  </div>

                  <div className="space-y-2">
                    <Label>Description</Label>
                    <Textarea
                      value={contributionForm.description}
                      onChange={(e) => setContributionForm((prev) => ({ ...prev, description: e.target.value }))}
                      placeholder="Explain what this module covers and why it matters."
                      rows={3}
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label>Difficulty</Label>
                      <Select
                        value={contributionForm.difficulty}
                        onValueChange={(value) =>
                          setContributionForm((prev) => ({
                            ...prev,
                            difficulty: value as "BEGINNER" | "INTERMEDIATE" | "ADVANCED" | "EXPERT",
                          }))
                        }
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="BEGINNER">Beginner</SelectItem>
                          <SelectItem value="INTERMEDIATE">Intermediate</SelectItem>
                          <SelectItem value="ADVANCED">Advanced</SelectItem>
                          <SelectItem value="EXPERT">Expert</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    {contributionForm.type === "VIDEO" ? (
                      <div className="space-y-2">
                        <Label>Duration (minutes)</Label>
                        <Input
                          type="number"
                          value={contributionForm.duration}
                          onChange={(e) =>
                            setContributionForm((prev) => ({ ...prev, duration: parseInt(e.target.value, 10) || 0 }))
                          }
                          placeholder="30"
                        />
                      </div>
                    ) : null}
                  </div>

                  {contributionForm.type === "VIDEO" ? (
                    <div className="space-y-3">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <Label>Video</Label>
                        <div className="flex gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant={uploadMode === "upload" ? "default" : "outline"}
                            onClick={() => setUploadMode("upload")}
                            className={uploadMode === "upload" ? "bg-violet-600" : ""}
                          >
                            <Upload className="mr-1 h-3 w-3" />
                            Upload
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant={uploadMode === "link" ? "default" : "outline"}
                            onClick={() => setUploadMode("link")}
                            className={uploadMode === "link" ? "bg-violet-600" : ""}
                          >
                            <LinkIcon className="mr-1 h-3 w-3" />
                            Link
                          </Button>
                        </div>
                      </div>

                      {uploadMode === "upload" ? (
                        <div>
                          <input
                            ref={videoInputRef}
                            type="file"
                            accept="video/*"
                            onChange={onVideoFileChange}
                            className="hidden"
                          />
                          {isUploadedAsset(contributionForm.videoUrl) ? (
                            <div className="flex items-center gap-3 rounded-lg bg-emerald-50 p-3">
                              <Video className="h-5 w-5 text-emerald-600" />
                              <div className="min-w-0 flex-1">
                                <p className="text-sm font-medium text-emerald-700">Video uploaded</p>
                                <p className="truncate text-xs text-emerald-600">{contributionForm.videoUrl}</p>
                              </div>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() => setContributionForm((prev) => ({ ...prev, videoUrl: "" }))}
                              >
                                <X className="h-4 w-4" />
                              </Button>
                            </div>
                          ) : (
                            <Button
                              type="button"
                              variant="outline"
                              className="h-24 w-full border-dashed"
                              onClick={() => videoInputRef.current?.click()}
                              disabled={uploadingVideo}
                            >
                              {uploadingVideo ? (
                                <div className="flex flex-col items-center">
                                  <Loader2 className="mb-2 h-6 w-6 animate-spin" />
                                  <span>Uploading...</span>
                                </div>
                              ) : (
                                <div className="flex flex-col items-center">
                                  <Upload className="mb-2 h-6 w-6" />
                                  <span>Record or choose a video</span>
                                  <span className="text-xs text-gray-400">MP4, MOV or WebM. On a phone you can film it now.</span>
                                </div>
                              )}
                            </Button>
                          )}
                          {videoUpload ? (
                            <div className="mt-3">
                              <UploadProgress {...videoUpload} />
                            </div>
                          ) : null}
                        </div>
                      ) : (
                        <Input
                          value={contributionForm.videoUrl}
                          onChange={(e) => setContributionForm((prev) => ({ ...prev, videoUrl: e.target.value }))}
                          placeholder="https://youtube.com/watch?v=... or Vimeo URL"
                        />
                      )}
                    </div>
                  ) : null}

                  {contributionForm.type === "PDF" ? (
                    <div className="space-y-3">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <Label>PDF Document</Label>
                        <div className="flex gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant={uploadMode === "upload" ? "default" : "outline"}
                            onClick={() => setUploadMode("upload")}
                            className={uploadMode === "upload" ? "bg-violet-600" : ""}
                          >
                            <Upload className="mr-1 h-3 w-3" />
                            Upload
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant={uploadMode === "link" ? "default" : "outline"}
                            onClick={() => setUploadMode("link")}
                            className={uploadMode === "link" ? "bg-violet-600" : ""}
                          >
                            <LinkIcon className="mr-1 h-3 w-3" />
                            Link
                          </Button>
                        </div>
                      </div>

                      {uploadMode === "upload" ? (
                        <div>
                          <input
                            ref={pdfInputRef}
                            type="file"
                            accept="application/pdf"
                            onChange={onPdfFileChange}
                            className="hidden"
                          />
                          {isUploadedAsset(contributionForm.pdfUrl) ? (
                            <div className="flex items-center gap-3 rounded-lg bg-red-50 p-3">
                              <FileText className="h-5 w-5 text-red-600" />
                              <div className="min-w-0 flex-1">
                                <p className="text-sm font-medium text-red-700">PDF uploaded</p>
                                <p className="truncate text-xs text-red-600">{contributionForm.pdfUrl}</p>
                              </div>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() => setContributionForm((prev) => ({ ...prev, pdfUrl: "" }))}
                              >
                                <X className="h-4 w-4" />
                              </Button>
                            </div>
                          ) : (
                            <Button
                              type="button"
                              variant="outline"
                              className="h-24 w-full border-dashed"
                              onClick={() => pdfInputRef.current?.click()}
                              disabled={uploadingPdf}
                            >
                              {uploadingPdf ? (
                                <div className="flex flex-col items-center">
                                  <Loader2 className="mb-2 h-6 w-6 animate-spin" />
                                  <span>Uploading...</span>
                                </div>
                              ) : (
                                <div className="flex flex-col items-center">
                                  <File className="mb-2 h-6 w-6" />
                                  <span>Click to upload PDF</span>
                                  <span className="text-xs text-gray-400">PDF files</span>
                                </div>
                              )}
                            </Button>
                          )}
                        </div>
                      ) : (
                        <Input
                          value={contributionForm.pdfUrl}
                          onChange={(e) => setContributionForm((prev) => ({ ...prev, pdfUrl: e.target.value }))}
                          placeholder="https://... (link to PDF file)"
                        />
                      )}
                    </div>
                  ) : null}

                  {contributionForm.type === "ARTICLE" ? (
                    <div className="space-y-2">
                      <Label>Article Content</Label>
                      <Textarea
                        value={contributionForm.articleContent}
                        onChange={(e) => setContributionForm((prev) => ({ ...prev, articleContent: e.target.value }))}
                        rows={5}
                      />
                    </div>
                  ) : null}

                  <div className="space-y-3">
                    <Label>Thumbnail (optional)</Label>
                    <div>
                      <input
                        ref={thumbnailInputRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp,image/gif"
                        onChange={onThumbnailFileChange}
                        className="hidden"
                      />
                      {contributionForm.thumbnailUrl ? (
                        <div className="flex items-center gap-3 rounded-lg bg-blue-50 p-3">
                          {isUploadedAsset(contributionForm.thumbnailUrl) ? (
                            <img
                              src={contributionForm.thumbnailUrl}
                              alt="Thumbnail"
                              className="h-10 w-16 rounded object-cover"
                            />
                          ) : (
                            <ImageIcon className="h-5 w-5 text-blue-600" />
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium text-blue-700">
                              {isUploadedAsset(contributionForm.thumbnailUrl) ? "Thumbnail uploaded" : "Thumbnail URL set"}
                            </p>
                            <p className="truncate text-xs text-blue-600">{contributionForm.thumbnailUrl}</p>
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => setContributionForm((prev) => ({ ...prev, thumbnailUrl: "" }))}
                          >
                            <X className="h-4 w-4" />
                          </Button>
                        </div>
                      ) : (
                        <div className="flex flex-col gap-2 sm:flex-row">
                          <Button
                            type="button"
                            variant="outline"
                            className="flex-1"
                            onClick={() => thumbnailInputRef.current?.click()}
                            disabled={uploadingThumbnail}
                          >
                            {uploadingThumbnail ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Upload className="mr-2 h-4 w-4" />}
                            Upload Image
                          </Button>
                          <Input
                            className="flex-1"
                            value={contributionForm.thumbnailUrl}
                            onChange={(e) => setContributionForm((prev) => ({ ...prev, thumbnailUrl: e.target.value }))}
                            placeholder="Or paste URL..."
                          />
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label>Tags (comma separated)</Label>
                      <Input
                        value={contributionForm.tags}
                        onChange={(e) => setContributionForm((prev) => ({ ...prev, tags: e.target.value }))}
                        placeholder="reformer, beginner, core"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Inspiration Timestamp (seconds)</Label>
                      <Input
                        value={contributionForm.inspirationTimestampSeconds}
                        onChange={(e) =>
                          setContributionForm((prev) => ({
                            ...prev,
                            inspirationTimestampSeconds: e.target.value,
                          }))
                        }
                        placeholder="Optional"
                      />
                    </div>
                  </div>

                  <div className="flex flex-col gap-3 pt-2 sm:flex-row sm:items-center sm:gap-6">
                    <div className="flex items-center gap-2">
                      <Switch
                        checked={contributionForm.isPublished}
                        onCheckedChange={(checked) => setContributionForm((prev) => ({ ...prev, isPublished: checked }))}
                      />
                      <Label>Published</Label>
                    </div>
                    <div className="flex items-center gap-2">
                      <Switch
                        checked={contributionForm.isFeatured}
                        onCheckedChange={(checked) => setContributionForm((prev) => ({ ...prev, isFeatured: checked }))}
                      />
                      <Label>Featured</Label>
                    </div>
                  </div>

                  {contributionMessage ? <p className="text-sm text-gray-600">{contributionMessage}</p> : null}
                </div>

                <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
                  <Button
                    variant="outline"
                    onClick={() => {
                      setShowContentEditor(false)
                      setEditingContributionId(null)
                      setContributionMessage(null)
                      resetContributionForm(activeCategory?.id || categories[0]?.id || "")
                    }}
                    className="w-full sm:w-auto"
                  >
                    Cancel
                  </Button>
                  <Button
                    onClick={() => void submitContribution()}
                    disabled={savingContribution || uploadingVideo || uploadingPdf || uploadingThumbnail}
                    className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto"
                  >
                    {savingContribution ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                    {editingContributionId ? "Save Changes" : "Add Content"}
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>
        </>
      ) : null}
    </div>
  )
}
