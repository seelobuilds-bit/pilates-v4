"use client"

import { useState, useEffect, useCallback, type ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { EmptyState } from "@/components/ui/empty-state"
import { CardGridSkeleton, PageHeaderSkeleton, StatGridSkeleton } from "@/components/ui/skeleton"
import { DirectUploadError, uploadFileDirect } from "@/lib/direct-upload"
import type { UploadProgressState } from "@/components/ui/upload-progress"
import { ClassFlowCategoryIcon } from "@/components/class-flows/category-icon"
import { ClassFlowCategoryDialog } from "@/components/class-flows/category-dialog"
import { ClassFlowContentFormDialog } from "@/components/class-flows/content-form-dialog"
import { ClassFlowLibrary } from "@/components/class-flows/library"
import { ClassFlowPlayer } from "@/components/class-flows/player"
import {
  CONTENT_TYPE_LABEL,
  SERVICE_TYPE_OPTIONS,
  TRAINING_TYPE_OPTIONS,
  difficultyLabel,
  formatMinutes,
  requestStatusBadgeClass,
  requestStatusLabel,
  trainingTypeLabel,
} from "@/components/class-flows/labels"
import { cn } from "@/lib/utils"
import {
  BookOpen,
  CalendarPlus,
  Check,
  CheckCircle2,
  ChevronDown,
  Eye,
  GraduationCap,
  Inbox,
  Loader2,
  Pencil,
  Plus,
  Trash2,
  Video,
} from "lucide-react"
import { dateLocaleFor, formatLocalDate, formatLocalDateTime } from "@/lib/date-locale"

interface Category {
  id: string
  name: string
  description: string | null
  icon: string | null
  color: string | null
  isActive: boolean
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
  duration: number | null
  tags: string[]
  isPublished: boolean
  isFeatured: boolean
  createdByTeacherId?: string | null
  createdByTeacher?: {
    user: {
      firstName: string
      lastName: string
    }
  } | null
  inspirationTimestampSeconds?: number | null
}

interface TrainingRequest {
  id: string
  requestRecordType?: "TRAINING_REQUEST" | "SERVICE_REQUEST"
  title: string
  description: string
  trainingType: string
  trainingSubtype?: string | null
  serviceRequestType?: "PHYSIO" | "SERVICE" | "SOFTWARE_TRAINING" | null
  serviceLabel?: string | null
  requestKind?: "CLASS_FLOW" | "TRAINING" | "SERVICE"
  requestSource?: "TEACHER" | "OWNER"
  status: "PENDING" | "APPROVED" | "SCHEDULED" | "COMPLETED" | "CANCELLED"
  preferredDate1: string | null
  preferredDate2?: string | null
  preferredDate3?: string | null
  scheduledDate: string | null
  scheduledStart?: string | null
  scheduledEnd?: string | null
  scheduledTime?: string | null
  contactName: string
  contactEmail: string
  contactPhone?: string | null
  location?: string | null
  address?: string | null
  attendeeCount: number
  notes?: string | null
  adminNotes?: string | null
  createdAt: string
  metadata?: {
    forwardedToHqAt?: string
    forwardedRequestId?: string
    forwardedFromRequestId?: string
    internalOnly?: boolean
    handledInternally?: boolean
    internalTeacherId?: string
    internalTeacherIds?: string[]
  }
  requestedBy: {
    id: string | null
    user: { firstName: string; lastName: string; email?: string | null }
  }
  moduleContent?: {
    id: string
    title: string
    categoryName?: string
  } | null
}

interface TeacherOption {
  id: string
  user: {
    firstName: string
    lastName: string
    email: string
  }
}

type ClassFlowsAdminViewProps = {
  adminEndpoint: string
  contentEndpoint?: string
  trainingRequestEndpoint?: string
  readOnly?: boolean
}

const CLASS_FLOW_REQUEST_TYPE = "class-flow-request"
const DEFAULT_INTERNAL_START_TIME = "10:00"
const DEFAULT_INTERNAL_END_TIME = "12:00"

function getRequestKind(trainingType: string): "CLASS_FLOW" | "TRAINING" {
  return trainingType === CLASS_FLOW_REQUEST_TYPE ? "CLASS_FLOW" : "TRAINING"
}

function getNormalizedRequestKind(request: TrainingRequest): "CLASS_FLOW" | "TRAINING" | "SERVICE" {
  if (request.requestKind === "SERVICE" || request.requestRecordType === "SERVICE_REQUEST") return "SERVICE"
  if (request.requestKind === "CLASS_FLOW" || request.requestKind === "TRAINING") return request.requestKind
  return getRequestKind(request.trainingType)
}

function getRequestSource(request: TrainingRequest): "TEACHER" | "OWNER" {
  if (request.requestSource === "TEACHER" || request.requestSource === "OWNER") return request.requestSource
  return getNormalizedRequestKind(request) === "CLASS_FLOW" ? "TEACHER" : "OWNER"
}

function getTrainingSubtype(request: TrainingRequest): string {
  if (getNormalizedRequestKind(request) === "SERVICE") {
    if (request.serviceRequestType === "SOFTWARE_TRAINING" && request.moduleContent?.title) {
      return `Software Training • ${request.moduleContent.title}`
    }
    if (request.serviceRequestType === "PHYSIO") return "Physio Session"
    return request.serviceLabel?.trim() || "Service Session"
  }
  if (request.trainingSubtype && request.trainingSubtype.trim()) return request.trainingSubtype
  return request.trainingType
}

function createEmptyTrainingForm() {
  return {
    requestKind: "TRAINING" as "TRAINING" | "SERVICE",
    title: "",
    description: "",
    trainingType: "",
    serviceRequestType: "SERVICE" as "PHYSIO" | "SERVICE" | "SOFTWARE_TRAINING",
    serviceLabel: "",
    moduleContentId: "",
    preferredDate1: "",
    preferredDate2: "",
    preferredDate3: "",
    attendeeCount: 1,
    notes: "",
    requestedById: "",
    assignedTeacherIds: [] as string[],
    scheduledDate: "",
    scheduledStartTime: DEFAULT_INTERNAL_START_TIME,
    scheduledEndTime: DEFAULT_INTERNAL_END_TIME,
  }
}

function formatCalendarDate(value: string | null | undefined) {
  if (!value) return ""
  return new Intl.DateTimeFormat(dateLocaleFor(), {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(value))
}

export default function ClassFlowsAdminView({
  adminEndpoint,
  contentEndpoint = "/api/studio/class-flows/content",
  trainingRequestEndpoint = "/api/class-flows/training-requests",
  readOnly = false,
}: ClassFlowsAdminViewProps) {
  const [loading, setLoading] = useState(true)
  const [categories, setCategories] = useState<Category[]>([])
  const [trainingRequests, setTrainingRequests] = useState<TrainingRequest[]>([])
  const [teachers, setTeachers] = useState<TeacherOption[]>([])
  const [stats, setStats] = useState({ totalViews: 0, completedCount: 0, pendingTrainingRequests: 0 })
  const [showAddContent, setShowAddContent] = useState(false)
  const [showAddCategory, setShowAddCategory] = useState(false)
  const [saving, setSaving] = useState(false)
  const [editingContentId, setEditingContentId] = useState<string | null>(null)
  const [showTrainingRequest, setShowTrainingRequest] = useState(false)
  const [trainingModalMode, setTrainingModalMode] = useState<"hq" | "internal">("hq")
  const [submittingTrainingRequest, setSubmittingTrainingRequest] = useState(false)
  const [approvingRequestId, setApprovingRequestId] = useState<string | null>(null)
  const [updatingRequestId, setUpdatingRequestId] = useState<string | null>(null)
  const [expandedRequestId, setExpandedRequestId] = useState<string | null>(null)
  const [linkedTeacherRequestId, setLinkedTeacherRequestId] = useState<string | null>(null)
  const [pendingApprovalRequest, setPendingApprovalRequest] = useState<TrainingRequest | null>(null)
  const [selectedCategory, setSelectedCategory] = useState<string>("")
  const [previewContent, setPreviewContent] = useState<
    (Content & { categoryId?: string; categoryName?: string; categoryIcon?: string | null; categoryColor?: string | null }) | null
  >(null)

  // Form state
  const [newContent, setNewContent] = useState({
    title: "",
    description: "",
    type: "VIDEO" as "VIDEO" | "PDF" | "ARTICLE" | "QUIZ",
    difficulty: "BEGINNER" as "BEGINNER" | "INTERMEDIATE" | "ADVANCED" | "EXPERT",
    categoryId: "",
    videoUrl: "",
    pdfUrl: "",
    thumbnailUrl: "",
    duration: 0,
    tags: "",
    isPublished: true,
    isFeatured: false
  })

  const [newCategory, setNewCategory] = useState({
    name: "",
    description: "",
    icon: "📚",
    color: "#e3120b"
  })

  const [trainingForm, setTrainingForm] = useState(createEmptyTrainingForm)

  // Upload state
  const [uploadingVideo, setUploadingVideo] = useState(false)
  const [uploadingPdf, setUploadingPdf] = useState(false)
  const [uploadingThumbnail, setUploadingThumbnail] = useState(false)
  const [videoUpload, setVideoUpload] = useState<UploadProgressState | null>(null)
  const [uploadMode, setUploadMode] = useState<"upload" | "link">("upload")

  function showReadOnlyNotice() {
    alert("Demo mode is read-only.")
  }

  // Files go straight from the browser to storage: Vercel refuses uploads over ~4.5MB,
  // and phone videos are usually 50MB to 1GB.
  async function handleFileUpload(
    file: File,
    type: "video" | "pdf" | "thumbnail",
    onProgress?: (fraction: number) => void
  ) {
    if (readOnly) {
      showReadOnlyNotice()
      return null
    }

    try {
      const data = await uploadFileDirect(file, { type, visibility: "private", onProgress })
      return data.url
    } catch (error) {
      console.error("Upload error:", error)
      if (type !== "video") {
        alert(error instanceof DirectUploadError || error instanceof Error ? error.message : "Upload failed")
      }
      throw error
    }
  }

  async function onVideoFile(file: File) {

    setUploadingVideo(true)
    const uploadState = { fileName: file.name, totalBytes: file.size, startedAt: Date.now() }
    setVideoUpload({ ...uploadState, progress: 0 })
    try {
      const url = await handleFileUpload(file, "video", (progress) =>
        setVideoUpload({ ...uploadState, progress, updatedAt: Date.now() })
      )
      if (url) {
        setNewContent((prev) => ({ ...prev, videoUrl: url }))
      }
      setVideoUpload(null)
    } catch (error) {
      const message = error instanceof DirectUploadError || error instanceof Error ? error.message : "The video didn't upload. Please try again."
      setVideoUpload({ ...uploadState, progress: 0, error: message })
    } finally {
      setUploadingVideo(false)
    }
  }

  async function onPdfFile(file: File) {

    setUploadingPdf(true)
    try {
      const url = await handleFileUpload(file, "pdf")
      if (url) {
        setNewContent((prev) => ({ ...prev, pdfUrl: url }))
      }
    } catch {
      // The message was already shown.
    } finally {
      setUploadingPdf(false)
    }
  }

  async function onThumbnailFile(file: File) {

    setUploadingThumbnail(true)
    try {
      const url = await handleFileUpload(file, "thumbnail")
      if (url) {
        setNewContent((prev) => ({ ...prev, thumbnailUrl: url }))
      }
    } catch {
      // The message was already shown.
    } finally {
      setUploadingThumbnail(false)
    }
  }

  const fetchData = useCallback(async () => {
    try {
      const [adminRes, requestsRes, teachersRes] = await Promise.all([
        fetch(adminEndpoint),
        fetch(trainingRequestEndpoint),
        fetch("/api/studio/teachers"),
      ])

      if (adminRes.ok) {
        const data = await adminRes.json()
        setCategories(data.categories || [])
        setStats(data.stats || { totalViews: 0, completedCount: 0, pendingTrainingRequests: 0 })
        const initialCategories = data.categories || []
        // "" shows every category.
        setSelectedCategory((previous) =>
          previous && initialCategories.some((category: Category) => category.id === previous) ? previous : ""
        )
      }

      if (requestsRes.ok) {
        const requestsData = await requestsRes.json()
        setTrainingRequests(requestsData || [])
      } else {
        setTrainingRequests([])
      }

      if (teachersRes.ok) {
        const teachersData = await teachersRes.json()
        setTeachers(teachersData || [])
      } else {
        setTeachers([])
      }
    } catch (error) {
      console.error("Failed to fetch data:", error)
    }
    setLoading(false)
  }, [adminEndpoint, trainingRequestEndpoint])

  useEffect(() => {
    void fetchData()
  }, [fetchData])

  function resetTrainingRequestModal() {
    setTrainingForm(createEmptyTrainingForm())
    setLinkedTeacherRequestId(null)
    setShowTrainingRequest(false)
    setTrainingModalMode("hq")
  }

  function openHqTrainingModal() {
    setTrainingModalMode("hq")
    setLinkedTeacherRequestId(null)
    setTrainingForm({
      ...createEmptyTrainingForm(),
      requestedById: teachers[0]?.id || "",
    })
    setShowTrainingRequest(true)
  }

  function openInternalTrainingModal(request?: TrainingRequest) {
    const defaultForm = createEmptyTrainingForm()
    const selectedTeacherIds = Array.from(
      new Set(
        request?.metadata?.internalTeacherIds?.length
          ? request.metadata.internalTeacherIds
          : [request?.requestedBy.id].filter((value): value is string => Boolean(value))
      )
    )

    setTrainingModalMode("internal")
    setLinkedTeacherRequestId(request && getRequestSource(request) === "TEACHER" ? request.id : null)
    setTrainingForm({
      ...defaultForm,
      requestKind: "TRAINING",
      title: request?.title || "",
      description: request?.description || "",
      trainingType: request ? getTrainingSubtype(request) : "",
      attendeeCount: selectedTeacherIds.length || request?.attendeeCount || 1,
      notes: request?.notes || "",
      requestedById: request?.requestedBy.id || "",
      assignedTeacherIds: selectedTeacherIds,
      scheduledDate: request?.scheduledDate ? new Date(request.scheduledDate).toISOString().slice(0, 10) : "",
      scheduledStartTime: request?.scheduledDate ? new Date(request.scheduledDate).toISOString().slice(11, 16) : DEFAULT_INTERNAL_START_TIME,
      scheduledEndTime: request?.scheduledEnd ? new Date(request.scheduledEnd).toISOString().slice(11, 16) : DEFAULT_INTERNAL_END_TIME,
    })
    setShowTrainingRequest(true)
  }

  function buildInternalDateTime(date: string, time: string) {
    if (!date || !time) return ""
    return `${date}T${time}`
  }

  function buildInternalEndDateTime(date: string, time: string) {
    return buildInternalDateTime(date, time)
  }

  function getTeacherName(teacherId: string) {
    const teacher = teachers.find((entry) => entry.id === teacherId)
    return teacher ? `${teacher.user.firstName} ${teacher.user.lastName}` : "Unknown teacher"
  }

  function wasSentToHq(request: TrainingRequest) {
    return Boolean(request.metadata?.forwardedToHqAt || request.metadata?.forwardedRequestId || request.metadata?.forwardedFromRequestId)
  }

  function isInternalTrainingRequest(request: TrainingRequest) {
    return Boolean(request.metadata?.internalOnly || request.metadata?.handledInternally)
  }

  async function createCategory() {
    if (readOnly) {
      showReadOnlyNotice()
      return
    }

    setSaving(true)
    try {
      const res = await fetch(adminEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(newCategory)
      })
      if (res.ok) {
        const createdCategory = (await res.json()) as Category
        setShowAddCategory(false)
        setNewCategory({ name: "", description: "", icon: "📚", color: "#e3120b" })
        if (pendingApprovalRequest && !editingContentId) {
          resetNewContent()
          setSelectedCategory(createdCategory.id)
          setNewContent((previous) => ({
            ...previous,
            categoryId: createdCategory.id,
            title: pendingApprovalRequest.title,
            description: pendingApprovalRequest.description,
            tags: "teacher-request",
          }))
          setShowAddContent(true)
        }
        await fetchData()
      }
    } catch (error) {
      console.error("Failed to create category:", error)
    }
    setSaving(false)
  }

  async function createContent() {
    if (readOnly) {
      showReadOnlyNotice()
      return
    }

    setSaving(true)
    try {
      const isEditing = Boolean(editingContentId)
      const res = await fetch(contentEndpoint, {
        method: isEditing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isEditing ? { id: editingContentId } : {}),
          ...newContent,
          tags: newContent.tags.split(",").map(t => t.trim()).filter(Boolean)
        })
      })
      if (res.ok) {
        if (!editingContentId && pendingApprovalRequest) {
          await updateRequestStatus(pendingApprovalRequest, "APPROVED")
          setPendingApprovalRequest(null)
        }
        closeContentModal()
        await fetchData()
      }
    } catch (error) {
      console.error("Failed to create content:", error)
    }
    setSaving(false)
  }

  function resetNewContent() {
    setNewContent({
      title: "",
      description: "",
      type: "VIDEO",
      difficulty: "BEGINNER",
      categoryId: "",
      videoUrl: "",
      pdfUrl: "",
      thumbnailUrl: "",
      duration: 0,
      tags: "",
      isPublished: true,
      isFeatured: false
    })
    setEditingContentId(null)
    setUploadMode("upload")
    setVideoUpload(null)
  }

  function closeContentModal() {
    setShowAddContent(false)
    setPendingApprovalRequest(null)
    resetNewContent()
  }

  function startAddContent(categoryId?: string) {
    resetNewContent()
    if (categoryId) {
      setNewContent((previous) => ({ ...previous, categoryId }))
    }
    setShowAddContent(true)
  }

  function startEditContent(content: Content, categoryId: string) {
    setEditingContentId(content.id)
    setUploadMode("upload")
    setNewContent({
      title: content.title,
      description: content.description || "",
      type: content.type,
      difficulty: content.difficulty,
      categoryId,
      videoUrl: content.videoUrl || "",
      pdfUrl: content.pdfUrl || "",
      thumbnailUrl: content.thumbnailUrl || "",
      duration: content.duration || 0,
      tags: content.tags.join(", "),
      isPublished: content.isPublished,
      isFeatured: content.isFeatured
    })
    setShowAddContent(true)
  }

  async function deleteContent(id: string) {
    if (readOnly) {
      showReadOnlyNotice()
      return
    }

    if (!confirm("Are you sure you want to delete this content?")) return
    
    try {
      await fetch(`${contentEndpoint}?id=${id}`, { method: "DELETE" })
      void fetchData()
    } catch (error) {
      console.error("Failed to delete content:", error)
    }
  }

  async function submitTrainingRequest() {
    if (readOnly) {
      showReadOnlyNotice()
      return
    }

    setSubmittingTrainingRequest(true)
    try {
      const isInternal = trainingModalMode === "internal"
      const payload = {
        ...trainingForm,
        requestKind: isInternal ? "TRAINING" : trainingForm.requestKind,
        requestSource: "OWNER",
        attendeeCount: isInternal
          ? Math.max(trainingForm.assignedTeacherIds.length, 1)
          : Math.max(trainingForm.attendeeCount || 1, 1),
        ...(trainingForm.requestKind === "SERVICE"
          ? {
              serviceRequestType: trainingForm.serviceRequestType,
              serviceLabel:
                trainingForm.serviceRequestType === "SERVICE" ? trainingForm.serviceLabel || null : null,
              moduleContentId:
                trainingForm.serviceRequestType === "SOFTWARE_TRAINING"
                  ? trainingForm.moduleContentId || null
                  : null,
            }
          : {}),
        ...(isInternal
          ? {
              scheduleInternally: true,
              scheduledStart: buildInternalDateTime(
                trainingForm.scheduledDate,
                trainingForm.scheduledStartTime
              ),
              scheduledEnd: buildInternalEndDateTime(
                trainingForm.scheduledDate,
                trainingForm.scheduledEndTime
              ),
              assignedTeacherIds: trainingForm.assignedTeacherIds,
            }
          : {}),
      }
      const res = await fetch(trainingRequestEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      })
      if (res.ok) {
        if (isInternal && linkedTeacherRequestId) {
          const linkedResponse = await fetch(trainingRequestEndpoint, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              id: linkedTeacherRequestId,
              status: "APPROVED",
              adminNotes: "Handled in-house via a separately scheduled internal training session.",
            }),
          })

          if (!linkedResponse.ok) {
            const linkedData = await linkedResponse.json().catch(() => ({}))
            throw new Error(linkedData.error || "Internal training was created, but the original teacher request could not be updated")
          }
        }
        resetTrainingRequestModal()
        void fetchData()
      } else {
        const data = await res.json().catch(() => ({}))
        alert(data.error || "Failed to submit training request")
      }
    } catch (error) {
      console.error("Failed to submit training request:", error)
      alert("Failed to submit training request")
    } finally {
      setSubmittingTrainingRequest(false)
    }
  }

  async function updateRequestStatus(
    request: TrainingRequest,
    status: "APPROVED" | "SCHEDULED" | "COMPLETED" | "CANCELLED",
    options?: {
      sendToHQ?: boolean
      scheduleInternally?: boolean
      scheduledStart?: string
      scheduledEnd?: string
      assignedTeacherId?: string
    }
  ) {
    setUpdatingRequestId(request.id)
    try {
      const res = await fetch(trainingRequestEndpoint, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: request.id,
          requestRecordType: request.requestRecordType,
          status,
          sendToHQ: options?.sendToHQ === true,
          scheduleInternally: options?.scheduleInternally === true,
          scheduledStart: options?.scheduledStart,
          scheduledEnd: options?.scheduledEnd,
          assignedTeacherId: options?.assignedTeacherId,
        }),
      })

      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error || "Failed to update request")
      }

      void fetchData()
    } catch (error) {
      console.error("Failed to update request:", error)
      alert(error instanceof Error ? error.message : "Failed to update request")
    } finally {
      setUpdatingRequestId(null)
    }
  }

  async function approveRequestAndContinue(request: TrainingRequest) {
    if (readOnly) {
      showReadOnlyNotice()
      return
    }

    setApprovingRequestId(request.id)
    try {
      const normalizedRequestKind = getNormalizedRequestKind(request)

      if (normalizedRequestKind === "CLASS_FLOW") {
        setPendingApprovalRequest(request)
        const targetCategoryId = selectedCategory || categories[0]?.id || ""
        if (!targetCategoryId) {
          setNewCategory((prev) => ({
            ...prev,
            name: request.title.slice(0, 60),
            description: request.description,
          }))
          setShowAddCategory(true)
        } else {
          resetNewContent()
          setNewContent((prev) => ({
            ...prev,
            categoryId: targetCategoryId,
            title: request.title,
            description: request.description,
            tags: "teacher-request",
          }))
          setShowAddContent(true)
        }
      } else {
        await updateRequestStatus(request, "APPROVED", { sendToHQ: true })
      }
    } catch (error) {
      console.error("Failed to approve request:", error)
      alert(error instanceof Error ? error.message : "Failed to approve request")
    } finally {
      setApprovingRequestId(null)
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:p-8" role="status" aria-live="polite">
        <span className="sr-only">Loading class flows…</span>
        <PageHeaderSkeleton />
        <div className="space-y-6">
          <StatGridSkeleton />
          <CardGridSkeleton />
        </div>
      </div>
    )
  }

  const teacherSubmittedRequests = trainingRequests.filter((request) => getRequestSource(request) === "TEACHER")
  const ownerSubmittedRequests = trainingRequests.filter((request) => getRequestSource(request) === "OWNER")
  const serviceRequests = ownerSubmittedRequests.filter((request) => getNormalizedRequestKind(request) === "SERVICE")
  const hqTrainingRequests = ownerSubmittedRequests.filter(
    (request) => getNormalizedRequestKind(request) === "TRAINING" && !isInternalTrainingRequest(request)
  )
  const internalTrainingRequests = ownerSubmittedRequests.filter(
    (request) => getNormalizedRequestKind(request) === "TRAINING" && isInternalTrainingRequest(request)
  )
  const pendingTeacherRequests = teacherSubmittedRequests.filter((request) => request.status === "PENDING").length
  const libraryCategories = categories.map((category) => ({
    ...category,
    count: category._count.contents,
  }))

  function guarded(action: () => void) {
    return () => {
      if (readOnly) {
        showReadOnlyNotice()
        return
      }
      action()
    }
  }

  const requestKindLabel = (kind: "CLASS_FLOW" | "TRAINING" | "SERVICE") =>
    kind === "CLASS_FLOW" ? "Class flow request" : kind === "SERVICE" ? "Service request" : "Training request"
  const personName = (request: TrainingRequest) =>
    `${request.requestedBy.user.firstName} ${request.requestedBy.user.lastName}`.trim()
  const busySpinner = (busy: boolean) => (busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null)
  const preferredDates = (request: TrainingRequest): [string, ReactNode][] =>
    (
      [
        ["Preferred date 1", request.preferredDate1],
        ["Preferred date 2", request.preferredDate2],
        ["Preferred date 3", request.preferredDate3],
      ] as const
    )
      .filter(([, value]) => Boolean(value))
      .map(([label, value]) => [label, formatCalendarDate(value)])
  const scheduledText = (request: TrainingRequest) =>
    request.scheduledDate
      ? `${formatLocalDateTime(new Date(request.scheduledDate))}${request.scheduledTime ? ` (${request.scheduledTime})` : ""}`
      : null
  const moduleText = (request: TrainingRequest) =>
    request.moduleContent
      ? `${request.moduleContent.categoryName ? `${request.moduleContent.categoryName} • ` : ""}${request.moduleContent.title}`
      : null

  return (
    <div className="min-h-screen bg-gray-50/50 px-3 py-4 sm:px-4 sm:py-5 lg:p-8">
      {/* Header */}
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Class flows</h1>
          <p className="mt-1 text-gray-500">Videos, PDFs and guides for your instructors, and their training requests.</p>
        </div>
        <div className="flex w-full gap-2 sm:w-auto">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" className="flex-1 bg-white sm:flex-none">
                <GraduationCap className="mr-2 h-4 w-4" />
                Training
                <ChevronDown className="ml-2 h-4 w-4 text-gray-400" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuItem className="items-start gap-3 py-2" onSelect={guarded(openHqTrainingModal)}>
                <GraduationCap className="mt-0.5 h-4 w-4 shrink-0 text-gray-500" />
                <span>
                  <span className="block font-medium text-gray-900">Request training or support</span>
                  <span className="block text-xs text-gray-500">Ask HQ for training, physio or software help</span>
                </span>
              </DropdownMenuItem>
              <DropdownMenuItem className="items-start gap-3 py-2" onSelect={guarded(() => openInternalTrainingModal())}>
                <CalendarPlus className="mt-0.5 h-4 w-4 shrink-0 text-gray-500" />
                <span>
                  <span className="block font-medium text-gray-900">Schedule in-house training</span>
                  <span className="block text-xs text-gray-500">Book a session for your own team</span>
                </span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button onClick={guarded(() => startAddContent())} className="flex-1 bg-violet-600 hover:bg-violet-700 sm:flex-none">
            <Plus className="mr-2 h-4 w-4" />
            Add class flow
          </Button>
        </div>
      </div>

      {/* Stats */}
      <div className="mb-6 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <StatTile label="Categories" value={categories.length} icon={<BookOpen />} />
        <StatTile label="Total views" value={stats.totalViews} icon={<Eye />} />
        <StatTile label="Completions" value={stats.completedCount} icon={<CheckCircle2 />} />
        <StatTile label="Requests waiting" value={pendingTeacherRequests} icon={<Inbox />} highlight={pendingTeacherRequests > 0} />
      </div>

      <Tabs defaultValue="content" className="space-y-5">
        <TabsList className="h-auto w-fit max-w-full justify-start gap-1 overflow-x-auto p-1">
          <TabsTrigger value="content" className="shrink-0">Library</TabsTrigger>
          <TabsTrigger value="training" className="shrink-0 gap-2">
            Requests
            {pendingTeacherRequests > 0 ? (
              <span className="rounded-full bg-violet-600 px-1.5 py-px text-[11px] font-semibold leading-4 text-white">
                {pendingTeacherRequests}
              </span>
            ) : null}
          </TabsTrigger>
        </TabsList>

        {/* Library */}
        <TabsContent value="content" className="mt-0">
          {categories.length === 0 ? (
            <EmptyState
              variant="card"
              icon={<Video />}
              title="Start your class flow library"
              description="Make a category first, for example Reformer basics. Then add videos, PDFs and articles to it."
              action={
                <Button onClick={guarded(() => setShowAddCategory(true))} className="bg-violet-600 hover:bg-violet-700">
                  <Plus className="mr-2 h-4 w-4" />
                  {readOnly ? "Read-only demo" : "Create first category"}
                </Button>
              }
            />
          ) : (
            <ClassFlowLibrary
              categories={libraryCategories}
              selectedCategoryId={selectedCategory}
              onSelectCategory={setSelectedCategory}
              onNewCategory={guarded(() => setShowAddCategory(true))}
              onAddToCategory={(categoryId) => guarded(() => startAddContent(categoryId))()}
              onOpen={(content, category) =>
                setPreviewContent({
                  ...content,
                  categoryId: category.id,
                  categoryName: category.name,
                  categoryIcon: category.icon,
                  categoryColor: category.color,
                })
              }
              cardMenu={(content, category) => [
                {
                  label: "Preview",
                  icon: <Eye className="h-4 w-4" />,
                  onSelect: () =>
                    setPreviewContent({
                      ...content,
                      categoryId: category.id,
                      categoryName: category.name,
                      categoryIcon: category.icon,
                      categoryColor: category.color,
                    }),
                },
                { label: "Edit", icon: <Pencil className="h-4 w-4" />, onSelect: () => startEditContent(content, category.id) },
                {
                  label: "Delete",
                  icon: <Trash2 className="h-4 w-4" />,
                  destructive: true,
                  onSelect: () => void deleteContent(content.id),
                },
              ]}
            />
          )}
        </TabsContent>

        {/* Requests */}
        <TabsContent value="training" className="mt-0 space-y-6">
          <RequestSection
            title="From your instructors"
            description="Class flows and training your team has asked for."
            count={pendingTeacherRequests > 0 ? `${pendingTeacherRequests} waiting` : null}
            empty="No requests from instructors yet."
          >
            {teacherSubmittedRequests.map((request) => {
              const requestKind = getNormalizedRequestKind(request)
              const isBusy = approvingRequestId === request.id || updatingRequestId === request.id
              return (
                <RequestRow
                  key={request.id}
                  request={request}
                  kindLabel={requestKindLabel(requestKind)}
                  subtitle={`From ${personName(request)} · ${formatLocalDate(new Date(request.createdAt))}`}
                  expanded={expandedRequestId === request.id}
                  onToggle={() => setExpandedRequestId(expandedRequestId === request.id ? null : request.id)}
                  actions={
                    <>
                      {request.status === "PENDING" && !readOnly ? (
                        <>
                          {requestKind === "CLASS_FLOW" ? (
                            <Button
                              size="sm"
                              className="bg-violet-600 hover:bg-violet-700"
                              onClick={() => void approveRequestAndContinue(request)}
                              disabled={isBusy}
                            >
                              {busySpinner(isBusy)}
                              Approve and add
                            </Button>
                          ) : (
                            <>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => void updateRequestStatus(request, "APPROVED")}
                                disabled={isBusy}
                              >
                                {busySpinner(isBusy)}
                                Approve
                              </Button>
                              {requestKind === "TRAINING" ? (
                                <>
                                  <Button
                                    size="sm"
                                    className="bg-violet-600 hover:bg-violet-700"
                                    onClick={() => void updateRequestStatus(request, "APPROVED", { sendToHQ: true })}
                                    disabled={isBusy}
                                  >
                                    {busySpinner(isBusy)}
                                    Send to HQ
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => openInternalTrainingModal(request)}
                                    disabled={isBusy}
                                  >
                                    Run it in-house
                                  </Button>
                                </>
                              ) : requestKind === "SERVICE" ? (
                                <Button
                                  size="sm"
                                  className="bg-violet-600 hover:bg-violet-700"
                                  onClick={() => void updateRequestStatus(request, "SCHEDULED")}
                                  disabled={isBusy}
                                >
                                  {busySpinner(isBusy)}
                                  Mark scheduled
                                </Button>
                              ) : null}
                            </>
                          )}
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-gray-600"
                            onClick={() => void updateRequestStatus(request, "CANCELLED")}
                            disabled={isBusy}
                          >
                            Decline
                          </Button>
                        </>
                      ) : null}
                      {requestKind === "CLASS_FLOW" && request.status === "APPROVED" && !readOnly ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void updateRequestStatus(request, "COMPLETED")}
                          disabled={isBusy}
                        >
                          Mark done
                        </Button>
                      ) : null}
                    </>
                  }
                  details={[
                    ["Type", requestKindLabel(requestKind)],
                    ...(requestKind !== "CLASS_FLOW" ? ([["Subtype", trainingTypeLabel(getTrainingSubtype(request))]] as [string, ReactNode][]) : []),
                    ["Description", request.description],
                    ["Submitted", formatLocalDateTime(new Date(request.createdAt))],
                    ["Requested by", personName(request)],
                    ["Contact", `${request.contactName} (${request.contactEmail})`],
                    ["Phone", request.contactPhone],
                    ["Location", request.location],
                    ["Address", request.address],
                    ["Attendees", request.attendeeCount],
                    ...preferredDates(request),
                    ["Scheduled", scheduledText(request)],
                    ["Module", moduleText(request)],
                    [
                      "Instructors in the session",
                      request.metadata?.internalTeacherIds?.length
                        ? request.metadata.internalTeacherIds.map(getTeacherName).join(", ")
                        : null,
                    ],
                    ["HQ", wasSentToHq(request) ? "Sent to HQ to arrange" : null],
                    ["Instructor notes", request.notes],
                    ["Admin notes", request.adminNotes],
                  ]}
                />
              )
            })}
          </RequestSection>

          <RequestSection
            title="Service and software requests"
            description="Physio, services and software training you asked HQ for."
            empty="No physio, service or software requests yet."
          >
            {serviceRequests.map((request) => {
              const isBusy = updatingRequestId === request.id
              return (
                <RequestRow
                  key={request.id}
                  request={request}
                  kindLabel={trainingTypeLabel(getTrainingSubtype(request))}
                  subtitle={`From ${personName(request)}`}
                  expanded={expandedRequestId === request.id}
                  onToggle={() => setExpandedRequestId(expandedRequestId === request.id ? null : request.id)}
                  actions={
                    <>
                      {request.status === "PENDING" && !readOnly ? (
                        <>
                          <Button size="sm" variant="outline" onClick={() => void updateRequestStatus(request, "APPROVED")} disabled={isBusy}>
                            {busySpinner(isBusy)}
                            Approve
                          </Button>
                          <Button
                            size="sm"
                            className="bg-violet-600 hover:bg-violet-700"
                            onClick={() => void updateRequestStatus(request, "SCHEDULED")}
                            disabled={isBusy}
                          >
                            {busySpinner(isBusy)}
                            Mark scheduled
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-gray-600"
                            onClick={() => void updateRequestStatus(request, "CANCELLED")}
                            disabled={isBusy}
                          >
                            Decline
                          </Button>
                        </>
                      ) : null}
                      {["APPROVED", "SCHEDULED"].includes(request.status) && !readOnly ? (
                        <Button size="sm" variant="outline" onClick={() => void updateRequestStatus(request, "COMPLETED")} disabled={isBusy}>
                          Mark done
                        </Button>
                      ) : null}
                    </>
                  }
                  details={[
                    ["Description", request.description],
                    ["Requested by", personName(request)],
                    ["Contact", `${request.contactName} (${request.contactEmail})`],
                    ...preferredDates(request),
                    ["Module", moduleText(request)],
                    ["Notes", request.notes],
                    ["Admin notes", request.adminNotes],
                  ]}
                />
              )
            })}
          </RequestSection>

          <RequestSection
            title="Training from HQ"
            description="Training sessions you asked HQ to run."
            empty="No HQ training requests yet."
          >
            {hqTrainingRequests.map((request) => (
              <RequestRow
                key={request.id}
                request={request}
                kindLabel="HQ request"
                subtitle={`${trainingTypeLabel(getTrainingSubtype(request))} · ${request.attendeeCount} attendee${request.attendeeCount > 1 ? "s" : ""}`}
                expanded={expandedRequestId === request.id}
                onToggle={() => setExpandedRequestId(expandedRequestId === request.id ? null : request.id)}
                details={[
                  ["Description", request.description],
                  ["Training type", trainingTypeLabel(getTrainingSubtype(request))],
                  ["Submitted", formatLocalDateTime(new Date(request.createdAt))],
                  ["Requested by", personName(request)],
                  ["Contact", `${request.contactName} (${request.contactEmail})`],
                  ["Phone", request.contactPhone],
                  ["Location", request.location],
                  ["Address", request.address],
                  ["Attendees", request.attendeeCount],
                  ...preferredDates(request),
                  ["Scheduled", scheduledText(request)],
                  ["Notes", request.notes],
                  ["Admin notes", request.adminNotes],
                ]}
              />
            ))}
          </RequestSection>

          <RequestSection
            title="In-house training"
            description="Sessions you run for your own team."
            empty="No in-house training booked yet."
            action={
              <Button size="sm" variant="outline" className="bg-white" onClick={guarded(() => openInternalTrainingModal())}>
                <CalendarPlus className="mr-2 h-4 w-4" />
                Schedule
              </Button>
            }
          >
            {internalTrainingRequests.map((request) => (
              <RequestRow
                key={request.id}
                request={request}
                kindLabel="In-house"
                subtitle={
                  request.metadata?.internalTeacherIds?.length
                    ? request.metadata.internalTeacherIds.map(getTeacherName).join(", ")
                    : `${request.attendeeCount} attendee${request.attendeeCount > 1 ? "s" : ""}`
                }
                expanded={expandedRequestId === request.id}
                onToggle={() => setExpandedRequestId(expandedRequestId === request.id ? null : request.id)}
                details={[
                  ["Training type", trainingTypeLabel(getTrainingSubtype(request))],
                  ["Description", request.description],
                  ["Scheduled", scheduledText(request) ?? "Not set"],
                  [
                    "Instructors",
                    request.metadata?.internalTeacherIds?.length
                      ? request.metadata.internalTeacherIds.map(getTeacherName).join(", ")
                      : null,
                  ],
                  ["Contact", `${request.contactName} (${request.contactEmail})`],
                  ["Notes", request.notes],
                  ["Admin notes", request.adminNotes],
                ]}
              />
            ))}
          </RequestSection>
        </TabsContent>
      </Tabs>

      {/* Training request */}
      <Dialog open={showTrainingRequest} onOpenChange={(open) => (!open ? resetTrainingRequestModal() : null)}>
        <DialogContent className="app-ui-scope gap-0 p-0 sm:max-w-2xl">
          <DialogHeader className="border-b border-gray-100 px-5 py-4 pr-12 sm:px-6">
            <DialogTitle>
              {trainingModalMode === "internal"
                ? "Schedule in-house training"
                : trainingForm.requestKind === "SERVICE"
                  ? "Request a service"
                  : "Request training from HQ"}
            </DialogTitle>
            <DialogDescription>
              {trainingModalMode === "internal"
                ? "Pick the day, the times and who should come."
                : trainingForm.requestKind === "SERVICE"
                  ? "Book physio, a service, or software help on one of your class flows."
                  : "Tell HQ what the training should cover."}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 px-5 py-5 sm:px-6">
            {trainingModalMode === "hq" ? (
              <div className="space-y-2">
                <Label>What do you need?</Label>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { value: "TRAINING", label: "Training", hint: "A training session" },
                      { value: "SERVICE", label: "Support", hint: "Physio, service or software" },
                    ] as const
                  ).map((option) => {
                    const selected = trainingForm.requestKind === option.value
                    return (
                      <button
                        key={option.value}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setTrainingForm({ ...trainingForm, requestKind: option.value })}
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
            ) : null}

            <div className="space-y-2">
              <Label htmlFor="training-title">{trainingForm.requestKind === "SERVICE" ? "Request title" : "Training title"}</Label>
              <Input
                id="training-title"
                value={trainingForm.title}
                onChange={(e) => setTrainingForm({ ...trainingForm, title: e.target.value })}
                placeholder={
                  trainingForm.requestKind === "SERVICE"
                    ? "e.g. Software walkthrough for new instructors"
                    : "e.g. Advanced Reformer certification"
                }
              />
            </div>

            {trainingModalMode === "internal" || trainingForm.requestKind === "TRAINING" ? (
              <div className="space-y-2">
                <Label>Training type</Label>
                <Select value={trainingForm.trainingType} onValueChange={(value) => setTrainingForm({ ...trainingForm, trainingType: value })}>
                  <SelectTrigger>
                    <SelectValue placeholder="Choose a training type" />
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
                  value={trainingForm.serviceRequestType}
                  onValueChange={(value) =>
                    setTrainingForm({
                      ...trainingForm,
                      serviceRequestType: value as "PHYSIO" | "SERVICE" | "SOFTWARE_TRAINING",
                    })
                  }
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Choose a service type" />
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

            {trainingModalMode === "hq" && trainingForm.requestKind === "SERVICE" && trainingForm.serviceRequestType === "SERVICE" ? (
              <div className="space-y-2">
                <Label htmlFor="service-label">What service?</Label>
                <Input
                  id="service-label"
                  value={trainingForm.serviceLabel}
                  onChange={(e) => setTrainingForm({ ...trainingForm, serviceLabel: e.target.value })}
                  placeholder="e.g. equipment servicing, biomechanics consult"
                />
              </div>
            ) : null}

            {trainingModalMode === "hq" &&
            trainingForm.requestKind === "SERVICE" &&
            trainingForm.serviceRequestType === "SOFTWARE_TRAINING" ? (
              <div className="space-y-2">
                <Label>Which class flow?</Label>
                <Select value={trainingForm.moduleContentId} onValueChange={(value) => setTrainingForm({ ...trainingForm, moduleContentId: value })}>
                  <SelectTrigger>
                    <SelectValue placeholder="Choose a class flow" />
                  </SelectTrigger>
                  <SelectContent>
                    {categories.flatMap((category) =>
                      category.contents.map((content) => (
                        <SelectItem key={content.id} value={content.id}>
                          {category.name} • {content.title}
                        </SelectItem>
                      ))
                    )}
                  </SelectContent>
                </Select>
              </div>
            ) : null}

            <div className="space-y-2">
              <Label htmlFor="training-description">
                {trainingForm.requestKind === "SERVICE" ? "What should this request cover?" : "What should this training cover?"}
              </Label>
              <Textarea
                id="training-description"
                value={trainingForm.description}
                onChange={(e) => setTrainingForm({ ...trainingForm, description: e.target.value })}
                placeholder={
                  trainingForm.requestKind === "SERVICE"
                    ? "What needs to be booked, supported or reviewed."
                    : "The skills, corrections or results this training should cover."
                }
                rows={3}
              />
            </div>

            {trainingModalMode === "hq" ? (
              <div className="space-y-2">
                <Label>Dates that suit you</Label>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {(["preferredDate1", "preferredDate2", "preferredDate3"] as const).map((field, index) => (
                    <Input
                      key={field}
                      type="date"
                      aria-label={`Preferred date ${index + 1}`}
                      value={trainingForm[field]}
                      onChange={(e) => setTrainingForm({ ...trainingForm, [field]: e.target.value })}
                    />
                  ))}
                </div>
              </div>
            ) : (
              <>
                <div className="space-y-2">
                  <Label>Who&apos;s coming</Label>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {teachers.map((teacher) => {
                      const selected = trainingForm.assignedTeacherIds.includes(teacher.id)
                      return (
                        <button
                          key={teacher.id}
                          type="button"
                          aria-pressed={selected}
                          onClick={() =>
                            setTrainingForm((prev) => {
                              const nextIds = selected
                                ? prev.assignedTeacherIds.filter((id) => id !== teacher.id)
                                : [...prev.assignedTeacherIds, teacher.id]
                              return {
                                ...prev,
                                assignedTeacherIds: nextIds,
                                attendeeCount: Math.max(nextIds.length, 1),
                                requestedById: nextIds[0] || prev.requestedById,
                              }
                            })
                          }
                          className={cn(
                            "flex items-center gap-2.5 rounded-lg border px-3 py-2 text-left text-sm transition",
                            selected ? "border-gray-900 bg-gray-50 text-gray-900" : "border-gray-200 bg-white text-gray-700 hover:border-gray-300"
                          )}
                        >
                          <span
                            className={cn(
                              "flex h-4 w-4 shrink-0 items-center justify-center rounded border",
                              selected ? "border-gray-900 bg-gray-900 text-white" : "border-gray-300 bg-white"
                            )}
                          >
                            {selected ? <Check className="h-3 w-3" /> : null}
                          </span>
                          {teacher.user.firstName} {teacher.user.lastName}
                        </button>
                      )
                    })}
                  </div>
                  <p className="text-xs text-gray-500">
                    {trainingForm.assignedTeacherIds.length > 0
                      ? `${trainingForm.assignedTeacherIds.length} selected. Their time is blocked for the session.`
                      : "Pick everyone who should be blocked for this session."}
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-3 rounded-xl border border-gray-200 bg-gray-50/60 p-4 sm:grid-cols-3">
                  <div className="space-y-2">
                    <Label htmlFor="training-date">Date</Label>
                    <Input
                      id="training-date"
                      type="date"
                      value={trainingForm.scheduledDate}
                      onChange={(e) => setTrainingForm({ ...trainingForm, scheduledDate: e.target.value })}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="training-start">Starts</Label>
                    <Input
                      id="training-start"
                      type="time"
                      step={900}
                      value={trainingForm.scheduledStartTime}
                      onChange={(e) => setTrainingForm({ ...trainingForm, scheduledStartTime: e.target.value })}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="training-end">Ends</Label>
                    <Input
                      id="training-end"
                      type="time"
                      step={900}
                      value={trainingForm.scheduledEndTime}
                      onChange={(e) => setTrainingForm({ ...trainingForm, scheduledEndTime: e.target.value })}
                    />
                  </div>
                </div>
              </>
            )}

            {trainingModalMode === "hq" ? (
              <div className="space-y-2 sm:w-1/2">
                <Label htmlFor="training-attendees">How many people</Label>
                <Input
                  id="training-attendees"
                  type="number"
                  value={trainingForm.attendeeCount}
                  onChange={(e) => setTrainingForm({ ...trainingForm, attendeeCount: parseInt(e.target.value, 10) || 1 })}
                  min={1}
                />
              </div>
            ) : null}

            <div className="space-y-2">
              <Label htmlFor="training-notes">
                {trainingForm.requestKind === "SERVICE" ? "Anything else (optional)" : "Training goals (optional)"}
              </Label>
              <Textarea
                id="training-notes"
                value={trainingForm.notes}
                onChange={(e) => setTrainingForm({ ...trainingForm, notes: e.target.value })}
                placeholder={
                  trainingModalMode === "internal"
                    ? "Anything the team should know before the session."
                    : trainingForm.requestKind === "SERVICE"
                      ? "Any detail on the result you want, or times that don't work."
                      : "What the instructor is finding hard, or what you want covered."
                }
                rows={2}
              />
            </div>
          </div>

          <DialogFooter className="border-t border-gray-100 px-5 py-4 sm:px-6">
            <Button variant="outline" onClick={resetTrainingRequestModal} className="w-full sm:w-auto">
              Cancel
            </Button>
            <Button
              onClick={submitTrainingRequest}
              disabled={
                submittingTrainingRequest ||
                !trainingForm.title ||
                !trainingForm.description ||
                (trainingModalMode === "hq" &&
                  trainingForm.requestKind === "SERVICE" &&
                  trainingForm.serviceRequestType === "SOFTWARE_TRAINING" &&
                  !trainingForm.moduleContentId) ||
                (trainingModalMode === "internal" &&
                  (!trainingForm.scheduledDate ||
                    !trainingForm.scheduledStartTime ||
                    !trainingForm.scheduledEndTime ||
                    trainingForm.assignedTeacherIds.length === 0))
              }
              className="w-full bg-violet-600 hover:bg-violet-700 sm:w-auto"
            >
              {submittingTrainingRequest ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : trainingModalMode === "internal" ? (
                "Schedule session"
              ) : (
                "Send request"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ClassFlowCategoryDialog
        open={showAddCategory}
        onClose={() => {
          setShowAddCategory(false)
          setPendingApprovalRequest(null)
        }}
        values={newCategory}
        onChange={setNewCategory}
        onSubmit={() => void createCategory()}
        saving={saving}
      />

      <ClassFlowContentFormDialog
        open={showAddContent}
        onClose={closeContentModal}
        editing={Boolean(editingContentId)}
        categories={categories}
        values={newContent}
        onChange={(patch) => setNewContent((previous) => ({ ...previous, ...patch }))}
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
        onSubmit={() => void createContent()}
        saving={saving}
        canSubmit={Boolean(newContent.title && newContent.categoryId)}
        notice={
          pendingApprovalRequest && !editingContentId ? (
            <div className="flex items-start gap-3 rounded-xl border border-violet-200 bg-violet-50 p-3 text-sm text-gray-700">
              <Inbox className="mt-0.5 h-4 w-4 shrink-0 text-violet-600" />
              <p>
                For {personName(pendingApprovalRequest)}&apos;s request. When you add this class flow, the request is
                approved.
              </p>
            </div>
          ) : null
        }
      />

      <Dialog open={Boolean(previewContent)} onOpenChange={(open) => !open && setPreviewContent(null)}>
        <DialogContent className="app-ui-scope max-h-[88dvh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader className="pr-8">
            <DialogTitle className="text-left leading-snug">{previewContent?.title || "Class flow preview"}</DialogTitle>
            {previewContent ? (
              <div className="flex flex-wrap items-center gap-2 pt-1 text-sm text-gray-500">
                {previewContent.categoryName ? (
                  <span className="inline-flex items-center gap-1.5">
                    <ClassFlowCategoryIcon icon={previewContent.categoryIcon} color={previewContent.categoryColor} size="sm" />
                    {previewContent.categoryName}
                  </span>
                ) : null}
                <Badge variant="outline" className="font-medium">{difficultyLabel(previewContent.difficulty)}</Badge>
                <Badge variant="outline" className="font-medium">{CONTENT_TYPE_LABEL[previewContent.type]}</Badge>
                {formatMinutes(previewContent.duration) ? (
                  <Badge variant="outline" className="font-medium">{formatMinutes(previewContent.duration)}</Badge>
                ) : null}
                {!previewContent.isPublished ? <Badge variant="secondary">Draft</Badge> : null}
              </div>
            ) : null}
          </DialogHeader>

          {previewContent ? (
            <div className="space-y-4">
              <ClassFlowPlayer content={previewContent} showOpenLink />
              {previewContent.description && previewContent.type !== "ARTICLE" ? (
                <p className="whitespace-pre-line text-sm leading-6 text-gray-600">{previewContent.description}</p>
              ) : null}
              {previewContent.tags.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {previewContent.tags.map((tag) => (
                    <span key={tag} className="rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-600">
                      {tag}
                    </span>
                  ))}
                </div>
              ) : null}
              <div className="flex justify-end border-t border-gray-100 pt-4">
                <Button
                  variant="outline"
                  onClick={() => {
                    const content = previewContent
                    setPreviewContent(null)
                    startEditContent(content, content.categoryId ?? "")
                  }}
                >
                  <Pencil className="mr-2 h-4 w-4" />
                  Edit
                </Button>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  )
}

function StatTile({
  label,
  value,
  icon,
  highlight = false,
}: {
  label: string
  value: number
  icon: ReactNode
  highlight?: boolean
}) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white px-3.5 py-3 sm:p-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-gray-500 sm:text-sm">{label}</p>
        <span className={cn("[&_svg]:h-4 [&_svg]:w-4", highlight ? "text-violet-600" : "text-gray-300")} aria-hidden="true">
          {icon}
        </span>
      </div>
      <p className="mt-1 text-xl font-semibold tabular-nums text-gray-900 sm:mt-2 sm:text-2xl">{value.toLocaleString()}</p>
    </div>
  )
}

function RequestSection({
  title,
  description,
  count,
  empty,
  action,
  children,
}: {
  title: string
  description: string
  count?: string | null
  empty: string
  action?: ReactNode
  children: ReactNode[]
}) {
  return (
    <section>
      <div className="mb-3 flex items-end justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold text-gray-900">
            {title}
            {count ? (
              <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 ring-1 ring-amber-200">{count}</span>
            ) : null}
          </h2>
          <p className="text-sm text-gray-500">{description}</p>
        </div>
        {action}
      </div>
      {children.length === 0 ? (
        <div className="rounded-xl border border-dashed border-gray-300 bg-white px-4 py-6 text-center text-sm text-gray-500">{empty}</div>
      ) : (
        <div className="divide-y divide-gray-100 overflow-hidden rounded-xl border border-gray-200 bg-white">{children}</div>
      )}
    </section>
  )
}

function RequestRow({
  request,
  kindLabel,
  subtitle,
  actions,
  details,
  expanded,
  onToggle,
}: {
  request: TrainingRequest
  kindLabel: string
  subtitle: string
  actions?: ReactNode
  details: [string, ReactNode][]
  expanded: boolean
  onToggle: () => void
}) {
  const shown = details.filter(([, value]) => value !== null && value !== undefined && value !== "")
  return (
    <div className="p-4">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-medium text-gray-900">{request.title}</h3>
            <span className={cn("rounded-full border px-2 py-0.5 text-xs font-medium", requestStatusBadgeClass(request.status))}>
              {requestStatusLabel(request.status)}
            </span>
          </div>
          <p className="mt-0.5 text-sm text-gray-500">
            {kindLabel} · {subtitle}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 md:justify-end">
          {actions}
          <Button size="sm" variant="ghost" className="text-gray-600" onClick={onToggle} aria-expanded={expanded}>
            {expanded ? "Hide details" : "Details"}
            <ChevronDown className={cn("ml-1.5 h-4 w-4 transition-transform", expanded && "rotate-180")} />
          </Button>
        </div>
      </div>
      {expanded ? (
        <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-2 rounded-lg bg-gray-50 p-3 text-sm sm:grid-cols-[10rem_1fr]">
          {shown.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="font-medium text-gray-500">{label}</dt>
              <dd className="whitespace-pre-line break-words text-gray-900 max-sm:mb-1">{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  )
}
